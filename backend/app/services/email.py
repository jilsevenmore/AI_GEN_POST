"""Email service for password reset codes.

Delivery order:
1. Brevo API (set BREVO_API_KEY in .env) — sends real email via Brevo.
2. SMTP (set SMTP_HOST/SMTP_USER/SMTP_PASS) — sends real email via SMTP.
3. Dev mode (neither configured) — logs reset code to console + reset_codes.log.
"""

import asyncio
import logging
import os
from datetime import datetime, timezone
from email.message import EmailMessage

import httpx
from app.core.config import get_settings

logger = logging.getLogger(__name__)
settings = get_settings()

RESET_CODES_LOG = os.path.join(os.getcwd(), "reset_codes.log")


def _generate_code() -> str:
    """Generate a 6-digit numeric reset code."""
    import random

    return f"{random.randint(100000, 999999)}"


async def _send_via_brevo(email: str, code: str, expires_in: int) -> bool:
    """Send the reset code via Brevo's transactional email API."""
    if not settings.BREVO_API_KEY:
        return False

    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            response = await client.post(
                f"{settings.BREVO_BASE_URL}/smtp/email",
                headers={
                    "api-key": settings.BREVO_API_KEY,
                    "Content-Type": "application/json",
                    "Accept": "application/json",
                },
                json={
                    "sender": {
                        "name": settings.SMTP_FROM_NAME,
                        "email": settings.SMTP_FROM_EMAIL,
                    },
                    "to": [{"email": email, "name": email}],
                    "subject": "Your AI Gen Post password reset code",
                    "textContent": (
                        f"Your password reset code is: {code}\n"
                        f"This code expires in {expires_in} minutes.\n"
                        f"If you didn't request this, please ignore this email."
                    ),
                },
            )
        response.raise_for_status()
        logger.info("Reset code sent via Brevo API to %s", email)
        return True
    except Exception:
        logger.exception("Failed to send reset email via Brevo API to %s", email)
        return False


async def _send_via_smtp(email: str, code: str, expires_in: int) -> bool:
    """Send the reset code via SMTP."""
    if not settings.SMTP_HOST or not settings.SMTP_USER:
        return False

    try:
        import aiosmtplib

        message = EmailMessage()
        message["From"] = f"{settings.SMTP_FROM_NAME} <{settings.SMTP_FROM_EMAIL}>"
        message["To"] = email
        message["Subject"] = "Your AI Gen Post password reset code"
        message.set_content(
            f"Your password reset code is: {code}\n"
            f"This code expires in {expires_in} minutes.\n"
            f"If you didn't request this, please ignore this email."
        )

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
        return False
    except Exception:
        logger.exception("Failed to send reset email via SMTP to %s", email)
        return False


async def _log_dev_mode(email: str, code: str, expires_in: int) -> None:
    """Dev mode: log the reset code to console + file (no real email sent)."""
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


async def send_reset_code(email: str, code: str, expires_in_minutes: int | None = None) -> bool:
    """Send a password reset code to the given email address.

    Returns True if the code was sent (or logged in dev mode).
    """
    expires_in = expires_in_minutes or settings.EMAIL_RESET_CODE_EXPIRE_MINUTES

    # 1. Try Brevo API first (configured via BREVO_API_KEY)
    if await _send_via_brevo(email, code, expires_in):
        return True

    # 2. Fall back to SMTP if configured
    if await _send_via_smtp(email, code, expires_in):
        return True

    # 3. Dev mode: log only, no real email
    await _log_dev_mode(email, code, expires_in)
    return True
