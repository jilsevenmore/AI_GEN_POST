"""Brand Kit service.

Handles brand kit CRUD (logo upload/removal, colors, tone, address, etc.).

Pillow-based image compositing (`composite_brand_elements`) is kept here for
backwards compatibility and explicit fallback (e.g. the /test-composite
endpoint). Brand Kit elements are no longer stamped onto generated images as
corner overlays in the image generation pipeline; instead they are integrated
naturally into the AI-generated image via prompt injection and logo image input
(see `app.services.ai.nodes.generate_image`).
"""
import logging
import io
from typing import Optional, Tuple
from uuid import UUID
from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.brand_kit import BrandKit
from app.models.company import Company

logger = logging.getLogger(__name__)


class BrandKitService:
    """Service for managing brand kits and compositing logos/addresses."""
    
    def __init__(self, db: AsyncSession):
        self.db = db
    
    async def get_or_create_brand_kit(self, company_id: UUID) -> BrandKit:
        """Get existing brand kit or create default."""
        result = await self.db.execute(
            select(BrandKit).where(BrandKit.company_id == company_id)
        )
        brand_kit = result.scalar_one_or_none()
        
        if not brand_kit:
            # Get company name for default
            company_result = await self.db.execute(
                select(Company).where(Company.id == company_id)
            )
            company = company_result.scalar_one()
            
            brand_kit = BrandKit(
                company_id=company_id,
                company_name=company.name,
            )
            self.db.add(brand_kit)
            await self.db.commit()
            await self.db.refresh(brand_kit)
        
        return brand_kit
    
    async def update_brand_kit(
        self, 
        company_id: UUID, 
        **kwargs
    ) -> BrandKit:
        """Update brand kit fields."""
        brand_kit = await self.get_or_create_brand_kit(company_id)
        
        for field, value in kwargs.items():
            if hasattr(brand_kit, field) and value is not None:
                setattr(brand_kit, field, value)
        
        brand_kit.updated_at = datetime.now(timezone.utc)
        await self.db.commit()
        await self.db.refresh(brand_kit)
        
        return brand_kit
    
    async def upload_logo(
        self, 
        company_id: UUID, 
        file_content: bytes,
        filename: str
    ) -> str:
        """
        Upload logo to Cloudinary and return URL.
        
        Note: Actual Cloudinary upload would happen here.
        For now, returns placeholder.
        """
        brand_kit = await self.get_or_create_brand_kit(company_id)
        
        # TODO: Implement actual Cloudinary upload
        # from cloudinary.uploader import upload
        # result = upload(file_content, folder=f"brand_kits/{company_id}/logos", public_id=f"logo_{uuid.uuid4().hex[:8]}")
        # logo_url = result["secure_url"]
        
        # Placeholder
        logo_url = f"https://res.cloudinary.com/demo/image/upload/v1/brand_kits/{company_id}/logos/{filename}"
        
        brand_kit.logo_url = logo_url
        brand_kit.updated_at = datetime.now(timezone.utc)
        await self.db.commit()
        await self.db.refresh(brand_kit)
        
        return logo_url
    
    async def remove_logo(self, company_id: UUID) -> BrandKit:
        """Remove logo from brand kit."""
        brand_kit = await self.get_or_create_brand_kit(company_id)
        brand_kit.logo_url = None
        brand_kit.updated_at = datetime.now(timezone.utc)
        await self.db.commit()
        await self.db.refresh(brand_kit)
        return brand_kit


# Pillow-based image compositing
def composite_brand_elements(
    image_bytes: bytes,
    brand_kit: BrandKit,
    aspect_ratio: str = "1:1",
    include_logo: bool = True,
    include_address: bool = True,
    include_company_name: bool = False,
) -> bytes:
    """
    Composite logo and address onto generated image using Pillow.

    Kept for backwards compatibility and explicit fallback (e.g. the
    /test-composite endpoint). The image generation pipeline no longer uses
    Pillow compositing; Brand Kit elements are integrated naturally into the
    AI-generated image via prompt injection and logo image input instead.

    Args:
        image_bytes: Raw bytes of the generated image
        brand_kit: BrandKit with logo_url, address, colors
        aspect_ratio: Image aspect ratio for positioning
        include_logo: Whether to composite logo onto image
        include_address: Whether to composite address onto image
        include_company_name: Whether to composite company name onto image

    Returns:
        Composited image bytes
    """
    try:
        from PIL import Image, ImageDraw, ImageFont, ImageOps
    except ImportError:
        logger.warning("Pillow not installed, skipping brand compositing")
        return image_bytes
    
    # Open base image - preserve transparency if PNG
    base_img = Image.open(io.BytesIO(image_bytes)).convert("RGBA")
    width, height = base_img.size
    
    # Create overlay for brand elements
    overlay = Image.new("RGBA", base_img.size, (0, 0, 0, 0))
    draw = ImageDraw.Draw(overlay)
    
    # Calculate positions based on aspect ratio
    positions = _calculate_positions(width, height, aspect_ratio)
    
    # 1. Add logo (top-right corner)
    if include_logo and brand_kit.logo_url:
        logo_img = _load_logo(brand_kit.logo_url, max_size=(max(64, width // 6), max(64, height // 6)))
        if logo_img:
            # Ensure logo has alpha channel for transparency
            if logo_img.mode != 'RGBA':
                logo_img = logo_img.convert('RGBA')
            margin = max(20, min(width, height) // 40)
            logo_pos = (max(margin, width - margin - logo_img.width), margin)
            # Paste logo with alpha channel as mask for transparency
            overlay.paste(logo_img, logo_pos, logo_img)
    
    # 2. Add address (bottom-left corner)
    if include_address and brand_kit.address:
        address_text = _format_address(brand_kit.address)
        font_size = max(12, min(width, height) // 50)
        font = _get_font(font_size)
        
        # Calculate text position
        bbox = draw.textbbox((0, 0), address_text, font=font)
        text_width = bbox[2] - bbox[0]
        text_height = bbox[3] - bbox[1]
        
        address_pos = positions["address"]
        # Adjust for text size
        x = address_pos[0]
        y = address_pos[1] - text_height - 10  # 10px padding from bottom
        
        # Add semi-transparent background for readability
        padding = 8
        bg_coords = [
            x - padding, y - padding,
            x + text_width + padding, y + text_height + padding
        ]
        draw.rounded_rectangle(bg_coords, radius=6, fill=(0, 0, 0, 160))
        
        # Draw text
        draw.text((x, y), address_text, font=font, fill=(255, 255, 255, 255))
    
    # 3. Add company name (optional, top-left corner)
    if include_company_name and brand_kit.company_name and width >= 300:
        font_size = max(14, min(width, height) // 45)
        font = _get_font(font_size, bold=True)
        name_pos = positions["company_name"]
        
        # Calculate text position
        bbox = draw.textbbox((0, 0), brand_kit.company_name, font=font)
        text_width = bbox[2] - bbox[0]
        text_height = bbox[3] - bbox[1]
        
        # Add semi-transparent background for readability
        padding = 8
        bg_coords = [
            name_pos[0] - padding, name_pos[1] - padding,
            name_pos[0] + text_width + padding, name_pos[1] + text_height + padding
        ]
        draw.rounded_rectangle(bg_coords, radius=6, fill=(0, 0, 0, 160))
        
        # Draw text
        draw.text((name_pos[0], name_pos[1]), brand_kit.company_name, font=font, fill=(255, 255, 255, 255))
    
    # Composite overlay onto base
    result = Image.alpha_composite(base_img, overlay)
    
    # Convert back to bytes - preserve original format if possible
    output = io.BytesIO()
    result.save(output, format="PNG")
    return output.getvalue()


def _calculate_positions(width: int, height: int, aspect_ratio: str) -> dict:
    """Calculate brand element positions based on image dimensions and aspect ratio."""
    margin = max(20, min(width, height) // 40)
    
    if aspect_ratio in ["9:16", "4:5"]:  # Portrait - more vertical space
        return {
            "logo": (width - margin - 100, margin),  # top-right
            "address": (margin, height - margin),  # bottom-left
            "company_name": (margin, margin),  # top-left
        }
    elif aspect_ratio == "1.91:1":  # Landscape
        return {
            "logo": (width - margin - 120, margin),
            "address": (margin, height - margin),
            "company_name": (margin, margin),
        }
    else:  # Square (1:1) - default
        return {
            "logo": (width - margin - 100, margin),
            "address": (margin, height - margin),
            "company_name": (margin, margin),
        }


def _remove_solid_background(img: "Image.Image", tolerance: int = 45) -> "Image.Image":
    """
    Convert opaque solid-background logos (e.g. JPEG or white-background PNG)
    into a transparent RGBA PNG by flood-filling from the image edges.
    Preserves interior light/white details and existing alpha transparency.
    """
    from collections import deque
    from PIL import Image

    rgba = img.convert("RGBA")
    w, h = rgba.size
    if w < 2 or h < 2:
        return rgba

    pixels = rgba.load()

    # If the image already has meaningful transparency, just trim empty borders
    has_transparency = False
    step_x = max(1, w // 40)
    step_y = max(1, h // 40)
    for y in range(0, h, step_y):
        for x in range(0, w, step_x):
            if pixels[x, y][3] < 245:
                has_transparency = True
                break
        if has_transparency:
            break

    if has_transparency:
        bbox = rgba.getbbox()
        return rgba.crop(bbox) if bbox else rgba

    # Sample the 4 corners to detect a uniform solid background color
    corners = [pixels[0, 0][:3], pixels[w - 1, 0][:3], pixels[0, h - 1][:3], pixels[w - 1, h - 1][:3]]
    bg_r = sum(c[0] for c in corners) // 4
    bg_g = sum(c[1] for c in corners) // 4
    bg_b = sum(c[2] for c in corners) // 4

    def color_dist(rgb: tuple) -> float:
        return ((rgb[0] - bg_r) ** 2 + (rgb[1] - bg_g) ** 2 + (rgb[2] - bg_b) ** 2) ** 0.5

    # Only strip if corners are reasonably consistent (solid background)
    if max(color_dist(c) for c in corners) > tolerance:
        return rgba

    # Flood-fill from all border pixels matching the background color
    visited = bytearray(w * h)
    queue: deque[tuple[int, int]] = deque()

    for x in range(w):
        for y in (0, h - 1):
            idx = y * w + x
            if not visited[idx] and color_dist(pixels[x, y][:3]) <= tolerance:
                visited[idx] = 1
                queue.append((x, y))
    for y in range(h):
        for x in (0, w - 1):
            idx = y * w + x
            if not visited[idx] and color_dist(pixels[x, y][:3]) <= tolerance:
                visited[idx] = 1
                queue.append((x, y))

    feather_limit = tolerance + 25
    while queue:
        cx, cy = queue.popleft()
        r, g, b, _ = pixels[cx, cy]
        pixels[cx, cy] = (r, g, b, 0)

        for nx, ny in ((cx - 1, cy), (cx + 1, cy), (cx, cy - 1), (cx, cy + 1)):
            if 0 <= nx < w and 0 <= ny < h:
                nidx = ny * w + nx
                if not visited[nidx]:
                    nr, ng, nb, na = pixels[nx, ny]
                    dist = color_dist((nr, ng, nb))
                    if dist <= tolerance:
                        visited[nidx] = 1
                        queue.append((nx, ny))
                    elif dist <= feather_limit:
                        # Soft anti-aliased edge feathering
                        visited[nidx] = 1
                        factor = (dist - tolerance) / (feather_limit - tolerance)
                        pixels[nx, ny] = (nr, ng, nb, int(na * factor))

    bbox = rgba.getbbox()
    return rgba.crop(bbox) if bbox else rgba


def _load_logo(logo_url: str, max_size: Tuple[int, int]) -> Optional["Image.Image"]:
    """Load logo from URL or local path and strip solid backgrounds to transparent PNG."""
    try:
        from pathlib import Path
        from PIL import Image
        import requests

        img: Optional[Image.Image] = None
        if logo_url.startswith("/api/v1/brand/logo/"):
            rel = logo_url.removeprefix("/api/v1/brand/logo/")
            local_path = Path(__file__).resolve().parents[2] / "uploads" / "logos" / rel
            if local_path.is_file():
                img = Image.open(local_path)
        elif logo_url.startswith("http"):
            response = requests.get(logo_url, timeout=5)
            if response.status_code == 200:
                img = Image.open(io.BytesIO(response.content))
        else:
            # Local file path
            img = Image.open(logo_url)

        if img is not None:
            img = _remove_solid_background(img)
            img.thumbnail(max_size, Image.Resampling.LANCZOS)
            return img
    except Exception as e:
        logger.warning(f"Failed to load logo: {e}")

    return None


def _format_address(address: str) -> str:
    """Format address for display (shorten if too long)."""
    if len(address) <= 60:
        return address
    # Try to keep city, state, zip
    parts = address.split(", ")
    if len(parts) >= 3:
        return ", ".join(parts[-3:])
    return address[:57] + "..."


def _get_font(size: int, bold: bool = False) -> "ImageFont.FreeTypeFont":
    """Get font for text rendering."""
    try:
        from PIL import ImageFont
        # Try to use a nice font, fall back to default
        font_paths = [
            "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
            "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
            "/System/Library/Fonts/Helvetica.ttc",
            "C:/Windows/Fonts/arial.ttf",
        ]
        
        for path in font_paths:
            try:
                if bold and "Bold" not in path:
                    bold_path = path.replace(".ttf", "-Bold.ttf").replace(".ttc", "-Bold.ttc")
                    return ImageFont.truetype(bold_path, size)
                return ImageFont.truetype(path, size)
            except:
                continue
    except:
        pass
    
    # Ultimate fallback
    from PIL import ImageFont
    return ImageFont.load_default()