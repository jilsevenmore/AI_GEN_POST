import base64
import hashlib
import hmac
import json
import logging
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import urlencode
from uuid import UUID

import httpx
from cryptography.fernet import Fernet
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.models.crm import CrmConnection, CrmLead

logger = logging.getLogger(__name__)
settings = get_settings()

_fernet_instance: Optional[Fernet] = None

GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"
GOOGLE_DRIVE_FILES_URL = "https://www.googleapis.com/drive/v3/files"
GOOGLE_SHEETS_API_BASE = "https://sheets.googleapis.com/v4/spreadsheets"
GOOGLE_SCOPES = " ".join([
    "https://www.googleapis.com/auth/drive.readonly",
    "https://www.googleapis.com/auth/spreadsheets.readonly",
])


def _get_fernet() -> Fernet:
    global _fernet_instance
    if _fernet_instance is None:
        kdf = PBKDF2HMAC(
            algorithm=hashes.SHA256(),
            length=32,
            salt=b"crm_integration_salt",
            iterations=100000,
        )
        key = base64.urlsafe_b64encode(kdf.derive(settings.SECRET_KEY.encode()))
        _fernet_instance = Fernet(key)
    return _fernet_instance


def encrypt_secret(plaintext: str) -> str:
    return _get_fernet().encrypt(plaintext.encode()).decode()


def decrypt_secret(ciphertext: str) -> str:
    return _get_fernet().decrypt(ciphertext.encode()).decode()


def generate_webhook_credentials() -> Tuple[str, str]:
    """Return (webhook_token, raw_webhook_secret)."""
    return secrets.token_urlsafe(24), secrets.token_hex(32)


def compute_hmac_signature(secret: str, raw_body: bytes) -> str:
    return hmac.new(secret.encode("utf-8"), raw_body, hashlib.sha256).hexdigest()


def verify_webhook_signature(secret: str, raw_body: bytes, signature_header: Optional[str]) -> bool:
    if not signature_header:
        return False
    provided = signature_header.strip()
    if provided.startswith("sha256="):
        provided = provided[7:]
    expected = compute_hmac_signature(secret, raw_body)
    return hmac.compare_digest(expected, provided)


def build_webhook_url(webhook_token: str) -> str:
    base = settings.CRM_PUBLIC_BASE_URL.rstrip("/")
    prefix = settings.API_V1_PREFIX.rstrip("/")
    return f"{base}{prefix}/crm/webhooks/{webhook_token}"


def build_apps_script_snippet(webhook_url: str, webhook_secret: str, sheet_name: Optional[str] = None) -> str:
    target_sheet = sheet_name or "Form Responses 1"
    return f"""// Paste into Google Sheets -> Extensions -> Apps Script
// Then add a trigger: Triggers -> Add Trigger -> onFormSubmit -> From spreadsheet -> On form submit
const WEBHOOK_URL = "{webhook_url}";
const WEBHOOK_SECRET = "{webhook_secret}";
const TARGET_SHEET = "{target_sheet}";

function onFormSubmit(e) {{
  const sheet = e && e.range ? e.range.getSheet() : SpreadsheetApp.getActiveSpreadsheet().getSheetByName(TARGET_SHEET);
  if (!sheet) return;
  const row = e && e.range ? e.range.getRow() : sheet.getLastRow();
  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  const valuesRow = sheet.getRange(row, 1, 1, sheet.getLastColumn()).getValues()[0];

  const values = {{}};
  headers.forEach((h, i) => {{
    if (h) values[String(h).trim()] = valuesRow[i] !== undefined ? String(valuesRow[i]) : "";
  }});

  const payload = JSON.stringify({{
    row_id: SpreadsheetApp.getActiveSpreadsheet().getId() + ":" + sheet.getName() + ":" + row,
    row_number: row,
    sheet_name: sheet.getName(),
    values: values
  }});

  const sigBytes = Utilities.computeHmacSha256Signature(payload, WEBHOOK_SECRET);
  const signature = sigBytes.map(b => ("0" + (b & 0xFF).toString(16)).slice(-2)).join("");

  UrlFetchApp.fetch(WEBHOOK_URL, {{
    method: "post",
    contentType: "application/json",
    headers: {{ "X-CRM-Signature": "sha256=" + signature }},
    payload: payload,
    muteHttpExceptions: true
  }});
}}

function testWebhook() {{
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(TARGET_SHEET) || SpreadsheetApp.getActiveSpreadsheet().getActiveSheet();
  const lastRow = Math.max(2, sheet.getLastRow());
  onFormSubmit({{ range: sheet.getRange(lastRow, 1) }});
}}"""


def infer_column_role(header: str) -> Optional[str]:
    h = header.strip().lower()
    if any(k in h for k in ("email", "e-mail")):
        return "email"
    if any(k in h for k in ("phone", "mobile", "tel", "whatsapp")):
        return "phone"
    if h in ("name", "full name", "first name", "contact name", "lead name") or "full name" in h:
        return "name"
    if h in ("timestamp", "submitted at", "created at", "date"):
        return "submitted_at"
    return None


def suggest_selected_columns(headers: List[str]) -> List[Dict[str, Any]]:
    result: List[Dict[str, Any]] = []
    for idx, header in enumerate(headers[:50]):
        clean = str(header).strip()
        if not clean:
            continue
        result.append({
            "key": clean,
            "label": clean,
            "role": infer_column_role(clean),
            "order": len(result),
        })
    return result


def filter_and_extract_lead_fields(
    raw_values: Dict[str, Any],
    selected_columns: List[Dict[str, Any]],
) -> Tuple[Dict[str, Any], Optional[str], Optional[str], Optional[str], Optional[datetime]]:
    """Filter incoming row to selected_columns and extract normalized CRM fields."""
    normalized_raw = {str(k).strip(): v for k, v in raw_values.items() if str(k).strip()}

    filtered: Dict[str, Any] = {}
    display_name: Optional[str] = None
    email: Optional[str] = None
    phone: Optional[str] = None
    submitted_at: Optional[datetime] = None

    if selected_columns:
        ordered = sorted(selected_columns, key=lambda c: c.get("order", 0))
        for col in ordered[:50]:
            key = str(col.get("key", "")).strip()
            if not key:
                continue
            val = normalized_raw.get(key)
            if val is not None:
                filtered[key] = val
            else:
                filtered[key] = ""

            role = col.get("role") or infer_column_role(key)
            str_val = str(val).strip() if val is not None else ""
            if not str_val:
                continue
            if role == "name" and not display_name:
                display_name = str_val[:255]
            elif role == "email" and not email:
                email = str_val[:255]
            elif role == "phone" and not phone:
                phone = str_val[:64]
            elif role == "submitted_at" and not submitted_at:
                submitted_at = _parse_datetime_safe(str_val)
    else:
        for k, v in list(normalized_raw.items())[:50]:
            filtered[k] = v
            role = infer_column_role(k)
            str_val = str(v).strip() if v is not None else ""
            if not str_val:
                continue
            if role == "name" and not display_name:
                display_name = str_val[:255]
            elif role == "email" and not email:
                email = str_val[:255]
            elif role == "phone" and not phone:
                phone = str_val[:64]

    return filtered, display_name, email, phone, submitted_at


def _parse_datetime_safe(value: str) -> Optional[datetime]:
    for fmt in ("%Y-%m-%dT%H:%M:%S.%fZ", "%Y-%m-%dT%H:%M:%SZ", "%m/%d/%Y %H:%M:%S", "%Y-%m-%d %H:%M:%S"):
        try:
            dt = datetime.strptime(value, fmt)
            return dt.replace(tzinfo=timezone.utc)
        except ValueError:
            continue
    try:
        dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except ValueError:
        return None


async def publish_lead_event(
    company_id: UUID, lead: CrmLead, event_type: str = "lead_created"
) -> None:
    """Publish new/updated lead to Redis Pub/Sub for live SSE streaming."""
    try:
        import redis.asyncio as aioredis

        client = aioredis.from_url(settings.REDIS_URL, decode_responses=True)
        payload = json.dumps({
            "type": event_type,
            "lead": {
                "id": str(lead.id),
                "company_id": str(lead.company_id),
                "connection_id": str(lead.connection_id),
                "status": lead.status,
                "display_name": lead.display_name,
                "email": lead.email,
                "phone": lead.phone,
                "data": lead.data,
                "notes": lead.notes,
                "submitted_at": lead.submitted_at.isoformat() if lead.submitted_at else None,
                "created_at": lead.created_at.isoformat(),
                "updated_at": lead.updated_at.isoformat(),
            },
        })
        await client.publish(f"crm:leads:{company_id}", payload)
        await client.aclose()
    except Exception as exc:
        logger.debug("Redis publish skipped/failed for CRM live stream: %s", exc)


async def upsert_crm_lead(
    db: AsyncSession,
    connection: CrmConnection,
    raw_values: Dict[str, Any],
    external_row_id: Optional[str] = None,
) -> Tuple[CrmLead, bool]:
    """Idempotently insert or update a lead for a tenant's CRM connection."""
    filtered_data, display_name, email, phone, submitted_at = filter_and_extract_lead_fields(
        raw_values, connection.selected_columns or []
    )

    if not external_row_id:
        digest = hashlib.sha256(json.dumps(raw_values, sort_keys=True, default=str).encode()).hexdigest()[:24]
        external_row_id = f"hash:{digest}"

    existing_result = await db.execute(
        select(CrmLead).where(
            CrmLead.connection_id == connection.id,
            CrmLead.external_row_id == external_row_id,
        )
    )
    existing = existing_result.scalar_one_or_none()
    now = datetime.now(timezone.utc)

    if existing:
        changed = (
            existing.data != filtered_data
            or (display_name and existing.display_name != display_name)
            or (email and existing.email != email)
            or (phone and existing.phone != phone)
        )
        if not changed:
            return existing, False

        existing.data = filtered_data
        existing.display_name = display_name or existing.display_name
        existing.email = email or existing.email
        existing.phone = phone or existing.phone
        if submitted_at:
            existing.submitted_at = submitted_at
        connection.last_synced_at = now
        connection.last_error = None
        if connection.status == "pending_setup":
            connection.status = "active"
        await db.commit()
        await db.refresh(existing)
        await publish_lead_event(connection.company_id, existing, event_type="lead_updated")
        return existing, False

    lead = CrmLead(
        company_id=connection.company_id,
        connection_id=connection.id,
        external_row_id=external_row_id,
        status="new",
        display_name=display_name,
        email=email,
        phone=phone,
        data=filtered_data,
        submitted_at=submitted_at or now,
    )
    db.add(lead)
    connection.last_synced_at = now
    connection.last_error = None
    if connection.status == "pending_setup":
        connection.status = "active"
    await db.commit()
    await db.refresh(lead)

    await publish_lead_event(connection.company_id, lead)
    return lead, True


def is_google_oauth_configured() -> bool:
    return bool(settings.GOOGLE_CLIENT_ID and settings.GOOGLE_CLIENT_SECRET)


def build_google_auth_url(state: str) -> str:
    params = {
        "client_id": settings.GOOGLE_CLIENT_ID,
        "redirect_uri": settings.GOOGLE_REDIRECT_URI,
        "response_type": "code",
        "scope": GOOGLE_SCOPES,
        "access_type": "offline",
        "prompt": "consent",
        "state": state,
    }
    return f"{GOOGLE_AUTH_URL}?{urlencode(params)}"


async def exchange_google_code(code: str) -> Dict[str, Any]:
    async with httpx.AsyncClient(timeout=15.0) as client:
        resp = await client.post(
            GOOGLE_TOKEN_URL,
            data={
                "code": code,
                "client_id": settings.GOOGLE_CLIENT_ID,
                "client_secret": settings.GOOGLE_CLIENT_SECRET,
                "redirect_uri": settings.GOOGLE_REDIRECT_URI,
                "grant_type": "authorization_code",
            },
        )
        resp.raise_for_status()
        return resp.json()


async def get_valid_google_access_token(db: AsyncSession, connection: CrmConnection) -> str:
    if not connection.access_token_encrypted:
        raise ValueError("Google account is not connected for this CRM integration.")

    now = datetime.now(timezone.utc)
    if connection.token_expires_at and connection.token_expires_at > now + timedelta(seconds=60):
        return decrypt_secret(connection.access_token_encrypted)

    if not connection.refresh_token_encrypted or not is_google_oauth_configured():
        return decrypt_secret(connection.access_token_encrypted)

    refresh_token = decrypt_secret(connection.refresh_token_encrypted)
    async with httpx.AsyncClient(timeout=15.0) as client:
        resp = await client.post(
            GOOGLE_TOKEN_URL,
            data={
                "client_id": settings.GOOGLE_CLIENT_ID,
                "client_secret": settings.GOOGLE_CLIENT_SECRET,
                "refresh_token": refresh_token,
                "grant_type": "refresh_token",
            },
        )
        resp.raise_for_status()
        token_data = resp.json()

    access_token = token_data["access_token"]
    expires_in = int(token_data.get("expires_in", 3600))
    connection.access_token_encrypted = encrypt_secret(access_token)
    connection.token_expires_at = now + timedelta(seconds=expires_in)
    await db.commit()
    return access_token


async def list_google_spreadsheets(access_token: str, query: Optional[str] = None) -> List[Dict[str, str]]:
    q = "mimeType='application/vnd.google-apps.spreadsheet' and trashed=false"
    if query:
        safe_q = query.replace("'", "\\'")
        q += f" and name contains '{safe_q}'"
    async with httpx.AsyncClient(timeout=15.0) as client:
        resp = await client.get(
            GOOGLE_DRIVE_FILES_URL,
            headers={"Authorization": f"Bearer {access_token}"},
            params={"q": q, "fields": "files(id,name,modifiedTime)", "pageSize": 50},
        )
        resp.raise_for_status()
        return resp.json().get("files", [])


async def get_spreadsheet_sheets_and_headers(access_token: str, spreadsheet_id: str) -> Dict[str, Any]:
    async with httpx.AsyncClient(timeout=15.0) as client:
        meta_resp = await client.get(
            f"{GOOGLE_SHEETS_API_BASE}/{spreadsheet_id}",
            headers={"Authorization": f"Bearer {access_token}"},
            params={"fields": "properties.title,sheets.properties.title"},
        )
        meta_resp.raise_for_status()
        meta = meta_resp.json()
        spreadsheet_title = meta.get("properties", {}).get("title", "Untitled Spreadsheet")
        sheet_titles = [s["properties"]["title"] for s in meta.get("sheets", []) if "properties" in s]

        sheets_info = []
        for title in sheet_titles[:10]:
            val_resp = await client.get(
                f"{GOOGLE_SHEETS_API_BASE}/{spreadsheet_id}/values/{title}!1:1",
                headers={"Authorization": f"Bearer {access_token}"},
            )
            headers: List[str] = []
            if val_resp.status_code == 200:
                rows = val_resp.json().get("values", [])
                if rows:
                    headers = [str(c).strip() for c in rows[0] if str(c).strip()]
            sheets_info.append({"sheet_name": title, "headers": headers})

        return {"spreadsheet_id": spreadsheet_id, "spreadsheet_name": spreadsheet_title, "sheets": sheets_info}


async def fetch_sheet_rows(access_token: str, spreadsheet_id: str, sheet_name: str) -> Tuple[List[str], List[Tuple[int, Dict[str, Any]]]]:
    async with httpx.AsyncClient(timeout=20.0) as client:
        resp = await client.get(
            f"{GOOGLE_SHEETS_API_BASE}/{spreadsheet_id}/values/{sheet_name}",
            headers={"Authorization": f"Bearer {access_token}"},
        )
        resp.raise_for_status()
        values = resp.json().get("values", [])

    if not values:
        return [], []

    headers = [str(h).strip() for h in values[0]]
    rows_out: List[Tuple[int, Dict[str, Any]]] = []
    for row_idx, row_vals in enumerate(values[1:], start=2):
        row_dict: Dict[str, Any] = {}
        for col_idx, header in enumerate(headers):
            if not header:
                continue
            row_dict[header] = row_vals[col_idx] if col_idx < len(row_vals) else ""
        if any(str(v).strip() for v in row_dict.values()):
            rows_out.append((row_idx, row_dict))
    return [h for h in headers if h], rows_out


async def sync_all_active_google_connections() -> None:
    """Periodic background sync for active Google-OAuth CRM connections."""
    from app.db.session import AsyncSessionLocal

    async with AsyncSessionLocal() as db:
        result = await db.execute(
            select(CrmConnection).where(
                CrmConnection.is_active.is_(True),
                CrmConnection.access_token_encrypted.is_not(None),
                CrmConnection.spreadsheet_id.is_not(None),
                CrmConnection.sheet_name.is_not(None),
            )
        )
        connections = result.scalars().all()
        for conn in connections:
            try:
                access_token = await get_valid_google_access_token(db, conn)
                _, rows = await fetch_sheet_rows(
                    access_token, conn.spreadsheet_id, conn.sheet_name
                )
                for row_num, row_dict in rows:
                    ext_id = f"{conn.spreadsheet_id}:{conn.sheet_name}:{row_num}"
                    await upsert_crm_lead(db, conn, row_dict, external_row_id=ext_id)
            except Exception as exc:
                logger.warning("Background CRM Google Sheet sync failed for %s: %s", conn.id, exc)
                conn.last_error = str(exc)[:500]
                await db.commit()
