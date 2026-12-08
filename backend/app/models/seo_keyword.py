import uuid
from datetime import datetime, timezone
from typing import List
from sqlalchemy import DateTime, String, ForeignKey, Text, Integer, Index, ARRAY
from sqlalchemy.dialects.postgresql import UUID, JSON
from sqlalchemy.orm import Mapped, mapped_column, relationship
from app.db.session import Base


class SEOKeyword(Base):
    """SEO keywords extracted/generated for a published post or blog content."""
    __tablename__ = "seo_keywords"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    content_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("contents.id", ondelete="CASCADE"), nullable=False, index=True
    )
    company_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True
    )
    keyword: Mapped[str] = mapped_column(String(200), nullable=False)
    source: Mapped[str] = mapped_column(String(50), default="ai_generated", nullable=False)  # ai_generated, web_search, competitor
    platform: Mapped[str] = mapped_column(String(50), nullable=False)  # instagram, facebook, linkedin, meta_ads
    search_volume: Mapped[int | None] = mapped_column(Integer, nullable=True)
    difficulty: Mapped[int | None] = mapped_column(Integer, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False
    )

    # Relationships
    company: Mapped["Company"] = relationship(back_populates="seo_keywords")


Index("ix_seo_keywords_content_id", SEOKeyword.content_id)
Index("ix_seo_keywords_company_id", SEOKeyword.company_id)
