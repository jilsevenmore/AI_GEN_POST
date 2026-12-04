import asyncio
import csv
import io
import json
import logging
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from fastapi.responses import StreamingResponse
from jose import JWTError
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.dependencies import get_current_company
from app.core.security import decode_token
from app.db.session import get_db
from app.models.company import Company
from app.models.crm import CrmConnection, CrmLead, SwevenConnection, SwevenWebhookDelivery
from app.schemas.crm import (
    CrmConnectionCreate,
    CrmConnectionResponse,
    CrmConnectionUpdate,
    CrmLeadListResponse,
    CrmLeadResponse,
    CrmLeadSummary,
    CrmLeadUpdate,
    DiscoverColumnsRequest,
    GoogleOAuthCallbackRequest,
    SelectedColumnConfig,
    SwevenConnectionResponse,
    SwevenConnectRequest,
    SwevenDeliveryResponse,
    SwevenSyncActionResponse,
)
from app.services.sweven_sync import (
    connect_sweven_tenant,
    deliver_sweven_webhook,
    enqueue_and_send_lead_to_sweven,
    retry_failed_deliveries,
)
from app.services.crm_service import (
    build_apps_script_snippet,
    build_google_auth_url,
    build_webhook_url,
    decrypt_secret,
    encrypt_secret,
    exchange_google_code,
    fetch_sheet_rows,
    generate_webhook_credentials,
    get_spreadsheet_sheets_and_headers,
    get_valid_google_access_token,
    is_google_oauth_configured,
    list_google_spreadsheets,
    suggest_selected_columns,
    upsert_crm_lead,
    verify_webhook_signature,
)

logger = logging.getLogger(__name__)
settings = get_settings()
router = APIRouter()

MAX_WEBHOOK_PAYLOAD_BYTES = 100 * 1024  # 100 KB


def _serialize_connection(conn: CrmConnection, lead_count: int = 0) -> CrmConnectionResponse:
    webhook_url = build_webhook_url(conn.webhook_token)
    raw_secret = decrypt_secret(conn.webhook_secret_encrypted)
    return CrmConnectionResponse(
        id=conn.id,
        company_id=conn.company_id,
        name=conn.name,
        provider=conn.provider,
        status=conn.status,
        spreadsheet_id=conn.spreadsheet_id,
        spreadsheet_name=conn.spreadsheet_name,
        sheet_name=conn.sheet_name,
        webhook_token=conn.webhook_token,
        webhook_url=webhook_url,
        webhook_secret=raw_secret,
        apps_script_snippet=build_apps_script_snippet(webhook_url, raw_secret, conn.sheet_name),
        available_columns=conn.available_columns or [],
        selected_columns=[SelectedColumnConfig(**c) for c in (conn.selected_columns or [])],
        is_active=conn.is_active,
        has_google_oauth=bool(conn.access_token_encrypted),
        google_oauth_configured=is_google_oauth_configured(),
        lead_count=lead_count,
        last_synced_at=conn.last_synced_at,
        last_error=conn.last_error,
        created_at=conn.created_at,
        updated_at=conn.updated_at,
    )


async def _get_tenant_connection(
    db: AsyncSession, company_id: UUID, connection_id: UUID
) -> CrmConnection:
    result = await db.execute(
        select(CrmConnection).where(
            CrmConnection.id == connection_id,
            CrmConnection.company_id == company_id,
        )
    )
    conn = result.scalar_one_or_none()
    if not conn:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="CRM connection not found")
    return conn


@router.get("/connections", response_model=List[CrmConnectionResponse])
async def list_crm_connections(
    current_company: Company = Depends(get_current_company),
    db: AsyncSession = Depends(get_db),
):
    """List all CRM connections for the current tenant."""
    result = await db.execute(
        select(CrmConnection)
        .where(CrmConnection.company_id == current_company.id)
        .order_by(CrmConnection.created_at.desc())
    )
    connections = result.scalars().all()

    counts_result = await db.execute(
        select(CrmLead.connection_id, func.count(CrmLead.id))
        .where(CrmLead.company_id == current_company.id)
        .group_by(CrmLead.connection_id)
    )
    counts_map = {row[0]: row[1] for row in counts_result.all()}

    return [_serialize_connection(c, counts_map.get(c.id, 0)) for c in connections]


@router.post("/connections", response_model=CrmConnectionResponse, status_code=status.HTTP_201_CREATED)
async def create_crm_connection(
    payload: CrmConnectionCreate,
    current_company: Company = Depends(get_current_company),
    db: AsyncSession = Depends(get_db),
):
    """Create a new per-tenant CRM connection with unique webhook credentials."""
    token, raw_secret = generate_webhook_credentials()
    conn = CrmConnection(
        company_id=current_company.id,
        name=payload.name,
        provider=payload.provider,
        status="pending_setup",
        spreadsheet_id=payload.spreadsheet_id,
        spreadsheet_name=payload.spreadsheet_name,
        sheet_name=payload.sheet_name,
        webhook_token=token,
        webhook_secret_encrypted=encrypt_secret(raw_secret),
        available_columns=[],
        selected_columns=[],
    )
    db.add(conn)
    await db.commit()
    await db.refresh(conn)
    return _serialize_connection(conn, 0)


@router.patch("/connections/{connection_id}", response_model=CrmConnectionResponse)
async def update_crm_connection(
    connection_id: UUID,
    payload: CrmConnectionUpdate,
    current_company: Company = Depends(get_current_company),
    db: AsyncSession = Depends(get_db),
):
    """Update sheet metadata, selected columns, or active status for a tenant CRM connection."""
    conn = await _get_tenant_connection(db, current_company.id, connection_id)

    if payload.name is not None:
        conn.name = payload.name
    if payload.status is not None:
        conn.status = payload.status
    if payload.spreadsheet_id is not None:
        conn.spreadsheet_id = payload.spreadsheet_id
    if payload.spreadsheet_name is not None:
        conn.spreadsheet_name = payload.spreadsheet_name
    if payload.sheet_name is not None:
        conn.sheet_name = payload.sheet_name
    if payload.available_columns is not None:
        clean_available = [str(c).strip() for c in payload.available_columns if str(c).strip()]
        conn.available_columns = clean_available
        if payload.selected_columns is None and conn.selected_columns:
            allowed = set(clean_available)
            conn.selected_columns = [c for c in conn.selected_columns if c.get("key") in allowed]
    if payload.selected_columns is not None:
        if conn.available_columns:
            allowed = set(conn.available_columns)
            conn.selected_columns = [
                c.model_dump() for c in payload.selected_columns if c.key in allowed
            ]
        else:
            conn.selected_columns = [c.model_dump() for c in payload.selected_columns]
        if conn.status == "pending_setup" and len(conn.selected_columns) > 0:
            conn.status = "active"
    if payload.is_active is not None:
        conn.is_active = payload.is_active
        conn.status = "active" if payload.is_active else "paused"

    await db.commit()
    await db.refresh(conn)

    count_res = await db.execute(
        select(func.count(CrmLead.id)).where(CrmLead.connection_id == conn.id)
    )
    return _serialize_connection(conn, count_res.scalar() or 0)


@router.delete("/connections/{connection_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_crm_connection(
    connection_id: UUID,
    current_company: Company = Depends(get_current_company),
    db: AsyncSession = Depends(get_db),
):
    """Delete a tenant's CRM connection and its ingested leads."""
    conn = await _get_tenant_connection(db, current_company.id, connection_id)
    await db.delete(conn)
    await db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/connections/{connection_id}/discover-columns", response_model=CrmConnectionResponse)
async def discover_columns(
    connection_id: UUID,
    payload: DiscoverColumnsRequest,
    current_company: Company = Depends(get_current_company),
    db: AsyncSession = Depends(get_db),
):
    """Populate available_columns from pasted headers or sample JSON row (zero-OAuth mode)."""
    conn = await _get_tenant_connection(db, current_company.id, connection_id)
    headers: List[str] = []
    if payload.headers:
        headers = [str(h).strip() for h in payload.headers if str(h).strip()]
    elif payload.sample_row:
        headers = [str(k).strip() for k in payload.sample_row.keys() if str(k).strip()]

    if not headers:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Provide either headers or sample_row to discover columns.",
        )

    conn.available_columns = headers
    if payload.replace_selected or not conn.selected_columns:
        conn.selected_columns = suggest_selected_columns(headers)
    await db.commit()
    await db.refresh(conn)

    count_res = await db.execute(
        select(func.count(CrmLead.id)).where(CrmLead.connection_id == conn.id)
    )
    return _serialize_connection(conn, count_res.scalar() or 0)


@router.post("/connections/{connection_id}/test-webhook", response_model=CrmLeadResponse)
async def send_test_webhook_lead(
    connection_id: UUID,
    current_company: Company = Depends(get_current_company),
    db: AsyncSession = Depends(get_db),
):
    """Create a synthetic test lead to verify column filtering and live CRM tab updates."""
    conn = await _get_tenant_connection(db, current_company.id, connection_id)
    sample: Dict[str, Any] = {}
    cols = conn.selected_columns or []
    if cols:
        for col in cols:
            key = col["key"]
            role = col.get("role")
            if role == "name":
                sample[key] = "Alex Morgan (Test Lead)"
            elif role == "email":
                sample[key] = "alex.morgan@example.com"
            elif role == "phone":
                sample[key] = "+1 555-0199"
            elif role == "submitted_at":
                sample[key] = datetime.now(timezone.utc).isoformat()
            else:
                sample[key] = f"Sample {col.get('label', key)}"
    else:
        sample = {
            "Full Name": "Alex Morgan (Test Lead)",
            "Email": "alex.morgan@example.com",
            "Phone": "+1 555-0199",
            "Source": "Test Trigger",
        }
        conn.available_columns = list(sample.keys())
        conn.selected_columns = suggest_selected_columns(conn.available_columns)

    unique_row = f"test:{int(datetime.now(timezone.utc).timestamp() * 1000)}"
    lead, _ = await upsert_crm_lead(db, conn, sample, external_row_id=unique_row)
    await enqueue_and_send_lead_to_sweven(db, lead, connection_name=conn.name)
    return CrmLeadResponse.model_validate(lead)


# ==================== Google OAuth & Sheets Discovery ====================

@router.get("/google/auth-url")
async def get_google_oauth_url(
    connection_id: UUID,
    current_company: Company = Depends(get_current_company),
    db: AsyncSession = Depends(get_db),
):
    """Return Google OAuth consent URL for selecting Google Sheets."""
    await _get_tenant_connection(db, current_company.id, connection_id)
    if not is_google_oauth_configured():
        raise HTTPException(
            status_code=status.HTTP_501_NOT_IMPLEMENTED,
            detail="Google OAuth is not configured on the server. Use Webhook / Apps Script mode instead.",
        )
    return {"auth_url": build_google_auth_url(state=str(connection_id))}


@router.post("/google/callback", response_model=CrmConnectionResponse)
async def handle_google_oauth_callback(
    payload: GoogleOAuthCallbackRequest,
    current_company: Company = Depends(get_current_company),
    db: AsyncSession = Depends(get_db),
):
    """Exchange Google OAuth code and store encrypted tokens on the tenant's CRM connection."""
    conn = await _get_tenant_connection(db, current_company.id, payload.connection_id)
    if not is_google_oauth_configured():
        raise HTTPException(
            status_code=status.HTTP_501_NOT_IMPLEMENTED,
            detail="Google OAuth is not configured on the server.",
        )
    token_data = await exchange_google_code(payload.code)
    conn.access_token_encrypted = encrypt_secret(token_data["access_token"])
    if token_data.get("refresh_token"):
        conn.refresh_token_encrypted = encrypt_secret(token_data["refresh_token"])
    expires_in = int(token_data.get("expires_in", 3600))
    conn.token_expires_at = datetime.now(timezone.utc).replace(microsecond=0)
    from datetime import timedelta
    conn.token_expires_at = datetime.now(timezone.utc) + timedelta(seconds=expires_in)
    await db.commit()
    await db.refresh(conn)
    return _serialize_connection(conn, 0)


@router.get("/connections/{connection_id}/google/spreadsheets")
async def get_tenant_google_spreadsheets(
    connection_id: UUID,
    q: Optional[str] = Query(default=None, max_length=100),
    current_company: Company = Depends(get_current_company),
    db: AsyncSession = Depends(get_db),
):
    """List Google Spreadsheets accessible to the connected Google account."""
    conn = await _get_tenant_connection(db, current_company.id, connection_id)
    try:
        access_token = await get_valid_google_access_token(db, conn)
        files = await list_google_spreadsheets(access_token, query=q)
        return {"spreadsheets": files}
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))


@router.get("/connections/{connection_id}/google/spreadsheets/{spreadsheet_id}/sheets")
async def get_tenant_spreadsheet_sheets(
    connection_id: UUID,
    spreadsheet_id: str,
    current_company: Company = Depends(get_current_company),
    db: AsyncSession = Depends(get_db),
):
    """Fetch tabs and Row 1 headers for a selected Google Spreadsheet."""
    conn = await _get_tenant_connection(db, current_company.id, connection_id)
    try:
        access_token = await get_valid_google_access_token(db, conn)
        return await get_spreadsheet_sheets_and_headers(access_token, spreadsheet_id)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))


@router.post("/connections/{connection_id}/sync")
async def sync_google_sheet_rows(
    connection_id: UUID,
    current_company: Company = Depends(get_current_company),
    db: AsyncSession = Depends(get_db),
):
    """Backfill/sync rows from the connected Google Sheet via Google Sheets API."""
    conn = await _get_tenant_connection(db, current_company.id, connection_id)
    if not conn.spreadsheet_id or not conn.sheet_name:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Select a spreadsheet and sheet tab before syncing.",
        )
    try:
        access_token = await get_valid_google_access_token(db, conn)
        headers, rows = await fetch_sheet_rows(access_token, conn.spreadsheet_id, conn.sheet_name)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))

    if headers:
        conn.available_columns = headers
        if not conn.selected_columns:
            conn.selected_columns = suggest_selected_columns(headers)
        await db.commit()

    created_count = 0
    updated_count = 0
    for row_num, row_dict in rows:
        ext_id = f"{conn.spreadsheet_id}:{conn.sheet_name}:{row_num}"
        lead, created = await upsert_crm_lead(db, conn, row_dict, external_row_id=ext_id)
        if created:
            created_count += 1
        else:
            updated_count += 1
        await enqueue_and_send_lead_to_sweven(db, lead, connection_name=conn.name)

    return {
        "synced_rows": len(rows),
        "created": created_count,
        "updated": updated_count,
    }


# ==================== Public Webhook Ingestion ====================

@router.post("/webhooks/{webhook_token}", status_code=status.HTTP_202_ACCEPTED)
async def ingest_crm_webhook(
    webhook_token: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    """Public per-tenant webhook endpoint for Google Forms / Apps Script / Zapier."""
    raw_body = await request.body()
    if len(raw_body) > MAX_WEBHOOK_PAYLOAD_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="Webhook payload exceeds 100 KB limit.",
        )

    result = await db.execute(
        select(CrmConnection).where(CrmConnection.webhook_token == webhook_token)
    )
    conn = result.scalar_one_or_none()
    if not conn:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Invalid webhook token")

    if not conn.is_active:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="CRM connection is paused")

    secret = decrypt_secret(conn.webhook_secret_encrypted)
    sig_header = request.headers.get("X-CRM-Signature")
    if not verify_webhook_signature(secret, raw_body, sig_header):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid webhook signature")

    try:
        body = json.loads(raw_body.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid JSON payload")

    if not isinstance(body, dict):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="JSON object expected")

    raw_values = body.get("values") if isinstance(body.get("values"), dict) else body
    external_row_id = body.get("row_id")
    if external_row_id is not None:
        external_row_id = str(external_row_id)[:255]

    # Auto-discover columns on first webhook if none configured yet
    incoming_keys = [str(k).strip() for k in raw_values.keys() if str(k).strip()]
    if incoming_keys and not conn.available_columns:
        conn.available_columns = incoming_keys
        if not conn.selected_columns:
            conn.selected_columns = suggest_selected_columns(incoming_keys)
        await db.commit()

    lead, created = await upsert_crm_lead(db, conn, raw_values, external_row_id=external_row_id)
    await enqueue_and_send_lead_to_sweven(db, lead, connection_name=conn.name)
    return {"status": "accepted", "created": created, "lead_id": str(lead.id)}


# ==================== Leads Management & Live Stream ====================

@router.get("/leads", response_model=CrmLeadListResponse)
async def list_crm_leads(
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=25, ge=1, le=100),
    status_filter: Optional[str] = Query(default=None, alias="status"),
    connection_id: Optional[UUID] = Query(default=None),
    search: Optional[str] = Query(default=None, max_length=200),
    current_company: Company = Depends(get_current_company),
    db: AsyncSession = Depends(get_db),
):
    """List ingested CRM leads for the current tenant with summary KPIs."""
    base_filter = [CrmLead.company_id == current_company.id]
    if connection_id:
        base_filter.append(CrmLead.connection_id == connection_id)

    # KPI Summary
    status_rows = await db.execute(
        select(CrmLead.status, func.count(CrmLead.id))
        .where(*base_filter)
        .group_by(CrmLead.status)
    )
    status_counts = {row[0]: row[1] for row in status_rows.all()}
    start_of_day = datetime.now(timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)
    today_res = await db.execute(
        select(func.count(CrmLead.id)).where(*base_filter, CrmLead.created_at >= start_of_day)
    )

    summary = CrmLeadSummary(
        total=sum(status_counts.values()),
        today_count=today_res.scalar() or 0,
        new_count=status_counts.get("new", 0),
        contacted_count=status_counts.get("contacted", 0),
        qualified_count=status_counts.get("qualified", 0),
        won_count=status_counts.get("won", 0),
        lost_count=status_counts.get("lost", 0),
    )

    query_filters = list(base_filter)
    if status_filter and status_filter != "all":
        query_filters.append(CrmLead.status == status_filter)
    if search:
        like = f"%{search.strip()}%"
        query_filters.append(
            or_(
                CrmLead.display_name.ilike(like),
                CrmLead.email.ilike(like),
                CrmLead.phone.ilike(like),
                CrmLead.notes.ilike(like),
            )
        )

    total_res = await db.execute(select(func.count(CrmLead.id)).where(*query_filters))
    total = total_res.scalar() or 0

    rows_res = await db.execute(
        select(CrmLead)
        .where(*query_filters)
        .order_by(CrmLead.created_at.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    )
    items = [CrmLeadResponse.model_validate(lead) for lead in rows_res.scalars().all()]

    return CrmLeadListResponse(
        items=items,
        total=total,
        page=page,
        page_size=page_size,
        summary=summary,
    )


@router.patch("/leads/{lead_id}", response_model=CrmLeadResponse)
async def update_crm_lead(
    lead_id: UUID,
    payload: CrmLeadUpdate,
    current_company: Company = Depends(get_current_company),
    db: AsyncSession = Depends(get_db),
):
    """Update a lead's CRM pipeline status or internal notes."""
    result = await db.execute(
        select(CrmLead).where(CrmLead.id == lead_id, CrmLead.company_id == current_company.id)
    )
    lead = result.scalar_one_or_none()
    if not lead:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Lead not found")

    if payload.status is not None:
        lead.status = payload.status
    if payload.notes is not None:
        lead.notes = payload.notes

    await db.commit()
    await db.refresh(lead)
    return CrmLeadResponse.model_validate(lead)


@router.delete("/leads/{lead_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_crm_lead(
    lead_id: UUID,
    current_company: Company = Depends(get_current_company),
    db: AsyncSession = Depends(get_db),
):
    """Delete a lead belonging to the current tenant."""
    result = await db.execute(
        select(CrmLead).where(CrmLead.id == lead_id, CrmLead.company_id == current_company.id)
    )
    lead = result.scalar_one_or_none()
    if not lead:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Lead not found")
    await db.delete(lead)
    await db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/leads/export")
async def export_crm_leads_csv(
    status_filter: Optional[str] = Query(default=None, alias="status"),
    current_company: Company = Depends(get_current_company),
    db: AsyncSession = Depends(get_db),
):
    """Export tenant leads as CSV using their selected columns."""
    conn_res = await db.execute(
        select(CrmConnection)
        .where(CrmConnection.company_id == current_company.id)
        .order_by(CrmConnection.created_at.desc())
    )
    conn = conn_res.scalars().first()
    selected_cols = (conn.selected_columns if conn else []) or []

    filters = [CrmLead.company_id == current_company.id]
    if status_filter and status_filter != "all":
        filters.append(CrmLead.status == status_filter)

    leads_res = await db.execute(
        select(CrmLead).where(*filters).order_by(CrmLead.created_at.desc())
    )
    leads = leads_res.scalars().all()

    output = io.StringIO()
    writer = csv.writer(output)
    col_keys = [c["key"] for c in selected_cols]
    col_labels = [c.get("label", c["key"]) for c in selected_cols]
    writer.writerow(col_labels + ["Status", "Notes", "Received At"])

    for lead in leads:
        data = lead.data or {}
        row = [data.get(k, "") for k in col_keys]
        row.extend([lead.status, lead.notes or "", lead.created_at.isoformat()])
        writer.writerow(row)

    output.seek(0)
    return StreamingResponse(
        iter([output.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": "attachment; filename=crm_leads.csv"},
    )


@router.get("/leads/stream")
async def stream_crm_leads(
    request: Request,
    token: Optional[str] = Query(default=None),
):
    """Authenticated SSE stream for real-time lead updates scoped to the user's company_id."""
    auth_header = request.headers.get("authorization")
    raw_token = token
    if not raw_token and auth_header and auth_header.lower().startswith("bearer "):
        raw_token = auth_header.split(" ", 1)[1].strip()

    if not raw_token:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Missing token")

    try:
        payload = decode_token(raw_token)
        company_id = payload.get("company_id")
        if not company_id or payload.get("type") != "access":
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token")
    except JWTError:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token")

    async def event_generator():
        yield "event: connected\ndata: {\"status\": \"ok\"}\n\n"
        pubsub = None
        client = None
        try:
            import redis.asyncio as aioredis
            client = aioredis.from_url(settings.REDIS_URL, decode_responses=True)
            pubsub = client.pubsub()
            await pubsub.subscribe(f"crm:leads:{company_id}")

            while True:
                if await request.is_disconnected():
                    break
                msg = await pubsub.get_message(ignore_subscribe_messages=True, timeout=25.0)
                if msg and msg.get("data"):
                    yield f"event: lead\ndata: {msg['data']}\n\n"
                else:
                    yield ": keepalive\n\n"
        except Exception as exc:
            logger.debug("CRM SSE stream fallback keepalive mode: %s", exc)
            while not await request.is_disconnected():
                await asyncio.sleep(25)
                yield ": keepalive\n\n"
        finally:
            if pubsub:
                try:
                    await pubsub.unsubscribe(f"crm:leads:{company_id}")
                    await pubsub.close()
                except Exception:
                    pass
            if client:
                try:
                    await client.aclose()
                except Exception:
                    pass

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


# ==================== Sweven Tenant-Wise Connection ====================

@router.get("/sweven/connection", response_model=Optional[SwevenConnectionResponse])
async def get_sweven_connection(
    current_company: Company = Depends(get_current_company),
    db: AsyncSession = Depends(get_db),
):
    """Get the current tenant's Sweven integration status (if connected)."""
    result = await db.execute(
        select(SwevenConnection).where(SwevenConnection.company_id == current_company.id)
    )
    conn = result.scalar_one_or_none()
    if not conn:
        return None
    return SwevenConnectionResponse.model_validate(conn, from_attributes=True)


@router.post("/sweven/connect", response_model=SwevenConnectionResponse)
async def connect_to_sweven(
    payload: SwevenConnectRequest,
    current_company: Company = Depends(get_current_company),
    db: AsyncSession = Depends(get_db),
):
    """Authenticate with Sweven (email/pass + optional tenant slug) and link tenant."""
    try:
        conn = await connect_sweven_tenant(
            db=db,
            company=current_company,
            sweven_base_url=payload.sweven_base_url,
            email=payload.email,
            password=payload.password,
            tenant_slug=payload.tenant_slug,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    return SwevenConnectionResponse.model_validate(conn, from_attributes=True)


@router.post("/sweven/disconnect")
async def disconnect_from_sweven(
    current_company: Company = Depends(get_current_company),
    db: AsyncSession = Depends(get_db),
):
    """Pause/disconnect the tenant's Sweven sync connection."""
    result = await db.execute(
        select(SwevenConnection).where(SwevenConnection.company_id == current_company.id)
    )
    conn = result.scalar_one_or_none()
    if not conn:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Sweven connection not found")
    conn.is_active = False
    await db.commit()
    return {"disconnected": True}


@router.post("/sweven/test", response_model=SwevenSyncActionResponse)
async def test_sweven_webhook(
    current_company: Company = Depends(get_current_company),
    db: AsyncSession = Depends(get_db),
):
    """Send a signed test lead event to the connected Sweven tenant."""
    result = await db.execute(
        select(SwevenConnection).where(
            SwevenConnection.company_id == current_company.id,
            SwevenConnection.is_active.is_(True),
        )
    )
    conn = result.scalar_one_or_none()
    if not conn:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No active Sweven connection")

    now = datetime.now(timezone.utc)
    delivery = SwevenWebhookDelivery(
        company_id=current_company.id,
        connection_id=conn.id,
        lead_id=None,
        event_type="lead.test",
        payload={
            "lead_id": f"cms-test-{int(now.timestamp() * 1000)}",
            "company_id": str(current_company.id),
            "display_name": "Sweven Test Lead",
            "company": "Acme Corp",
            "email": "sweven-test@example.com",
            "phone": "+919999999999",
            "title": "Marketing Lead",
            "industry": "SaaS",
            "created_at": now.isoformat(),
        },
        status="pending",
    )
    db.add(delivery)
    await db.commit()
    await db.refresh(delivery)

    ok = await deliver_sweven_webhook(db, conn, delivery)
    return SwevenSyncActionResponse(
        delivered=ok,
        delivery=SwevenDeliveryResponse.model_validate(delivery, from_attributes=True),
    )


@router.get("/sweven/deliveries", response_model=List[SwevenDeliveryResponse])
async def list_sweven_deliveries(
    limit: int = Query(default=20, ge=1, le=100),
    current_company: Company = Depends(get_current_company),
    db: AsyncSession = Depends(get_db),
):
    """List recent outbound Sweven webhook deliveries for the current tenant."""
    result = await db.execute(
        select(SwevenWebhookDelivery)
        .where(SwevenWebhookDelivery.company_id == current_company.id)
        .order_by(SwevenWebhookDelivery.created_at.desc())
        .limit(limit)
    )
    rows = result.scalars().all()
    return [SwevenDeliveryResponse.model_validate(r, from_attributes=True) for r in rows]


@router.post("/sweven/deliveries/retry", response_model=List[SwevenDeliveryResponse])
async def retry_sweven_deliveries(
    current_company: Company = Depends(get_current_company),
    db: AsyncSession = Depends(get_db),
):
    """Retry pending/failed Sweven webhook deliveries for the current tenant."""
    rows = await retry_failed_deliveries(db, current_company.id)
    return [SwevenDeliveryResponse.model_validate(r, from_attributes=True) for r in rows]
