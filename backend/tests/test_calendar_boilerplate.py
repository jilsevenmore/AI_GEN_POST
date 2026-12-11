"""Tests that Google Calendar boilerplate never leaks into generated posts.

Regression coverage for a Review-page caption that echoed raw calendar
source context ("Context: Observance / To hide observances, go to Google
Calendar Settings > Holidays in India") plus metadata hashtags
(#Occasion, #Date) when the LLM stages fell back.
"""
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest

from app.services.ai.nodes import adapt_platforms, generate_text as generate_text_module
from app.services.ai.nodes.adapt_platforms import _create_fallback_adaptations, _extract_hashtags
from app.services.ai.nodes.expand_prompt import _prepare_source_context
from app.services.ai.nodes.generate_text import _source_context_block, generate_text_node
from app.services.ai.state import BrandKitData, GenerationState, JobInput, TextBrief
from app.services.source_extractor import strip_calendar_boilerplate

BOILERPLATE_CONTEXT = (
    "Occasion: Pongal\n"
    "Date: 2027-01-15\n"
    "Context: Observance\n"
    "To hide observances, go to Google Calendar Settings > Holidays in India"
)

BANNED_SUBSTRINGS = [
    "observance", "settings", "google calendar", "2027-01-15",
    "occasion:", "date:", "context:",
]


def test_strip_calendar_boilerplate_removes_boilerplate_keeps_meaningful():
    mixed = "Community feast at the temple\nTo hide holidays, go to Google Calendar Settings > Holidays in India."
    assert strip_calendar_boilerplate(mixed) == "Community feast at the temple"

    assert strip_calendar_boilerplate("Observance") == ""
    assert strip_calendar_boilerplate("Public holiday") == ""
    assert strip_calendar_boilerplate("To hide observances, go to Google Calendar Settings > Holidays in India.") == ""


def test_source_context_blocks_strip_boilerplate():
    # The "hide observances" sentence is gone; meaningful grounding
    # (Occasion/Date lines) remains for the LLM to use properly
    for block in (
        _prepare_source_context(BOILERPLATE_CONTEXT),
        _source_context_block(BOILERPLATE_CONTEXT),
        adapt_platforms._source_context_block(BOILERPLATE_CONTEXT),
    ):
        assert "Pongal" in block
        lowered = block.lower()
        assert "observance" not in lowered
        assert "settings" not in lowered
        assert "hide" not in lowered

    mixed = BOILERPLATE_CONTEXT + "\nFamilies cook sweet pongal in new clay pots."
    for block in (_prepare_source_context(mixed), _source_context_block(mixed)):
        assert "sweet pongal" in block
        lowered = block.lower()
        assert "observance" not in lowered
        assert "settings" not in lowered


@pytest.mark.asyncio
async def test_generate_text_fallback_does_not_echo_calendar_context(monkeypatch):
    """LLM failure fallback must produce a clean sentence, not raw topic lines."""
    fake_router = SimpleNamespace(ainvoke=AsyncMock(side_effect=RuntimeError("model unavailable")))
    monkeypatch.setattr(generate_text_module, "get_model_router", lambda: fake_router)

    job_input = JobInput(
        job_id=uuid4(),
        company_id=uuid4(),
        type="post",
        title="Pongal",
        topic=BOILERPLATE_CONTEXT,
        keywords=[],
        source_context=BOILERPLATE_CONTEXT,
    )
    state = GenerationState(
        job_input=job_input,
        brand_kit=BrandKitData(company_name="Evenmore test"),
        text_brief=TextBrief(outline="Outline", key_points=["point"], target_length=200, style_guidance="festive"),
    )

    await generate_text_node(state)

    assert state.generated_text == "Content about Pongal for Evenmore test."
    lowered = state.generated_text.lower()
    for banned in BANNED_SUBSTRINGS:
        assert banned not in lowered


def test_extract_hashtags_ignores_metadata_and_boilerplate():
    """Screenshot scenario: fallback caption text + noisy stored keywords."""
    caption = (
        "Content about Occasion: Pongal Date: 2027-01-15 Context: Observance "
        "To hide observances, go to Google Calendar Settings > Holidays in India for Evenmore test."
    )
    tags = _extract_hashtags(
        ["Occasion", "Date", "Pongal"],
        "Evenmore test",
        8,
        title="Pongal",
        topic=BOILERPLATE_CONTEXT,
        content_text=caption,
    )

    lowered = {t.lower() for t in tags}
    assert "pongal" in lowered
    assert "evenmoretest" in lowered
    assert lowered.isdisjoint({
        "occasion", "date", "context", "content", "observance", "observances",
        "google", "calendar", "settings", "hide", "holidays", "india",
    })


def test_fallback_adaptations_do_not_echo_boilerplate_into_caption():
    job = SimpleNamespace(
        platforms=["instagram"],
        keywords=["Occasion", "Date"],
        title="Pongal",
        topic=BOILERPLATE_CONTEXT,
    )
    brand = SimpleNamespace(company_name="Evenmore test")
    core = (
        "Content about Occasion: Pongal\n"
        "Date: 2027-01-15\n"
        "Context: Observance\n"
        "To hide observances, go to Google Calendar Settings > Holidays in India for Evenmore test."
    )

    adaptations = _create_fallback_adaptations(job, brand, core, core)

    (ig,) = adaptations
    lowered_text = ig.text.lower()
    assert "pongal" in lowered_text
    for banned in BANNED_SUBSTRINGS:
        assert banned not in lowered_text
    lowered_tags = {t.lower() for t in ig.hashtags}
    assert "occasion" not in lowered_tags
    assert "date" not in lowered_tags
