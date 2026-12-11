"""Pydantic schemas for calendar integration."""

from typing import Optional, List, Dict, Any
from datetime import datetime, date
from uuid import UUID
from enum import Enum
from pydantic import BaseModel, Field, field_validator


class CalendarSource(str, Enum):
    google = "google"
    gujarati = "gujarati"
    hindi = "hindi"
    international = "international"


class CalendarEventType(str, Enum):
    festival = "festival"
    birthday = "birthday"
    meeting = "meeting"
    reminder = "reminder"


# ------------------------------------------------------------
# Connection schemas
# ------------------------------------------------------------
class CalendarConnectionBase(BaseModel):
    provider: CalendarSource
    calendar_id: str = "primary"
    is_active: bool = True


class CalendarConnectionCreate(CalendarConnectionBase):
    pass


class CalendarConnectionResponse(BaseModel):
    id: UUID
    user_id: UUID
    provider: CalendarSource
    calendar_id: str
    is_active: bool
    token_expires_at: Optional[datetime]
    synced_at: Optional[datetime]
    created_at: datetime
    updated_at: datetime

    class Config:
        from_attributes = True


# ------------------------------------------------------------
# Event schemas
# ------------------------------------------------------------
class CalendarEventBase(BaseModel):
    source: CalendarSource
    source_event_id: Optional[str] = None
    title: str = Field(..., min_length=1, max_length=500)
    description: Optional[str] = None
    start_date: date
    end_date: Optional[date] = None
    start_time: Optional[str] = Field(None, max_length=16)
    end_time: Optional[str] = Field(None, max_length=16)
    is_all_day: bool = False
    tithi: Optional[str] = Field(None, max_length=100)
    festival_name: Optional[str] = Field(None, max_length=200)
    event_type: CalendarEventType
    location: Optional[str] = Field(None, max_length=500)
    metadata_: Dict[str, Any] = Field(default_factory=dict)


class CalendarEventCreate(CalendarEventBase):
    pass


class CalendarEventUpdate(BaseModel):
    title: Optional[str] = Field(None, min_length=1, max_length=500)
    description: Optional[str] = None
    start_date: Optional[date] = None
    end_date: Optional[date] = None
    start_time: Optional[str] = Field(None, max_length=16)
    end_time: Optional[str] = Field(None, max_length=16)
    is_all_day: Optional[bool] = None
    tithi: Optional[str] = Field(None, max_length=100)
    festival_name: Optional[str] = Field(None, max_length=200)
    event_type: Optional[CalendarEventType] = None
    location: Optional[str] = Field(None, max_length=500)
    metadata_: Optional[Dict[str, Any]] = None


class CalendarEventResponse(BaseModel):
    id: UUID
    user_id: UUID
    connection_id: Optional[UUID]
    source: CalendarSource
    source_event_id: Optional[str]
    title: str
    description: Optional[str]
    start_date: date
    end_date: Optional[date]
    start_time: Optional[str]
    end_time: Optional[str]
    is_all_day: bool
    tithi: Optional[str]
    festival_name: Optional[str]
    event_type: CalendarEventType
    location: Optional[str]
    metadata_: Dict[str, Any]
    created_at: datetime
    updated_at: datetime

    @field_validator("event_type", mode="before")
    @classmethod
    def _coerce_legacy_event_type(cls, value):
        """Map legacy/unknown stored types onto the API enum.

        Rows synced before the panchang producer was fixed carry
        event_type='tithi', which is not in CalendarEventType and previously
        made the whole events list fail validation (500). Coerce known
        aliases, and fall back to 'reminder' for anything unknown, so one
        bad row can never break the list endpoint again.
        """
        if isinstance(value, CalendarEventType):
            return value
        v = str(value)
        aliases = {"tithi": CalendarEventType.festival}
        if v in aliases:
            return aliases[v]
        if v in {e.value for e in CalendarEventType}:
            return v
        return CalendarEventType.reminder

    class Config:
        from_attributes = True


class CalendarEventListResponse(BaseModel):
    events: List[CalendarEventResponse]
    total: int
    page: int
    page_size: int


# ------------------------------------------------------------
# Google OAuth schemas
# ------------------------------------------------------------
class GoogleAuthUrlResponse(BaseModel):
    auth_url: str
    state: str


class GoogleCallbackRequest(BaseModel):
    code: str
    state: str


class CalendarSyncResponse(BaseModel):
    source: str
    synced_count: int
    message: str
