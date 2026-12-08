"""Tests for the Image Library endpoints (fake session, no real DB/Cloudinary)."""
import io
from unittest.mock import patch, AsyncMock
from uuid import uuid4
from datetime import datetime, timezone

import pytest
from fastapi import UploadFile, HTTPException

from app.models.company import Company


def _make_image(company_id, **overrides):
    from types import SimpleNamespace
    data = dict(
        id=uuid4(),
        company_id=company_id,
        url="https://example.com/img.png",
        thumbnail_url=None,
        prompt="a test image",
        tags=["test"],
        aspect_ratio="1:1",
        width=1024,
        height=1024,
        is_global=False,
        approved_at=datetime.now(timezone.utc),
        created_at=datetime.now(timezone.utc),
        updated_at=datetime.now(timezone.utc),
    )
    data.update(overrides)
    return SimpleNamespace(**data)


@pytest.fixture
def company():
    return Company(id=uuid4(), name="Test Co", created_at=datetime.now(timezone.utc), updated_at=datetime.now(timezone.utc))


class _FakeResult:
    def __init__(self, *, scalar=None, one=None, scalars_rows=None):
        self._scalar = scalar
        self._one = one
        self._scalars_rows = scalars_rows or []

    def scalar(self):
        return self._scalar

    def scalar_one_or_none(self):
        return self._one

    def scalars(self):
        return _FakeScalars(self._scalars_rows)


class _FakeScalars:
    def __init__(self, rows):
        self._rows = rows

    def all(self):
        return self._rows


class _FakeLibrarySession:
    def __init__(self, company):
        self.company = company
        self.added = []
        self.committed = False
        self.refreshed = []
        self.deleted = []
        self.images = []

    def add(self, obj):
        # Populate ORM defaults that a real DB flush would set
        if getattr(obj, "id", None) is None:
            obj.id = uuid4()
        if getattr(obj, "created_at", None) is None:
            obj.created_at = datetime.now(timezone.utc)
        if getattr(obj, "updated_at", None) is None:
            obj.updated_at = datetime.now(timezone.utc)
        self.added.append(obj)
        self.images.append(obj)

    async def commit(self):
        self.committed = True

    async def refresh(self, obj):
        self.refreshed.append(obj)

    async def delete(self, obj):
        self.deleted.append(obj)
        if obj in self.images:
            self.images.remove(obj)

    async def execute(self, *args, **kwargs):
        # Default search behaviour: return count + matching images
        rows = [img for img in self.images if img.company_id == self.company.id or img.is_global]
        return _FakeResult(scalar=len(rows), scalars_rows=rows)


@pytest.mark.asyncio
async def test_upload_library_image(company):
    from app.api.v1.endpoints.library import upload_library_image

    session = _FakeLibrarySession(company)
    fake_url = "https://res.cloudinary.com/demo/image/upload/fake.png"
    with patch(
        "app.api.v1.endpoints.library.upload_image_to_cloudinary",
        new=AsyncMock(return_value=fake_url),
    ) as mock_cloudinary:
        upload_file = UploadFile(
            filename="test.png",
            file=io.BytesIO(b"fake-image-bytes"),
            headers={"content-type": "image/png"},
        )
        response = await upload_library_image(
            file=upload_file,
            prompt="A nice image",
            tags="product, hero",
            aspect_ratio="1:1",
            is_global=False,
            current_company=company,
            db=session,
        )

    assert response.url == fake_url
    assert response.prompt == "A nice image"
    assert response.tags == ["product", "hero"]
    assert response.aspect_ratio == "1:1"
    assert session.committed is True
    assert len(session.added) == 1
    assert session.added[0].company_id == company.id
    mock_cloudinary.assert_called_once()


@pytest.mark.asyncio
async def test_upload_library_image_rejects_non_image(company):
    from app.api.v1.endpoints.library import upload_library_image

    session = _FakeLibrarySession(company)
    upload_file = UploadFile(
        filename="doc.pdf",
        file=io.BytesIO(b"%PDF"),
        headers={"content-type": "application/pdf"},
    )
    with pytest.raises(HTTPException) as exc:
        await upload_library_image(file=upload_file, current_company=company, db=session)
    assert exc.value.status_code == 400


@pytest.mark.asyncio
async def test_upload_library_image_rejects_too_large(company):
    from app.api.v1.endpoints.library import upload_library_image

    session = _FakeLibrarySession(company)
    big = b"x" * (11 * 1024 * 1024)  # 11 MB
    upload_file = UploadFile(
        filename="big.png",
        file=io.BytesIO(big),
        headers={"content-type": "image/png"},
    )
    with pytest.raises(HTTPException) as exc:
        await upload_library_image(file=upload_file, current_company=company, db=session)
    assert exc.value.status_code == 400
    assert "10MB" in exc.value.detail


@pytest.mark.asyncio
async def test_update_library_image_tags(company):
    from app.api.v1.endpoints.library import update_image_tags

    session = _FakeLibrarySession(company)
    img = _make_image(company.id, tags=["old"])
    session.images = [img]
    session.execute = AsyncMock(return_value=_FakeResult(one=img))
    response = await update_image_tags(image_id=img.id, tags=["new", "tag"], current_company=company, db=session)
    assert response.tags == ["new", "tag"]
    assert session.committed is True


@pytest.mark.asyncio
async def test_delete_library_image(company):
    from app.api.v1.endpoints.library import delete_library_image

    session = _FakeLibrarySession(company)
    img = _make_image(company.id)
    session.images = [img]
    session.execute = AsyncMock(return_value=_FakeResult(one=img))
    await delete_library_image(image_id=img.id, current_company=company, db=session)
    assert session.committed is True
    assert img in session.deleted


@pytest.mark.asyncio
async def test_search_library(company):
    from app.api.v1.endpoints.library import search_library

    session = _FakeLibrarySession(company)
    img1 = _make_image(company.id, prompt="red apple", tags=["fruit"], is_global=False)
    img2 = _make_image(company.id, prompt="blue banana", tags=["fruit"], is_global=True)
    img3 = _make_image(uuid4(), prompt="other company", tags=["other"], is_global=False)
    session.images = [img1, img2, img3]

    # search_library calls execute(count_query) first, then execute(query)
    count_result = _FakeResult(scalar=1)
    apple_result = _FakeResult(scalar=1, scalars_rows=[img1])
    session.execute = AsyncMock(side_effect=[count_result, apple_result])

    response = await search_library(
        query="apple", tags=[], aspect_ratio=None, is_global=None,
        page=1, page_size=20,
        current_company=company, db=session,
    )
    assert len(response.images) == 1
    assert response.images[0].prompt == "red apple"

    all_result = _FakeResult(scalar=2, scalars_rows=[img1, img2])
    session.execute = AsyncMock(return_value=all_result)
    response_all = await search_library(
        query=None, tags=[], aspect_ratio=None, is_global=None,
        page=1, page_size=20,
        current_company=company, db=session,
    )
    assert len(response_all.images) == 2  # img1 + img2
