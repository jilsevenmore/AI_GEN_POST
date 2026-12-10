"""Google Calendar OAuth + API service using httpx (already a project dependency)."""

import os
import base64
import json
import logging
from datetime import datetime, timezone, timedelta
from typing import Optional, Dict, Any, List
from uuid import UUID

import httpx
from cryptography.fernet import Fernet
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC

from app.core.config import get_settings

settings = get_settings()
logger = logging.getLogger(__name__)

# ---- Encryption helpers (token at rest) ----

_SALT = b"ai-gen-post-calendar-v1"


def _get_fernet() -> Fernet:
    """Derive a Fernet key from the app SECRET_KEY."""
    kdf = PBKDF2HMAC(
        algorithm=hashes.SHA256(),
        length=32,
        salt=_SALT,
        iterations=100_000,
    )
    key = base64.urlsafe_b64encode(kdf.derive(settings.SECRET_KEY.encode()))
    return Fernet(key)


def encrypt_token(token: Optional[str]) -> Optional[str]:
    if token is None:
        return None
    return _get_fernet().encrypt(token.encode()).decode()


def decrypt_token(token: Optional[str]) -> Optional[str]:
    if token is None:
        return None
    return _get_fernet().decrypt(token.encode()).decode()


# ---- Google OAuth endpoints ----

GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"
GOOGLE_CALENDAR_API = "https://www.googleapis.com/calendar/v3"


def get_google_auth_url(user_id: str, redirect_uri: Optional[str] = None) -> str:
    """Build Google OAuth 2.0 authorization URL for Calendar access."""
    client_id = settings.GOOGLE_CLIENT_ID
    if not client_id:
        raise ValueError("GOOGLE_CLIENT_ID is not configured")

    redirect_uri = redirect_uri or settings.GOOGLE_CALENDAR_REDIRECT_URI
    scopes = "https://www.googleapis.com/auth/calendar.readonly"

    params = {
        "client_id": client_id,
        "redirect_uri": redirect_uri,
        "response_type": "code",
        "scope": scopes,
        "access_type": "offline",
        "include_granted_scopes": "true",
        "prompt": "consent",
        "state": user_id,
    }
    query = "&".join(f"{k}={v}" for k, v in params.items())
    return f"{GOOGLE_AUTH_URL}?{query}"


async def exchange_code_for_tokens(
    code: str, redirect_uri: Optional[str] = None
) -> Dict[str, Any]:
    """Exchange authorization code for access + refresh tokens."""
    client_id = settings.GOOGLE_CLIENT_ID
    client_secret = settings.GOOGLE_CLIENT_SECRET
    if not client_id or not client_secret:
        raise ValueError("Google OAuth credentials are not configured")

    redirect_uri = redirect_uri or settings.GOOGLE_CALENDAR_REDIRECT_URI

    data = {
        "code": code,
        "client_id": client_id,
        "client_secret": client_secret,
        "redirect_uri": redirect_uri,
        "grant_type": "authorization_code",
    }

    async with httpx.AsyncClient(timeout=30.0) as client:
        resp = await client.post(GOOGLE_TOKEN_URL, data=data)
        if resp.status_code != 200:
            logger.error(
                "Google token exchange failed",
                extra={"status": resp.status_code, "body": resp.text[:500]},
            )
            raise ValueError(f"Token exchange failed: {resp.text}")
        return resp.json()


async def refresh_access_token(refresh_token: str) -> Dict[str, Any]:
    """Refresh an expired Google access token."""
    client_id = settings.GOOGLE_CLIENT_ID
    client_secret = settings.GOOGLE_CLIENT_SECRET

    data = {
        "client_id": client_id,
        "client_secret": client_secret,
        "refresh_token": refresh_token,
        "grant_type": "refresh_token",
    }

    async with httpx.AsyncClient(timeout=30.0) as client:
        resp = await client.post(GOOGLE_TOKEN_URL, data=data)
        if resp.status_code != 200:
            raise ValueError(f"Token refresh failed: {resp.text}")
        return resp.json()


# ---- Google Calendar API ----

async def fetch_google_calendars(access_token: str) -> List[Dict[str, Any]]:
    """Fetch all calendars the user has access to in Google Calendar."""
    url = f"{GOOGLE_CALENDAR_API}/users/me/calendarList"
    headers = {"Authorization": f"Bearer {access_token}"}
    calendars: List[Dict[str, Any]] = []
    page_token: Optional[str] = None

    async with httpx.AsyncClient(timeout=30.0) as client:
        while True:
            params: Dict[str, str] = {"minAccessRole": "reader"}
            if page_token:
                params["pageToken"] = page_token
            resp = await client.get(url, params=params, headers=headers)
            if resp.status_code == 401:
                raise ValueError("Google access token is invalid or expired")
            if resp.status_code != 200:
                logger.warning(
                    "Failed to list Google calendars, falling back to primary",
                    extra={"status": resp.status_code, "body": resp.text[:300]},
                )
                return [{"id": "primary", "summary": "Primary", "primary": True}]
            data = resp.json()
            calendars.extend(data.get("items", []))
            page_token = data.get("nextPageToken")
            if not page_token:
                break

    # Filter out hidden/deleted calendars unless primary
    visible = [
        c for c in calendars
        if not c.get("deleted") and (c.get("primary") or c.get("selected", True))
    ]
    return visible or [{"id": "primary", "summary": "Primary", "primary": True}]


async def fetch_google_events(
    access_token: str,
    calendar_id: str = "primary",
    days_ahead: int = 365,
    days_back: int = 90,
) -> List[Dict[str, Any]]:
    """Fetch events from a Google Calendar (including past `days_back` and future `days_ahead`, with pagination)."""
    now = datetime.now(timezone.utc)
    time_min = (now - timedelta(days=days_back)).isoformat()
    time_max = (now + timedelta(days=days_ahead)).isoformat()

    from urllib.parse import quote
    encoded_cal_id = quote(calendar_id, safe="")
    url = f"{GOOGLE_CALENDAR_API}/calendars/{encoded_cal_id}/events"
    headers = {"Authorization": f"Bearer {access_token}"}

    all_items: List[Dict[str, Any]] = []
    page_token: Optional[str] = None

    async with httpx.AsyncClient(timeout=30.0) as client:
        while True:
            params: Dict[str, str] = {
                "timeMin": time_min,
                "timeMax": time_max,
                "singleEvents": "true",
                "orderBy": "startTime",
                "maxResults": "2500",
            }
            if page_token:
                params["pageToken"] = page_token

            resp = await client.get(url, params=params, headers=headers)
            if resp.status_code == 401:
                raise ValueError("Google access token is invalid or expired")
            if resp.status_code != 200:
                logger.error(
                    "Google Calendar API error",
                    extra={"status": resp.status_code, "calendar_id": calendar_id, "body": resp.text[:500]},
                )
                raise ValueError(f"Google Calendar API error: {resp.text}")

            data = resp.json()
            all_items.extend(data.get("items", []))
            page_token = data.get("nextPageToken")
            if not page_token:
                break

    return all_items
