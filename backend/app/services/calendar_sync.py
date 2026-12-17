"""Calendar synchronization orchestration: Google + Indian (Gujarati/Hindi) panchang."""

import logging
from datetime import datetime, timezone, date, timedelta
from typing import Optional, Dict, Any, List
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert as pg_insert

from app.models.calendar import UserCalendarConnection, CalendarEvent
from app.models.user import User
from app.services.google_calendar import (
    refresh_access_token,
    decrypt_token,
    encrypt_token,
    fetch_google_calendars,
    fetch_google_events,
)
from app.services.panchang import compute_all_calendar_events

logger = logging.getLogger(__name__)


async def get_or_create_connection(
    db: AsyncSession,
    user_id: UUID,
    provider: str,
    calendar_id: str = "primary",
) -> UserCalendarConnection:
    """Fetch existing connection or create a new inactive one."""
    result = await db.execute(
        select(UserCalendarConnection).where(
            UserCalendarConnection.user_id == user_id,
            UserCalendarConnection.provider == provider,
        )
    )
    conn = result.scalar_one_or_none()
    if conn is None:
        conn = UserCalendarConnection(
            user_id=user_id,
            provider=provider,
            calendar_id=calendar_id,
            is_active=False,
        )
        db.add(conn)
        await db.flush()
    return conn


async def store_google_tokens(
    db: AsyncSession,
    user_id: UUID,
    tokens: Dict[str, Any],
    calendar_id: str = "primary",
) -> UserCalendarConnection:
    """Save encrypted Google OAuth tokens to the connection record."""
    conn = await get_or_create_connection(db, user_id, "google", calendar_id)
    conn.access_token_encrypted = encrypt_token(tokens.get("access_token"))
    conn.refresh_token_encrypted = encrypt_token(tokens.get("refresh_token"))
    expires_in = tokens.get("expires_in")
    if expires_in:
        conn.token_expires_at = datetime.now(timezone.utc) + timedelta(seconds=int(expires_in))
    conn.is_active = True
    conn.synced_at = datetime.now(timezone.utc)
    await db.flush()
    return conn


async def upsert_calendar_event(
    db: AsyncSession,
    user_id: UUID,
    event_data: Dict[str, Any],
) -> None:
    """Insert or update a calendar event by (source, source_event_id)."""
    source = event_data["source"]
    source_event_id = event_data.get("source_event_id")

    stmt = (
        pg_insert(CalendarEvent)
        .values(**event_data)
        .on_conflict_do_update(
            index_elements=[CalendarEvent.source, CalendarEvent.source_event_id],
            set_={
                "title": event_data["title"],
                "description": event_data.get("description"),
                "start_date": event_data["start_date"],
                "end_date": event_data.get("end_date"),
                "start_time": event_data.get("start_time"),
                "end_time": event_data.get("end_time"),
                "is_all_day": event_data.get("is_all_day", False),
                "tithi": event_data.get("tithi"),
                "festival_name": event_data.get("festival_name"),
                "event_type": event_data.get("event_type"),
                "location": event_data.get("location"),
                "metadata_": event_data.get("metadata_", {}),
                "updated_at": datetime.now(timezone.utc),
            },
        )
    )
    await db.execute(stmt)


async def sync_google_events_for_user(
    db: AsyncSession,
    user_id: UUID,
    connection: UserCalendarConnection,
    days_ahead: int = 365,
    days_back: int = 365,
) -> int:
    """Fetch Google Calendar events across all user calendars and upsert them into calendar_events."""
    access_token = decrypt_token(connection.access_token_encrypted)
    if not access_token:
        logger.warning("No access token for Google connection", extra={"user_id": str(user_id)})
        return 0

    async def _fetch_all_calendars_events(token: str) -> List[tuple[Dict[str, Any], Dict[str, Any]]]:
        calendars = await fetch_google_calendars(token)
        collected: List[tuple[Dict[str, Any], Dict[str, Any]]] = []
        for cal in calendars:
            cal_id = cal.get("id", "primary")
            try:
                items = await fetch_google_events(
                    access_token=token,
                    calendar_id=cal_id,
                    days_ahead=days_ahead,
                    days_back=days_back,
                )
                for item in items:
                    collected.append((cal, item))
            except ValueError as cal_err:
                if "invalid or expired" in str(cal_err).lower():
                    raise
                logger.warning(
                    "Skipping Google calendar due to fetch error",
                    extra={"calendar_id": cal_id, "error": str(cal_err)},
                )
        return collected

    try:
        raw_pairs = await _fetch_all_calendars_events(access_token)
    except ValueError:
        # Token may be expired; try refresh
        refresh_token = decrypt_token(connection.refresh_token_encrypted)
        if not refresh_token:
            raise
        try:
            new_tokens = await refresh_access_token(refresh_token)
        except Exception:
            logger.warning("Google token refresh failed", extra={"user_id": str(user_id)})
            return 0
        access_token = new_tokens.get("access_token")
        connection.access_token_encrypted = encrypt_token(access_token)
        raw_pairs = await _fetch_all_calendars_events(access_token)

    count = 0
    now = datetime.now(timezone.utc)
    sync_start = (now - timedelta(days=days_back)).date()
    sync_end = (now + timedelta(days=days_ahead)).date()

    for cal, ev in raw_pairs:
        if ev.get("status") == "cancelled":
            continue

        start = ev.get("start", {})
        end = ev.get("end", {})
        is_all_day = "date" in start

        start_date_str = start.get("date") or start.get("dateTime", "")[:10]
        if not start_date_str:
            continue
        end_date_str = end.get("date") or (end.get("dateTime", "")[:10] if end.get("dateTime") else None)

        try:
            parsed_start_date = date.fromisoformat(start_date_str)
            parsed_end_date = date.fromisoformat(end_date_str) if end_date_str else None
        except ValueError:
            continue

        cal_id = cal.get("id", "primary")
        raw_ev_id = ev.get("id")

        # Google Calendar API with singleEvents=true already returns expanded recurring events
        # for the requested time window. Just use the dates directly.
        source_event_id = raw_ev_id if (cal.get("primary") or cal_id == "primary") else f"{cal_id}:{raw_ev_id}"

        event_data = {
            "user_id": user_id,
            "connection_id": connection.id,
            "source": "google",
            "source_event_id": source_event_id,
            "title": ev.get("summary") or "(No title)",
            "description": ev.get("description"),
            "start_date": parsed_start_date,
            "end_date": parsed_end_date,
            "start_time": None if is_all_day else start.get("dateTime", "")[11:16],
            "end_time": None if is_all_day else (end.get("dateTime", "")[11:16] if end.get("dateTime") else None),
            "is_all_day": is_all_day,
            "tithi": None,
            "festival_name": None,
            "event_type": "birthday" if "birthday" in (cal.get("summary") or "").lower() else "meeting",
            "location": ev.get("location"),
            "metadata_": {
                "html_link": ev.get("htmlLink"),
                "creator": ev.get("creator", {}).get("email"),
                "status": ev.get("status"),
                "calendar_id": cal_id,
                "calendar_name": cal.get("summary"),
            },
        }
        await upsert_calendar_event(db, user_id, event_data)
        count += 1

    connection.synced_at = now
    await db.flush()
    logger.info("Synced Google events", extra={"user_id": str(user_id), "count": count})
    return count


async def sync_indian_events_for_user(
    db: AsyncSession,
    user_id: UUID,
    start_date: Optional[date] = None,
    months: int = 12,
    sources: Optional[List[str]] = None,
) -> int:
    """Generate ALL calendar events: Indian panchang + international holidays."""
    if start_date is None:
        start_date = date.today()

    events = compute_all_calendar_events(
        start_date=start_date,
        months=months,
        sources=sources,
    )

    count = 0
    for ev in events:
        event_data = {
            "user_id": user_id,
            "connection_id": None,
            "source": ev["source"],
            "source_event_id": ev["source_event_id"],
            "title": ev["title"],
            "description": ev.get("description"),
            "start_date": ev["start_date"],
            "end_date": ev.get("end_date"),
            "start_time": ev.get("start_time"),
            "end_time": ev.get("end_time"),
            "is_all_day": ev.get("is_all_day", True),
            "tithi": ev.get("tithi"),
            "festival_name": ev.get("festival_name"),
            "event_type": ev.get("event_type", "festival"),
            "location": ev.get("location"),
            "metadata_": ev.get("metadata_", {}),
        }
        await upsert_calendar_event(db, user_id, event_data)
        count += 1

    # Mark/create connection records so providers show as known
    all_sources = set(sources or ["gujarati", "hindi"])
    all_sources.add("international")
    for source in all_sources:
        await get_or_create_connection(db, user_id, source)

    await db.flush()
    logger.info(
        "Synced all calendar events",
        extra={"user_id": str(user_id), "count": count},
    )
    return count
