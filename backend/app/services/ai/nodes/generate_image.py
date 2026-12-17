"""Node 3b: Generate image using GPT Image 2.5 Sunburst (runs in parallel with text)."""
import logging
import re
import uuid
import time
import httpx
import mimetypes
from pathlib import Path
from typing import Dict, List, Optional, Tuple
from langsmith import traceable
from app.services.ai.state import GenerationState, ImageVariant, ReferenceImage
from app.core.config import get_settings
from app.services.cloudinary_service import upload_image_to_cloudinary

logger = logging.getLogger(__name__)
settings = get_settings()

# Platform-specific allowed aspect ratios (based on official platform size limits)
# Instagram: Feed accepts 4:5 to 1.91:1 (1:1, 4:5, 1.91:1); Stories/Reels support 9:16
# Facebook: Feed accepts 1:1, 4:5, 1.91:1; Stories/Reels support 9:16
# LinkedIn: Single image post accepts 1.91:1 to 4:5 (no 9:16 vertical reel format)
PLATFORM_ALLOWED_ASPECT_RATIOS: Dict[str, List[str]] = {
    "instagram": ["1:1", "4:5", "1.91:1", "9:16"],
    "facebook": ["1:1", "4:5", "1.91:1", "9:16"],
    "linkedin": ["1.91:1", "1:1", "4:5"],
}
PLATFORM_DEFAULT_ASPECT_RATIO: Dict[str, str] = {
    "instagram": "4:5",
    "facebook": "1:1",
    "linkedin": "1.91:1",
}
ALL_ASPECT_RATIOS = ["1:1", "4:5", "1.91:1", "9:16"]


def _normalize_platform(platform: object) -> str:
    return str(getattr(platform, "value", platform)).strip().lower()


def _normalize_ratio(ratio: object) -> str:
    return str(getattr(ratio, "value", ratio)).strip()


def filter_platform_aspect_ratios(
    platforms: List[str],
    platform_aspect_ratios: Optional[Dict[object, object]],
) -> Dict[str, str]:
    """Keep only per-platform aspect ratios valid for each selected platform."""
    if not platform_aspect_ratios:
        return {}
    selected = {_normalize_platform(p) for p in (platforms or [])}
    filtered: Dict[str, str] = {}
    for raw_platform, raw_ratio in platform_aspect_ratios.items():
        p = _normalize_platform(raw_platform)
        r = _normalize_ratio(raw_ratio)
        if selected and p not in selected:
            continue
        allowed = PLATFORM_ALLOWED_ASPECT_RATIOS.get(p, ALL_ASPECT_RATIOS)
        if r in allowed:
            filtered[p] = r
    return filtered


def filter_aspect_ratios(
    platforms: List[str],
    aspect_ratios: Optional[List[object]],
) -> List[str]:
    """Filter aspect ratios to those supported by at least one selected platform."""
    if not aspect_ratios:
        return []
    if platforms:
        allowed = set()
        for raw_p in platforms:
            p = _normalize_platform(raw_p)
            allowed.update(PLATFORM_ALLOWED_ASPECT_RATIOS.get(p, ALL_ASPECT_RATIOS))
        if not allowed:
            allowed = set(ALL_ASPECT_RATIOS)
    else:
        allowed = set(ALL_ASPECT_RATIOS)

    seen = set()
    filtered: List[str] = []
    for raw_r in aspect_ratios:
        r = _normalize_ratio(raw_r)
        if r in allowed and r not in seen:
            seen.add(r)
            filtered.append(r)
    return filtered


async def generate_image_node(state: GenerationState) -> GenerationState:
    """Generate image variants using GPT Image 2.5 Sunburst."""
    job = state.job_input
    brand = state.brand_kit
    image_brief = state.image_brief
    
    if not image_brief:
        state.error = "No image brief available"
        return state
    
    variants: List[ImageVariant] = []
    
    # Resolve per-platform aspect ratio plan: per-platform overrides take precedence,
    # then legacy user_ratios, otherwise auto-select per platform size limit.
    ratio_plan = _resolve_aspect_ratio_plan(
        job.platforms,
        user_ratios=job.aspect_ratios,
        platform_aspect_ratios=getattr(job, "platform_aspect_ratios", None),
        instagram_post_type=getattr(job, "instagram_post_type", None),
    )
    
    # Prepare reference images for Sunburst
    reference_images = _prepare_references(state.reference_images)
    
    for i, (aspect_ratio, target_platforms) in enumerate(ratio_plan):
        try:
            variant = await _generate_single_image(
                prompt=image_brief.prompt,
                aspect_ratio=aspect_ratio,
                reference_images=reference_images,
                is_primary=(i == 0),
                brand=brand,
                platforms=target_platforms,
                include_logo=getattr(job, "include_logo", True),
                include_address=getattr(job, "include_address", True),
                include_company_name=getattr(job, "include_company_name", False),
            )
            if variant:
                variants.append(variant)
        except Exception as e:
            logger.error(f"Image generation failed for {aspect_ratio}: {e}")
            variants.append(
                _create_placeholder_variant(
                    aspect_ratio,
                    platforms=target_platforms,
                    is_primary=(i == 0),
                )
            )
    
    if not variants:
        first_ratio, first_platforms = ratio_plan[0] if ratio_plan else ("1:1", [])
        variants.append(_create_placeholder_variant(
            first_ratio, platforms=first_platforms, is_primary=True
        ))
    elif not any(v.is_primary for v in variants):
        variants[0].is_primary = True
    
    state.generated_image_variants = variants
    state.current_step = "safety_check"
    state.progress = 70
    
    return state


async def _generate_single_image(
    prompt: str,
    aspect_ratio: str,
    reference_images: List[dict],
    is_primary: bool,
    brand,
    platforms: Optional[List[str]] = None,
    include_logo: bool = True,
    include_address: bool = True,
    include_company_name: bool = False,
) -> Optional[ImageVariant]:
    """Generate a single image variant via Sunburst API."""
    
    # Parse aspect ratio to dimensions
    width, height = _aspect_to_dimensions(aspect_ratio)
    
    # Resolve the brand logo URL to pass as an image input when requested
    logo_url = None
    if include_logo and brand and getattr(brand, "logo_url", None):
        logo_url = str(brand.logo_url)
    
    # Build the prompt with brand context and any reference descriptions
    full_prompt = _build_image_prompt(
        prompt,
        aspect_ratio,
        brand,
        platforms=platforms,
        reference_images=reference_images,
        include_logo=include_logo,
        include_address=include_address,
        include_company_name=include_company_name,
        logo_url=logo_url,
    )
    
    # Call Sunburst API (using OpenAI-compatible endpoint). Pass the uploaded
    # logo as an image input so the model blends it naturally into the scene.
    try:
        image_url = await _call_sunburst_api(
            prompt=full_prompt,
            size=f"{width}x{height}",
            reference_images=reference_images,
            logo_url=logo_url,
        )
    except Exception as e:
        logger.error(f"Sunburst API call failed: {e}")
        raise

    return ImageVariant(
            id=uuid.uuid4(),
            url=image_url,
            aspect_ratio=aspect_ratio,
            width=width,
            height=height,
            is_primary=is_primary,
            prompt_used=full_prompt,
            reference_image_ids=[],  # Would track actual ref IDs
            platforms=list(platforms or []),
        )


def _resolve_aspect_ratio_plan(
    platforms: List[str],
    user_ratios: Optional[List[str]] = None,
    platform_aspect_ratios: Optional[Dict[str, str]] = None,
    instagram_post_type: Optional[str] = None,
) -> List[Tuple[str, List[str]]]:
    """Resolve deduplicated (aspect_ratio, target_platforms) pairs for image generation.

    Each selected platform gets an aspect ratio allowed by its own platform limits:
    - Instagram: 1:1, 4:5, 1.91:1 (feed) and 9:16 (story/reel); auto defaults to 4:5 (or 9:16 for story/reel)
    - Facebook: 1:1, 4:5, 1.91:1 (feed) and 9:16 (story/reel); auto defaults to 1:1
    - LinkedIn: 1.91:1, 1:1, 4:5 (no 9:16); auto defaults to 1.91:1
    """
    norm_platforms = list(dict.fromkeys(_normalize_platform(p) for p in (platforms or []) if p))
    per_platform = filter_platform_aspect_ratios(norm_platforms, platform_aspect_ratios)
    clean_user_ratios = filter_aspect_ratios(norm_platforms, user_ratios)

    if not norm_platforms:
        chosen_ratios = clean_user_ratios[:3] or ["1:1"]
        return [(r, []) for r in chosen_ratios]

    if len(norm_platforms) == 1:
        p = norm_platforms[0]
        allowed = PLATFORM_ALLOWED_ASPECT_RATIOS.get(p, ALL_ASPECT_RATIOS)
        if p in per_platform:
            return [(per_platform[p], [p])]
        valid_user = [r for r in clean_user_ratios if r in allowed][:3]
        if valid_user:
            return [(r, [p]) for r in valid_user]
        if p == "instagram" and instagram_post_type in ("story", "reel"):
            return [("9:16", [p])]
        return [(PLATFORM_DEFAULT_ASPECT_RATIO.get(p, "1:1"), [p])]

    # Multiple platforms: resolve each platform independently according to its own size limits,
    # then group platforms that share the same chosen ratio so we don't generate duplicates.
    grouped: Dict[str, List[str]] = {}
    for p in norm_platforms:
        allowed = PLATFORM_ALLOWED_ASPECT_RATIOS.get(p, ALL_ASPECT_RATIOS)
        if p in per_platform:
            chosen = per_platform[p]
        else:
            matching_user = next((r for r in clean_user_ratios if r in allowed), None)
            if matching_user:
                chosen = matching_user
            elif p == "instagram" and instagram_post_type in ("story", "reel"):
                chosen = "9:16"
            else:
                chosen = PLATFORM_DEFAULT_ASPECT_RATIO.get(p, "1:1")
        grouped.setdefault(chosen, []).append(p)

    return list(grouped.items())


def _get_aspect_ratios(
    platforms: List[str],
    user_ratios: Optional[List[str]] = None,
    platform_aspect_ratios: Optional[Dict[str, str]] = None,
    instagram_post_type: Optional[str] = None,
) -> List[str]:
    """Return the deduplicated list of aspect ratios to generate."""
    return [
        ratio
        for ratio, _ in _resolve_aspect_ratio_plan(
            platforms,
            user_ratios=user_ratios,
            platform_aspect_ratios=platform_aspect_ratios,
            instagram_post_type=instagram_post_type,
        )
    ]


def _prepare_references(references: List[ReferenceImage]) -> List[dict]:
    """Prepare reference images for Sunburst API (excluding logo, which is composited)."""
    prepared = []
    for ref in references:
        if ref.role in ["style", "subject"]:
            prepared.append({
                "image_url": ref.url,
                "role": ref.role,
                "description": ref.prompt,
            })
    return prepared[:3]  # Sunburst works best with 1-3 refs


@traceable(name="sunburst_image_generation", run_type="llm")
async def _call_sunburst_api(
    prompt: str,
    size: str,
    reference_images: List[dict],
    logo_url: Optional[str] = None,
) -> str:
    """
    Call GPT Image 2.5 Sunburst API using OpenAI-compatible endpoint.
    
    Uses the user's detailed enhanced prompt to generate images matching
    their specific description (e.g., "Professional CRM software dashboard...").
    
    When `logo_url` is provided, downloads the logo and POSTs it as an image
    input to the `/images/edits` endpoint so the model blends it naturally into
    the scene. Falls back to `/images/generations` if the logo cannot be fetched
    or `/images/edits` is unsupported/errors.
    """
    import httpx
    from app.core.config import get_settings
    
    settings = get_settings()

    if not settings.SUNBURST_API_KEY:
        raise RuntimeError("SUNBURST_API_KEY not configured")

    from app.core.logging import log_llm_call, log_llm_error, log_llm_response

    sunburst_model = settings.SUNBURST_MODEL
    start = time.perf_counter()
    log_llm_call("sunburst", sunburst_model, prompt=prompt)

    # Attempt edits endpoint with logo input when a logo URL is available
    if logo_url:
        try:
            logo_bytes = await _download_logo(logo_url)
            if logo_bytes:
                return await _call_sunburst_edits(
                    client_timeout=120.0,
                    prompt=prompt,
                    size=size,
                    logo_bytes=logo_bytes,
                    logo_filename=Path(logo_url).name or "logo.png",
                )
        except Exception as e:
            # Fall through to generations endpoint below
            logger.warning(f"Sunburst edits with logo failed, falling back to generations: {e}")

    headers = {
        "Authorization": f"Bearer {settings.SUNBURST_API_KEY}",
        "Content-Type": "application/json",
    }
    
    payload = {
        "model": settings.SUNBURST_MODEL,  # "gpt-image-2.5-sunburst"
        "prompt": prompt,
        "size": size,
        "n": 1,
    }
    
    async with httpx.AsyncClient(timeout=120.0) as client:
        try:
            response = await client.post(
                f"{settings.SUNBURST_BASE_URL}/images/generations",
                headers=headers,
                json=payload,
            )

            if response.status_code != 200:
                raise RuntimeError(f"Sunburst API error {response.status_code}: {response.text}")

            result = response.json()

            # DEBUG: Log raw response keys to find where token usage lives
            logger.debug(
                "Sunburst raw response keys: %s",
                list(result.keys()),
                extra={"sunburst_debug_response": result},
            )

            # Extract token usage for cost tracking (OpenAI image API returns usage field)
            usage = result.get("usage", {}) or {}
            # Also check common alternative field names
            if not usage:
                usage = result.get("token_usage", {}) or {}
            if not usage:
                usage = result.get("usage_info", {}) or {}
            input_tokens = usage.get("input_tokens", 0)
            output_tokens = usage.get("output_tokens", 0)
            total_tokens = usage.get("total_tokens", input_tokens + output_tokens)

            # Estimate cost: image input $8/1M tokens, image output $30/1M tokens (Standard)
            estimated_cost_usd = (input_tokens * 8.0 + output_tokens * 30.0) / 1_000_000

            # Handle different response formats (url or b64_json)
            data_item = result.get("data", [{}])[0]
            image_url = data_item.get("url")

            if not image_url:
                # Try b64_json format (Sunburst may return base64)
                b64_json = data_item.get("b64_json")
                if b64_json:
                    # Upload to Cloudinary when configured so Buffer/other platforms can fetch it
                    image_url = _upload_image_to_cloudinary(b64_json)
                    if not image_url:
                        image_url = f"data:image/png;base64,{b64_json}"
                else:
                    raise RuntimeError("Sunburst API returned no image URL or b64_json")

            log_llm_response(
                "sunburst",
                sunburst_model,
                response=f"image_url={image_url}",
                latency_ms=(time.perf_counter() - start) * 1000,
                input_tokens=input_tokens,
                output_tokens=output_tokens,
                total_tokens=total_tokens,
                estimated_cost_usd=estimated_cost_usd,
            )
            return image_url
        except Exception as e:
            log_llm_error(
                "sunburst",
                sunburst_model,
                e,
                latency_ms=(time.perf_counter() - start) * 1000,
            )
            raise


async def _call_sunburst_edits(
    prompt: str,
    size: str,
    logo_bytes: bytes,
    logo_filename: str = "logo.png",
    client_timeout: float = 120.0,
) -> str:
    """
    POST the logo as an image input to the Sunburst /images/edits endpoint
    (multipart form-data with image, prompt, model, size, n=1) so the model
    blends the provided logo naturally into the generated scene.

    Raises on failure so callers can fall back to /images/generations.
    """
    from app.core.config import get_settings
    from app.core.logging import log_llm_call, log_llm_error, log_llm_response

    settings = get_settings()
    sunburst_model = settings.SUNBURST_MODEL
    start = time.perf_counter()
    log_llm_call("sunburst_edits", sunburst_model, prompt=prompt)

    headers = {
        "Authorization": f"Bearer {settings.SUNBURST_API_KEY}",
    }

    files = {
        "image": (
            logo_filename,
            logo_bytes,
            mimetypes.guess_type(logo_filename)[0] or "image/png",
        ),
    }
    data = {
        "prompt": prompt,
        "model": sunburst_model,
        "size": size,
        "n": "1",
    }

    async with httpx.AsyncClient(timeout=client_timeout) as client:
        try:
            response = await client.post(
                f"{settings.SUNBURST_BASE_URL}/images/edits",
                headers=headers,
                files=files,
                data=data,
            )

            if response.status_code != 200:
                raise RuntimeError(f"Sunburst edits API error {response.status_code}: {response.text}")

            result = response.json()
            data_item = result.get("data", [{}])[0]
            image_url = data_item.get("url")

            # DEBUG: Log raw response keys to find where token usage lives
            logger.debug(
                "Sunburst edits raw response keys: %s",
                list(result.keys()),
                extra={"sunburst_debug_response": result},
            )

            # Extract token usage for cost tracking (OpenAI image API returns usage field)
            usage = result.get("usage", {}) or {}
            # Also check common alternative field names
            if not usage:
                usage = result.get("token_usage", {}) or {}
            if not usage:
                usage = result.get("usage_info", {}) or {}
            input_tokens = usage.get("input_tokens", 0)
            output_tokens = usage.get("output_tokens", 0)
            total_tokens = usage.get("total_tokens", input_tokens + output_tokens)

            # Estimate cost: image input $8/1M tokens, image output $30/1M tokens (Standard)
            estimated_cost_usd = (input_tokens * 8.0 + output_tokens * 30.0) / 1_000_000

            if not image_url:
                b64_json = data_item.get("b64_json")
                if b64_json:
                    image_url = _upload_image_to_cloudinary(b64_json)
                    if not image_url:
                        image_url = f"data:image/png;base64,{b64_json}"
                else:
                    raise RuntimeError("Sunburst edits API returned no image URL or b64_json")

            log_llm_response(
                "sunburst_edits",
                sunburst_model,
                response=f"image_url={image_url}",
                latency_ms=(time.perf_counter() - start) * 1000,
                input_tokens=input_tokens,
                output_tokens=output_tokens,
                total_tokens=total_tokens,
                estimated_cost_usd=estimated_cost_usd,
            )
            return image_url
        except Exception as e:
            log_llm_error(
                "sunburst_edits",
                sunburst_model,
                e,
                latency_ms=(time.perf_counter() - start) * 1000,
            )
            raise


async def _download_logo(logo_url: str) -> Optional[bytes]:
    """
    Download logo image bytes from a URL or local path.

    Returns the raw bytes, or None if it cannot be fetched.
    """
    try:
        from pathlib import Path as _Path

        if logo_url.startswith("http"):
            async with httpx.AsyncClient(timeout=15.0, follow_redirects=True) as client:
                resp = await client.get(logo_url)
                if resp.status_code == 200 and resp.content:
                    return resp.content
        elif logo_url.startswith("/api/v1/brand/logo/"):
            rel = logo_url.removeprefix("/api/v1/brand/logo/")
            local_path = _Path(__file__).resolve().parents[2] / "uploads" / "logos" / rel
            if local_path.is_file():
                return local_path.read_bytes()
        else:
            # Local file path
            p = _Path(logo_url)
            if p.is_file():
                return p.read_bytes()
    except Exception as e:
        logger.warning(f"Failed to download logo from {logo_url}: {e}")

    return None


def _upload_image_to_cloudinary(b64_data: str) -> Optional[str]:
    """Upload base64 image data to Cloudinary and return a public https URL."""
    if not (settings.CLOUDINARY_CLOUD_NAME and settings.CLOUDINARY_API_KEY and settings.CLOUDINARY_API_SECRET):
        logger.warning("Cloudinary not configured; keeping image as base64 data URL")
        return None
    try:
        import cloudinary
        import cloudinary.uploader

        cloudinary.config(
            cloud_name=settings.CLOUDINARY_CLOUD_NAME,
            api_key=settings.CLOUDINARY_API_KEY,
            api_secret=settings.CLOUDINARY_API_SECRET,
            secure=True,
        )
        # Accept raw base64 or data URL
        if b64_data.startswith("data:"):
            payload = b64_data
        else:
            payload = f"data:image/png;base64,{b64_data}"
        folder = settings.CLOUDINARY_FOLDER_PUBLISHED or "published"
        res = cloudinary.uploader.upload(payload, folder=folder, resource_type="image")
        url = res.get("secure_url") or res.get("url")
        if url:
            logger.info(f"Uploaded generated image to Cloudinary: {url}")
        return url
    except Exception as e:
        logger.error(f"Cloudinary upload failed, falling back to base64: {e}")
        return None


def _create_placeholder_variant(
    aspect_ratio: str,
    platforms: Optional[List[str]] = None,
    is_primary: bool = True,
) -> ImageVariant:
    """Create a placeholder variant when generation fails."""
    width, height = _aspect_to_dimensions(aspect_ratio)
    return ImageVariant(
        id=uuid.uuid4(),
        url=f"https://picsum.photos/seed/placeholder/{width}/{height}",
        aspect_ratio=aspect_ratio,
        width=width,
        height=height,
        is_primary=is_primary,
        prompt_used="Placeholder - generation failed",
        reference_image_ids=[],
        platforms=list(platforms or []),
    )


def _aspect_to_dimensions(aspect_ratio: str) -> tuple:
    """Convert aspect ratio to pixel dimensions divisible by 16 (required by Sunburst API)."""
    ratios = {
        "1:1": (1024, 1024),      # Universal square (IG/FB/LinkedIn)
        "4:5": (1024, 1280),      # Instagram/Facebook portrait feed (exact 4:5)
        "1.91:1": (1200, 624),    # LinkedIn/Facebook landscape (~1.91:1)
        "9:16": (1008, 1792),     # Stories/Reels (exact 9:16)
    }
    return ratios.get(aspect_ratio, (1024, 1024))


# Appended to the final image prompt when the scene depicts people, so the
# image model renders distinct individuals instead of cloning one template
# face across a group. Wording is conditional ("If multiple people...") so it
# is harmless for single-person scenes. Keep it free of reserved overlay
# wording (existing brand-integration tests assert on the final prompt).
PEOPLE_DIVERSITY_GUIDANCE = (
    "If multiple people are shown, depict 3-5 distinct individuals with varied "
    "ages, hairstyles, ethnicities, eyewear, and natural expressions — "
    "never duplicate or clone faces."
)

_PEOPLE_PROMPT_RE = re.compile(
    r"\b(?:people|person|man|woman|men|women|"
    r"teams?|groups?|colleagues?|employees?|crowds?|famil(?:y|ies)|"
    r"friends?|staff|celebrat(?:e|ion|ions|ing|ed)?|"
    r"coworkers?|co-workers?|portrait\s+of\s+(?:a\s+)?(?:team|group)|"
    r"students?|children|kids?|audience|attendees?|guests?|participants?|"
    r"gatherings?|members?|developers?|engineers?|"
    # "party" must not fire inside "third-party"/"third party": the hyphen
    # creates a word boundary, so explicitly exclude that preceding context.
    r"(?<!third[- ])part(?:y|ies))\b",
    re.IGNORECASE,
)


def _prompt_depicts_people(text: str) -> bool:
    """Return True when a prompt appears to depict people/a group of people.

    Word-boundary matching avoids false positives on words such as
    "teamwork" or substrings inside unrelated words, and a negative
    lookbehind keeps "party" from matching inside "third-party".
    Product, landscape, architecture, and software-UI prompts return False
    so no people-specific guidance is injected for them.
    """
    if not text:
        return False
    return bool(_PEOPLE_PROMPT_RE.search(str(text)))


def _build_image_prompt(
    base_prompt: str,
    aspect_ratio: str,
    brand,
    platforms: Optional[List[str]] = None,
    reference_images: Optional[List[dict]] = None,
    include_logo: bool = True,
    include_address: bool = True,
    include_company_name: bool = False,
    logo_url: Optional[str] = None,
) -> str:
    """Enhance prompt with brand context and technical specs.

    Brand Kit elements are integrated naturally into the visual composition
    (typography, signage, badges, footer/banner, or blended logo placement)
    rather than being stamped on as overlays.
    """
    parts = [base_prompt]

    # Anti-cloning: only for people/group scenes, never for product/UI shots.
    if _prompt_depicts_people(base_prompt):
        parts.append(PEOPLE_DIVERSITY_GUIDANCE)
    
    if brand.primary_color:
        parts.append(f"Primary brand color: {brand.primary_color}")
    if brand.secondary_color:
        parts.append(f"Secondary brand color: {brand.secondary_color}")
    if brand.tone:
        parts.append(f"Visual tone: {brand.tone}")
    if platforms:
        parts.append(f"Optimized for: {', '.join(p.title() for p in platforms)}")
    if reference_images:
        ref_notes = [
            f"{r.get('role', 'reference')}: {r['description']}"
            for r in reference_images
            if r.get("description")
        ]
        if ref_notes:
            parts.append("Reference guidance: " + "; ".join(ref_notes[:3]))
    
    # Natural brand integration: weave brand identity into the visual composition.
    if include_company_name and getattr(brand, "company_name", None):
        parts.append(
            f"The brand/company name '{brand.company_name}' MUST appear visibly and legibly in the scene "
            "(e.g. as the main signage, banner, building or vehicle lettering, typography, or a badge), "
            "integrated naturally into the composition — not as a separate overlay box or sticker."
        )
    if include_address and getattr(brand, "address", None):
        parts.append(
            f"Include the address '{brand.address}' exactly once, in a single placement that fits the scene and its mood — "
            "for example clean matching typography (optionally with a small location pin integrated into the text) "
            "set directly on the background or in a footer/banner, subtly printed on an invitation card, or carved/lettered "
            "onto a venue sign — matching the scene's palette, lighting, and font style, never rendered as a pasted white "
            "cutout box, rectangular card, or floating map-pin sticker. "
            "Never repeat the address in multiple places: choose ONE placement only and do not put it both in a footer "
            "and on signage, lettering, or objects."
        )
    if include_logo and logo_url:
        parts.append(
            f"The provided brand logo (image input) should be blended organically into the scene "
            "(e.g. on signage, packaging, a wall, uniform, or product) — "
            "not pasted as a sticker or watermark. "
            "Place the logo cleanly once — do not duplicate the logo or any text inside it across multiple surfaces."
        )
    elif include_logo and getattr(brand, "company_name", None):
        parts.append(
            f"Represent the brand '{brand.company_name}' visually in the scene (e.g. a brand mark, "
            "signage, or cohesive design element) integrated naturally into the composition."
        )
    if getattr(brand, "tagline", None):
        tagline_instruction = (
            f"Subtle supporting brand messaging: '{brand.tagline}' — use it at most once "
            "as small supporting copy, only if it fits the composition naturally, and never "
            "repeat it across multiple signs, vehicles, or objects."
        )
        if include_company_name and getattr(brand, "company_name", None):
            tagline_instruction += f" Keep '{brand.company_name}' more prominent than the tagline."
        parts.append(tagline_instruction)
    
    parts.append(f"Aspect ratio: {aspect_ratio}")
    parts.append("High quality, professional, sharp details")
    
    return " | ".join(parts)