from datetime import datetime
from typing import Any, Dict, List, Literal, Optional
from uuid import UUID
from pydantic import BaseModel, Field, ConfigDict


ColumnRole = Literal["name", "email", "phone", "submitted_at"]
LeadStatus = Literal["new", "contacted", "qualified", "won", "lost"]
ConnectionStatus = Literal["pending_setup", "active", "paused", "error"]


class SelectedColumnConfig(BaseModel):
    key: str = Field(..., min_length=1, max_length=255)
    label: str = Field(..., min_length=1, max_length=255)
    role: Optional[ColumnRole] = None
    order: int = 0


class CrmConnectionCreate(BaseModel):
    name: str = Field(default="Google Form Leads", min_length=1, max_length=255)
    provider: str = Field(default="google_sheets", max_length=50)
    spreadsheet_id: Optional[str] = Field(default=None, max_length=255)
    spreadsheet_name: Optional[str] = Field(default=None, max_length=255)
    sheet_name: Optional[str] = Field(default=None, max_length=255)


class CrmConnectionUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=255)
    status: Optional[ConnectionStatus] = None
    spreadsheet_id: Optional[str] = Field(default=None, max_length=255)
    spreadsheet_name: Optional[str] = Field(default=None, max_length=255)
    sheet_name: Optional[str] = Field(default=None, max_length=255)
    available_columns: Optional[List[str]] = Field(default=None, max_length=100)
    selected_columns: Optional[List[SelectedColumnConfig]] = Field(default=None, max_length=50)
    is_active: Optional[bool] = None


class CrmConnectionResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    company_id: UUID
    name: str
    provider: str
    status: str
    spreadsheet_id: Optional[str] = None
    spreadsheet_name: Optional[str] = None
    sheet_name: Optional[str] = None
    webhook_token: str
    webhook_url: str
    webhook_secret: str
    apps_script_snippet: str
    available_columns: List[str] = Field(default_factory=list)
    selected_columns: List[SelectedColumnConfig] = Field(default_factory=list)
    is_active: bool
    has_google_oauth: bool = False
    google_oauth_configured: bool = False
    lead_count: int = 0
    last_synced_at: Optional[datetime] = None
    last_error: Optional[str] = None
    created_at: datetime
    updated_at: datetime


class DiscoverColumnsRequest(BaseModel):
    headers: Optional[List[str]] = Field(default=None, max_length=100)
    sample_row: Optional[Dict[str, Any]] = None
    replace_selected: bool = True


class GoogleOAuthCallbackRequest(BaseModel):
    code: str
    connection_id: UUID


class CrmLeadResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    company_id: UUID
    connection_id: UUID
    external_row_id: Optional[str] = None
    status: str
    display_name: Optional[str] = None
    email: Optional[str] = None
    phone: Optional[str] = None
    data: Dict[str, Any] = Field(default_factory=dict)
    notes: Optional[str] = None
    submitted_at: Optional[datetime] = None
    created_at: datetime
    updated_at: datetime


class CrmLeadUpdate(BaseModel):
    status: Optional[LeadStatus] = None
    notes: Optional[str] = Field(default=None, max_length=5000)


class CrmLeadSummary(BaseModel):
    total: int = 0
    today_count: int = 0
    new_count: int = 0
    contacted_count: int = 0
    qualified_count: int = 0
    won_count: int = 0
    lost_count: int = 0


class CrmLeadListResponse(BaseModel):
    items: List[CrmLeadResponse]
    total: int
    page: int
    page_size: int
    summary: CrmLeadSummary


class SwevenConnectRequest(BaseModel):
    sweven_base_url: str = Field(..., min_length=4, max_length=500)
    email: str = Field(..., min_length=3, max_length=255)
    password: str = Field(..., min_length=1, max_length=255)
    tenant_slug: Optional[str] = Field(default=None, max_length=255)


class SwevenConnectionResponse(BaseModel):
    id: UUID
    company_id: UUID
    sweven_base_url: str
    sweven_client_id: str
    sweven_tenant_slug: str
    sweven_tenant_name: Optional[str] = None
    sweven_integration_id: str
    webhook_url: str
    connected_by_email: Optional[str] = None
    is_active: bool
    last_synced_at: Optional[datetime] = None
    last_error: Optional[str] = None
    created_at: datetime
    updated_at: datetime


class SwevenDeliveryResponse(BaseModel):
    id: UUID
    lead_id: Optional[UUID] = None
    event_type: str
    status: str
    attempt_count: int
    http_status: Optional[int] = None
    last_error: Optional[str] = None
    next_retry_at: Optional[datetime] = None
    delivered_at: Optional[datetime] = None
    created_at: datetime


class SwevenSyncActionResponse(BaseModel):
    delivered: bool
    delivery: SwevenDeliveryResponse
