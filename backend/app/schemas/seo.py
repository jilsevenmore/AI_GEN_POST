"""SEO keyword Pydantic schemas."""
from typing import Optional, List
from pydantic import BaseModel, Field
from datetime import datetime
from uuid import UUID

from app.schemas.common import IDMixin, TimestampMixin


class SEOKeywordBase(BaseModel):
    keyword: str = Field(..., min_length=1, max_length=200)
    source: Optional[str] = Field(default="ai_generated", max_length=50)
    platform: Optional[str] = Field(default="meta_ads", max_length=50)
    search_volume: Optional[int] = Field(default=None, ge=0)
    difficulty: Optional[int] = Field(default=None, ge=0, le=100)


class SEOKeywordCreate(SEOKeywordBase):
    content_id: UUID


class SEOKeywordUpdate(BaseModel):
    keyword: Optional[str] = Field(default=None, min_length=1, max_length=200)
    source: Optional[str] = Field(default=None, max_length=50)
    platform: Optional[str] = Field(default=None, max_length=50)
    search_volume: Optional[int] = Field(default=None, ge=0)
    difficulty: Optional[int] = Field(default=None, ge=0, le=100)


class SEOKeywordResponse(SEOKeywordBase, IDMixin, TimestampMixin):
    content_id: UUID
    company_id: UUID

    class Config:
        from_attributes = True


class SEOKeywordGenerateRequest(BaseModel):
    content_id: UUID
    prompt: Optional[str] = None
    source_context: Optional[str] = None
    platforms: List[str] = Field(default_factory=list)
    regenerate: bool = False


class SEOKeywordGenerateResponse(BaseModel):
    content_id: UUID
    keywords: List[SEOKeywordResponse]
    hashtags: List[str] = Field(default_factory=list)


class SEOContentListItem(BaseModel):
    """Lightweight content item for the SEO page listing."""
    id: UUID
    job_id: UUID
    title: str
    type: str  # blog, social_post
    platforms: List[str] = Field(default_factory=list)
    status: str
    created_at: datetime
    hashtags: List[str] = Field(default_factory=list)
    keyword_count: int = 0

    class Config:
        from_attributes = True
