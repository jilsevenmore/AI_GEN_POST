"""Tests for Brand Kit integration into image generation prompts/logo input.

Covers:
- _build_image_prompt naturally integrates company_name, tagline, address,
  colors, tone, and logo into the visual composition (no corner overlays).
- The removed "Do NOT draw ... leave clean uncluttered space" instruction is gone.
- include_address is threaded from _generate_single_image into _build_image_prompt.
- _generate_single_image passes brand.logo_url as an image input to
  _call_sunburst_api when include_logo is True, and None otherwise.
"""
import pytest
from unittest.mock import AsyncMock, patch
from uuid import uuid4

from app.services.ai.nodes.generate_image import (
    _build_image_prompt,
    _generate_single_image,
    _call_sunburst_api,
    _prompt_depicts_people,
)
from app.services.ai.state import BrandKitData, ImageBrief, JobInput


def _make_brand(**overrides):
    data = dict(
        company_name="Acme Inc.",
        tagline="Smart software, simply.",
        address="123 Main St, Springfield, IL 62701",
        logo_url="https://example.com/logo.png",
        primary_color="#FF0000",
        secondary_color="#00FF00",
        tone="Friendly",
        use_openai_only=False,
    )
    data.update(overrides)
    return BrandKitData(**data)


def test_build_image_prompt_integrates_company_name_naturally():
    brand = _make_brand()
    prompt = _build_image_prompt(
        "A modern office scene",
        "1:1",
        brand,
        include_logo=True,
        include_address=True,
        include_company_name=True,
    )
    assert "Acme Inc." in prompt
    assert "typography" in prompt or "signage" in prompt or "badge" in prompt
    # No corner overlay / reserved space instruction
    assert "clean uncluttered space" not in prompt
    assert "corner" not in prompt.lower()
    assert "Do NOT draw" not in prompt


def test_build_image_prompt_excludes_company_name_when_flag_false():
    brand = _make_brand()
    prompt = _build_image_prompt(
        "A modern office scene",
        "1:1",
        brand,
        include_logo=False,
        include_address=False,
        include_company_name=False,
    )
    assert "Acme Inc." not in prompt


def test_build_image_prompt_includes_address_naturally():
    brand = _make_brand()
    prompt = _build_image_prompt(
        "A storefront",
        "4:5",
        brand,
        include_logo=True,
        include_address=True,
        include_company_name=True,
    )
    assert "123 Main St" in prompt
    assert "footer" in prompt.lower() or "banner" in prompt.lower()


def test_build_image_prompt_address_is_scene_adaptive_not_cutout():
    brand = _make_brand()
    prompt = _build_image_prompt(
        "A festive celebration scene",
        "4:5",
        brand,
        include_logo=True,
        include_address=True,
        include_company_name=True,
    )
    lowered = prompt.lower()
    assert "123 Main St" in prompt
    assert "footer" in lowered or "banner" in lowered
    # Scene-adaptive placement, explicitly against pasted-box rendering
    assert "never rendered as a pasted white cutout box" in lowered
    assert "rectangular card" in lowered
    assert "map-pin sticker" in lowered
    assert "matching typography" in lowered
    # Critical constraints from the existing brand-integration tests
    assert "corner" not in lowered
    assert "clean uncluttered space" not in prompt
    assert "Do NOT draw" not in prompt


def test_build_image_prompt_excludes_address_when_flag_false():
    brand = _make_brand()
    prompt = _build_image_prompt(
        "A storefront",
        "4:5",
        brand,
        include_logo=True,
        include_address=False,
        include_company_name=True,
    )
    assert "123 Main St" not in prompt


def test_build_image_prompt_includes_tagline_and_colors():
    brand = _make_brand()
    prompt = _build_image_prompt(
        "A scene",
        "1:1",
        brand,
        include_logo=True,
        include_address=True,
        include_company_name=True,
    )
    assert "Smart software, simply." in prompt
    assert "#FF0000" in prompt
    assert "#00FF00" in prompt
    assert "Friendly" in prompt


def test_build_image_prompt_integrates_logo_when_provided():
    brand = _make_brand()
    prompt = _build_image_prompt(
        "A scene",
        "1:1",
        brand,
        include_logo=True,
        include_address=True,
        include_company_name=True,
        logo_url="https://example.com/logo.png",
    )
    assert "logo" in prompt.lower()
    assert "blend" in prompt.lower() or "blended" in prompt.lower()
    assert "corner sticker" not in prompt.lower()


def test_build_image_prompt_no_logo_url_when_include_logo_false():
    brand = _make_brand()
    prompt = _build_image_prompt(
        "A scene",
        "1:1",
        brand,
        include_logo=False,
        include_address=True,
        include_company_name=True,
        logo_url=None,
    )
    assert "logo" not in prompt.lower()


def test_build_image_prompt_company_name_must_appear_and_tagline_not_repeated():
    brand = _make_brand()
    prompt = _build_image_prompt(
        "A branded delivery van outside the office",
        "1:1",
        brand,
        include_logo=True,
        include_address=True,
        include_company_name=True,
        logo_url="https://example.com/logo.png",
    )
    # Company name must be visibly rendered as part of the scene
    assert "MUST appear visibly and legibly" in prompt
    assert "main signage" in prompt
    # Tagline: at most once, never repeated, company name more prominent
    assert "at most once" in prompt
    assert "never repeat it across multiple signs, vehicles, or objects" in prompt
    assert "more prominent than the tagline" in prompt
    # Logo placed cleanly once, not duplicated
    assert "Place the logo cleanly once" in prompt
    assert "do not duplicate the logo" in prompt.lower()
    # Critical constraints from the existing brand-integration tests
    assert "corner" not in prompt.lower()
    assert "clean uncluttered space" not in prompt
    assert "Do NOT draw" not in prompt
    assert "typography" in prompt and "signage" in prompt and "badge" in prompt
    assert "blended" in prompt.lower()


def test_build_image_prompt_tagline_at_most_once_without_company_name():
    brand = _make_brand()
    prompt = _build_image_prompt(
        "A scene",
        "1:1",
        brand,
        include_logo=False,
        include_address=False,
        include_company_name=False,
    )
    assert "at most once" in prompt
    assert "more prominent than the tagline" not in prompt


def test_build_image_prompt_no_tagline_instruction_when_tagline_unset():
    brand = _make_brand(tagline=None)
    prompt = _build_image_prompt(
        "A scene",
        "1:1",
        brand,
        include_logo=False,
        include_address=False,
        include_company_name=True,
    )
    assert "MUST appear visibly and legibly" in prompt
    assert "at most once" not in prompt


@pytest.mark.asyncio
async def test_generate_single_image_passes_logo_url_when_include_logo(monkeypatch):
    captured = {}

    async def fake_api(prompt, size, reference_images, logo_url=None):
        captured["logo_url"] = logo_url
        captured["prompt"] = prompt
        return "https://example.com/out.png"

    monkeypatch.setattr(
        "app.services.ai.nodes.generate_image._call_sunburst_api", fake_api
    )

    brand = _make_brand()
    job = JobInput(
        job_id=uuid4(),
        company_id=uuid4(),
        type="post",
        title="T",
        topic="topic",
        include_logo=True,
        include_address=True,
        include_company_name=True,
    )

    await _generate_single_image(
        prompt="A scene",
        aspect_ratio="1:1",
        reference_images=[],
        is_primary=True,
        brand=brand,
        platforms=["instagram"],
        include_logo=job.include_logo,
        include_address=job.include_address,
        include_company_name=job.include_company_name,
    )

    assert captured["logo_url"] == str(brand.logo_url)
    assert "Acme Inc." in captured["prompt"]
    assert "123 Main St" in captured["prompt"]


@pytest.mark.asyncio
async def test_generate_single_image_logo_url_none_when_include_logo_false(monkeypatch):
    captured = {}

    async def fake_api(prompt, size, reference_images, logo_url=None):
        captured["logo_url"] = logo_url
        return "https://example.com/out.png"

    monkeypatch.setattr(
        "app.services.ai.nodes.generate_image._call_sunburst_api", fake_api
    )

    brand = _make_brand()
    await _generate_single_image(
        prompt="A scene",
        aspect_ratio="1:1",
        reference_images=[],
        is_primary=True,
        brand=brand,
        platforms=["instagram"],
        include_logo=False,
        include_address=True,
        include_company_name=False,
    )

    assert captured["logo_url"] is None


@pytest.mark.asyncio
async def test_generate_single_image_logo_url_none_when_brand_has_no_logo(monkeypatch):
    captured = {}

    async def fake_api(prompt, size, reference_images, logo_url=None):
        captured["logo_url"] = logo_url
        return "https://example.com/out.png"

    monkeypatch.setattr(
        "app.services.ai.nodes.generate_image._call_sunburst_api", fake_api
    )

    brand = _make_brand(logo_url=None)
    await _generate_single_image(
        prompt="A scene",
        aspect_ratio="1:1",
        reference_images=[],
        is_primary=True,
        brand=brand,
        platforms=["instagram"],
        include_logo=True,
        include_address=True,
        include_company_name=True,
    )

    assert captured["logo_url"] is None


@pytest.mark.asyncio
async def test_generate_single_image_includes_address_flag_in_prompt(monkeypatch):
    """Verify include_address flows into _build_image_prompt via address appearing."""
    captured = {}

    async def fake_api(prompt, size, reference_images, logo_url=None):
        captured["prompt"] = prompt
        return "https://example.com/out.png"

    monkeypatch.setattr(
        "app.services.ai.nodes.generate_image._call_sunburst_api", fake_api
    )

    brand = _make_brand()
    # include_address=True -> address should appear in prompt
    await _generate_single_image(
        prompt="A scene",
        aspect_ratio="1:1",
        reference_images=[],
        is_primary=True,
        brand=brand,
        platforms=["instagram"],
        include_logo=True,
        include_address=True,
        include_company_name=True,
    )
    assert "123 Main St" in captured["prompt"]

    # include_address=False -> address should not appear
    captured.clear()
    await _generate_single_image(
        prompt="A scene",
        aspect_ratio="1:1",
        reference_images=[],
        is_primary=True,
        brand=brand,
        platforms=["instagram"],
        include_logo=True,
        include_address=False,
        include_company_name=True,
    )
    assert "123 Main St" not in captured["prompt"]


# ── Anti-cloning guidance for group/team images ──────────────────────────────

@pytest.mark.parametrize(
    "text",
    [
        "Group photo of our team celebrating a product launch",
        "A team of colleagues in a modern office meeting",
        "Employees and staff at the annual office celebration",
        "Family dinner with friends at home",
        "Crowd of people at a community event",
        "Two women and a man presenting in a meeting",
        # Event/group scenes that never say "people" or "team" explicitly
        "Annual office party",
        "Conference attendees networking between sessions",
        "Workshop participants collaborating around a table",
        "School students in a classroom",
        "Children and kids playing in a park",
        "Audience watching a live presentation",
        "Wedding guests mingling at the reception",
        "Community gathering of members in the town hall",
        "Developers pair programming at a whiteboard",
        "Engineers reviewing plans on site",
    ],
)
def test_prompt_depicts_people_detects_people_scenes(text):
    assert _prompt_depicts_people(text) is True


@pytest.mark.parametrize(
    "text",
    [
        "A pure product shot of wireless headphones on a pedestal",
        "Software dashboard UI graphic with analytics charts",
        "Software dashboard UI",
        "A modern office scene",
        "Empty storefront exterior at dusk",
        # "party" inside "third-party" must not false-trigger
        "Third-party API integration diagram",
        "Third party payment gateway illustration",
        "",
    ],
)
def test_prompt_depicts_people_ignores_non_people_scenes(text):
    assert _prompt_depicts_people(text) is False


def test_build_image_prompt_adds_anti_cloning_for_team_scene():
    brand = _make_brand()
    prompt = _build_image_prompt(
        "Group photo of our team celebrating a launch with colleagues",
        "4:5",
        brand,
        platforms=["instagram", "linkedin"],
        reference_images=[{"role": "style", "description": "bright airy lighting"}],
        include_logo=True,
        include_address=True,
        include_company_name=True,
        logo_url="https://example.com/logo.png",
    )
    # Anti-cloning guidance present
    assert "never duplicate or clone faces" in prompt
    assert "3-5 distinct individuals" in prompt
    assert "varied" in prompt
    assert "hairstyles" in prompt
    assert "eyewear" in prompt
    # Brand-kit behaviour preserved alongside it
    assert "Acme Inc." in prompt
    assert "123 Main St" in prompt
    assert "Smart software, simply." in prompt
    assert "#FF0000" in prompt
    assert "#00FF00" in prompt
    assert "Friendly" in prompt
    assert "bright airy lighting" in prompt
    assert "Instagram" in prompt and "Linkedin" in prompt


@pytest.mark.parametrize(
    "base_prompt",
    [
        "A pure product shot of wireless headphones on a pedestal, studio lighting",
        "Software dashboard UI graphic showing analytics charts and graphs",
    ],
)
def test_build_image_prompt_no_people_guidance_for_non_people_scenes(base_prompt):
    brand = _make_brand()
    prompt = _build_image_prompt(
        base_prompt,
        "1:1",
        brand,
        include_logo=False,
        include_address=False,
        include_company_name=False,
    )
    assert "never duplicate or clone faces" not in prompt
    assert "distinct individuals" not in prompt


def test_image_brief_prompt_formats_cleanly_and_keeps_json_schema():
    import json

    from app.services.ai.nodes.expand_prompt import IMAGE_BRIEF_PROMPT

    context = {
        "type": "post",
        "title": "Meet the Team",
        "topic": "Our team celebrating a launch",
        "image_description": "Happy team photo in the office",
        "platforms": "instagram, linkedin",
        "company_name": "Acme Inc.",
        "primary_color": "#FF0000",
        "secondary_color": "#00FF00",
    }
    formatted = IMAGE_BRIEF_PROMPT.format(**context)

    # Placeholders substituted, none left behind
    assert "Meet the Team" in formatted
    for placeholder in ("{type}", "{title}", "{topic}", "{image_description}", "{platforms}"):
        assert placeholder not in formatted

    # People & Group Composition Rules present in the formatted prompt
    assert "People & Group Composition Rules" in formatted
    assert "3-5 clearly visible people" in formatted
    assert "unique facial features and bone structure" in formatted
    assert "no" in formatted.lower() and "duplicated" in formatted.lower()
    assert "Avoid scene clutter" in formatted
    assert "mid-20s to 40s" in formatted

    # Event, Cultural & Mood Adaptation Rules present in the formatted prompt
    assert "Event, Cultural & Mood Adaptation Rules" in formatted
    assert "cultural and spiritual meaning" in formatted
    assert "Never depict Western birthday cakes" in formatted
    assert "Hazarat Ali's Birthday" in formatted
    assert "Martyrs' Day" in formatted
    assert "Clean text hierarchy" in formatted

    # Existing JSON output schema unchanged and still valid JSON after formatting
    schema_text = formatted[formatted.index("\n{\n") + 1:]
    schema = json.loads(schema_text)
    assert set(schema) == {
        "prompt",
        "style_keywords",
        "composition_guidance",
        "aspect_ratio",
        "reference_roles",
    }
