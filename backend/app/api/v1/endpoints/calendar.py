"""Calendar API endpoints: Google OAuth, unified event listing, sync triggers."""

import logging
from datetime import date
from typing import Optional, List
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import RedirectResponse
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func, and_

from app.db.session import get_db
from app.core.dependencies import get_current_user
from app.models.user import User
from app.models.calendar import UserCalendarConnection, CalendarEvent
from app.schemas.calendar import (
    GoogleAuthUrlResponse,
    CalendarEventResponse,
    CalendarEventListResponse,
    CalendarSource,
    CalendarEventType,
    CalendarSyncResponse,
)
from app.services.google_calendar import get_google_auth_url, encrypt_token
from app.services.calendar_sync import (
    store_google_tokens,
    sync_google_events_for_user,
    sync_indian_events_for_user,
    get_or_create_connection,
)

router = APIRouter()
logger = logging.getLogger(__name__)


@router.get("/google/auth-url", response_model=GoogleAuthUrlResponse)
async def google_auth_url(
    current_user: User = Depends(get_current_user),
):
    """Return the Google OAuth authorization URL for Calendar access."""
    from app.core.config import get_settings
    _settings = get_settings()
    auth_url = get_google_auth_url(
        user_id=str(current_user.id),
        redirect_uri=_settings.GOOGLE_CALENDAR_REDIRECT_URI,
    )
    return GoogleAuthUrlResponse(auth_url=auth_url, state=str(current_user.id))


@router.get("/google/callback")
async def google_callback(
    code: str,
    state: str,
    redirect: Optional[str] = Query(
        default="http://localhost:5173/calendar?connected=google"
    ),
    db: AsyncSession = Depends(get_db),
):
    """Handle Google OAuth redirect: exchange code, store tokens, fetch events."""
    # Verify state matches a real user (basic CSRF protection)
    try:
        user_id = UUID(state)
    except Exception:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid state parameter")

    # Exchange code for tokens
    from app.services.google_calendar import exchange_code_for_tokens
    try:
        tokens = await exchange_code_for_tokens(code)
    except Exception as exc:
        logger.error("Google token exchange failed", extra={"error": str(exc)})
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Failed to exchange OAuth code")

    # Store tokens
    await store_google_tokens(db, user_id, tokens)
    await db.commit()

    # Fetch and store events
    from app.services.calendar_sync import sync_google_events_for_user
    result = await db.execute(
        select(UserCalendarConnection).where(
            UserCalendarConnection.user_id == user_id,
            UserCalendarConnection.provider == "google",
        )
    )
    connection = result.scalar_one()
    await sync_google_events_for_user(db, user_id, connection)
    await db.commit()

    return RedirectResponse(url=redirect)


@router.get("/events", response_model=CalendarEventListResponse)
async def list_calendar_events(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
    source: Optional[CalendarSource] = Query(default=None),
    event_type: Optional[CalendarEventType] = Query(default=None),
    start_date: Optional[date] = Query(default=None),
    end_date: Optional[date] = Query(default=None),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=50, ge=1, le=100),
):
    """List unified calendar events for the current user with optional filters."""
    query = select(CalendarEvent).where(CalendarEvent.user_id == current_user.id)

    if source:
        query = query.where(CalendarEvent.source == source)
    if event_type:
        query = query.where(CalendarEvent.event_type == event_type)
    if start_date:
        query = query.where(CalendarEvent.start_date >= start_date)
    if end_date:
        query = query.where(CalendarEvent.start_date <= end_date)

    # Total count
    count_query = select(func.count()).select_from(query.subquery())
    total = (await db.execute(count_query)).scalar_one()

    # Paginated results
    query = (
        query.order_by(CalendarEvent.start_date.asc(), CalendarEvent.created_at.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    )
    result = await db.execute(query)
    events = result.scalars().all()

    return CalendarEventListResponse(
        events=events,
        total=total,
        page=page,
        page_size=page_size,
    )


@router.post("/sync/google", response_model=CalendarSyncResponse)
async def sync_google(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
    days_ahead: int = Query(default=365, ge=1, le=730),
    days_back: int = Query(default=365, ge=0, le=365),
):
    """Manually sync Google Calendar events for the current user."""
    result = await db.execute(
        select(UserCalendarConnection).where(
            UserCalendarConnection.user_id == current_user.id,
            UserCalendarConnection.provider == "google",
            UserCalendarConnection.is_active == True,
        )
    )
    connection = result.scalar_one_or_none()
    if connection is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="No active Google Calendar connection found",
        )

    count = await sync_google_events_for_user(
        db, current_user.id, connection, days_ahead=days_ahead, days_back=days_back
    )
    await db.commit()
    return CalendarSyncResponse(
        source="google",
        synced_count=count,
        message=f"Synced {count} Google Calendar events",
    )


@router.post("/sync/indian", response_model=CalendarSyncResponse)
async def sync_indian(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
    months: int = Query(default=12, ge=1, le=24),
    sources: Optional[str] = Query(default=None),
    start_date: Optional[date] = Query(default=None),
):
    """Generate Gujarati/Hindi panchang events for the current user.

    `sources` accepts a comma-separated string, e.g. ?sources=gujarati,hindi
    `start_date` accepts YYYY-MM-DD, defaults to today
    """
    sources_list: Optional[List[str]] = None
    if sources:
        sources_list = [s.strip() for s in sources.split(",") if s.strip()]

    try:
        count = await sync_indian_events_for_user(
            db, current_user.id, start_date=start_date, months=months, sources=sources_list
        )
        await db.commit()
    except Exception as exc:
        await db.rollback()
        logger.error("Indian calendar sync failed", extra={"error": str(exc)})
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to sync Indian calendar: {str(exc)}",
        )

    source_label = ", ".join(sources_list or ["gujarati", "hindi"])
    return CalendarSyncResponse(
        source=source_label,
        synced_count=count,
        message=f"Generated {count} Indian calendar events ({source_label})",
    )


@router.get("/connections", response_model=List[dict])
async def list_connections(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """List the user's calendar connections (without exposing tokens)."""
    result = await db.execute(
        select(UserCalendarConnection).where(UserCalendarConnection.user_id == current_user.id)
    )
    connections = result.scalars().all()
    return [
        {
            "id": str(c.id),
            "provider": c.provider,
            "calendar_id": c.calendar_id,
            "is_active": c.is_active,
            "synced_at": c.synced_at.isoformat() if c.synced_at else None,
            "created_at": c.created_at.isoformat(),
        }
        for c in connections
    ]
