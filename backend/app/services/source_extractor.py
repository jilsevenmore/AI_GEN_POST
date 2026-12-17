"""Extract plain text from uploaded source documents.

Supports .md/.markdown/.txt (UTF-8), .csv (rows as readable lines),
.pdf (pypdf page text), .pptx (python-pptx slides/tables/notes), and
.docx (python-docx paragraphs/tables). All validation failures raise
HTTP 400 with a user-facing detail message.
"""
import csv
import io
import re
from pathlib import Path

from fastapi import HTTPException

ALLOWED_SOURCE_EXTENSIONS = {".md", ".markdown", ".txt", ".pdf", ".pptx", ".docx", ".csv"}
MAX_SOURCE_FILE_BYTES = 5 * 1024 * 1024  # 5 MB

# Exact content types accepted in addition to any text/* type.
# application/zip is included because .pptx/.docx are zip containers and
# some clients label them that way; application/vnd.ms-excel is a common
# Windows label for .csv uploads.
ALLOWED_SOURCE_MIME_TYPES = {
    "application/pdf",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/markdown",
    "application/octet-stream",
    "application/zip",
    "application/vnd.ms-excel",
}

_TEXT_EXTENSIONS = {".md", ".markdown", ".txt", ".csv"}


def source_extension(filename: str) -> str:
    return Path(filename or "").suffix.lower()


def validate_source_upload(filename: str, content_type: str | None = None) -> str:
    """Validate extension + MIME type for a source upload. Returns the extension."""
    ext = source_extension(filename)
    if ext not in ALLOWED_SOURCE_EXTENSIONS:
        allowed = ", ".join(sorted(ALLOWED_SOURCE_EXTENSIONS))
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported file type '{ext or '(none)'}'. Allowed: {allowed}.",
        )
    if content_type:
        mime = content_type.split(";")[0].strip().lower()
        if not mime.startswith("text/") and mime not in ALLOWED_SOURCE_MIME_TYPES:
            raise HTTPException(
                status_code=400,
                detail=f"Invalid content type '{content_type}'. Expected a document file.",
            )
    return ext


def _decode_text(filename: str, contents: bytes) -> str:
    try:
        # utf-8-sig transparently handles plain UTF-8 and strips a BOM if present
        return contents.decode("utf-8-sig")
    except UnicodeDecodeError:
        raise HTTPException(
            status_code=400,
            detail=(
                f"File '{filename}' is not valid UTF-8 text. "
                "Please upload a valid .md, .markdown, .txt, or .csv file."
            ),
        )


def _csv_to_text(text: str) -> str:
    rows = []
    for row in csv.reader(io.StringIO(text)):
        cells = [cell.strip() for cell in row]
        if any(cells):
            rows.append(", ".join(cells))
    return "\n".join(rows)


def _pdf_to_text(filename: str, contents: bytes) -> str:
    try:
        from pypdf import PdfReader
    except ImportError:
        raise HTTPException(status_code=400, detail="PDF text extraction is not available on the server.")

    try:
        reader = PdfReader(io.BytesIO(contents))
        if reader.is_encrypted:
            raise HTTPException(
                status_code=400,
                detail=f"PDF '{filename}' is encrypted and cannot be read. Please upload an unencrypted PDF.",
            )
        pages = []
        for page in reader.pages:
            page_text = (page.extract_text() or "").strip()
            if page_text:
                pages.append(page_text)
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(
            status_code=400,
            detail=f"Could not extract text from PDF '{filename}': {e}",
        )

    if not pages:
        raise HTTPException(
            status_code=400,
            detail=(
                f"No selectable text found in PDF '{filename}'. "
                "Scanned or image-only PDFs cannot be used as a source document."
            ),
        )
    return "\n\n".join(pages)


def _shape_sort_key(shape):
    """Visual reading-order key: top-to-bottom, then left-to-right."""
    top = getattr(shape, "top", None)
    left = getattr(shape, "left", None)
    return (top if top is not None else 0, left if left is not None else 0)


def _iter_shape_texts(shapes):
    """Yield text from shapes in visual order, recursing into groups; tables as rows."""
    for shape in sorted(shapes, key=_shape_sort_key):
        if getattr(shape, "shape_type", None) is not None and hasattr(shape, "shapes"):
            yield from _iter_shape_texts(shape.shapes)
        if getattr(shape, "has_table", False):
            for row in shape.table.rows:
                cells = [(cell.text or "").strip() for cell in row.cells]
                if any(cells):
                    yield " | ".join(cells)
        elif getattr(shape, "has_text_frame", False):
            text = (shape.text_frame.text or "").strip()
            if text:
                yield text


def _pptx_to_text(filename: str, contents: bytes) -> str:
    try:
        from pptx import Presentation
    except ImportError:
        raise HTTPException(status_code=400, detail="PowerPoint text extraction is not available on the server.")

    try:
        prs = Presentation(io.BytesIO(contents))
        slides = []
        for index, slide in enumerate(prs.slides, start=1):
            lines = [f"Slide {index}:"]
            lines.extend(_iter_shape_texts(slide.shapes))
            if getattr(slide, "has_notes_slide", False):
                notes = (slide.notes_slide.notes_text_frame.text or "").strip()
                if notes:
                    lines.append(f"Notes: {notes}")
            if len(lines) > 1:
                slides.append("\n".join(lines))
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(
            status_code=400,
            detail=f"Could not extract text from PowerPoint file '{filename}': {e}",
        )
    return "\n\n".join(slides)


def _docx_table_lines(table) -> list:
    lines = []
    for row in table.rows:
        cells = [(cell.text or "").strip() for cell in row.cells]
        if any(cells):
            lines.append(" | ".join(cells))
    return lines


def _docx_to_text(filename: str, contents: bytes) -> str:
    try:
        from docx import Document
        from docx.oxml.ns import qn
        from docx.table import Table
        from docx.text.paragraph import Paragraph
    except ImportError:
        raise HTTPException(status_code=400, detail="Word text extraction is not available on the server.")

    try:
        doc = Document(io.BytesIO(contents))

        # Headers/footers first/last (skipping sections linked to the previous one)
        header_parts: list = []
        footer_parts: list = []
        for section in doc.sections:
            for label, part, bucket in (
                ("Header", section.header, header_parts),
                ("Footer", section.footer, footer_parts),
            ):
                if getattr(part, "is_linked_to_previous", False):
                    continue
                texts = [(p.text or "").strip() for p in part.paragraphs]
                texts = [t for t in texts if t]
                for table in part.tables:
                    texts.extend(_docx_table_lines(table))
                if texts:
                    bucket.append(f"{label}: " + " ".join(texts))

        # Body in true document order (paragraphs and tables interleaved)
        body_parts: list = []
        for child in doc.element.body.iterchildren():
            if child.tag == qn("w:p"):
                text = (Paragraph(child, doc).text or "").strip()
                if text:
                    body_parts.append(text)
            elif child.tag == qn("w:tbl"):
                body_parts.extend(_docx_table_lines(Table(child, doc)))

        parts = header_parts + body_parts + footer_parts
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(
            status_code=400,
            detail=f"Could not extract text from Word document '{filename}': {e}",
        )
    return "\n\n".join(parts)


def strip_calendar_boilerplate(text: str | None) -> str:
    """Remove Google Calendar holiday boilerplate from text.

    Strips "To hide observances/holidays, go to Google Calendar Settings…"
    sentences (including mid-text) and standalone "Observance" /
    "Public holiday" label lines. Mirrors the frontend sanitizer in
    `utils/calendarDescription.ts`. Returns '' when nothing meaningful remains.
    """
    if not text:
        return ""
    cleaned = re.sub(r"to hide (observances|holidays)\b[^\n.]*", " ", str(text), flags=re.IGNORECASE)
    lines = []
    for line in cleaned.splitlines():
        stripped = line.strip()
        if not stripped or not re.search(r"[A-Za-z0-9]", stripped):
            continue
        if re.match(r"to hide (observances|holidays)\b", stripped, re.IGNORECASE):
            continue
        if re.fullmatch(r"(observance|public holiday)\.?", stripped, re.IGNORECASE):
            continue
        if re.fullmatch(r"(context|type|category)\s*:\s*(observance|public holiday)\.?", stripped, re.IGNORECASE):
            continue
        lines.append(stripped)
    return "\n".join(lines).strip()


def sanitize_text(text: str | None) -> str | None:
    """Remove NUL bytes and other control characters that PostgreSQL text
    columns cannot store (NUL / 0x00 is invalid in UTF-8 text and raises
    asyncpg CharacterNotInRepertoireError on insert) or that would corrupt
    LLM prompts. Preserves normal whitespace (\\n, \\r, \\t).

    Applied to every piece of extracted source-document text so a document
    containing embedded NUL bytes (common from PDF/DOCX/PPTX extraction)
    can still be stored and used as generation context.
    """
    if text is None:
        return None
    cleaned = text.replace("\x00", "")
    cleaned = "".join(ch for ch in cleaned if ch in "\n\r\t" or ord(ch) >= 0x20)
    return cleaned


def _normalize_text(text: str) -> str:
    text = sanitize_text(text) or ""
    lines = [line.rstrip() for line in text.splitlines()]
    normalized = "\n".join(lines)
    normalized = re.sub(r"\n{3,}", "\n\n", normalized)
    return normalized.strip()


def extract_text_from_source_file(filename: str, contents: bytes) -> str:
    """Extract normalized plain text from an uploaded source document.

    Raises HTTP 400 for unsupported extensions, oversized/empty files,
    undecodable text, unreadable/encrypted documents, or when no text
    could be extracted.
    """
    ext = validate_source_upload(filename)

    if not contents:
        raise HTTPException(status_code=400, detail="Empty file.")
    if len(contents) > MAX_SOURCE_FILE_BYTES:
        raise HTTPException(
            status_code=400,
            detail=f"File too large ({len(contents)} bytes). Max {MAX_SOURCE_FILE_BYTES} bytes.",
        )

    if ext in _TEXT_EXTENSIONS:
        text = _decode_text(filename, contents)
        if ext == ".csv":
            text = _csv_to_text(text)
    elif ext == ".pdf":
        text = _pdf_to_text(filename, contents)
    elif ext == ".pptx":
        text = _pptx_to_text(filename, contents)
    elif ext == ".docx":
        text = _docx_to_text(filename, contents)
    else:  # pragma: no cover - validate_source_upload already rejects unknown exts
        raise HTTPException(status_code=400, detail=f"Unsupported file type '{ext}'.")

    normalized = _normalize_text(text)
    if not normalized:
        raise HTTPException(
            status_code=400,
            detail=f"No extractable text found in '{filename}'. The file may be empty or contain only images.",
        )
    return normalized
