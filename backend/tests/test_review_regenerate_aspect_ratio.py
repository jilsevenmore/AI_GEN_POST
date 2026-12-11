"""Tests for the regenerate-content endpoint with optional aspect ratio override."""

from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

import pytest

from app.api.v1.endpoints import review as review_endpoint
from app.schemas.common import (
    ContentResponse,
    ContentType,
    ImageAspectRatio,
    ImageVariant,
    JobStatus,
    Platform,
    PlatformContent,
    RegenerateRequest,
)


def _make_job(
    job_id,
    company_id,
    platforms,
    status=JobStatus.awaiting_review,
    regeneration_count=0,
    aspect_ratios=None,
    platform_aspect_ratios=None,
):
    return SimpleNamespace(
        id=job_id,
        company_id=company_id,
        status=status,
        regeneration_count=regeneration_count,
        platforms=list(platforms),
        aspect_ratios=list(aspect_ratios or []),
        platform_aspect_ratios=dict(platform_aspect_ratios or {}),
    )


def _make_content(job_id, company_id, image_variants=None):
    now = datetime.now(timezone.utc)
    return SimpleNamespace(
        id=uuid4(),
        job_id=job_id,
        company_id=company_id,
        type=ContentType.social_post,
        title="Post",
        long_text="Long text",
        platform_contents=[
            PlatformContent(
                platform=Platform.instagram,
                text="Text",
                hashtags=[],
                character_count=4,
            )
        ],
        image_variants=image_variants or [],
        primary_image_id=image_variants[0].id if image_variants else None,
        safety_check_passed=True,
        safety_flags=[],
        created_at=now,
        updated_at=now,
    )


@pytest.mark.asyncio
async def test_regenerate_content_updates_aspect_ratios(monkeypatch):
    job_id = uuid4()
    company_id = uuid4()
    job = _make_job(
        job_id,
        company_id,
        platforms=["instagram", "facebook"],
        aspect_ratios=["1:1"],
        platform_aspect_ratios={"instagram": "1:1", "facebook": "1:1"},
    )
    content = _make_content(
        job_id,
        company_id,
        image_variants=[
            ImageVariant(
                id=uuid4(),
                url="https://example.com/img.png",
                aspect_ratio=ImageAspectRatio._1_1,
                width=1024,
                height=1024,
                is_primary=True,
                prompt_used="A scene",
            )
        ],
    )

    job_result = MagicMock()
    job_result.scalar_one_or_none.return_value = job
    content_result = MagicMock()
    content_result.scalar_one_or_none.return_value = content

    mock_db = AsyncMock()
    mock_db.execute.side_effect = [job_result, content_result]

    captured = {}

    async def fake_resume(**kwargs):
        captured.update(kwargs)
        return SimpleNamespace()

    monkeypatch.setattr(review_endpoint, "resume_after_review", fake_resume)

    req = RegenerateRequest(
        feedback="Make it brighter",
        regenerate_text=True,
        regenerate_image=True,
        reference_image_ids=[],
        aspect_ratios=[ImageAspectRatio._9_16],
    )

    res = await review_endpoint.regenerate_content(
        job_id=job_id,
        request=req,
        current_company=SimpleNamespace(id=company_id),
        db=mock_db,
    )

    # Aspect ratios persisted on the job before resume_after_review
    assert job.aspect_ratios == ["9:16"]
    assert job.platform_aspect_ratios == {
        "instagram": "9:16",
        "facebook": "9:16",
    }
    # resume_after_review was called after the commit
    assert captured["regenerate_image"] is True
    assert captured["feedback"] == "Make it brighter"
    mock_db.commit.assert_awaited()
    assert res.regeneration_count == 1


@pytest.mark.asyncio
async def test_regenerate_content_rejects_unsupported_ratio(monkeypatch):
    job_id = uuid4()
    company_id = uuid4()
    # LinkedIn does not support 9:16
    job = _make_job(
        job_id,
        company_id,
        platforms=["linkedin"],
        aspect_ratios=["1.91:1"],
        platform_aspect_ratios={"linkedin": "1.91:1"},
    )
    content = _make_content(job_id, company_id)

    job_result = MagicMock()
    job_result.scalar_one_or_none.return_value = job
    content_result = MagicMock()
    content_result.scalar_one_or_none.return_value = content

    mock_db = AsyncMock()
    mock_db.execute.side_effect = [job_result, content_result]

    async def fake_resume(**kwargs):
        return SimpleNamespace()

    monkeypatch.setattr(review_endpoint, "resume_after_review", fake_resume)

    req = RegenerateRequest(
        feedback="Make it a story",
        regenerate_text=True,
        regenerate_image=True,
        reference_image_ids=[],
        aspect_ratios=[ImageAspectRatio._9_16],
    )

    with pytest.raises(Exception) as exc:
        await review_endpoint.regenerate_content(
            job_id=job_id,
            request=req,
            current_company=SimpleNamespace(id=company_id),
            db=mock_db,
        )

    assert exc.value.status_code == 400
    assert "9:16" in str(exc.value.detail)
    assert "linkedin" in str(exc.value.detail).lower()
    # resume_after_review should not have been called (validation failed first)
    mock_db.commit.assert_not_awaited()
    # Actually the HTTPException is raised before the status commit, so commit may not be called.


@pytest.mark.asyncio
async def test_regenerate_content_ignores_aspect_ratios_when_image_off(monkeypatch):
    job_id = uuid4()
    company_id = uuid4()
    job = _make_job(
        job_id,
        company_id,
        platforms=["linkedin"],
        aspect_ratios=["1.91:1"],
        platform_aspect_ratios={"linkedin": "1.91:1"},
    )
    content = _make_content(job_id, company_id)

    job_result = MagicMock()
    job_result.scalar_one_or_none.return_value = job
    content_result = MagicMock()
    content_result.scalar_one_or_none.return_value = content

    mock_db = AsyncMock()
    mock_db.execute.side_effect = [job_result, content_result]

    async def fake_resume(**kwargs):
        return SimpleNamespace()

    monkeypatch.setattr(review_endpoint, "resume_after_review", fake_resume)

    # regenerate_image=False -> aspect_ratios should be ignored (even if invalid for platform)
    req = RegenerateRequest(
        feedback="Just text",
        regenerate_text=True,
        regenerate_image=False,
        reference_image_ids=[],
        aspect_ratios=[ImageAspectRatio._9_16],
    )

    res = await review_endpoint.regenerate_content(
        job_id=job_id,
        request=req,
        current_company=SimpleNamespace(id=company_id),
        db=mock_db,
    )

    # aspect_ratios should remain unchanged since image regen is off
    assert job.aspect_ratios == ["1.91:1"]
    assert job.platform_aspect_ratios == {"linkedin": "1.91:1"}
    assert res.regeneration_count == 1
