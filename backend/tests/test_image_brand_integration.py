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
