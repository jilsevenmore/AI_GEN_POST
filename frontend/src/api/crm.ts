import api from './client'
import { getAccessToken } from './utils/tokens'

export type ColumnRole = 'name' | 'email' | 'phone' | 'submitted_at' | null
export type LeadStatus = 'new' | 'contacted' | 'qualified' | 'won' | 'lost'

export interface SelectedColumnConfig {
  key: string
  label: string
  role?: ColumnRole
  order: number
}

export interface CrmConnection {
  id: string
  company_id: string
  name: string
  provider: string
  status: 'pending_setup' | 'active' | 'paused' | 'error'
  spreadsheet_id?: string | null
  spreadsheet_name?: string | null
  sheet_name?: string | null
  webhook_token: string
  webhook_url: string
  webhook_secret: string
  apps_script_snippet: string
  available_columns: string[]
  selected_columns: SelectedColumnConfig[]
  is_active: boolean
  has_google_oauth: boolean
  google_oauth_configured: boolean
  lead_count: number
  last_synced_at?: string | null
  last_error?: string | null
  created_at: string
  updated_at: string
}

export interface CrmLead {
  id: string
  company_id: string
  connection_id: string
  external_row_id?: string | null
  status: LeadStatus
  display_name?: string | null
  email?: string | null
  phone?: string | null
  data: Record<string, unknown>
  notes?: string | null
  submitted_at?: string | null
  created_at: string
  updated_at: string
}

export interface CrmLeadSummary {
  total: number
  today_count: number
  new_count: number
  contacted_count: number
  qualified_count: number
  won_count: number
  lost_count: number
}

export interface CrmLeadListResponse {
  items: CrmLead[]
  total: number
  page: number
  page_size: number
  summary: CrmLeadSummary
}

export const crmApi = {
  listConnections: async (): Promise<CrmConnection[]> => {
    const { data } = await api.get<CrmConnection[]>('/crm/connections')
    return data
  },

  createConnection: async (payload: {
    name: string
    spreadsheet_id?: string
    spreadsheet_name?: string
    sheet_name?: string
  }): Promise<CrmConnection> => {
    const { data } = await api.post<CrmConnection>('/crm/connections', payload)
    return data
  },

  updateConnection: async (
    id: string,
    payload: Partial<{
      name: string
      status: string
      spreadsheet_id: string
      spreadsheet_name: string
      sheet_name: string
      available_columns: string[]
      selected_columns: SelectedColumnConfig[]
      is_active: boolean
    }>
  ): Promise<CrmConnection> => {
    const { data } = await api.patch<CrmConnection>(`/crm/connections/${id}`, payload)
    return data
  },

  deleteConnection: async (id: string): Promise<void> => {
    await api.delete(`/crm/connections/${id}`)
  },

  discoverColumns: async (
    id: string,
    payload: { headers?: string[]; sample_row?: Record<string, unknown> }
  ): Promise<CrmConnection> => {
    const { data } = await api.post<CrmConnection>(`/crm/connections/${id}/discover-columns`, payload)
    return data
  },

  sendTestLead: async (id: string): Promise<CrmLead> => {
    const { data } = await api.post<CrmLead>(`/crm/connections/${id}/test-webhook`)
    return data
  },

  getGoogleAuthUrl: async (connectionId: string): Promise<{ auth_url: string }> => {
    const { data } = await api.get<{ auth_url: string }>('/crm/google/auth-url', {
      params: { connection_id: connectionId },
    })
    return data
  },

  handleGoogleCallback: async (code: string, connectionId: string): Promise<CrmConnection> => {
    const { data } = await api.post<CrmConnection>('/crm/google/callback', {
      code,
      connection_id: connectionId,
    })
    return data
  },

  listGoogleSpreadsheets: async (
    connectionId: string,
    query?: string
  ): Promise<{ spreadsheets: { id: string; name: string }[] }> => {
    const { data } = await api.get(`/crm/connections/${connectionId}/google/spreadsheets`, {
      params: query ? { q: query } : undefined,
    })
    return data
  },

  getSpreadsheetSheets: async (
    connectionId: string,
    spreadsheetId: string
  ): Promise<{
    spreadsheet_id: string
    spreadsheet_name: string
    sheets: { sheet_name: string; headers: string[] }[]
  }> => {
    const { data } = await api.get(
      `/crm/connections/${connectionId}/google/spreadsheets/${spreadsheetId}/sheets`
    )
    return data
  },

  syncConnection: async (
    id: string
  ): Promise<{ synced_rows: number; created: number; updated: number }> => {
    const { data } = await api.post(`/crm/connections/${id}/sync`)
    return data
  },

  listLeads: async (params: {
    page?: number
    page_size?: number
    status?: string
    search?: string
    connection_id?: string
  }): Promise<CrmLeadListResponse> => {
    const { data } = await api.get<CrmLeadListResponse>('/crm/leads', { params })
    return data
  },

  updateLead: async (
    id: string,
    payload: { status?: LeadStatus; notes?: string }
  ): Promise<CrmLead> => {
    const { data } = await api.patch<CrmLead>(`/crm/leads/${id}`, payload)
    return data
  },

  deleteLead: async (id: string): Promise<void> => {
    await api.delete(`/crm/leads/${id}`)
  },

  getExportCsvUrl: (status?: string): string => {
    const qs = status && status !== 'all' ? `?status=${encodeURIComponent(status)}` : ''
    return `/api/v1/crm/leads/export${qs}`
  },

  getLeadStreamUrl: (): string | null => {
    const token = getAccessToken()
    if (!token) return null
    return `/api/v1/crm/leads/stream?token=${encodeURIComponent(token)}`
  },

  getSwevenConnection: async (): Promise<SwevenConnection | null> => {
    const { data } = await api.get<SwevenConnection | null>('/crm/sweven/connection')
    return data
  },

  connectSweven: async (payload: {
    sweven_base_url: string
    email: string
    password: string
    tenant_slug?: string
  }): Promise<SwevenConnection> => {
    const { data } = await api.post<SwevenConnection>('/crm/sweven/connect', payload)
    return data
  },

  disconnectSweven: async (): Promise<void> => {
    await api.post('/crm/sweven/disconnect')
  },

  testSwevenWebhook: async (): Promise<{ delivered: boolean; delivery: SwevenDelivery }> => {
    const { data } = await api.post<{ delivered: boolean; delivery: SwevenDelivery }>('/crm/sweven/test')
    return data
  },

  listSwevenDeliveries: async (limit = 10): Promise<SwevenDelivery[]> => {
    const { data } = await api.get<SwevenDelivery[]>('/crm/sweven/deliveries', { params: { limit } })
    return data
  },

  retrySwevenDeliveries: async (): Promise<SwevenDelivery[]> => {
    const { data } = await api.post<SwevenDelivery[]>('/crm/sweven/deliveries/retry')
    return data
  },
}

export interface SwevenConnection {
  id: string
  company_id: string
  sweven_base_url: string
  sweven_client_id: string
  sweven_tenant_slug: string
  sweven_tenant_name?: string | null
  sweven_integration_id: string
  webhook_url: string
  connected_by_email?: string | null
  is_active: boolean
  last_synced_at?: string | null
  last_error?: string | null
  created_at: string
  updated_at: string
}

export interface SwevenDelivery {
  id: string
  lead_id?: string | null
  event_type: string
  status: 'pending' | 'delivered' | 'failed'
  attempt_count: number
  http_status?: number | null
  last_error?: string | null
  next_retry_at?: string | null
  delivered_at?: string | null
  created_at: string
}
