"""Tests for content-aware hashtag generation.

Covers:
- _extract_hashtags derives tags from company/keywords/title/topic/content
  (no hardcoded generic marketing tags for real posts).
- _create_fallback_adaptations passes title/topic/content through.
- regenerate_platform_hashtags cleans/dedupes model output and falls back
  to extraction when the LLM call fails.
- The review regenerate-text endpoint refreshes existing_entry["hashtags"]
  and never fails text regeneration when hashtag generation errors.
"""
from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

import pytest

from app.api.v1.endpoints import review as review_endpoint
from app.schemas.common import JobStatus, Platform, RegeneratePlatformTextRequest
from app.services.ai.nodes import adapt_platforms
from app.services.ai.nodes.adapt_platforms import (
    _create_fallback_adaptations,
    _extract_hashtags,
    build_adaptation_prompt,
    regenerate_platform_hashtags,
)

GENERIC_TAGS = {"contentmarketing", "ai", "marketing", "business", "growth"}


def _assert_no_generic(tags):
    assert not (GENERIC_TAGS & {t.lower() for t in tags})


def test_extract_hashtags_festive_post_is_content_aware():
    tags = _extract_hashtags(
        [],
        "My Company",
        8,
        title="My Company Tour Christmas Celebration",
        topic="Team holiday celebration at Pragati IT Park",
        content_text="Our whole team gathered at Pragati IT Park for a joyful Christmas celebration!",
    )
    assert {"Christmas", "Celebration", "Tour", "Pragati"} <= set(tags)
    # Generic placeholder company name "My Company" is skipped; title terms lead
    assert tags[:3] == ["Tour", "Christmas", "Celebration"]
    _assert_no_generic(tags)
    assert all(not t.startswith("#") for t in tags)
    assert len(tags) <= 8


def test_extract_hashtags_company_then_keywords_then_content():
    tags = _extract_hashtags(
        ["cloud computing", "AI"],
        "Pragati IT Park",
        10,
        title="Ignored Later",
    )
    assert tags[:3] == ["PragatiITPark", "CloudComputing", "AI"]


def test_extract_hashtags_filters_stopwords_urls_short_and_duplicates():
    tags = _extract_hashtags(
        [],
        "",
        10,
        content_text=(
            "The tour of the park and the tour fun at "
            "https://example.com/secret-page in 2026 with IT crew"
        ),
    )
    lowered = [t.lower() for t in tags]
    assert "the" not in lowered
    assert "2026" not in tags          # numeric tokens dropped
    assert "IT" not in tags            # <3-char tokens dropped
    assert "Secret" not in tags and "Example" not in tags  # URLs dropped whole
    assert lowered.count("tour") == 1  # case-insensitive dedupe
    assert len(lowered) == len(set(lowered))


def test_extract_hashtags_minimal_fallback_only_when_nothing_extractable():
    assert _extract_hashtags([], "", 5) == ["SocialMedia"]
    assert _extract_hashtags([], "Company", 5, title="The and for", topic="a an") == ["SocialMedia"]


def test_create_fallback_adaptations_uses_post_content_for_hashtags():
    job = SimpleNamespace(
        platforms=["linkedin", "instagram"],
        keywords=[],
        title="My Company Tour Christmas Celebration",
        topic="Team holiday celebration at Pragati IT Park",
    )
    brand = SimpleNamespace(company_name="My Company")
    core = "Our team gathered for a joyful Christmas celebration and office tour!"

    adaptations = _create_fallback_adaptations(job, brand, core, core)

    assert {a.platform for a in adaptations} == {"linkedin", "instagram"}
    for adaptation in adaptations:
        assert "Christmas" in adaptation.hashtags
        _assert_no_generic(adaptation.hashtags)
    # Instagram's larger budget reaches the topic's "Pragati IT Park" tags;
    # LinkedIn's 5-tag cap fills from title/topic terms first.
    instagram = next(a for a in adaptations if a.platform == "instagram")
    assert "Pragati" in instagram.hashtags


def _fake_router(return_text=None, side_effect=None):
    if side_effect is not None:
        ainvoke = AsyncMock(side_effect=side_effect)
    else:
        result = SimpleNamespace(generations=[SimpleNamespace(text=return_text)])
        ainvoke = AsyncMock(return_value=result)
    return SimpleNamespace(ainvoke=ainvoke)


@pytest.mark.asyncio
async def test_regenerate_platform_hashtags_cleans_and_dedupes(monkeypatch):
    fake_router = _fake_router(
        return_text='{"hashtags": ["#Christmas", "celebration", "CHRISTMAS", "Team Tour", ""]}'
    )
    monkeypatch.setattr(adapt_platforms, "get_model_router", lambda: fake_router)

    tags = await regenerate_platform_hashtags(
        platform="instagram",
        text="Our team Christmas celebration at the office tour!",
        title="Christmas Celebration",
        topic="Team holiday celebration",
        keywords=[],
        company_name="My Company",
        company_openai_only=True,
    )

    assert tags == ["Christmas", "Celebration", "TeamTour"]
    assert all(not t.startswith("#") for t in tags)
    _, kwargs = fake_router.ainvoke.call_args
    assert kwargs["require_json"] is True
    assert kwargs["company_openai_only"] is True


def test_adaptation_prompt_forbids_cross_festival_hashtags():
    prompt = build_adaptation_prompt(
        core_content="Pongal celebration at the office",
        long_text="Pongal celebration at the office",
        company_name="Evenmore test",
        tone="festive",
        tagline="",
        platform_specs="Instagram: 5-10 hashtags",
    )
    assert "Uttarayan" in prompt
    assert "regional equivalent" in prompt


@pytest.mark.asyncio
async def test_regenerate_hashtag_prompt_forbids_cross_festival_associations(monkeypatch):
    fake_router = _fake_router(return_text='{"hashtags": ["Pongal", "HarvestFestival"]}')
    monkeypatch.setattr(adapt_platforms, "get_model_router", lambda: fake_router)

    tags = await regenerate_platform_hashtags(
        platform="instagram",
        text="Happy Pongal! Celebrating the harvest festival with family.",
        title="Pongal",
        topic="Pongal celebration",
        company_name="Evenmore test",
    )

    assert tags == ["Pongal", "HarvestFestival"]
    sent_prompt = fake_router.ainvoke.call_args.args[0][0].content
    assert "Uttarayan" in sent_prompt
    assert "regional equivalent" in sent_prompt


@pytest.mark.asyncio
async def test_regenerate_platform_hashtags_parses_plain_comma_list(monkeypatch):
    fake_router = _fake_router(return_text="Christmas, Celebration, #Tour")
    monkeypatch.setattr(adapt_platforms, "get_model_router", lambda: fake_router)

    tags = await regenerate_platform_hashtags(
        platform="linkedin",
        text="Christmas celebration tour recap",
        company_name="My Company",
    )
    assert tags == ["Christmas", "Celebration", "Tour"]


@pytest.mark.asyncio
async def test_regenerate_platform_hashtags_falls_back_on_llm_failure(monkeypatch):
    fake_router = _fake_router(side_effect=RuntimeError("model unavailable"))
    monkeypatch.setattr(adapt_platforms, "get_model_router", lambda: fake_router)

    tags = await regenerate_platform_hashtags(
        platform="instagram",
        text="Our team holiday celebration at Pragati IT Park with joyful Christmas fun",
        title="My Company Tour Christmas Celebration",
        topic="Team holiday celebration at Pragati IT Park",
        keywords=[],
        company_name="My Company",
    )

    assert "Christmas" in tags
    assert "Pragati" in tags
    _assert_no_generic(tags)


async def _run_regen_endpoint(monkeypatch, hashtags_impl):
    job_id, company_id, content_id = uuid4(), uuid4(), uuid4()
    now = datetime.now(timezone.utc)

    job = SimpleNamespace(
        id=job_id,
        company_id=company_id,
        status=JobStatus.awaiting_review,
        title="My Company Tour Christmas Celebration",
        topic="Team holiday celebration at Pragati IT Park",
        tone="professional",
        audience="general",
        keywords=[],
        source_context_text=None,
        regeneration_count=0,
    )
    content = SimpleNamespace(
        id=content_id,
        job_id=job_id,
        company_id=company_id,
        type="social_post",
        title=job.title,
        long_text="Long text",
        platform_contents=[
            {
                "platform": "instagram",
                "text": "Original Instagram text",
                "hashtags": ["OldTag"],
                "character_count": 23,
            }
        ],
        image_variants=[],
        primary_image_id=None,
        safety_check_passed=True,
        safety_flags=[],
        created_at=now,
        updated_at=now,
    )
    brand_kit = SimpleNamespace(
        company_id=company_id, company_name="My Company", tagline=None,
        tone="friendly", use_openai_only=False,
    )

    job_res = MagicMock(); job_res.scalar_one_or_none.return_value = job
    content_res = MagicMock(); content_res.scalar_one_or_none.return_value = content
    brand_res = MagicMock(); brand_res.scalar_one_or_none.return_value = brand_kit
    mock_db = AsyncMock()
    mock_db.execute.side_effect = [job_res, content_res, brand_res]

    async def fake_text(**kwargs):
        return "Fresh Christmas celebration caption!", [
            {"role": "assistant", "content": "Fresh Christmas celebration caption!"}
        ]

    monkeypatch.setattr(review_endpoint, "regenerate_platform_text", fake_text)
    monkeypatch.setattr(review_endpoint, "regenerate_platform_hashtags", hashtags_impl)

    req = RegeneratePlatformTextRequest(
        platform=Platform.instagram,
        feedback="Make it festive",
        current_text="Original Instagram text",
    )
    res = await review_endpoint.regenerate_single_platform_text(
        job_id=job_id,
        request=req,
        current_company=SimpleNamespace(id=company_id),
        db=mock_db,
    )
    return res, content


@pytest.mark.asyncio
async def test_regenerate_text_endpoint_updates_hashtags(monkeypatch):
    async def fake_hashtags(**kwargs):
        assert kwargs["platform"] == "instagram"
        assert kwargs["text"] == "Fresh Christmas celebration caption!"
        assert kwargs["title"] == "My Company Tour Christmas Celebration"
        assert kwargs["topic"] == "Team holiday celebration at Pragati IT Park"
        return ["Christmas", "Celebration"]

    res, content = await _run_regen_endpoint(monkeypatch, fake_hashtags)

    (ig,) = res.content.platform_contents
    assert ig.text == "Fresh Christmas celebration caption!"
    assert ig.hashtags == ["Christmas", "Celebration"]
    assert content.platform_contents[0]["hashtags"] == ["Christmas", "Celebration"]


@pytest.mark.asyncio
async def test_regenerate_text_endpoint_keeps_hashtags_when_hashtag_gen_fails(monkeypatch):
    async def failing_hashtags(**kwargs):
        raise RuntimeError("hashtag service down")

    res, content = await _run_regen_endpoint(monkeypatch, failing_hashtags)

    (ig,) = res.content.platform_contents
    assert ig.text == "Fresh Christmas celebration caption!"
    assert ig.hashtags == ["OldTag"]
