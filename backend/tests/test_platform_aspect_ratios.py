import pytest
from typing import Optional
from uuid import uuid4
from app.models.content import Content
from app.schemas.common import JobCreate, JobType, Platform, ImageAspectRatio
from app.services.ai.nodes.generate_image import (
    _resolve_aspect_ratio_plan,
    _get_aspect_ratios,
    filter_aspect_ratios,
    filter_platform_aspect_ratios,
    generate_image_node,
)
from app.services.ai.state import BrandKitData, GenerationState, ImageBrief, JobInput
from app.services.publisher import BufferPublisher


def test_filter_platform_aspect_ratios_enforces_platform_limits():
    filtered = filter_platform_aspect_ratios(
        ["instagram", "facebook", "linkedin"],
        {
            "instagram": "9:16",
            "facebook": "4:5",
            "linkedin": "9:16",  # invalid for LinkedIn
        },
    )
    assert filtered == {
        "instagram": "9:16",
        "facebook": "4:5",
    }

    filtered_valid = filter_platform_aspect_ratios(
        ["instagram", "linkedin"],
        {
            "instagram": "9:16",
            "linkedin": "1.91:1",
            "facebook": "1:1",  # not selected
        },
    )
    assert filtered_valid == {
        "instagram": "9:16",
        "linkedin": "1.91:1",
    }


def test_filter_aspect_ratios_uses_platform_union():
    ratios = filter_aspect_ratios(
        ["instagram", "linkedin"],
        ["9:16", "1.91:1", "invalid"],
    )
    assert ratios == ["9:16", "1.91:1"]


def test_resolve_aspect_ratio_plan_multiple_platforms_distinct():
    plan = _resolve_aspect_ratio_plan(
        platforms=["instagram", "facebook", "linkedin"],
        platform_aspect_ratios={
            "instagram": "9:16",
            "facebook": "4:5",
            "linkedin": "1.91:1",
        },
    )
    assert plan == [
        ("9:16", ["instagram"]),
        ("4:5", ["facebook"]),
        ("1.91:1", ["linkedin"]),
    ]


def test_resolve_aspect_ratio_plan_deduplicates_shared_ratios():
    plan = _resolve_aspect_ratio_plan(
        platforms=["instagram", "facebook", "linkedin"],
        platform_aspect_ratios={
            "instagram": "1:1",
            "facebook": "1:1",
            "linkedin": "1.91:1",
        },
    )
    assert plan == [
        ("1:1", ["instagram", "facebook"]),
        ("1.91:1", ["linkedin"]),
    ]


def test_resolve_aspect_ratio_plan_auto_defaults_differ_by_platform():
    plan = _resolve_aspect_ratio_plan(
        platforms=["instagram", "facebook", "linkedin"],
    )
    assert plan == [
        ("4:5", ["instagram"]),
        ("1:1", ["facebook"]),
        ("1.91:1", ["linkedin"]),
    ]

    reel_plan = _resolve_aspect_ratio_plan(
        platforms=["instagram", "linkedin"],
        instagram_post_type="reel",
    )
    assert reel_plan == [
        ("9:16", ["instagram"]),
        ("1.91:1", ["linkedin"]),
    ]


def test_resolve_aspect_ratio_plan_single_platform_multi_ratios():
    plan = _resolve_aspect_ratio_plan(
        platforms=["instagram"],
        user_ratios=["1:1", "9:16"],
    )
    assert plan == [
        ("1:1", ["instagram"]),
        ("9:16", ["instagram"]),
    ]
    assert _get_aspect_ratios(["instagram"], user_ratios=["1:1", "9:16"]) == ["1:1", "9:16"]


@pytest.mark.asyncio
async def test_generate_image_node_generates_per_platform_variants(monkeypatch):
    calls = []

    async def fake_sunburst(prompt: str, size: str, reference_images: list, logo_url: Optional[str] = None) -> str:
        calls.append((prompt, size, logo_url))
        return f"https://example.com/{size}.png"

    monkeypatch.setattr(
        "app.services.ai.nodes.generate_image._call_sunburst_api",
        fake_sunburst,
    )

    state = GenerationState(
        job_input=JobInput(
            job_id=uuid4(),
            company_id=uuid4(),
            type="post",
            title="Launch",
            topic="Product launch",
            platforms=["instagram", "linkedin"],
            platform_aspect_ratios={"instagram": "9:16", "linkedin": "1.91:1"},
            generate_image=True,
        ),
        brand_kit=BrandKitData(company_name="Acme"),
        image_brief=ImageBrief(prompt="Modern tech launch banner"),
    )

    result = await generate_image_node(state)
    assert len(result.generated_image_variants) == 2

    ig_variant, li_variant = result.generated_image_variants
    assert ig_variant.aspect_ratio == "9:16"
    assert ig_variant.platforms == ["instagram"]
    assert (ig_variant.width, ig_variant.height) == (1008, 1792)

    assert li_variant.aspect_ratio == "1.91:1"
    assert li_variant.platforms == ["linkedin"]
    assert (li_variant.width, li_variant.height) == (1200, 624)

    assert [size for _, size, _ in calls] == ["1008x1792", "1200x624"]


def test_publisher_select_best_image_prefers_platform_tagged_variant():
    publisher = BufferPublisher()
    ig_id = uuid4()
    li_id = uuid4()
    content = Content(
        id=uuid4(),
        job_id=uuid4(),
        company_id=uuid4(),
        type="social_post",
        title="Launch",
        long_text="Body",
        platform_contents=[],
        primary_image_id=li_id,
        image_variants=[
            {
                "id": str(ig_id),
                "url": "https://example.com/ig-reel.png",
                "aspect_ratio": "9:16",
                "width": 1008,
                "height": 1792,
                "platforms": ["instagram"],
            },
            {
                "id": str(li_id),
                "url": "https://example.com/li-landscape.png",
                "aspect_ratio": "1.91:1",
                "width": 1200,
                "height": 624,
                "platforms": ["linkedin"],
            },
        ],
    )

    assert publisher._select_best_image(content, "instagram") == "https://example.com/ig-reel.png"
    assert publisher._select_best_image(content, "linkedin") == "https://example.com/li-landscape.png"


def test_publisher_select_best_image_respects_primary_within_same_platform():
    publisher = BufferPublisher()
    sq_id = uuid4()
    portrait_id = uuid4()
    content = Content(
        id=uuid4(),
        job_id=uuid4(),
        company_id=uuid4(),
        type="social_post",
        title="IG Post",
        long_text="Body",
        platform_contents=[],
        primary_image_id=portrait_id,
        image_variants=[
            {
                "id": str(sq_id),
                "url": "https://example.com/ig-sq.png",
                "aspect_ratio": "1:1",
                "width": 1024,
                "height": 1024,
                "platforms": ["instagram"],
            },
            {
                "id": str(portrait_id),
                "url": "https://example.com/ig-4x5.png",
                "aspect_ratio": "4:5",
                "width": 1024,
                "height": 1280,
                "platforms": ["instagram"],
            },
        ],
    )

    assert publisher._select_best_image(content, "instagram") == "https://example.com/ig-4x5.png"


def test_job_create_schema_accepts_platform_aspect_ratios():
    payload = JobCreate(
        type=JobType.post,
        title="Test",
        topic="Test topic",
        platforms=[Platform.instagram, Platform.linkedin],
        platform_aspect_ratios={
            Platform.instagram: ImageAspectRatio._9_16,
            Platform.linkedin: ImageAspectRatio._1_91_1,
        },
        generate_image=True,
    )
    assert payload.platform_aspect_ratios == {
        Platform.instagram: ImageAspectRatio._9_16,
        Platform.linkedin: ImageAspectRatio._1_91_1,
    }


@pytest.mark.asyncio
async def test_approve_content_keeps_all_platform_images(monkeypatch):
    from datetime import datetime, timezone
    from types import SimpleNamespace
    from unittest.mock import AsyncMock, MagicMock
    from app.api.v1.endpoints.review import approve_content
    from app.schemas.common import ApproveRequest

    job_id = uuid4()
    company_id = uuid4()
    ig_id = uuid4()
    fb_id = uuid4()
    now = datetime.now(timezone.utc)

    job = SimpleNamespace(
        id=job_id,
        company_id=company_id,
        platforms=["instagram", "facebook"],
        status="awaiting_review",
        current_step="Ready for review",
        updated_at=now,
    )
    content = SimpleNamespace(
        id=uuid4(),
        job_id=job_id,
        company_id=company_id,
        type="social_post",
        title="Test Post",
        long_text="Body",
        platform_contents=[
            {"platform": "instagram", "text": "IG text", "hashtags": [], "character_count": 7},
            {"platform": "facebook", "text": "FB text", "hashtags": [], "character_count": 7},
        ],
        image_variants=[
            {
                "id": str(ig_id),
                "url": "https://temp.example/ig.png",
                "aspect_ratio": "4:5",
                "width": 1024,
                "height": 1280,
                "is_primary": True,
                "prompt_used": "prompt",
                "reference_image_ids": [],
                "platforms": ["instagram"],
            },
            {
                "id": str(fb_id),
                "url": "https://temp.example/fb.png",
                "aspect_ratio": "1.91:1",
                "width": 1200,
                "height": 624,
                "is_primary": False,
                "prompt_used": "prompt",
                "reference_image_ids": [],
                "platforms": ["facebook"],
            },
        ],
        primary_image_id=ig_id,
        safety_check_passed=True,
        safety_flags=[],
        created_at=now,
        updated_at=now,
    )

    job_result = MagicMock()
    job_result.scalar_one_or_none.return_value = job
    content_result = MagicMock()
    content_result.scalar_one_or_none.return_value = content

    db = AsyncMock()
    db.execute.side_effect = [job_result, content_result]

    uploaded_ids = []

    async def fake_upload(source_url, folder, public_id, tags):
        uploaded_ids.append(public_id)
        return f"https://res.cloudinary.com/demo/image/upload/{public_id}.png"

    monkeypatch.setattr("app.api.v1.endpoints.review.upload_image_to_cloudinary", fake_upload)

    req = ApproveRequest(
        selected_image_id=fb_id,
        selected_image_ids=[ig_id, fb_id],
        platform_image_ids={Platform.instagram: ig_id, Platform.facebook: fb_id},
        auto_publish=False,
    )
    company = SimpleNamespace(id=company_id)

    res = await approve_content(job_id=job_id, request=req, current_company=company, db=db)

    assert len(uploaded_ids) == 2
    assert len(res.image_variants) == 2
    by_id = {str(v.id): v for v in res.image_variants}
    assert by_id[str(ig_id)].platforms == ["instagram"]
    assert by_id[str(fb_id)].platforms == ["facebook"]
    assert "res.cloudinary.com" in by_id[str(ig_id)].url
    assert "res.cloudinary.com" in by_id[str(fb_id)].url

    publisher = BufferPublisher()
    content_obj = Content(
        id=content.id,
        job_id=job_id,
        company_id=company_id,
        type="social_post",
        title="Test Post",
        long_text="Body",
        platform_contents=[],
        primary_image_id=res.primary_image_id,
        image_variants=[v.model_dump(mode="json") for v in res.image_variants],
    )
    assert publisher._select_best_image(content_obj, "instagram") == by_id[str(ig_id)].url
    assert publisher._select_best_image(content_obj, "facebook") == by_id[str(fb_id)].url


@pytest.mark.asyncio
async def test_approve_ignores_empty_edited_text(monkeypatch):
    """Regression: the review page once sent edited_text={"instagram": "", ...}
    for untouched platforms, which must not wipe the generated caption.
    Also covers approving the *current* (post-regeneration) variant id."""
    from datetime import datetime, timezone
    from types import SimpleNamespace
    from unittest.mock import AsyncMock, MagicMock
    from app.api.v1.endpoints.review import approve_content
    from app.schemas.common import ApproveRequest

    job_id = uuid4()
    company_id = uuid4()
    img_id = uuid4()
    now = datetime.now(timezone.utc)

    job = SimpleNamespace(
        id=job_id, company_id=company_id, platforms=["instagram"],
        status="awaiting_review", current_step="Ready for review", updated_at=now,
    )
    content = SimpleNamespace(
        id=uuid4(), job_id=job_id, company_id=company_id, type="social_post",
        title="Test Post", long_text="Body",
        platform_contents=[
            {"platform": "instagram", "text": "IG caption", "hashtags": [], "character_count": 10},
        ],
        image_variants=[
            {
                "id": str(img_id), "url": "https://temp.example/ig.png",
                "aspect_ratio": "9:16", "width": 1008, "height": 1792,
                "is_primary": True, "prompt_used": "prompt",
                "reference_image_ids": [], "platforms": ["instagram"],
            },
        ],
        primary_image_id=img_id, safety_check_passed=True, safety_flags=[],
        created_at=now, updated_at=now,
    )

    job_result = MagicMock()
    job_result.scalar_one_or_none.return_value = job
    content_result = MagicMock()
    content_result.scalar_one_or_none.return_value = content

    db = AsyncMock()
    db.execute.side_effect = [job_result, content_result]

    async def fake_upload(source_url, folder, public_id, tags):
        return f"https://res.cloudinary.com/demo/image/upload/{public_id}.png"

    monkeypatch.setattr("app.api.v1.endpoints.review.upload_image_to_cloudinary", fake_upload)

    req = ApproveRequest(
        selected_image_id=img_id,
        selected_image_ids=[img_id],
        edited_text={Platform.instagram: "", Platform.facebook: "", Platform.linkedin: ""},
        auto_publish=False,
    )

    res = await approve_content(
        job_id=job_id, request=req,
        current_company=SimpleNamespace(id=company_id), db=db,
    )

    assert res.platform_contents[0].text == "IG caption"
    assert str(res.primary_image_id) == str(img_id)
