import hashlib
import hmac
import json
import uuid
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import httpx
import pytest

from app.services.crm_service import decrypt_secret, encrypt_secret
from app.services.sweven_sync import (
    connect_sweven_tenant,
    deliver_sweven_webhook,
    normalize_sweven_base_url,
    sign_sweven_payload,
)


def test_normalize_sweven_base_url():
    assert normalize_sweven_base_url("https://abc123.ngrok-free.app/") == "https://abc123.ngrok-free.app"
    assert normalize_sweven_base_url("http://127.0.0.1:8000") == "http://127.0.0.1:8000"
    with pytest.raises(ValueError):
        normalize_sweven_base_url("not-a-url")


def test_sign_sweven_payload_matches_sha256_hmac():
    secret = "sweven-secret-xyz"
    ts = "1700000000"
    body = b'{"lead_id":"123","email":"a@b.com"}'
    sig = sign_sweven_payload(secret, ts, body)
    expected = "sha256=" + hmac.new(
        secret.encode("utf-8"),
        f"{ts}.".encode("utf-8") + body,
        hashlib.sha256,
    ).hexdigest()
    assert sig == expected


@pytest.mark.asyncio
async def test_connect_sweven_tenant_stores_encrypted_secret_and_ngrok_url():
    company = SimpleNamespace(id=uuid.uuid4(), name="Acme Corp")
    db = MagicMock()
    db.execute = AsyncMock(return_value=SimpleNamespace(scalar_one_or_none=lambda: None))
    db.add = MagicMock()
    db.commit = AsyncMock()
    db.refresh = AsyncMock()

    login_resp = httpx.Response(
        200,
        json={"access": "jwt-access-token", "refresh": "jwt-refresh"},
    )
    connect_resp = httpx.Response(
        200,
        json={
            "integration_id": "integ-1",
            "client_id": "client-1",
            "tenant_slug": "acme-sweven",
            "tenant_name": "Acme Sweven",
            "webhook_url": "http://localhost:8000/webhooks/leads/ai_gen_post/",
            "webhook_secret": "raw-hmac-secret-999",
        },
    )

    with patch("app.services.sweven_sync.httpx.AsyncClient") as mock_client_cls:
        mock_client = AsyncMock()
        mock_client.post = AsyncMock(side_effect=[login_resp, connect_resp])
        mock_client_cls.return_value.__aenter__.return_value = mock_client

        conn = await connect_sweven_tenant(
            db=db,
            company=company,
            sweven_base_url="https://demo-sweven.ngrok-free.app/",
            email="admin@acme.test",
            password="super-secret-password",
            tenant_slug="acme-sweven",
        )

    assert conn.sweven_base_url == "https://demo-sweven.ngrok-free.app"
    assert conn.webhook_url == "https://demo-sweven.ngrok-free.app/webhooks/leads/ai_gen_post/"
    assert conn.sweven_client_id == "client-1"
    assert conn.sweven_tenant_slug == "acme-sweven"
    assert decrypt_secret(conn.webhook_secret_encrypted) == "raw-hmac-secret-999"
    # Verify ngrok skip header was sent
    first_call_headers = mock_client.post.call_args_list[0].kwargs["headers"]
    assert first_call_headers["ngrok-skip-browser-warning"] == "true"


@pytest.mark.asyncio
async def test_deliver_sweven_webhook_success_and_failure():
    company_id = uuid.uuid4()
    conn = SimpleNamespace(
        id=uuid.uuid4(),
        company_id=company_id,
        webhook_url="https://demo-sweven.ngrok-free.app/webhooks/leads/ai_gen_post/",
        webhook_secret_encrypted=encrypt_secret("secret-123"),
        last_synced_at=None,
        last_error=None,
    )
    delivery = SimpleNamespace(
        id=uuid.uuid4(),
        payload={"lead_id": "lead-1", "email": "x@y.com"},
        attempt_count=0,
        http_status=None,
        status="pending",
        delivered_at=None,
        last_error=None,
        next_retry_at=None,
    )
    db = MagicMock()
    db.commit = AsyncMock()
    db.refresh = AsyncMock()

    with patch("app.services.sweven_sync.httpx.AsyncClient") as mock_client_cls:
        mock_client = AsyncMock()
        mock_client.post = AsyncMock(return_value=httpx.Response(200, json={"received": True}))
        mock_client_cls.return_value.__aenter__.return_value = mock_client

        ok = await deliver_sweven_webhook(db, conn, delivery)

    assert ok is True
    assert delivery.status == "delivered"
    assert delivery.http_status == 200
    assert delivery.attempt_count == 1
    sent_headers = mock_client.post.call_args.kwargs["headers"]
    assert sent_headers["X-External-Account-Id"] == str(company_id)
    assert sent_headers["X-Webhook-Signature"].startswith("sha256=")
    assert sent_headers["ngrok-skip-browser-warning"] == "true"
