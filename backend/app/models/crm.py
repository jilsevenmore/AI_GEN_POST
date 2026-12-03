import uuid
from datetime import datetime, timezone
from typing import Any, Optional
from sqlalchemy import Boolean, DateTime, ForeignKey, Index, JSON, String, Text, UniqueConstraint
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship
from app.db.session import Base


class CrmConnection(Base):
    """Per-tenant CRM connection (e.g., Google Forms / Google Sheets webhook source)."""

    __tablename__ = "crm_connections"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    company_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True
    )
    name: Mapped[str] = mapped_column(String(255), nullable=False, default="Google Form Leads")
    provider: Mapped[str] = mapped_column(String(50), nullable=False, default="google_sheets")
    status: Mapped[str] = mapped_column(String(30), nullable=False, default="pending_setup")

    # Optional Google OAuth tokens (encrypted at rest via Fernet)
    access_token_encrypted: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    refresh_token_encrypted: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    token_expires_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)

    # Selected Google Spreadsheet & Sheet/Tab metadata
    spreadsheet_id: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    spreadsheet_name: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    sheet_name: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)

    # Public webhook endpoint identifier & HMAC-SHA256 signing secret
    webhook_token: Mapped[str] = mapped_column(String(64), unique=True, nullable=False, index=True)
    webhook_secret_encrypted: Mapped[str] = mapped_column(Text, nullable=False)

    # Discovered sheet headers and user-selected columns to retain/display
    available_columns: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    selected_columns: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list, nullable=False)

    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    last_synced_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    last_error: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        onupdate=lambda: datetime.now(timezone.utc),
        nullable=False,
    )

    company: Mapped["Company"] = relationship(back_populates="crm_connections")
    leads: Mapped[list["CrmLead"]] = relationship(
        back_populates="connection", cascade="all, delete-orphan"
    )


class CrmLead(Base):
    """Lead ingested from a tenant's connected Google Sheet / Form."""

    __tablename__ = "crm_leads"
    __table_args__ = (
        UniqueConstraint("connection_id", "external_row_id", name="uq_crm_leads_connection_external_row"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    company_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True
    )
    connection_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("crm_connections.id", ondelete="CASCADE"), nullable=False, index=True
    )
    external_row_id: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    status: Mapped[str] = mapped_column(String(30), nullable=False, default="new", index=True)

    # Normalized quick-access fields extracted from mapped columns
    display_name: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    email: Mapped[Optional[str]] = mapped_column(String(255), nullable=True, index=True)
    phone: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)

    # Filtered payload containing only the user's selected_columns
    data: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    submitted_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        onupdate=lambda: datetime.now(timezone.utc),
        nullable=False,
    )

    company: Mapped["Company"] = relationship(back_populates="crm_leads")
    connection: Mapped["CrmConnection"] = relationship(back_populates="leads")


Index("ix_crm_leads_company_created", CrmLead.company_id, CrmLead.created_at)
