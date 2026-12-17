import base64
import logging
import uuid
from pathlib import Path
from io import BytesIO
from collections import Counter
from fastapi import APIRouter, Depends, HTTPException, status, UploadFile, File
from fastapi.responses import FileResponse
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from uuid import UUID
from datetime import datetime, timezone
from typing import Optional
from PIL import Image
from app.db.session import get_db
from app.core.config import get_settings
from app.schemas.common import (
    BrandKitCreate, BrandKitUpdate, BrandKitResponse
)
from app.core.dependencies import get_current_company
from app.models.brand_kit import BrandKit
from app.services.brand_kit import composite_brand_elements, BrandKitService
from app.services.cloudinary_service import upload_image_to_cloudinary

logger = logging.getLogger(__name__)

router = APIRouter()
LOCAL_LOGO_DIR = Path(__file__).resolve().parents[4] / "uploads" / "logos"


def _extract_dominant_colors_from_bytes(image_bytes: bytes, num_colors: int = 2) -> list[str]:
    """Extract dominant hex colors from an image using PIL color quantization.

    Resizes for speed, quantizes to a small palette, and returns the most
    frequent brand-relevant colors as #RRGGBB strings.
    """
    try:
        img = Image.open(BytesIO(image_bytes)).convert("RGB")
        # Resize down for faster processing while preserving color distribution
        img = img.resize((150, 150))
        # Quantize to a small palette (max 16 colors) to cluster similar shades
        quantized = img.quantize(colors=16, method=Image.MEDIANCUT)
        palette = quantized.getpalette()
        if palette is None:
            return []
        # Get color counts from the quantized image
        color_counts = quantized.getcolors(maxcolors=256)
        if not color_counts:
            return []

        # Convert palette indices to RGB and sort by frequency
        ranked = []
        for count, palette_index in color_counts:
            r = palette[palette_index * 3]
            g = palette[palette_index * 3 + 1]
            b = palette[palette_index * 3 + 2]
            # Skip near-white and near-black as they are rarely useful brand colors
            if r > 245 and g > 245 and b > 245:
                continue
            if r < 15 and g < 15 and b < 15:
                continue
            hex_color = "#{:02x}{:02x}{:02x}".format(r, g, b)
            ranked.append((count, hex_color))

        # Deduplicate while preserving order
        seen = set()
        unique_colors = []
        for _, hex_color in ranked:
            if hex_color not in seen:
                seen.add(hex_color)
                unique_colors.append(hex_color)
            if len(unique_colors) >= num_colors:
                break

        return unique_colors
    except Exception:
        return []


@router.get("", response_model=BrandKitResponse)
async def get_brand_kit(
    current_company = Depends(get_current_company),
    db: AsyncSession = Depends(get_db),
):
    """Get the current company's brand kit."""
    result = await db.execute(
        select(BrandKit).where(BrandKit.company_id == current_company.id)
    )
    brand_kit = result.scalar_one_or_none()
    
    if not brand_kit:
        # Create default brand kit
        brand_kit = BrandKit(
            company_id=current_company.id,
            company_name=current_company.name,
        )
        db.add(brand_kit)
        await db.commit()
        await db.refresh(brand_kit)
    
    return BrandKitResponse.model_validate(brand_kit)


@router.put("", response_model=BrandKitResponse)
async def upsert_brand_kit(
    brand_data: BrandKitCreate,
    current_company = Depends(get_current_company),
    db: AsyncSession = Depends(get_db),
):
    """Create or update the company's brand kit."""
    result = await db.execute(
        select(BrandKit).where(BrandKit.company_id == current_company.id)
    )
    brand_kit = result.scalar_one_or_none()
    
    if brand_kit:
        # Update existing
        update_data = brand_data.model_dump(exclude_unset=True)
        for field, value in update_data.items():
            setattr(brand_kit, field, value)
        brand_kit.updated_at = datetime.now(timezone.utc)
    else:
        # Create new
        brand_kit = BrandKit(
            company_id=current_company.id,
            **brand_data.model_dump(),
        )
        db.add(brand_kit)
    
    await db.commit()
    await db.refresh(brand_kit)
    
    return BrandKitResponse.model_validate(brand_kit)


@router.patch("", response_model=BrandKitResponse)
async def update_brand_kit(
    brand_data: BrandKitUpdate,
    current_company = Depends(get_current_company),
    db: AsyncSession = Depends(get_db),
):
    """Partially update the brand kit."""
    result = await db.execute(
        select(BrandKit).where(BrandKit.company_id == current_company.id)
    )
    brand_kit = result.scalar_one_or_none()
    
    if not brand_kit:
        raise HTTPException(status_code=404, detail="Brand kit not found. Create one first.")
    
    update_data = brand_data.model_dump(exclude_unset=True)
    for field, value in update_data.items():
        setattr(brand_kit, field, value)
    
    brand_kit.updated_at = datetime.now(timezone.utc)
    await db.commit()
    await db.refresh(brand_kit)
    
    return BrandKitResponse.model_validate(brand_kit)


@router.post("/logo", response_model=BrandKitResponse)
async def upload_logo(
    file: UploadFile = File(...),
    current_company = Depends(get_current_company),
    db: AsyncSession = Depends(get_db),
):
    """Upload company logo (Cloudinary if configured, otherwise local storage)."""
    if not file.content_type or not file.content_type.startswith("image/"):
        raise HTTPException(status_code=400, detail="Please upload an image file.")

    content = await file.read()
    if len(content) > 5 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="Logo file size must be less than 5MB.")

    result = await db.execute(
        select(BrandKit).where(BrandKit.company_id == current_company.id)
    )
    brand_kit = result.scalar_one_or_none()

    if not brand_kit:
        raise HTTPException(status_code=404, detail="Brand kit not found. Create one first.")

    ext = Path(file.filename or "logo.png").suffix.lower() or ".png"
    if ext not in {".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg"}:
        ext = ".png"
    safe_filename = f"logo_{uuid.uuid4().hex[:8]}{ext}"

    settings = get_settings()
    base_url = settings.PUBLIC_BASE_URL.rstrip("/")
    logo_url: Optional[str] = None
    try:
        b64 = base64.b64encode(content).decode("ascii")
        data_url = f"data:{file.content_type};base64,{b64}"
        logo_url = await upload_image_to_cloudinary(
            data_url,
            folder=f"brand_kits/{current_company.id}/logos",
            public_id=safe_filename.rsplit(".", 1)[0],
        )
        logger.info(f"Logo uploaded to Cloudinary: {logo_url}")
    except Exception as e:
        logger.warning(f"Cloudinary upload failed, falling back to local storage: {e}")
        # Fallback to local file storage when Cloudinary is not configured or unreachable
        try:
            company_dir = LOCAL_LOGO_DIR / str(current_company.id)
            company_dir.mkdir(parents=True, exist_ok=True)
            dest = company_dir / safe_filename
            dest.write_bytes(content)
            logo_url = f"{base_url}/api/v1/brand/logo/{current_company.id}/{safe_filename}"
            logger.info(f"Logo saved locally: {logo_url}")
        except Exception as local_err:
            logger.error(f"Local logo storage also failed: {local_err}")
            raise HTTPException(
                status_code=500,
                detail="Failed to store logo. Cloudinary and local storage both unavailable.",
            )

    # Extract dominant brand colors from the uploaded logo and auto-populate
    # primary_color / secondary_color if not already set.
    extracted_colors = _extract_dominant_colors_from_bytes(content, num_colors=2)
    if extracted_colors:
        if not brand_kit.primary_color:
            brand_kit.primary_color = extracted_colors[0]
        if len(extracted_colors) > 1 and not brand_kit.secondary_color:
            brand_kit.secondary_color = extracted_colors[1]
        logger.info(
            "Auto-extracted brand colors from logo: primary=%s, secondary=%s",
            brand_kit.primary_color,
            brand_kit.secondary_color,
        )

    brand_kit.logo_url = logo_url
    brand_kit.updated_at = datetime.now(timezone.utc)
    await db.commit()
    await db.refresh(brand_kit)

    return BrandKitResponse.model_validate(brand_kit)


@router.get("/logo/{company_id}/{filename}")
async def get_local_logo(company_id: UUID, filename: str):
    """Serve a locally stored company logo."""
    safe_name = Path(filename).name
    file_path = LOCAL_LOGO_DIR / str(company_id) / safe_name
    if not file_path.is_file():
        raise HTTPException(status_code=404, detail="Logo not found")
    return FileResponse(file_path)


@router.delete("/logo", response_model=BrandKitResponse)
async def delete_logo(
    current_company = Depends(get_current_company),
    db: AsyncSession = Depends(get_db),
):
    """Remove company logo."""
    result = await db.execute(
        select(BrandKit).where(BrandKit.company_id == current_company.id)
    )
    brand_kit = result.scalar_one_or_none()
    
    if not brand_kit:
        raise HTTPException(status_code=404, detail="Brand kit not found")
    
    brand_kit.logo_url = None
    brand_kit.updated_at = datetime.now(timezone.utc)
    await db.commit()
    await db.refresh(brand_kit)
    
    return BrandKitResponse.model_validate(brand_kit)


@router.post("/test-composite", response_model=dict)
async def test_composite(
    image_url: str,
    aspect_ratio: str = "1:1",
    current_company = Depends(get_current_company),
    db: AsyncSession = Depends(get_db),
):
    """
    Test brand compositing on an image URL.
    
    Downloads the image, composites brand elements, returns base64 result.
    """
    import base64
    import httpx
    
    # Get brand kit
    brand_service = BrandKitService(db)
    brand_kit = await brand_service.get_or_create_brand_kit(current_company.id)
    
    # Download image
    async with httpx.AsyncClient() as client:
        response = await client.get(image_url, timeout=10.0)
        response.raise_for_status()
        image_bytes = response.content
    
    # Composite brand elements
    composited_bytes = composite_brand_elements(
        image_bytes=image_bytes,
        brand_kit=brand_kit,
        aspect_ratio=aspect_ratio,
    )
    
    # Return as base64
    b64 = base64.b64encode(composited_bytes).decode()
    return {
        "image_base64": f"data:image/png;base64,{b64}",
        "brand_elements_applied": {
            "logo": bool(brand_kit.logo_url),
            "address": bool(brand_kit.address),
            "company_name": bool(brand_kit.company_name),
        }
    }