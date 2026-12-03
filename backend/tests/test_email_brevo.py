"""Unit tests for email service (Brevo API & fallback)."""

from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from app.services import email as email_service


@pytest.mark.asyncio
async def test_send_reset_code_via_brevo_success(monkeypatch):
    monkeypatch.setattr(email_service.settings, "BREVO_API_KEY", "xkeysib-test-key")
    monkeypatch.setattr(email_service.settings, "SMTP_FROM_EMAIL", "sender@example.com")
    monkeypatch.setattr(email_service.settings, "SMTP_FROM_NAME", "AI Gen Post")

    mock_response = MagicMock()
    mock_response.is_success = True

    mock_client = AsyncMock()
    mock_client.post.return_value = mock_response
    mock_client.__aenter__.return_value = mock_client
    mock_client.__aexit__.return_value = False

    with patch("app.services.email.httpx.AsyncClient", return_value=mock_client):
        ok = await email_service.send_reset_code("user@example.com", "123456", expires_in_minutes=15)

    assert ok is True
    mock_client.post.assert_awaited_once()
    call_args = mock_client.post.call_args
    assert call_args.args[0] == email_service.BREVO_API_URL
    assert call_args.kwargs["headers"]["api-key"] == "xkeysib-test-key"
    assert call_args.kwargs["json"]["to"] == [{"email": "user@example.com"}]
    assert call_args.kwargs["json"]["sender"]["email"] == "sender@example.com"
    assert "123456" in call_args.kwargs["json"]["textContent"]


@pytest.mark.asyncio
async def test_send_reset_code_via_brevo_http_error(monkeypatch):
    monkeypatch.setattr(email_service.settings, "BREVO_API_KEY", "xkeysib-bad-key")

    mock_response = MagicMock()
    mock_response.is_success = False
    mock_response.status_code = 401
    mock_response.text = "Unauthorized"

    mock_client = AsyncMock()
    mock_client.post.return_value = mock_response
    mock_client.__aenter__.return_value = mock_client
    mock_client.__aexit__.return_value = False

    with patch("app.services.email.httpx.AsyncClient", return_value=mock_client):
        ok = await email_service.send_reset_code("user@example.com", "123456")

    assert ok is False
