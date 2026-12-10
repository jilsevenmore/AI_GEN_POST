"""Calendar integration models: Google Calendar + Gujarati/Hindi Panchang events."""

import uuid
from datetime import datetime, date, timezone
from typing import Optional
from sqlalchemy import (
    Boolean,
    DateTime,
    Date,
    String,
    Text,
    ForeignKey,
    Index,
)
from sqlalchemy.dialects.postgresql import UUID, JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship
from app.db.session import Base


class UserCalendarConnection(Base):
    """Stores OAuth connections per user per calendar provider (google/gujarati/hindi)."""

    __tablename__ = "user_calendar_connections"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    provider: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    # "google" | "gujarati" | "hindi"
    calendar_id: Mapped[str] = mapped_column(String(255), default="primary", nullable=False)
    access_token_encrypted: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    refresh_token_encrypted: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    token_expires_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    synced_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        onupdate=lambda: datetime.now(timezone.utc),
        nullable=False,
    )

    # Relationships
    user: Mapped["User"] = relationship(back_populates="calendar_connections")
    events: Mapped[list["CalendarEvent"]] = relationship(
        back_populates="connection", foreign_keys="CalendarEvent.connection_id"
    )

    def __repr__(self) -> str:
        return f"<UserCalendarConnection(id={self.id}, user_id={self.user_id}, provider={self.provider})>"


# Explicit indexes
Index("ix_user_calendar_connections_user_provider", UserCalendarConnection.user_id, UserCalendarConnection.provider)


class CalendarEvent(Base):
    """Unified event storage for Google + Gujarati + Hindi calendar sources."""

    __tablename__ = "calendar_events"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    connection_id: Mapped[Optional[uuid.UUID]] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("user_calendar_connections.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    source: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    # "google" | "gujarati" | "hindi"
    source_event_id: Mapped[Optional[str]] = mapped_column(String(255), nullable=True, index=True)
    title: Mapped[str] = mapped_column(String(500), nullable=False)
    description: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    start_date: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    end_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    start_time: Mapped[Optional[str]] = mapped_column(String(16), nullable=True)  # "HH:MM"
    end_time: Mapped[Optional[str]] = mapped_column(String(16), nullable=True)    # "HH:MM"
    is_all_day: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    tithi: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    # e.g. "Pratipada", "Purnima", "Amavasya"
    festival_name: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)
    event_type: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    # "festival" | "birthday" | "meeting" | "reminder"
    location: Mapped[Optional[str]] = mapped_column(String(500), nullable=True)
    metadata_: Mapped[dict] = mapped_column(JSONB, default=dict, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        onupdate=lambda: datetime.now(timezone.utc),
        nullable=False,
    )

    # Relationships
    user: Mapped["User"] = relationship(back_populates="calendar_events")
    connection: Mapped[Optional["UserCalendarConnection"]] = relationship(
        back_populates="events", foreign_keys=[connection_id]
    )

    def __repr__(self) -> str:
        return f"<CalendarEvent(id={self.id}, source={self.source}, title={self.title}, start_date={self.start_date})>"


# Explicit indexes
Index("ix_calendar_events_user_date", CalendarEvent.user_id, CalendarEvent.start_date)
Index("ix_calendar_events_source", CalendarEvent.source)
Index("ix_calendar_events_event_type", CalendarEvent.event_type)
