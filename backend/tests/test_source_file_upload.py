import pytest
import pytest_asyncio
from httpx import AsyncClient, ASGITransport
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool
from sqlalchemy import select
from uuid import uuid4
from datetime import datetime, timezone

from app.main import app
from app.db.session import Base, get_db
from app.core.dependencies import get_current_user, get_current_company
from app.models.job import Job
from app.models.company import Company
from app.models.user import User
from app.schemas.common import JobCreate, SourceFileUploadResponse

TEST_DATABASE_URL = "sqlite+aiosqlite:///:memory:"

# Single shared engine so all sessions see the same in-memory SQLite database
engine = create_async_engine(
    TEST_DATABASE_URL,
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,
)
TestingSessionLocal = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)

_SCHEMA_CREATED = False


async def ensure_schema():
    global _SCHEMA_CREATED
    if not _SCHEMA_CREATED:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        _SCHEMA_CREATED = True


@pytest_asyncio.fixture
async def db_session():
    await ensure_schema()
    async with TestingSessionLocal() as session:
        yield session


@pytest_asyncio.fixture
async def client(db_session):
    company = Company(id=uuid4(), name="Test Co", created_at=datetime.now(timezone.utc), updated_at=datetime.now(timezone.utc))
    user = User(id=uuid4(), email="test@example.com", hashed_password="x", company_id=company.id, is_active=True, is_superuser=False, created_at=datetime.now(timezone.utc), updated_at=datetime.now(timezone.utc))
    db_session.add(company)
    db_session.add(user)
    job = Job(
        id=uuid4(), company_id=company.id, user_id=user.id, type="blog", title="T", topic="topic",
        tone=None, audience=None, keywords=[], image_description=None, platforms=[],
        use_references=True, reference_image_ids=[], status="pending", progress=0,
        current_step="queued", regeneration_count=0,
        created_at=datetime.now(timezone.utc), updated_at=datetime.now(timezone.utc),
    )
    db_session.add(job)
    await db_session.commit()
    await db_session.refresh(job)
    await db_session.refresh(company)
    await db_session.refresh(user)

    async def override_get_db():
        yield db_session

    def override_get_current_user():
        return user

    def override_get_current_company():
        return company

    app.dependency_overrides[get_db] = override_get_db
    app.dependency_overrides[get_current_user] = override_get_current_user
    app.dependency_overrides[get_current_company] = override_get_current_company

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        yield (ac, job.id)

    app.dependency_overrides.clear()


@pytest.mark.asyncio
async def test_job_create_schema_accepts_source_context():
    data = JobCreate(
        type="blog", title="T", topic="topic",
        source_context="# Hello\nThis is source context.",
        source_file_name="notes.md",
        source_file_url="https://example.com/notes.md",
    )
    assert data.source_context == "# Hello\nThis is source context."
    assert data.source_file_name == "notes.md"
    assert data.source_file_url == "https://example.com/notes.md"


@pytest.mark.asyncio
async def test_source_file_upload_response_schema():
    resp = SourceFileUploadResponse(
        file_id=uuid4(),
        file_name="notes.md",
        file_url="https://example.com/notes.md",
        size_bytes=123,
        extracted_text_preview="# Hello",
        context_stored=True,
    )
    assert resp.context_stored is True
    assert resp.size_bytes == 123


@pytest.mark.asyncio
async def test_job_create_schema_accepts_instagram_fields():
    """JobCreate should accept Instagram post type and cover image URL."""
    data = JobCreate(
        type="blog", title="T", topic="Instagram marketing",
        platforms=["instagram"],
        instagram_post_type="story",
        instagram_cover_image_url="https://example.com/cover.jpg",
    )
    assert data.instagram_post_type == "story"
    assert data.instagram_cover_image_url == "https://example.com/cover.jpg"

    # Feed type
    data2 = JobCreate(
        type="blog", title="T", topic="Instagram feed",
        platforms=["instagram"],
        instagram_post_type="feed",
    )
    assert data2.instagram_post_type == "feed"
    assert data2.instagram_cover_image_url is None

    # Reel type
    data3 = JobCreate(
        type="blog", title="T", topic="Instagram reel",
        platforms=["instagram"],
        instagram_post_type="reel",
        instagram_cover_image_url="https://example.com/reel_cover.jpg",
    )
    assert data3.instagram_post_type == "reel"


# --- Endpoint tests using a fake (in-memory) session, no real database needed ---

class _FakeResult:
    def __init__(self, row):
        self._row = row

    def scalar_one_or_none(self):
        return self._row


class _FakeSession:
    """Minimal async session double: execute/commit/refresh are no-ops or return a row."""
    def __init__(self, job_row=None):
        self._job_row = job_row
        self.committed = False
        self.refreshed = None

    async def execute(self, *args, **kwargs):
        return _FakeResult(self._job_row)

    async def commit(self):
        self.committed = True

    async def refresh(self, obj):
        self.refreshed = obj


@pytest.mark.asyncio
async def test_upload_valid_md_with_fake_session():
    """Endpoint stores context + file fields and returns 201 (no real DB)."""
    from app.api.v1.endpoints.jobs import upload_source_file
    from fastapi import UploadFile
    import io

    job = Job(
        id=uuid4(), company_id=uuid4(), user_id=uuid4(), type="blog", title="T", topic="topic",
        tone=None, audience=None, keywords=[], image_description=None, platforms=[],
        use_references=True, reference_image_ids=[], status="pending", progress=0,
        current_step="queued", regeneration_count=0,
        created_at=datetime.now(timezone.utc), updated_at=datetime.now(timezone.utc),
    )
    session = _FakeSession(job_row=job)

    async def fake_user():
        return User(id=uuid4(), email="t@t.com", hashed_password="x", company_id=uuid4(), is_active=True, is_superuser=False, created_at=datetime.now(timezone.utc), updated_at=datetime.now(timezone.utc))

    async def fake_company():
        return Company(id=uuid4(), name="Co", created_at=datetime.now(timezone.utc), updated_at=datetime.now(timezone.utc))

    app.dependency_overrides[get_db] = lambda: session
    app.dependency_overrides[get_current_user] = fake_user
    app.dependency_overrides[get_current_company] = fake_company

    try:
        md = b"# Notes\n\nsource context here"
        upload_file = UploadFile(filename="notes.md", file=io.BytesIO(md), headers={"content-type": "text/markdown"})
        response = await upload_source_file(
            job_id=job.id, file=upload_file,
            current_user=await fake_user(), current_company=await fake_company(), db=session,
        )
        assert response.context_stored is True
        assert response.file_name == "notes.md"
        assert response.size_bytes == len(md)
        assert "# Notes" in response.extracted_text_preview

        # Context persisted on the job object
        assert job.source_file_name == "notes.md"
        assert job.source_context_text == md.decode("utf-8")
        assert job.source_file_url is not None
        assert session.committed is True
    finally:
        app.dependency_overrides.clear()


@pytest.mark.asyncio
async def test_upload_invalid_extension_with_fake_session():
    """Unsupported extension (.exe) -> 400 (fake session, no DB)."""
    from app.api.v1.endpoints.jobs import upload_source_file
    from fastapi import UploadFile
    from fastapi import HTTPException
    import io

    job = Job(
        id=uuid4(), company_id=uuid4(), user_id=uuid4(), type="blog", title="T", topic="topic",
        tone=None, audience=None, keywords=[], image_description=None, platforms=[],
        use_references=True, reference_image_ids=[], status="pending", progress=0,
        created_at=datetime.now(timezone.utc), updated_at=datetime.now(timezone.utc),
    )
    session = _FakeSession(job_row=job)

    async def fake_user():
        return User(id=uuid4(), email="t@t.com", hashed_password="x", company_id=uuid4(), is_active=True, is_superuser=False, created_at=datetime.now(timezone.utc), updated_at=datetime.now(timezone.utc))

    async def fake_company():
        return Company(id=uuid4(), name="Co", created_at=datetime.now(timezone.utc), updated_at=datetime.now(timezone.utc))

    app.dependency_overrides[get_db] = lambda: session
    app.dependency_overrides[get_current_user] = fake_user
    app.dependency_overrides[get_current_company] = fake_company

    try:
        upload_file = UploadFile(filename="data.exe", file=io.BytesIO(b"MZ\x90\x00"), headers={"content-type": "application/octet-stream"})
        try:
            await upload_source_file(
                job_id=job.id, file=upload_file,
                current_user=await fake_user(), current_company=await fake_company(), db=session,
            )
            assert False, "Expected HTTPException"
        except HTTPException as exc:
            assert exc.status_code == 400
            assert "Unsupported file type" in exc.detail
    finally:
        app.dependency_overrides.clear()


@pytest.mark.asyncio
async def test_upload_nonexistent_job_with_fake_session():
    """Missing job -> 404 (fake session returns None)."""
    from app.api.v1.endpoints.jobs import upload_source_file
    from fastapi import UploadFile, HTTPException
    import io

    session = _FakeSession(job_row=None)  # job not found

    async def fake_user():
        return User(id=uuid4(), email="t@t.com", hashed_password="x", company_id=uuid4(), is_active=True, is_superuser=False, created_at=datetime.now(timezone.utc), updated_at=datetime.now(timezone.utc))

    async def fake_company():
        return Company(id=uuid4(), name="Co", created_at=datetime.now(timezone.utc), updated_at=datetime.now(timezone.utc))

    app.dependency_overrides[get_db] = lambda: session
    app.dependency_overrides[get_current_user] = fake_user
    app.dependency_overrides[get_current_company] = fake_company

    try:
        upload_file = UploadFile(filename="notes.md", file=io.BytesIO(b"# hi"), headers={"content-type": "text/markdown"})
        try:
            await upload_source_file(
                job_id=uuid4(), file=upload_file,
                current_user=await fake_user(), current_company=await fake_company(), db=session,
            )
            assert False, "Expected HTTPException"
        except HTTPException as exc:
            assert exc.status_code == 404
    finally:
        app.dependency_overrides.clear()


# --- Tests for multi-format extraction (.pdf/.pptx/.docx/.csv) ---

def _make_text_pdf_bytes(text: str) -> bytes:
    """Build a minimal one-page PDF containing `text` (uncompressed stream)."""
    stream = f"BT /F1 24 Tf 72 720 Td ({text}) Tj ET".encode("utf-8")
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R "
        b"/Resources << /Font << /F1 5 0 R >> >> >>",
        b"<< /Length %d >>\nstream\n%s\nendstream" % (len(stream), stream),
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]
    out = bytearray(b"%PDF-1.4\n")
    offsets = []
    for i, obj in enumerate(objects, start=1):
        offsets.append(len(out))
        out += f"{i} 0 obj\n".encode() + obj + b"\nendobj\n"
    xref_pos = len(out)
    out += f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode()
    for off in offsets:
        out += f"{off:010d} 00000 n \n".encode()
    out += (
        f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\n"
        f"startxref\n{xref_pos}\n%%EOF"
    ).encode()
    return bytes(out)


def _make_blank_pdf_bytes() -> bytes:
    from pypdf import PdfWriter
    import io as _io

    writer = PdfWriter()
    writer.add_blank_page(width=612, height=792)
    buf = _io.BytesIO()
    writer.write(buf)
    return buf.getvalue()


def _make_pptx_bytes() -> bytes:
    import io as _io

    from pptx import Presentation
    from pptx.util import Inches

    prs = Presentation()
    slide = prs.slides.add_slide(prs.slide_layouts[6])  # blank
    textbox = slide.shapes.add_textbox(Inches(1), Inches(1), Inches(4), Inches(1))
    textbox.text_frame.text = "Quarterly Results Deck"
    table_shape = slide.shapes.add_table(2, 2, Inches(1), Inches(2.5), Inches(4), Inches(1))
    table = table_shape.table
    table.cell(0, 0).text = "Revenue"
    table.cell(0, 1).text = "100"
    table.cell(1, 0).text = "Growth"
    table.cell(1, 1).text = "12%"
    slide.notes_slide.notes_text_frame.text = "Speaker note about growth drivers"
    buf = _io.BytesIO()
    prs.save(buf)
    return buf.getvalue()


def _make_docx_bytes() -> bytes:
    import io as _io

    from docx import Document

    doc = Document()
    doc.add_paragraph("Annual Report Introduction")
    doc.add_paragraph("Revenue grew strongly this year.")
    table = doc.add_table(rows=2, cols=2)
    table.cell(0, 0).text = "Product"
    table.cell(0, 1).text = "Sales"
    table.cell(1, 0).text = "Widgets"
    table.cell(1, 1).text = "42"
    buf = _io.BytesIO()
    doc.save(buf)
    return buf.getvalue()


def test_extract_text_from_pdf():
    from app.services.source_extractor import extract_text_from_source_file

    text = extract_text_from_source_file("deck.pdf", _make_text_pdf_bytes("Hello PDF world"))
    assert "Hello PDF world" in text


def test_extract_text_from_pptx_includes_slide_table_and_notes():
    from app.services.source_extractor import extract_text_from_source_file

    text = extract_text_from_source_file("deck.pptx", _make_pptx_bytes())
    assert "Slide 1:" in text
    assert "Quarterly Results Deck" in text
    assert "Revenue" in text and "100" in text
    assert "Speaker note about growth drivers" in text


def test_extract_text_from_docx_includes_paragraphs_and_table():
    from app.services.source_extractor import extract_text_from_source_file

    text = extract_text_from_source_file("report.docx", _make_docx_bytes())
    assert "Annual Report Introduction" in text
    assert "Revenue grew strongly this year." in text
    assert "Widgets" in text and "42" in text


def test_extract_text_from_csv_formats_rows_as_lines():
    from app.services.source_extractor import extract_text_from_source_file

    csv_bytes = "Name,Revenue\nAcme,100\nGlobex,250\n".encode("utf-8")
    text = extract_text_from_source_file("data.csv", csv_bytes)
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    assert "Name" in lines[0] and "Revenue" in lines[0]
    assert any("Acme" in line and "100" in line for line in lines)
    assert any("Globex" in line and "250" in line for line in lines)


def test_extract_text_from_txt_still_works():
    from app.services.source_extractor import extract_text_from_source_file

    assert extract_text_from_source_file("notes.txt", b"plain text here") == "plain text here"


@pytest.mark.parametrize("filename,contents", [
    ("malware.exe", b"MZ\x90\x00\x03"),
    ("old-deck.ppt", b"not a real pptx"),
    ("no-extension", b"hello"),
])
def test_extract_text_rejects_unsupported_extensions(filename, contents):
    from fastapi import HTTPException

    from app.services.source_extractor import extract_text_from_source_file

    with pytest.raises(HTTPException) as exc_info:
        extract_text_from_source_file(filename, contents)
    assert exc_info.value.status_code == 400
    assert "Unsupported file type" in exc_info.value.detail


@pytest.mark.parametrize("filename,contents", [
    ("empty.txt", b""),
    ("blank.pdf", None),  # filled in below
    ("corrupt.pdf", b"%PDF garbage not a real pdf"),
])
def test_extract_text_rejects_empty_or_unextractable_files(filename, contents):
    from fastapi import HTTPException

    from app.services.source_extractor import extract_text_from_source_file

    if contents is None:
        contents = _make_blank_pdf_bytes()
    with pytest.raises(HTTPException) as exc_info:
        extract_text_from_source_file(filename, contents)
    assert exc_info.value.status_code == 400


def test_extract_text_rejects_oversized_file():
    from fastapi import HTTPException

    from app.services.source_extractor import MAX_SOURCE_FILE_BYTES, extract_text_from_source_file

    with pytest.raises(HTTPException) as exc_info:
        extract_text_from_source_file("big.txt", b"x" * (MAX_SOURCE_FILE_BYTES + 1))
    assert exc_info.value.status_code == 400
    assert "too large" in exc_info.value.detail.lower()


def test_extract_text_from_docx_preserves_document_order_and_includes_header():
    """Interleaved paragraph/table/paragraph stays in order; header text included."""
    import io as _io

    from docx import Document

    from app.services.source_extractor import extract_text_from_source_file

    doc = Document()
    doc.sections[0].header.paragraphs[0].text = "HeaderUniqueText"
    doc.add_paragraph("AlphaIntroUnique paragraph")
    table = doc.add_table(rows=1, cols=1)
    table.cell(0, 0).text = "TableCellUnique"
    doc.add_paragraph("OmegaConclusionUnique paragraph")
    buf = _io.BytesIO()
    doc.save(buf)

    text = extract_text_from_source_file("ordered.docx", buf.getvalue())
    assert "HeaderUniqueText" in text
    assert text.index("AlphaIntroUnique") < text.index("TableCellUnique") < text.index("OmegaConclusionUnique")


def test_extract_text_from_pptx_orders_shapes_visually():
    """A shape placed higher on the slide extracts first, regardless of creation order."""
    import io as _io

    from pptx import Presentation
    from pptx.util import Inches

    from app.services.source_extractor import extract_text_from_source_file

    prs = Presentation()
    slide = prs.slides.add_slide(prs.slide_layouts[6])
    lower = slide.shapes.add_textbox(Inches(1), Inches(3), Inches(4), Inches(1))
    lower.text_frame.text = "LowerBodyUnique"
    upper = slide.shapes.add_textbox(Inches(1), Inches(0.5), Inches(4), Inches(1))
    upper.text_frame.text = "UpperTitleUnique"
    buf = _io.BytesIO()
    prs.save(buf)

    text = extract_text_from_source_file("ordered.pptx", buf.getvalue())
    assert text.index("UpperTitleUnique") < text.index("LowerBodyUnique")


def test_job_create_schema_accepts_large_source_context():
    """source_context accepts up to the 200k storage cap (was 50k)."""
    data = JobCreate(type="blog", title="T", topic="topic", source_context="x" * 60000)
    assert len(data.source_context) == 60000


def _make_fake_job():
    return Job(
        id=uuid4(), company_id=uuid4(), user_id=uuid4(), type="blog", title="T", topic="topic",
        tone=None, audience=None, keywords=[], image_description=None, platforms=[],
        use_references=True, reference_image_ids=[], status="pending", progress=0,
        current_step="queued", regeneration_count=0,
        created_at=datetime.now(timezone.utc), updated_at=datetime.now(timezone.utc),
    )


@pytest.mark.asyncio
async def test_upload_docx_with_fake_session_extracts_text():
    """POST /{job_id}/source-files with a .docx stores extracted paragraphs/tables."""
    from app.api.v1.endpoints.jobs import upload_source_file
    from fastapi import UploadFile
    import io

    job = _make_fake_job()
    session = _FakeSession(job_row=job)
    user = User(id=uuid4(), email="t@t.com", hashed_password="x", company_id=job.company_id, is_active=True, is_superuser=False, created_at=datetime.now(timezone.utc), updated_at=datetime.now(timezone.utc))
    company = Company(id=job.company_id, name="Co", created_at=datetime.now(timezone.utc), updated_at=datetime.now(timezone.utc))

    docx_bytes = _make_docx_bytes()
    upload_file = UploadFile(
        filename="report.docx",
        file=io.BytesIO(docx_bytes),
        headers={"content-type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document"},
    )
    response = await upload_source_file(
        job_id=job.id, file=upload_file, current_user=user, current_company=company, db=session,
    )
    assert response.context_stored is True
    assert response.file_name == "report.docx"
    assert response.size_bytes == len(docx_bytes)
    assert "Annual Report Introduction" in job.source_context_text
    assert "Widgets" in job.source_context_text


@pytest.mark.asyncio
async def test_extract_source_text_endpoint_returns_extracted_text():
    """POST /jobs/extract-source-text returns file_name/size_bytes/extracted_text."""
    from app.api.v1.endpoints.jobs import extract_source_text
    from fastapi import UploadFile
    import io

    pptx_bytes = _make_pptx_bytes()
    user = User(id=uuid4(), email="t@t.com", hashed_password="x", company_id=uuid4(), is_active=True, is_superuser=False, created_at=datetime.now(timezone.utc), updated_at=datetime.now(timezone.utc))
    company = Company(id=user.company_id, name="Co", created_at=datetime.now(timezone.utc), updated_at=datetime.now(timezone.utc))

    upload_file = UploadFile(
        filename="deck.pptx",
        file=io.BytesIO(pptx_bytes),
        headers={"content-type": "application/vnd.openxmlformats-officedocument.presentationml.presentation"},
    )
    result = await extract_source_text(file=upload_file, current_user=user, current_company=company)
    assert result["file_name"] == "deck.pptx"
    assert result["size_bytes"] == len(pptx_bytes)
    assert "Quarterly Results Deck" in result["extracted_text"]


@pytest.mark.asyncio
async def test_extract_source_text_endpoint_rejects_unsupported_extension():
    from app.api.v1.endpoints.jobs import extract_source_text
    from fastapi import HTTPException, UploadFile
    import io

    user = User(id=uuid4(), email="t@t.com", hashed_password="x", company_id=uuid4(), is_active=True, is_superuser=False, created_at=datetime.now(timezone.utc), updated_at=datetime.now(timezone.utc))
    company = Company(id=user.company_id, name="Co", created_at=datetime.now(timezone.utc), updated_at=datetime.now(timezone.utc))

    upload_file = UploadFile(filename="evil.exe", file=io.BytesIO(b"MZ"), headers={"content-type": "application/octet-stream"})
    with pytest.raises(HTTPException) as exc_info:
        await extract_source_text(file=upload_file, current_user=user, current_company=company)
    assert exc_info.value.status_code == 400
    assert "Unsupported file type" in exc_info.value.detail


def test_sanitize_text_removes_null_bytes():
    """Embedded NUL bytes (0x00) are stripped so PostgreSQL TEXT insert
    does not raise asyncpg CharacterNotInRepertoireError."""
    from app.services.source_extractor import sanitize_text, extract_text_from_source_file

    assert sanitize_text("ab\x00cd") == "abcd"
    assert sanitize_text(None) is None
    assert sanitize_text("a\nb\r\tc") == "a\nb\r\tc"
    assert sanitize_text("a\x01b\x0bc") == "abc"
    assert sanitize_text("") == ""

    # Full extraction path: NUL-bearing txt yields clean, NUL-free text
    text = extract_text_from_source_file("notes.txt", "he\x00llo\nkeep me".encode("utf-8"))
    assert "\x00" not in text
    assert "hello" in text and "keep me" in text
