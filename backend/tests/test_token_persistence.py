import pytest
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4
from datetime import datetime, timezone

from app.services.publisher import BufferPublisher, persist_refreshed_channel_tokens


@pytest.mark.asyncio
async def test_persist_refreshed_channel_tokens_matches_decrypted_siblings(monkeypatch):
    from cryptography.fernet import Fernet
    from app.services import publisher as publisher_module

    pub = BufferPublisher(encryption_key=Fernet.generate_key())
    monkeypatch.setattr(publisher_module, "get_publisher", lambda: pub)

    company_id = uuid4()
    old_plain = "buffer_old_access_token"
    new_plain = "buffer_new_access_token"

    # Fernet produces different ciphertexts for the same plaintext token
    fb_old_enc = pub._encrypt(old_plain)
    ig_old_enc = pub._encrypt(old_plain)
    assert fb_old_enc != ig_old_enc

    fb_new_enc = pub._encrypt(new_plain)
    new_refresh_enc = pub._encrypt("buffer_new_refresh")

    fb_channel = SimpleNamespace(
        id=uuid4(),
        company_id=company_id,
        access_token_encrypted=fb_new_enc,
        refresh_token_encrypted=new_refresh_enc,
        token_expires_at=datetime.now(timezone.utc),
    )
    ig_channel = SimpleNamespace(
        id=uuid4(),
        company_id=company_id,
        access_token_encrypted=ig_old_enc,
        refresh_token_encrypted=pub._encrypt("old_refresh"),
        token_expires_at=datetime.now(timezone.utc),
    )

    mock_scalars = MagicMock()
    mock_scalars.all.return_value = [fb_channel, ig_channel]
    mock_select_result = MagicMock()
    mock_select_result.scalars.return_value = mock_scalars

    mock_db = AsyncMock()
    mock_db.execute.side_effect = [mock_select_result, MagicMock()]

    await persist_refreshed_channel_tokens(mock_db, fb_channel, fb_old_enc)

    assert mock_db.execute.call_count == 2
    update_stmt = mock_db.execute.call_args_list[1].args[0]
    compiled_params = update_stmt.compile().params
    # Both fb_channel.id and ig_channel.id must be included in the WHERE IN clause
    in_ids = next(v for v in compiled_params.values() if isinstance(v, (list, tuple)))
    assert set(in_ids) == {fb_channel.id, ig_channel.id}
    # Must disable synchronize_session so async ORM instances are not expired (prevents MissingGreenlet)
    assert update_stmt.get_execution_options().get("synchronize_session") is False


@pytest.mark.asyncio
async def test_validate_publish_request_allows_partially_published_retry():
    from app.api.v1.endpoints.publish import _validate_publish_request
    from app.schemas.common import PublishRequest

    company_id = uuid4()
    content_id = uuid4()
    channel_id = uuid4()

    content = SimpleNamespace(id=content_id, company_id=company_id)
    channel = SimpleNamespace(id=channel_id, company_id=company_id, account_name="Abit test", is_active=True)

    content_res = MagicMock()
    content_res.scalar_one_or_none.return_value = content

    approved_res = MagicMock()
    approved_res.scalar_one_or_none.return_value = content  # e.g. job.status == "published"

    channels_scalars = MagicMock()
    channels_scalars.all.return_value = [channel]
    channels_res = MagicMock()
    channels_res.scalars.return_value = channels_scalars

    existing_scalars = MagicMock()
    existing_scalars.all.return_value = []
    existing_res = MagicMock()
    existing_res.scalars.return_value = existing_scalars

    mock_db = AsyncMock()
    mock_db.execute.side_effect = [content_res, approved_res, channels_res, existing_res]

    req = PublishRequest(content_id=content_id, channel_ids=[channel_id])
    got_content, got_channels = await _validate_publish_request(req, SimpleNamespace(id=company_id), mock_db)

    assert got_content is content
    assert got_channels == [channel]
    first_approved_stmt = mock_db.execute.call_args_list[1].args[0]
    compiled_sql = str(first_approved_stmt.compile(compile_kwargs={"literal_binds": True}))
    assert "'published'" in compiled_sql
