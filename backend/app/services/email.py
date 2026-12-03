"""Email service for password reset codes.

Supports:
- Brevo HTTP API: configure BREVO_API_KEY in .env (recommended)
- SMTP: configure SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS in .env
- Development (neither configured): logs reset code to console + reset_codes.log
"""

import logging
import os
from datetime import datetime, timezone
from email.message import EmailMessage

import httpx

from app.core.config import get_settings

logger = logging.getLogger(__name__)
settings = get_settings()

RESET_CODES_LOG = os.path.join(os.getcwd(), "reset_codes.log")
BREVO_API_URL = "https://api.brevo.com/v3/smtp/email"


def _generate_code() -> str:
    """Generate a 6-digit numeric reset code."""
    import random

    return f"{random.randint(100000, 999999)}"


def _log_dev_reset_code(email: str, code: str, expires_in: int) -> None:
    """Log the reset code to console and reset_codes.log for local development."""
    logger.info("=" * 60)
    logger.info("PASSWORD RESET CODE (dev mode - no email provider configured)")
    logger.info("To: %s", email)
    logger.info("Code: %s", code)
    logger.info("Expires in: %d minutes", expires_in)
    logger.info("=" * 60)

    try:
        with open(RESET_CODES_LOG, "a", encoding="utf-8") as f:
            f.write(
                f"{datetime.now(timezone.utc).isoformat()} | "
                f"to={email} | code={code} | expires_in={expires_in}min\n"
            )
    except OSError:
        logger.warning("Could not write to reset_codes.log")


async def _send_via_brevo(email: str, subject: str, body: str) -> bool:
    """Send an email using the Brevo transactional email HTTP API."""
    payload = {
        "sender": {
            "name": settings.SMTP_FROM_NAME,
            "email": settings.SMTP_FROM_EMAIL,
        },
        "to": [{"email": email}],
        "subject": subject,
        "textContent": body,
    }
    headers = {
        "api-key": settings.BREVO_API_KEY,
        "Content-Type": "application/json",
        "Accept": "application/json",
    }

    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            response = await client.post(BREVO_API_URL, json=payload, headers=headers)
        if response.is_success:
            logger.info("Reset code sent via Brevo API to %s", email)
            return True
        logger.error(
            "Brevo API returned %d when sending to %s: %s",
            response.status_code,
            email,
            response.text,
        )
        return False
    except Exception:
        logger.exception("Failed to send reset email via Brevo API to %s", email)
        return False


async def send_reset_code(email: str, code: str, expires_in_minutes: int | None = None) -> bool:
    """Send a password reset code to the given email address.

    Returns True if the code was sent (or logged in dev mode).
    """
    expires_in = expires_in_minutes or settings.EMAIL_RESET_CODE_EXPIRE_MINUTES
    subject = "Your AI Gen Post password reset code"
    body = (
        f"Your password reset code is: {code}\n"
        f"This code expires in {expires_in} minutes.\n"
        f"If you didn't request this, please ignore this email."
    )

    # 1. Brevo HTTP API (preferred when BREVO_API_KEY is set)
    if settings.BREVO_API_KEY:
        return await _send_via_brevo(email, subject, body)

    # 2. Dev mode: no SMTP configured -> log to console + file
    if not settings.SMTP_HOST or not settings.SMTP_USER:
        _log_dev_reset_code(email, code, expires_in)
        return True

    # 3. SMTP fallback
    try:
        import aiosmtplib

        message = EmailMessage()
        message["From"] = f"{settings.SMTP_FROM_NAME} <{settings.SMTP_FROM_EMAIL}>"
        message["To"] = email
        message["Subject"] = subject
        message.set_content(body)

        await aiosmtplib.send(
            message,
            hostname=settings.SMTP_HOST,
            port=settings.SMTP_PORT,
            username=settings.SMTP_USER,
            password=settings.SMTP_PASS,
            start_tls=settings.SMTP_PORT == 587,
        )
        logger.info("Reset code sent via SMTP to %s", email)
        return True
    except ImportError:
        logger.exception("aiosmtplib not installed; falling back to dev logging")
        _log_dev_reset_code(email, code, expires_in)
        return True
    except Exception:
        logger.exception("Failed to send reset email via SMTP to %s", email)
        return False
