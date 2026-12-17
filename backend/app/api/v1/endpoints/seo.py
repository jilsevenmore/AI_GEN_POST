"""SEO keyword endpoints."""
from fastapi import APIRouter, Depends, HTTPException, status, Query
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func
from sqlalchemy.orm import selectinload
from typing import List, Optional
from uuid import UUID, uuid4
from datetime import datetime, timezone

from app.db.session import get_db
from app.core.dependencies import get_current_company
from app.models.seo_keyword import SEOKeyword
from app.models.content import Content
from app.models.job import Job
from app.schemas.seo import (
    SEOKeywordBase,
    SEOKeywordCreate,
    SEOKeywordUpdate,
    SEOKeywordResponse,
    SEOKeywordGenerateRequest,
    SEOKeywordGenerateResponse,
    SEOContentListItem,
    SEOMetaGenerateRequest,
    SEOMetaGenerateResponse,
)
from app.services.seo_service import SEOService


def _validate_seo_keyword(kw: SEOKeyword) -> SEOKeywordResponse:
    """Validate an SEOKeyword ORM row into a response schema.

    The SEOKeyword ORM model may lack an ``updated_at`` column on older
    databases (missing migration). ``model_validate`` would then crash on
    ``from_attributes`` access, so we fall back to a manual construction.
    """
    try:
        return SEOKeywordResponse.model_validate(kw)
    except AttributeError:
        return SEOKeywordResponse(
            id=kw.id,
            keyword=kw.keyword,
            source=kw.source,
            platform=kw.platform,
            search_volume=kw.search_volume,
            difficulty=kw.difficulty,
            content_id=kw.content_id,
            company_id=kw.company_id,
            created_at=kw.created_at,
            updated_at=None,
        )


router = APIRouter()


@router.get("", response_model=List[SEOContentListItem])
async def list_seo_content(
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    current_company = Depends(get_current_company),
    db: AsyncSession = Depends(get_db),
):
    """List published content items for the SEO page (posts/blogs with keywords)."""
    try:
        service = SEOService(db)
        contents = await service.get_company_content_list(current_company.id, limit=page_size * page)
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to load content: {str(e)}")

    items: List[SEOContentListItem] = []
    for c in contents:
        job = c.job
        # Count keywords (defensive: seo_keywords table may not exist yet without migration)
        kw_count = 0
        try:
            kw_result = await db.execute(
                select(func.count()).select_from(SEOKeyword).where(SEOKeyword.content_id == c.id)
            )
            kw_count = kw_result.scalar() or 0
        except Exception:
            kw_count = 0

        # Safely extract platform contents (JSON list of dicts)
        platform_contents = c.platform_contents or []
        hashtags: List[str] = []
        if isinstance(platform_contents, list):
            for pc in platform_contents:
                if isinstance(pc, dict):
                    pc_hashtags = pc.get("hashtags", [])
                    if isinstance(pc_hashtags, list):
                        hashtags.extend([str(h) for h in pc_hashtags])

        items.append(
            SEOContentListItem(
                id=c.id,
                job_id=c.job_id,
                title=c.title,
                type=c.type,
                platforms=job.platforms if job else [],
                status="published",
                created_at=c.created_at,
                hashtags=hashtags,
                keyword_count=kw_count,
            )
        )

    return items


@router.post("/generate", response_model=SEOKeywordGenerateResponse)
async def generate_seo_keywords(
    request: SEOKeywordGenerateRequest,
    current_company = Depends(get_current_company),
    db: AsyncSession = Depends(get_db),
):
    """Generate SEO keywords for a content item using AI + competitor research."""
    service = SEOService(db)
    try:
        result = await service.generate_keywords(
            content_id=request.content_id,
            prompt=request.prompt,
            source_context=request.source_context,
            platforms=request.platforms,
            regenerate=request.regenerate,
            number_of_keywords=request.number_of_keywords,
        )
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to generate keywords: {str(e)}")
    return SEOKeywordGenerateResponse(**result)


@router.post("/generate-text", response_model=SEOKeywordGenerateResponse)
async def generate_seo_keywords_from_text(
    request: SEOKeywordGenerateRequest,
    current_company = Depends(get_current_company),
):
    """Generate SEO keywords from text input without requiring a content_id.
    Used by the job creation form before a job/content exists."""
    service = SEOService(None)  # No DB needed for text-only generation
    try:
        ai_keywords = await service._generate_ai_keywords(
            combined_text=request.prompt or "",
            audience="general audience",
            platforms=request.platforms or ["instagram", "facebook"],
            number_of_keywords=request.number_of_keywords or 25,
        )
        hashtags = []
        all_keywords = []
        seen_kw = set()
        for kw in ai_keywords:
            clean = kw.strip().lower()
            if clean and clean not in seen_kw:
                seen_kw.add(clean)
                all_keywords.append(kw.strip())
        for tag in hashtags:
            if tag.lower() not in seen_kw:
                seen_kw.add(tag.lower())
                all_keywords.append(tag)

        keyword_responses = [
            SEOKeywordResponse(
                id=str(uuid4()),
                keyword=kw,
                source="ai_generated",
                platform="meta_ads",
                search_volume=None,
                difficulty=None,
                content_id=uuid4(),
                company_id=current_company.id,
                created_at=datetime.now(timezone.utc),
                updated_at=datetime.now(timezone.utc),
            )
            for kw in all_keywords[:request.number_of_keywords or 25]
        ]

        return SEOKeywordGenerateResponse(
            content_id=uuid4(),
            keywords=keyword_responses,
            hashtags=hashtags,
        )
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to generate keywords: {str(e)}")


@router.post("/generate-meta", response_model=SEOMetaGenerateResponse)
async def generate_seo_meta_elements(
    request: SEOMetaGenerateRequest,
    current_company = Depends(get_current_company),
    db: AsyncSession = Depends(get_db),
):
    """Generate SEO meta title and description variations from keywords.

    Mirrors seomachine's Meta Creator agent: produces multiple meta title
    (50-60 chars) and meta description (150-160 chars) variations, each
    incorporating the target keywords naturally.
    """
    service = SEOService(db)
    try:
        result = await service.generate_meta_elements(
            keywords=request.keywords,
            topic=request.topic,
            brand_name=request.brand_name,
            number_of_variations=request.number_of_variations or 5,
        )
    except Exception as e:
        raise HTTPException(
            status_code=500, detail=f"Failed to generate meta elements: {str(e)}"
        )
    return SEOMetaGenerateResponse(**result)


@router.get("/{content_id}/keywords", response_model=List[SEOKeywordResponse])
async def get_content_keywords(
    content_id: UUID,
    current_company = Depends(get_current_company),
    db: AsyncSession = Depends(get_db),
):
    """Get all SEO keywords for a specific content item."""
    # Verify content belongs to company
    result = await db.execute(
        select(Content).where(Content.id == content_id, Content.company_id == current_company.id)
    )
    content = result.scalar_one_or_none()
    if not content:
        raise HTTPException(status_code=404, detail="Content not found")

    service = SEOService(db)
    try:
        keywords = await service.get_keywords_for_content(content_id)
    except Exception:
        # seo_keywords table may not exist yet (no Alembic migration) — return empty list
        keywords = []
    # model_validate is wrapped because SEOKeyword ORM rows may lack an
    # updated_at column on older databases (missing migration).
    return [_validate_seo_keyword(k) for k in keywords]


@router.post("/keywords", response_model=SEOKeywordResponse, status_code=status.HTTP_201_CREATED)
async def add_seo_keyword(
    data: SEOKeywordCreate,
    current_company = Depends(get_current_company),
    db: AsyncSession = Depends(get_db),
):
    """Manually add an SEO keyword for a content item."""
    # Verify content belongs to company
    result = await db.execute(
        select(Content).where(Content.id == data.content_id, Content.company_id == current_company.id)
    )
    content = result.scalar_one_or_none()
    if not content:
        raise HTTPException(status_code=404, detail="Content not found")

    service = SEOService(db)
    try:
        kw = await service.add_manual_keyword(
            content_id=data.content_id,
            keyword=data.keyword,
            source=data.source or "manual",
            platform=data.platform or "meta_ads",
        )
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to add keyword: {str(e)}")
    return _validate_seo_keyword(kw)


@router.patch("/keywords/{keyword_id}", response_model=SEOKeywordResponse)
async def update_seo_keyword(
    keyword_id: UUID,
    data: SEOKeywordUpdate,
    current_company = Depends(get_current_company),
    db: AsyncSession = Depends(get_db),
):
    """Update an SEO keyword."""
    result = await db.execute(
        select(SEOKeyword).where(
            SEOKeyword.id == keyword_id,
            SEOKeyword.company_id == current_company.id,
        )
    )
    kw = result.scalar_one_or_none()
    if not kw:
        raise HTTPException(status_code=404, detail="Keyword not found")

    update_data = data.model_dump(exclude_unset=True)
    for field, value in update_data.items():
        setattr(kw, field, value)

    await db.commit()
    await db.refresh(kw)
    return _validate_seo_keyword(kw)


@router.delete("/keywords/{keyword_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_seo_keyword(
    keyword_id: UUID,
    current_company = Depends(get_current_company),
    db: AsyncSession = Depends(get_db),
):
    """Delete an SEO keyword."""
    service = SEOService(db)
    deleted = await service.delete_keyword(keyword_id, current_company.id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Keyword not found")
    return None
