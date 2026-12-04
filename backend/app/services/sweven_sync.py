import hashlib
import hmac
import json
import logging
import time
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional
from urllib.parse import urlparse
from uuid import UUID

import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.company import Company
from app.models.crm import CrmLead, SwevenConnection, SwevenWebhookDelivery
from app.services.crm_service import decrypt_secret, encrypt_secret

logger = logging.getLogger(__name__)

NGROK_HEADERS = {"ngrok-skip-browser-warning": "true"}


def normalize_sweven_base_url(raw_url: str) -> str:
    url = (raw_url or "").strip().rstrip("/")
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise ValueError("Sweven URL must start with http:// or https:// and include a host")
    return url


def sign_sweven_payload(secret: str, timestamp: str, raw_body: bytes) -> str:
    signed_payload = f"{timestamp}.".encode("utf-8") + raw_body
    digest = hmac.new(secret.encode("utf-8"), signed_payload, hashlib.sha256).hexdigest()
    return f"sha256={digest}"


def _extract_error_message(resp: httpx.Response, fallback: str) -> str:
    try:
        data = resp.json()
        if isinstance(data, dict):
            for key in ("message", "detail", "error"):
                if data.get(key):
                    return str(data[key])
            if isinstance(data.get("errors"), dict):
                return json.dumps(data["errors"])
    except Exception:
        pass
    return f"{fallback} (HTTP {resp.status_code})"


async def connect_sweven_tenant(
    db: AsyncSession,
    company: Company,
    sweven_base_url: str,
    email: str,
    password: str,
    tenant_slug: Optional[str] = None,
) -> SwevenConnection:
    """
    Authenticate against Sweven using user/pass (+ optional tenant slug),
    register this CMS company as a tenant-scoped integration in Sweven,
    discard the password/JWT, and store only the encrypted webhook secret.
    """
    base_url = normalize_sweven_base_url(sweven_base_url)
    login_payload: Dict[str, Any] = {"email": email.strip(), "password": password}
    if tenant_slug and tenant_slug.strip():
        login_payload["tenant"] = tenant_slug.strip()

    async with httpx.AsyncClient(timeout=20.0) as client:
        login_resp = await client.post(
            f"{base_url}/api/v1/auth/login/",
            json=login_payload,
            headers=NGROK_HEADERS,
        )
        if login_resp.status_code >= 400:
            raise ValueError(_extract_error_message(login_resp, "Sweven login failed"))

        login_data = login_resp.json()
        access_token = login_data.get("access")
        if not access_token:
            raise ValueError("Sweven login succeeded but did not return an access token")

        connect_resp = await client.post(
            f"{base_url}/api/v1/crm/integrations/ai-gen-post/connect/",
            json={"company_id": str(company.id), "company_name": company.name},
            headers={
                **NGROK_HEADERS,
                "Authorization": f"Bearer {access_token}",
            },
        )
        if connect_resp.status_code >= 400:
            raise ValueError(
                _extract_error_message(connect_resp, "Sweven rejected integration setup")
            )

        connect_data = connect_resp.json()

    webhook_secret = str(connect_data.get("webhook_secret") or "")
    if not webhook_secret:
        raise ValueError("Sweven did not return a webhook_secret")

    # Preserve the caller's ngrok/https base_url so TLS termination never downgrades to http://
    webhook_url = f"{base_url}/webhooks/leads/ai_gen_post/"

    existing_result = await db.execute(
        select(SwevenConnection).where(SwevenConnection.company_id == company.id)
    )
    conn = existing_result.scalar_one_or_none()
    encrypted_secret = encrypt_secret(webhook_secret)

    if conn:
        conn.sweven_base_url = base_url
        conn.sweven_client_id = str(connect_data["client_id"])
        conn.sweven_tenant_slug = str(connect_data.get("tenant_slug") or tenant_slug or "")
        conn.sweven_tenant_name = connect_data.get("tenant_name")
        conn.sweven_integration_id = str(connect_data["integration_id"])
        conn.webhook_url = webhook_url
        conn.webhook_secret_encrypted = encrypted_secret
        conn.connected_by_email = email.strip()
        conn.is_active = True
        conn.last_error = None
    else:
        conn = SwevenConnection(
            company_id=company.id,
            sweven_base_url=base_url,
            sweven_client_id=str(connect_data["client_id"]),
            sweven_tenant_slug=str(connect_data.get("tenant_slug") or tenant_slug or ""),
            sweven_tenant_name=connect_data.get("tenant_name"),
            sweven_integration_id=str(connect_data["integration_id"]),
            webhook_url=webhook_url,
            webhook_secret_encrypted=encrypted_secret,
            connected_by_email=email.strip(),
            is_active=True,
        )
        db.add(conn)

    await db.commit()
    await db.refresh(conn)
    return conn


def _pick_field(data: Dict[str, Any], candidates: tuple[str, ...]) -> Optional[str]:
    if not isinstance(data, dict):
        return None
    lowered = {str(k).strip().lower(): v for k, v in data.items()}
    for key in candidates:
        val = lowered.get(key)
        if val is not None and str(val).strip():
            return str(val).strip()
    return None


def build_lead_webhook_payload(lead: CrmLead, connection_name: Optional[str] = None) -> Dict[str, Any]:
    raw_data = lead.data or {}
    return {
        "lead_id": str(lead.id),
        "company_id": str(lead.company_id),
        "display_name": lead.display_name,
        "company": _pick_field(raw_data, ("company", "company_name", "organization", "org")),
        "email": lead.email,
        "phone": lead.phone,
        "title": _pick_field(raw_data, ("title", "job_title", "role", "designation")),
        "industry": _pick_field(raw_data, ("industry", "sector", "vertical")),
        "created_at": lead.created_at.isoformat() if lead.created_at else None,
    }


async def deliver_sweven_webhook(
    db: AsyncSession,
    conn: SwevenConnection,
    delivery: SwevenWebhookDelivery,
) -> bool:
    """Send a single signed webhook delivery to Sweven and update outbox state."""
    secret = decrypt_secret(conn.webhook_secret_encrypted)
    raw_body = json.dumps(delivery.payload, default=str).encode("utf-8")
    ts = str(int(time.time()))
    sig = sign_sweven_payload(secret, ts, raw_body)

    headers = {
        **NGROK_HEADERS,
        "Content-Type": "application/json",
        "X-External-Account-Id": str(conn.company_id),
        "X-Webhook-Timestamp": ts,
        "X-Webhook-Signature": sig,
        "X-Idempotency-Key": str(delivery.id),
    }

    now = datetime.now(timezone.utc)
    delivery.attempt_count += 1

    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.post(conn.webhook_url, content=raw_body, headers=headers)
        delivery.http_status = resp.status_code
        if 200 <= resp.status_code < 300:
            delivery.status = "delivered"
            delivery.delivered_at = now
            delivery.last_error = None
            delivery.next_retry_at = None
            conn.last_synced_at = now
            conn.last_error = None
            await db.commit()
            await db.refresh(delivery)
            return True

        err_msg = _extract_error_message(resp, "Sweven webhook rejected")
    except Exception as exc:
        err_msg = str(exc)
        delivery.http_status = None

    backoff_seconds = min(3600, 30 * (2 ** max(0, delivery.attempt_count - 1)))
    delivery.status = "failed"
    delivery.last_error = err_msg[:1000]
    delivery.next_retry_at = now + timedelta(seconds=backoff_seconds)
    conn.last_error = err_msg[:1000]
    await db.commit()
    await db.refresh(delivery)
    return False


async def enqueue_and_send_lead_to_sweven(
    db: AsyncSession,
    lead: CrmLead,
    connection_name: Optional[str] = None,
) -> Optional[SwevenWebhookDelivery]:
    """If the tenant has an active SwevenConnection, enqueue and push the lead."""
    result = await db.execute(
        select(SwevenConnection).where(
            SwevenConnection.company_id == lead.company_id,
            SwevenConnection.is_active.is_(True),
        )
    )
    conn = result.scalar_one_or_none()
    if not conn:
        return None

    delivery = SwevenWebhookDelivery(
        company_id=lead.company_id,
        connection_id=conn.id,
        lead_id=lead.id,
        event_type="lead.upserted",
        payload=build_lead_webhook_payload(lead, connection_name=connection_name),
        status="pending",
    )
    db.add(delivery)
    await db.commit()
    await db.refresh(delivery)

    await deliver_sweven_webhook(db, conn, delivery)
    return delivery


async def retry_failed_deliveries(db: AsyncSession, company_id: UUID, limit: int = 20) -> List[SwevenWebhookDelivery]:
    conn_result = await db.execute(
        select(SwevenConnection).where(
            SwevenConnection.company_id == company_id,
            SwevenConnection.is_active.is_(True),
        )
    )
    conn = conn_result.scalar_one_or_none()
    if not conn:
        return []

    deliveries_result = await db.execute(
        select(SwevenWebhookDelivery)
        .where(
            SwevenWebhookDelivery.company_id == company_id,
            SwevenWebhookDelivery.connection_id == conn.id,
            SwevenWebhookDelivery.status.in_(["pending", "failed"]),
        )
        .order_by(SwevenWebhookDelivery.created_at.asc())
        .limit(limit)
    )
    deliveries = list(deliveries_result.scalars().all())
    for delivery in deliveries:
        await deliver_sweven_webhook(db, conn, delivery)
    return deliveries
