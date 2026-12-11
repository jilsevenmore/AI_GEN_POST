from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

import pytest
from langchain_core.messages import AIMessage, HumanMessage

from app.api.v1.endpoints import review as review_endpoint
from app.schemas.common import JobStatus, Platform, RegeneratePlatformTextRequest
from app.services.ai import router as router_module
from app.services.ai.nodes import adapt_platforms


def test_model_router_only_sets_json_response_format_when_required():
    r = router_module.ModelRouter()
    cfg = router_module.ModelConfig(
        name="test-model",
        provider=router_module.ModelProvider.OPENROUTER_FREE,
        api_key="test-key",
        base_url="https://openrouter.ai/api/v1",
        supports_json=True,
    )
    plain_llm = r._create_chat_model(cfg, require_json=False)
    json_llm = r._create_chat_model(cfg, require_json=True)

    assert "response_format" not in (plain_llm.model_kwargs or {})
    assert (json_llm.model_kwargs or {}).get("response_format") == {"type": "json_object"}


@pytest.mark.asyncio
async def test_model_router_rejects_empty_json_stub(monkeypatch):
    r = router_module.ModelRouter()
    cfg = router_module.ModelConfig(
        name="test-model",
        provider=router_module.ModelProvider.OPENROUTER_FREE,
        api_key="test-key",
        base_url="https://openrouter.ai/api/v1",
        supports_json=True,
    )
    fake_model = SimpleNamespace(ainvoke=AsyncMock(return_value=AIMessage(content='{"": ""}')))
    monkeypatch.setattr(r, "_create_chat_model", lambda *args, **kwargs: fake_model)

    with pytest.raises(ValueError, match="degenerate JSON"):
        await r._try_model(cfg, [HumanMessage(content="hi")], require_json=False, require_tools=False)


@pytest.mark.asyncio
async def test_regenerate_platform_text_caps_memory_to_10_messages_and_ignores_stub(monkeypatch):
    fake_result = SimpleNamespace(
        generations=[SimpleNamespace(text="```\nFresh Instagram caption!\n```")]
    )
    fake_router = SimpleNamespace(ainvoke=AsyncMock(return_value=fake_result))
    monkeypatch.setattr(adapt_platforms, "get_model_router", lambda: fake_router)

    # 12 prior messages (should be trimmed to last 10 before invoking LLM, and stored history capped at 10)
    prior_history = [
        {"role": "user" if i % 2 == 0 else "assistant", "content": f"msg-{i}"}
        for i in range(12)
    ]

    updated, updated_history = await adapt_platforms.regenerate_platform_text(
        platform="instagram",
        current_text='{"": ""}',
        feedback="Make it punchier",
        title="Data Launch",
        topic="Databases",
        long_text="Core article text about databases.",
        chat_history=prior_history,
        company_name="Catz",
        company_openai_only=True,
    )

    assert updated == "Fresh Instagram caption!"
    assert len(updated_history) == 10
    assert updated_history[-2] == {"role": "user", "content": "Make it punchier"}
    assert updated_history[-1] == {"role": "assistant", "content": "Fresh Instagram caption!"}

    fake_router.ainvoke.assert_awaited_once()
    args, kwargs = fake_router.ainvoke.call_args
    sent_messages = args[0]
    # SystemMessage + 10 prior history messages + 1 new HumanMessage = 12 messages
    assert len(sent_messages) == 12
    assert sent_messages[1].content == "msg-2"
    assert sent_messages[10].content == "msg-11"
    assert kwargs["require_json"] is False
    assert kwargs["company_openai_only"] is True


@pytest.mark.asyncio
async def test_regenerate_single_platform_text_persists_per_platform_memory(monkeypatch):
    job_id = uuid4()
    company_id = uuid4()
    content_id = uuid4()
    now = datetime.now(timezone.utc)

    job = SimpleNamespace(
        id=job_id,
        company_id=company_id,
        status=JobStatus.awaiting_review,
        title="Data Post",
        topic="Databases",
        tone="professional",
        audience="developers",
        keywords=["sql", "nosql"],
        source_context_text=None,
        regeneration_count=0,
    )
    content = SimpleNamespace(
        id=content_id,
        job_id=job_id,
        company_id=company_id,
        type="social_post",
        title="Data Post",
        long_text="Long text",
        platform_contents=[
            {
                "platform": "facebook",
                "text": "Original Facebook text",
                "hashtags": ["Data"],
                "character_count": 22,
                "chat_history": [{"role": "assistant", "content": "Original Facebook text"}],
            },
            {
                "platform": "instagram",
                "text": "Original Instagram text",
                "hashtags": ["Data", "Tech"],
                "character_count": 23,
            },
        ],
        image_variants=[],
        primary_image_id=None,
        safety_check_passed=True,
        safety_flags=[],
        created_at=now,
        updated_at=now,
    )
    brand_kit = SimpleNamespace(
        company_id=company_id,
        company_name="Catz",
        tagline="Build faster",
        tone="friendly",
        use_openai_only=False,
    )

    job_res = MagicMock()
    job_res.scalar_one_or_none.return_value = job
    content_res = MagicMock()
    content_res.scalar_one_or_none.return_value = content
    brand_res = MagicMock()
    brand_res.scalar_one_or_none.return_value = brand_kit

    mock_db = AsyncMock()
    mock_db.execute.side_effect = [job_res, content_res, brand_res]

    new_ig_history = [
        {"role": "assistant", "content": "Original Instagram text"},
        {"role": "user", "content": "Add a CTA"},
        {"role": "assistant", "content": "Updated Instagram caption with CTA!"},
    ]

    async def fake_regen(**kwargs):
        assert kwargs["platform"] == "instagram"
        assert kwargs["current_text"] == "Edited Instagram draft"
        assert kwargs["feedback"] == "Add a CTA"
        assert kwargs["chat_history"] == []
        assert kwargs["long_text"] == "Long text"
        return "Updated Instagram caption with CTA!", new_ig_history

    monkeypatch.setattr(review_endpoint, "regenerate_platform_text", fake_regen)

    async def fake_hashtags(**kwargs):
        assert kwargs["platform"] == "instagram"
        assert kwargs["text"] == "Updated Instagram caption with CTA!"
        assert kwargs["title"] == "Data Post"
        assert kwargs["topic"] == "Databases"
        assert kwargs["keywords"] == ["sql", "nosql"]
        assert kwargs["company_name"] == "Catz"
        return ["UpdatedCaption", "CTA"]

    monkeypatch.setattr(review_endpoint, "regenerate_platform_hashtags", fake_hashtags)

    req = RegeneratePlatformTextRequest(
        platform=Platform.instagram,
        feedback="Add a CTA",
        current_text="Edited Instagram draft",
    )
    res = await review_endpoint.regenerate_single_platform_text(
        job_id=job_id,
        request=req,
        current_company=SimpleNamespace(id=company_id),
        db=mock_db,
    )

    assert len(res.content.platform_contents) == 2
    fb = next(p for p in res.content.platform_contents if p.platform == Platform.facebook)
    ig = next(p for p in res.content.platform_contents if p.platform == Platform.instagram)
    assert fb.text == "Original Facebook text"
    assert ig.text == "Updated Instagram caption with CTA!"
    assert ig.character_count == len("Updated Instagram caption with CTA!")
    # Hashtags are refreshed from the rewritten caption, not kept stale
    assert ig.hashtags == ["UpdatedCaption", "CTA"]
    assert content.platform_contents[1]["hashtags"] == ["UpdatedCaption", "CTA"]
    # Verify per-platform memory stored independently on content.platform_contents
    assert content.platform_contents[0]["chat_history"] == [
        {"role": "assistant", "content": "Original Facebook text"}
    ]
    assert content.platform_contents[1]["chat_history"] == new_ig_history
    mock_db.commit.assert_awaited_once()
