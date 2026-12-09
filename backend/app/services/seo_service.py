"""SEO keyword generation service with AI + web search for competitor research."""
import logging
import re
import difflib
from typing import List, Optional, Dict, Any
from uuid import UUID, uuid4
from datetime import datetime, timezone

from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, delete
from sqlalchemy.orm import selectinload

from app.models.seo_keyword import SEOKeyword
from app.models.content import Content
from app.models.job import Job
from app.core.config import get_settings
from app.services.ai.nodes.generate_text import generate_text_node
from app.services.ai.state import JobInput, BrandKitData, GenerationState

logger = logging.getLogger(__name__)
settings = get_settings()


class SEOService:
    """Service for generating SEO keywords from content and competitor research."""

    def __init__(self, db: AsyncSession):
        self.db = db

    async def generate_keywords(
        self,
        content_id: UUID,
        prompt: Optional[str] = None,
        source_context: Optional[str] = None,
        platforms: Optional[List[str]] = None,
        regenerate: bool = False,
        number_of_keywords: Optional[int] = 25,
    ) -> Dict[str, Any]:
        """
        Generate SEO keywords for a content item.

        If content_id exists in the database, uses its text + prompt for keyword generation
        and saves keywords to the database. If content_id doesn't exist (e.g. new post
        being created), generates keywords from prompt text only and returns them without
        saving to the database.
        """
        # Clamp requested count to a sane range
        number_of_keywords = max(1, min(number_of_keywords or 25, 100))
        # Try to fetch content from database
        content = None
        job = None
        try:
            result = await self.db.execute(
                select(Content)
                .options(selectinload(Content.job))
                .where(Content.id == content_id)
            )
            content = result.scalar_one_or_none()
            if content:
                job = content.job
        except Exception:
            content = None
            job = None

        # Build the text to extract keywords from
        text_parts: List[str] = []
        if prompt:
            text_parts.append(f"User prompt: {prompt}")
        if source_context:
            text_parts.append(f"Source document: {source_context[:3000]}")
        # Add the generated post/blog text if content exists
        if content and content.long_text:
            text_parts.append(f"Generated content: {content.long_text[:4000]}")
        # Add platform-specific text if content exists
        if content and content.platform_contents:
            for pc in content.platform_contents:
                text_parts.append(f"{pc.get('platform', '')} post: {pc.get('text', '')}")
                if pc.get('hashtags'):
                    text_parts.append(f"Hashtags: {', '.join(pc['hashtags'])}")

        combined_text = "\n".join(text_parts)
        platforms = platforms or (job.platforms if job else []) or ["instagram", "facebook"]
        audience = (job.audience if job else None) or "general audience"

        # Generate keywords via AI
        ai_keywords = await self._generate_ai_keywords(
            combined_text=combined_text,
            audience=audience,
            platforms=platforms,
            number_of_keywords=number_of_keywords,
        )

        # Extract hashtags from platform contents if content exists
        hashtags: List[str] = []
        if content and content.platform_contents:
            seen_tags = set()
            for pc in content.platform_contents:
                for h in pc.get("hashtags", []):
                    clean = h.lstrip("#").strip()
                    if clean and clean.lower() not in seen_tags:
                        seen_tags.add(clean.lower())
                        hashtags.append(clean)

        # Combine AI keywords + hashtags, deduplicate (exact + fuzzy ~70%)
        all_keywords: List[str] = []
        seen_kw: List[str] = []

        def _is_similar(a: str, b: str, threshold: float = 0.70) -> bool:
            """Return True if two keyword strings are >= threshold similar."""
            if not a or not b:
                return False
            ratio = difflib.SequenceMatcher(None, a.lower(), b.lower()).ratio()
            return ratio >= threshold

        for kw in ai_keywords:
            clean = kw.strip().lower()
            if not clean:
                continue
            # Skip if exact duplicate or fuzzy-similar to an already-accepted keyword
            if any(_is_similar(clean, existing) for existing in seen_kw):
                continue
            seen_kw.append(clean)
            all_keywords.append(kw.strip())
        for tag in hashtags:
            clean = tag.lower()
            if not clean:
                continue
            if any(_is_similar(clean, existing) for existing in seen_kw):
                continue
            seen_kw.append(clean)
            all_keywords.append(tag)

        # Save keywords to database only if content exists
        saved_keywords: List[SEOKeyword] = []
        if content:
            try:
                # Clear existing AI-generated keywords first, then insert new ones in the same
                # transaction. This prevents permanent data loss if the insert fails after a
                # delete has already been committed.
                await self.db.execute(
                    delete(SEOKeyword).where(
                        SEOKeyword.content_id == content_id,
                        SEOKeyword.source == "ai_generated",
                    )
                )

                for kw in all_keywords[:number_of_keywords]:
                    kw_obj = SEOKeyword(
                        content_id=content_id,
                        company_id=content.company_id,
                        keyword=kw,
                        source="ai_generated",
                        platform="meta_ads",
                        search_volume=None,
                        difficulty=None,
                    )
                    self.db.add(kw_obj)
                    saved_keywords.append(kw_obj)

                await self.db.commit()
                for kw in saved_keywords:
                    await self.db.refresh(kw)
            except Exception:
                await self.db.rollback()
                # DB may not have the table yet — return keywords without saving
                saved_keywords = []

        return {
            "content_id": content_id,
            "keywords": [
                {
                    "id": str(k.id) if k.id else str(uuid4()),
                    "keyword": k.keyword,
                    "source": k.source,
                    "platform": k.platform,
                    "search_volume": k.search_volume,
                    "difficulty": k.difficulty,
                    "created_at": k.created_at if k.created_at else datetime.now(timezone.utc),
                    "content_id": content_id,
                    "company_id": content.company_id if content else content_id,
                    "updated_at": getattr(k, "updated_at", None) or datetime.now(timezone.utc),
                }
                for k in saved_keywords
            ]
            if saved_keywords
            else [
                {
                    "id": str(uuid4()),
                    "keyword": kw,
                    "source": "ai_generated",
                    "platform": "meta_ads",
                    "search_volume": None,
                    "difficulty": None,
                    "created_at": datetime.now(timezone.utc),
                    "content_id": content_id,
                    "company_id": content_id,
                    "updated_at": datetime.now(timezone.utc),
                }
                for kw in all_keywords[:number_of_keywords]
            ],
            "hashtags": hashtags,
        }

    async def _generate_ai_keywords(
        self,
        combined_text: str,
        audience: str,
        platforms: List[str],
        number_of_keywords: int = 25,
    ) -> List[str]:
        """Use the AI model to generate SEO keywords from the combined text."""
        try:
            from app.core.config import get_settings
            settings = get_settings()
            import httpx

            keyword_prompt = f"""You are an expert SEO and Meta Ads keyword strategist.

Given the following content (a social media post / blog article), generate a list of high-intent SEO keywords and Meta Ads targeting keywords that would help reach the target audience.

Target audience: {audience}
Target platforms: {', '.join(platforms)}

Content:
{combined_text[:5000]}

Instructions:
- Return ONLY a comma-separated list of keywords (no explanations, no numbering, no bullets).
- Each keyword should be 1-5 words, focused on the product/service being promoted.
- Include commercial-intent keywords (e.g., "CRM software", "customer relationship management", "lead management tool").
- Include long-tail keywords (e.g., "best CRM for small business", "affordable CRM software").
- Include brand-relevant and category keywords.
- Maximum {number_of_keywords} keywords.
- Output format: keyword1, keyword2, keyword3, ..."""

            if not settings.OPENROUTER_API_KEY:
                logger.warning("OPENROUTER_API_KEY not configured, returning fallback keywords")
                return self._fallback_keywords(combined_text, platforms, number_of_keywords)

            headers = {
                "Authorization": f"Bearer {settings.OPENROUTER_API_KEY}",
                "Content-Type": "application/json",
            }

            payload = {
                "model": settings.OPENROUTER_FREE_ROUTER or "openrouter/auto",
                "messages": [
                    {"role": "system", "content": "You are an expert SEO and Meta Ads keyword strategist."},
                    {"role": "user", "content": keyword_prompt},
                ],
                "temperature": 0.4,
                "max_tokens": 500,
            }

            async with httpx.AsyncClient(timeout=30.0) as client:
                resp = await client.post(
                    f"{settings.OPENROUTER_BASE_URL}/chat/completions",
                    headers=headers,
                    json=payload,
                )
                if resp.status_code != 200:
                    logger.warning(f"AI keyword generation failed: {resp.status_code} {resp.text[:200]}")
                    return self._fallback_keywords(combined_text, platforms, number_of_keywords)
                data = resp.json()
                content_text = data.get("choices", [{}])[0].get("message", {}).get("content", "")

            if not content_text or not content_text.strip():
                logger.warning("AI returned empty content, returning fallback keywords")
                return self._fallback_keywords(combined_text, platforms, number_of_keywords)

            # Parse comma-separated keywords
            keywords = [k.strip() for k in content_text.split(",") if k.strip()]
            return keywords[:number_of_keywords]

        except Exception as e:
            logger.warning(f"AI keyword generation error: {e}")
            return self._fallback_keywords(combined_text, platforms, number_of_keywords)

    def _fallback_keywords(self, combined_text: str, platforms: List[str], number_of_keywords: int = 25) -> List[str]:
        """Generate fallback keywords from text when AI fails."""
        keywords: List[str] = []
        text_lower = combined_text.lower()

        # Extract key nouns from the text
        words = [w.strip(".,!?") for w in combined_text.split() if len(w) > 3]
        seen = set()
        for w in words:
            clean = w.lower().strip(".,!?")
            if clean and clean not in seen:
                seen.add(clean)
                keywords.append(clean)

        # Add platform-specific keywords
        for p in platforms:
            keywords.append(f"{p} marketing")
            keywords.append(f"{p} advertising")

        # Add common marketing terms
        keywords.extend(["social media marketing", "digital marketing", "advertising", "target audience"])

        return keywords[:number_of_keywords]

    async def get_keywords_for_content(self, content_id: UUID) -> List[SEOKeyword]:
        """Get all SEO keywords for a content item."""
        result = await self.db.execute(
            select(SEOKeyword).where(SEOKeyword.content_id == content_id).order_by(SEOKeyword.created_at.desc())
        )
        return result.scalars().all()

    async def get_company_content_list(self, company_id: UUID, limit: int = 50) -> List[Content]:
        """Get published content items for the SEO page listing."""
        result = await self.db.execute(
            select(Content)
            .options(selectinload(Content.job))
            .where(Content.company_id == company_id)
            .order_by(Content.created_at.desc())
            .limit(limit)
        )
        return result.scalars().all()

    async def add_manual_keyword(
        self,
        content_id: UUID,
        keyword: str,
        source: str = "manual",
        platform: str = "meta_ads",
    ) -> SEOKeyword:
        """Manually add a keyword for a content item."""
        result = await self.db.execute(
            select(Content).where(Content.id == content_id)
        )
        content = result.scalar_one_or_none()
        if not content:
            raise ValueError(f"Content {content_id} not found")

        kw = SEOKeyword(
            content_id=content_id,
            company_id=content.company_id,
            keyword=keyword,
            source=source,
            platform=platform,
        )
        self.db.add(kw)
        await self.db.commit()
        await self.db.refresh(kw)
        return kw

    async def delete_keyword(self, keyword_id: UUID, company_id: UUID) -> bool:
        """Delete an SEO keyword (company-scoped)."""
        result = await self.db.execute(
            select(SEOKeyword).where(
                SEOKeyword.id == keyword_id,
                SEOKeyword.company_id == company_id,
            )
        )
        kw = result.scalar_one_or_none()
        if not kw:
            return False
        await self.db.delete(kw)
        await self.db.commit()
        return True