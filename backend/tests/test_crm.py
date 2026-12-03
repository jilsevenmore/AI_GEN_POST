import pytest
from httpx import AsyncClient
from app.main import app
from app.services.crm_service import (
    build_apps_script_snippet,
    compute_hmac_signature,
    decrypt_secret,
    encrypt_secret,
    filter_and_extract_lead_fields,
    suggest_selected_columns,
    verify_webhook_signature,
)


def test_encrypt_decrypt_roundtrip():
    secret = "super-secret-webhook-key-123"
    encrypted = encrypt_secret(secret)
    assert encrypted != secret
    assert decrypt_secret(encrypted) == secret


def test_hmac_signature_verification():
    secret = "my-tenant-hmac-secret"
    body = b'{"values":{"Full Name":"Jane Doe","Email":"jane@example.com"}}'
    sig = compute_hmac_signature(secret, body)

    assert verify_webhook_signature(secret, body, sig) is True
    assert verify_webhook_signature(secret, body, f"sha256={sig}") is True
    assert verify_webhook_signature(secret, body, "sha256=deadbeef") is False
    assert verify_webhook_signature(secret, body, None) is False


def test_suggest_and_filter_selected_columns():
    headers = ["Timestamp", "Full Name", "Work Email", "Phone Number", "Internal Tracking ID", "Budget"]
    suggested = suggest_selected_columns(headers)
    assert len(suggested) == 6
    assert suggested[1]["role"] == "name"
    assert suggested[2]["role"] == "email"
    assert suggested[3]["role"] == "phone"

    # Keep only 3 columns (discard Internal Tracking ID & Timestamp & Budget)
    selected = [suggested[1], suggested[2], suggested[3]]
    raw_row = {
        "Timestamp": "2026-12-03T10:00:00Z",
        "Full Name": "Ada Lovelace",
        "Work Email": "ada@analytical.io",
        "Phone Number": "+1 555 0100",
        "Internal Tracking ID": "utm_12345",
        "Budget": "$50k",
    }

    filtered, name, email, phone, _ = filter_and_extract_lead_fields(raw_row, selected)
    assert list(filtered.keys()) == ["Full Name", "Work Email", "Phone Number"]
    assert "Internal Tracking ID" not in filtered
    assert "Budget" not in filtered
    assert name == "Ada Lovelace"
    assert email == "ada@analytical.io"
    assert phone == "+1 555 0100"


def test_apps_script_snippet_contains_webhook_and_secret():
    snippet = build_apps_script_snippet(
        "https://api.example.com/api/v1/crm/webhooks/tok123",
        "sec456",
        "Form Responses 1",
    )
    assert "tok123" in snippet
    assert "sec456" in snippet
    assert "Form Responses 1" in snippet
    assert "onFormSubmit" in snippet


@pytest.mark.asyncio
async def test_crm_endpoints_require_auth():
    async with AsyncClient(app=app, base_url="http://test") as ac:
        res1 = await ac.get("/api/v1/crm/connections")
        res2 = await ac.get("/api/v1/crm/leads")
        res3 = await ac.get("/api/v1/crm/leads/stream")

    assert res1.status_code == 401
    assert res2.status_code == 401
    assert res3.status_code == 401
