"""Tests for SEO keyword generation noise filtering.

Covers:
- _fallback_keywords strips Google Calendar / metadata boilerplate
  (Topic:, Occasion:, Date:, Context:, observance/settings lines) and only
  adds generic marketing terms when topic signal is very thin.
- _generate_ai_keywords goes through get_model_router, returns clean
  deduplicated keywords, and falls back cleanly on router failure.
"""
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from app.services import seo_service as seo_module
from app.services.seo_service import SEOService

PONGAL_INPUT = (
    "Topic: Occasion: Pongal\n"
    "Date: 2027-01-15\n"
    "Context: Observance\n"
    "To hide observances, go to Google Calendar Settings > Holidays in India\n"
    "Additional Prompt: write keywords"
)

BANNED = [
    "topic:", "occasion:", "date:", "2027-01-15", "context:", "observance",
    "google", "calendar", "settings", "hide", "additional", "prompt:",
]


def _service():
    return SEOService(db=None)


def test_fallback_keywords_pongal_calendar_input_is_clean():
    keywords = _service()._fallback_keywords(PONGAL_INPUT, ["instagram"], 25)

    assert "pongal" in keywords
    for banned in BANNED:
        assert banned not in keywords
        assert all(banned not in kw for kw in keywords)


def test_fallback_keywords_no_generics_when_topic_is_rich():
    text = (
        "Pongal harvest festival celebration Tamil Nadu traditional "
        "sweet pongal dish cooking family traditions"
    )
    keywords = _service()._fallback_keywords(text, ["instagram"], 25)

    assert "pongal" in keywords
    assert len(keywords) >= 5
    assert all("marketing" not in kw for kw in keywords)


def test_fallback_keywords_generics_only_top_up_thin_topics():
    keywords = _service()._fallback_keywords("Pongal", ["instagram"], 25)
    # 1 topic keyword -> topped up to 5 with minimal generics
    assert keywords[0] == "pongal"
    assert len(keywords) == 5
    assert any("marketing" in kw for kw in keywords)


def test_fallback_keywords_strips_labels_and_punctuation():
    keywords = _service()._fallback_keywords(
        "Topic: Everest Base Camp Trek! Date: 2026-05-01 (guided)", ["linkedin"], 25
    )
    assert "everest" in keywords
    assert "topic:" not in keywords
    assert all(":" not in kw and "!" not in kw and "(" not in kw for kw in keywords)


@pytest.mark.asyncio
async def test_generate_ai_keywords_uses_router_and_cleans_output(monkeypatch):
    fake_result = SimpleNamespace(
        generations=[SimpleNamespace(text="#Pongal, pongal, Pongal Wishes!, harvest festival,, Pongal 2027.")]
    )
    fake_router = SimpleNamespace(ainvoke=AsyncMock(return_value=fake_result))
    monkeypatch.setattr(seo_module, "get_model_router", lambda: fake_router)

    keywords = await _service()._generate_ai_keywords(
        combined_text=PONGAL_INPUT,
        audience="general audience",
        platforms=["instagram"],
        number_of_keywords=25,
    )

    assert keywords == ["Pongal", "Pongal Wishes", "harvest festival", "Pongal 2027"]
    _, kwargs = fake_router.ainvoke.call_args
    assert kwargs["require_json"] is False
    # Prompt handed to the model carries the topic-agnostic instructions
    sent = fake_router.ainvoke.call_args.args[0]
    prompt_text = sent[-1].content
    assert "Pongal" in prompt_text
    assert "strictly relevant" in prompt_text


@pytest.mark.asyncio
async def test_generate_ai_keywords_falls_back_on_router_failure(monkeypatch):
    fake_router = SimpleNamespace(ainvoke=AsyncMock(side_effect=RuntimeError("router down")))
    monkeypatch.setattr(seo_module, "get_model_router", lambda: fake_router)

    keywords = await _service()._generate_ai_keywords(
        combined_text=PONGAL_INPUT,
        audience="general audience",
        platforms=["instagram"],
        number_of_keywords=25,
    )

    assert "pongal" in keywords
    for banned in BANNED:
        assert all(banned not in kw for kw in keywords)


@pytest.mark.asyncio
async def test_generate_ai_keywords_falls_back_on_empty_response(monkeypatch):
    fake_result = SimpleNamespace(generations=[SimpleNamespace(text="  ")])
    fake_router = SimpleNamespace(ainvoke=AsyncMock(return_value=fake_result))
    monkeypatch.setattr(seo_module, "get_model_router", lambda: fake_router)

    keywords = await _service()._generate_ai_keywords(
        combined_text=PONGAL_INPUT,
        audience="general audience",
        platforms=["instagram"],
        number_of_keywords=25,
    )
    assert "pongal" in keywords
