"""Tests for the Brand Kit endpoints (fake session, no real DB/Cloudinary)."""
import io
from unittest.mock import patch, AsyncMock
from uuid import uuid4
from datetime import datetime, timezone

import pytest
from fastapi import UploadFile, HTTPException

from app.core.dependencies import get_current_company
from app.models.company import Company
from app.models.brand_kit import BrandKit
from app.schemas.common import BrandKitCreate


def _populate_brand_defaults(obj):
    if getattr(obj, "id", None) is None:
        obj.id = uuid4()
    if getattr(obj, "created_at", None) is None:
        obj.created_at = datetime.now(timezone.utc)
    if getattr(obj, "updated_at", None) is None:
        obj.updated_at = datetime.now(timezone.utc)
    if getattr(obj, "use_openai_only", None) is None:
        obj.use_openai_only = False


@pytest.fixture
def company():
    return Company(id=uuid4(), name="Test Co", created_at=datetime.now(timezone.utc), updated_at=datetime.now(timezone.utc))


class _FakeResult:
    def __init__(self, *, one=None):
        self._one = one

    def scalar_one_or_none(self):
        return self._one


class _FakeBrandSession:
    def __init__(self, company):
        self.company = company
        self.brand = None
        self.committed = False
        self.refreshed = []

    def add(self, obj):
        _populate_brand_defaults(obj)
        if self.brand is None:
            self.brand = obj

    async def commit(self):
        self.committed = True

    async def refresh(self, obj):
        self.refreshed.append(obj)

    async def execute(self, *args, **kwargs):
        return _FakeResult(one=self.brand)


@pytest.mark.asyncio
async def test_get_brand_kit_creates_default(company):
    from app.api.v1.endpoints.brand import get_brand_kit

    session = _FakeBrandSession(company)
    response = await get_brand_kit(current_company=company, db=session)
    assert response.company_name == company.name
    assert session.committed is True
    assert session.brand is not None


@pytest.mark.asyncio
async def test_upsert_brand_kit(company):
    from app.api.v1.endpoints.brand import upsert_brand_kit

    session = _FakeBrandSession(company)
    data = BrandKitCreate(
        company_name="Acme Inc.",
        tagline="Testing tagline",
        address="123 Main St",
        primary_color="#FF0000",
        secondary_color="#00FF00",
        tone="Friendly",
        use_openai_only=True,
    )
    response = await upsert_brand_kit(brand_data=data, current_company=company, db=session)
    assert response.company_name == "Acme Inc."
    assert response.tagline == "Testing tagline"
    assert response.primary_color == "#FF0000"
    assert session.committed is True


@pytest.mark.asyncio
async def test_upload_logo(company):
    from app.api.v1.endpoints.brand import upload_logo

    session = _FakeBrandSession(company)
    session.brand = BrandKit(company_id=company.id, company_name=company.name)
    _populate_brand_defaults(session.brand)

    fake_logo_url = "https://res.cloudinary.com/demo/image/upload/fake_logo.png"
    with patch(
        "app.api.v1.endpoints.brand.upload_image_to_cloudinary",
        new=AsyncMock(return_value=fake_logo_url),
    ):
        upload_file = UploadFile(
            filename="logo.png",
            file=io.BytesIO(b"fake-logo-bytes"),
            headers={"content-type": "image/png"},
        )
        response = await upload_logo(file=upload_file, current_company=company, db=session)

    assert str(response.logo_url) == fake_logo_url
    assert session.brand.logo_url == fake_logo_url
    assert session.committed is True


@pytest.mark.asyncio
async def test_upload_logo_rejects_non_image(company):
    from app.api.v1.endpoints.brand import upload_logo

    session = _FakeBrandSession(company)
    session.brand = BrandKit(company_id=company.id, company_name=company.name)

    upload_file = UploadFile(
        filename="logo.pdf",
        file=io.BytesIO(b"%PDF"),
        headers={"content-type": "application/pdf"},
    )
    with pytest.raises(HTTPException) as exc:
        await upload_logo(file=upload_file, current_company=company, db=session)
    assert exc.value.status_code == 400


@pytest.mark.asyncio
async def test_upload_logo_too_large(company):
    from app.api.v1.endpoints.brand import upload_logo

    session = _FakeBrandSession(company)
    session.brand = BrandKit(company_id=company.id, company_name=company.name)

    big = b"x" * (6 * 1024 * 1024)  # 6 MB > 5 MB limit
    upload_file = UploadFile(
        filename="big.png",
        file=io.BytesIO(big),
        headers={"content-type": "image/png"},
    )
    with pytest.raises(HTTPException) as exc:
        await upload_logo(file=upload_file, current_company=company, db=session)
    assert exc.value.status_code == 400
    assert "5MB" in exc.value.detail
