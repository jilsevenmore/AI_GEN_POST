import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  X,
  Loader2,
  FileSpreadsheet,
  Webhook,
  ExternalLink,
  Trash2,
} from 'lucide-react'
import { crmApi, CrmConnection, SelectedColumnConfig } from '../api/crm'
import { useToast } from './Toast'

interface CrmSetupModalProps {
  isOpen: boolean
  onClose: () => void
  existingConnection?: CrmConnection | null
  onSaved: (conn: CrmConnection) => void
  onDeleted?: () => void
}

export function CrmSetupModal({
  isOpen,
  onClose,
  existingConnection,
  onSaved,
  onDeleted,
}: CrmSetupModalProps) {
  const { toast } = useToast()
  const showToast = (message: string, type: 'success' | 'error' | 'info' = 'info') =>
    toast({ message, type })
  const [step, setStep] = useState<1 | 2>(1)
  const [conn, setConn] = useState<CrmConnection | null>(existingConnection || null)
  const [name, setName] = useState(existingConnection?.name || 'Google Form Leads')
  const [spreadsheetName, setSpreadsheetName] = useState(existingConnection?.spreadsheet_name || '')
  const [sheetName, setSheetName] = useState(existingConnection?.sheet_name || 'Form Responses 1')
  const [manualHeadersText, setManualHeadersText] = useState(
    existingConnection?.available_columns?.join(', ') ||
      'Timestamp, Full Name, Email, Phone, Company, Message'
  )
  const [selectedCols, setSelectedCols] = useState<SelectedColumnConfig[]>(
    existingConnection?.selected_columns || []
  )
  const [availableCols, setAvailableCols] = useState<string[]>(
    existingConnection?.available_columns || []
  )
  const [spreadsheets, setSpreadsheets] = useState<{ id: string; name: string }[]>([])
  const [sheetTabs, setSheetTabs] = useState<{ sheet_name: string; headers: string[] }[]>([])
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    if (isOpen) {
      setConn(existingConnection || null)
      setName(existingConnection?.name || 'Google Form Leads')
      setSpreadsheetName(existingConnection?.spreadsheet_name || '')
      setSheetName(existingConnection?.sheet_name || 'Form Responses 1')
      const avail = existingConnection?.available_columns || []
      setAvailableCols(avail)
      setSelectedCols(
        (existingConnection?.selected_columns || []).filter(
          (c) => avail.length === 0 || avail.includes(c.key)
        )
      )
      setManualHeadersText(
        avail.length
          ? avail.join(', ')
          : 'Timestamp, Full Name, Email, Phone, Company, Message'
      )
      setStep(existingConnection ? 2 : 1)
    }
  }, [isOpen, existingConnection])

  if (!isOpen) return null

  const handleCreateOrNext = async () => {
    setLoading(true)
    try {
      if (!conn) {
        const created = await crmApi.createConnection({
          name: name.trim() || 'Google Form Leads',
          spreadsheet_name: spreadsheetName || undefined,
          sheet_name: sheetName || 'Form Responses 1',
        })
        setConn(created)
        onSaved(created)
      } else if (name.trim() && name.trim() !== conn.name) {
        const updated = await crmApi.updateConnection(conn.id, { name: name.trim() })
        setConn(updated)
        onSaved(updated)
      }
      setStep(2)
    } catch {
      showToast('Failed to initialize CRM connection', 'error')
    } finally {
      setLoading(false)
    }
  }

  const handleConnectGoogleOAuth = async () => {
    if (!conn) return
    setLoading(true)
    try {
      const { auth_url } = await crmApi.getGoogleAuthUrl(conn.id)
      window.location.href = auth_url
    } catch {
      showToast('Google OAuth is not configured on the server; use Sheet Headers + Webhook below.', 'info')
    } finally {
      setLoading(false)
    }
  }

  const handleLoadSpreadsheets = async () => {
    if (!conn) return
    setLoading(true)
    try {
      const res = await crmApi.listGoogleSpreadsheets(conn.id)
      setSpreadsheets(res.spreadsheets)
    } catch {
      showToast('Could not load Google Spreadsheets', 'error')
    } finally {
      setLoading(false)
    }
  }

  const handlePickSpreadsheet = async (spreadsheetId: string, title: string) => {
    if (!conn) return
    setLoading(true)
    try {
      const res = await crmApi.getSpreadsheetSheets(conn.id, spreadsheetId)
      setSpreadsheetName(title)
      setSheetTabs(res.sheets)
      const updated = await crmApi.updateConnection(conn.id, {
        spreadsheet_id: spreadsheetId,
        spreadsheet_name: title,
      })
      setConn(updated)
      if (res.sheets.length > 0) {
        handlePickSheetTab(res.sheets[0].sheet_name, res.sheets[0].headers, updated)
      }
    } catch {
      showToast('Failed to fetch sheet tabs', 'error')
    } finally {
      setLoading(false)
    }
  }

  const handlePickSheetTab = async (
    tabName: string,
    headers: string[],
    targetConn: CrmConnection | null = conn
  ) => {
    if (!targetConn) return
    setSheetName(tabName)
    if (headers.length > 0) {
      const updated = await crmApi.discoverColumns(targetConn.id, { headers })
      const saved = await crmApi.updateConnection(updated.id, { sheet_name: tabName })
      setConn(saved)
      setAvailableCols(saved.available_columns)
      setSelectedCols(saved.selected_columns)
      setManualHeadersText(saved.available_columns.join(', '))
    }
  }

  const handleSaveSheetAndActivate = async () => {
    if (!conn) return
    const headers =
      availableCols.length > 0
        ? availableCols
        : manualHeadersText
            .split(',')
            .map((h) => h.trim())
            .filter(Boolean)
    if (headers.length === 0) {
      showToast('Select a Google Sheet tab or enter at least one column header', 'error')
      return
    }
    const cleanSelected = selectedCols.filter((c) => headers.includes(c.key))
    if (availableCols.length > 0 && cleanSelected.length === 0) {
      showToast('Select at least one column to display in the CRM tab', 'error')
      return
    }
    setLoading(true)
    try {
      let finalConn = await crmApi.updateConnection(conn.id, {
        spreadsheet_name: spreadsheetName.trim() || 'Google Form Sheet',
        sheet_name: sheetName.trim() || 'Form Responses 1',
        available_columns: headers,
        ...(cleanSelected.length > 0 ? { selected_columns: cleanSelected } : {}),
        is_active: true,
        status: 'active',
      })
      if (cleanSelected.length === 0) {
        finalConn = await crmApi.discoverColumns(finalConn.id, { headers })
        finalConn = await crmApi.updateConnection(finalConn.id, {
          is_active: true,
          status: 'active',
        })
      }
      setConn(finalConn)
      onSaved(finalConn)
      showToast('CRM sheet & columns saved! Auto-sync is active.', 'success')
      onClose()
    } catch {
      showToast('Failed to save sheet columns', 'error')
    } finally {
      setLoading(false)
    }
  }

  const toggleColumn = (colKey: string) => {
    const cleanSelected = selectedCols.filter((c) => availableCols.includes(c.key))
    const exists = cleanSelected.find((c) => c.key === colKey)
    if (exists) {
      setSelectedCols(
        cleanSelected
          .filter((c) => c.key !== colKey)
          .map((c, idx) => ({ ...c, order: idx }))
      )
    } else {
      setSelectedCols([
        ...cleanSelected,
        { key: colKey, label: colKey, role: null, order: cleanSelected.length },
      ])
    }
  }

  const handleDelete = async () => {
    if (!conn) return
    setLoading(true)
    try {
      await crmApi.deleteConnection(conn.id)
      showToast('CRM connection removed', 'success')
      onDeleted?.()
      onClose()
    } catch {
      showToast('Failed to delete CRM connection', 'error')
    } finally {
      setLoading(false)
    }
  }

  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-4">
      <div className="bg-white dark:bg-gray-900 rounded-2xl shadow-xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden border border-gray-200 dark:border-gray-700">
        {/* Header */}
        <div className="px-6 py-4 border-b border-gray-200 dark:border-gray-700 flex items-center justify-between shrink-0">
          <div>
            <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
              {conn ? 'Configure CRM Integration' : 'Connect CRM (Google Forms & Sheets)'}
            </h2>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
              Per-tenant lead pipeline synced via webhook & Google Sheets
            </p>
          </div>
          <button onClick={onClose} className="p-1.5 text-gray-400 dark:text-gray-500 hover:text-gray-700 dark:hover:text-gray-300 rounded-lg">
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Stepper */}
        <div className="px-6 py-3 bg-gray-50 dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700 flex flex-wrap items-center gap-2 sm:gap-4 text-xs font-medium shrink-0">
          {[
            { id: 1, label: '1. Tenant Connection', icon: Webhook },
            { id: 2, label: '2. Google Sheet & Columns', icon: FileSpreadsheet },
          ].map((item) => {
            const Icon = item.icon
            const active = step === item.id
            const done = step > item.id
            return (
              <button
                key={item.id}
                type="button"
                disabled={!conn && item.id > 1}
                onClick={() => conn && setStep(item.id as 1 | 2)}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition-colors ${
                  active
                    ? 'bg-primary-600 text-white'
                    : done
                    ? 'bg-emerald-50 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300'
                    : 'text-gray-500 dark:text-gray-400 hover:bg-gray-200/60'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {item.label}
              </button>
            )
          })}
        </div>

        {/* Body */}
        <div className="p-6 flex-1 overflow-y-auto space-y-5">
          {step === 1 && (
            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                  CRM Source Name
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g., Website Contact Form"
                  className="input w-full"
                />
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                  Each organization/tenant gets its own isolated webhook token, signing secret, and lead table.
                </p>
              </div>
              <div className="p-4 rounded-xl bg-blue-50 dark:bg-blue-900/40 border border-blue-200 dark:border-blue-800 text-xs text-blue-900 dark:text-blue-200 space-y-1">
                <p className="font-semibold">How this works</p>
                <p>
                  1) Select your Google Form&apos;s response sheet (via Google OAuth or pasting your sheet headers).
                </p>
                <p>2) Pick only the columns you want to keep and display in your CRM tab.</p>
                <p>3) Paste the generated Google Apps Script trigger into your Sheet for real-time leads.</p>
              </div>
            </div>
          )}

          {step === 2 && conn && (
            <div className="space-y-5">
              <div className="p-4 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h4 className="text-sm font-semibold text-gray-900 dark:text-gray-100">
                      Google Account (Share Sheet Access)
                    </h4>
                    <p className="text-xs text-gray-500 dark:text-gray-400">
                      {!conn.google_oauth_configured
                        ? 'Add GOOGLE_CLIENT_ID & GOOGLE_CLIENT_SECRET in backend/.env to enable 1-click Google OAuth Sheet Picker (or use Apps Script webhook in Step 3).'
                        : conn.has_google_oauth
                        ? 'Google account connected — pick a spreadsheet below.'
                        : 'Connect Google to grant read access to your Google Sheets and auto-load Row 1 headers.'}
                    </p>
                  </div>
                  {conn.google_oauth_configured ? (
                    !conn.has_google_oauth ? (
                      <button
                        type="button"
                        onClick={handleConnectGoogleOAuth}
                        disabled={loading}
                        className="btn-primary text-xs px-3 py-2 flex items-center gap-1.5 shrink-0"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        Connect Google
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={handleLoadSpreadsheets}
                        disabled={loading}
                        className="btn-secondary text-xs px-3 py-2 shrink-0"
                      >
                        Load My Sheets
                      </button>
                    )
                  ) : (
                    <span className="text-[11px] font-medium px-2.5 py-1 rounded-full bg-amber-100 dark:bg-amber-900/60 text-amber-800 dark:text-amber-200 shrink-0">
                      OAuth Not Configured
                    </span>
                  )}
                </div>

                  {spreadsheets.length > 0 && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-40 overflow-y-auto">
                      {spreadsheets.map((sp) => (
                        <button
                          key={sp.id}
                          type="button"
                          onClick={() => handlePickSpreadsheet(sp.id, sp.name)}
                          className={`text-left p-2.5 rounded-lg border text-xs transition-colors ${
                            conn.spreadsheet_id === sp.id
                              ? 'border-primary-500 bg-primary-50 dark:bg-primary-900/40 text-primary-900 dark:text-primary-100 font-medium'
                              : 'border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 hover:border-gray-300 dark:hover:border-gray-600'
                          }`}
                        >
                          {sp.name}
                        </button>
                      ))}
                    </div>
                  )}

                  {sheetTabs.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {sheetTabs.map((tab) => (
                        <button
                          key={tab.sheet_name}
                          type="button"
                          onClick={() => handlePickSheetTab(tab.sheet_name, tab.headers)}
                          className={`px-3 py-1.5 rounded-lg text-xs border ${
                            sheetName === tab.sheet_name
                              ? 'bg-primary-600 text-white border-primary-600'
                              : 'bg-white dark:bg-gray-900 text-gray-700 dark:text-gray-300 border-gray-200 dark:border-gray-700'
                          }`}
                        >
                          {tab.sheet_name} ({tab.headers.length} cols)
                        </button>
                      ))}
                    </div>
                  )}
              </div>

              {/* Manual / Universal Sheet & Headers Config */}
              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">
                      Google Sheet Name
                    </label>
                    <input
                      type="text"
                      value={spreadsheetName}
                      onChange={(e) => setSpreadsheetName(e.target.value)}
                      placeholder="e.g., Inbound Leads 2026"
                      className="input w-full text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">
                      Sheet Tab Name
                    </label>
                    <input
                      type="text"
                      value={sheetName}
                      onChange={(e) => setSheetName(e.target.value)}
                      placeholder="Form Responses 1"
                      className="input w-full text-sm"
                    />
                  </div>
                </div>

                {availableCols.length > 0 ? (
                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <label className="block text-xs font-medium text-gray-700 dark:text-gray-300">
                        Select Columns to Keep ({selectedCols.length} of {availableCols.length} selected)
                      </label>
                      <div className="flex items-center gap-2 text-xs">
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedCols(
                              availableCols.map((key, idx) => ({
                                key,
                                label: key,
                                role: null,
                                order: idx,
                              }))
                            )
                          }
                          className="text-primary-600 dark:text-primary-400 hover:text-primary-700 dark:hover:text-primary-300 font-medium"
                        >
                          Select All
                        </button>
                        <span className="text-gray-300">|</span>
                        <button
                          type="button"
                          onClick={() => setSelectedCols([])}
                          className="text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-300 font-medium"
                        >
                          Deselect All
                        </button>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 p-3 border border-gray-200 dark:border-gray-700 rounded-xl bg-gray-50 dark:bg-gray-800 max-h-48 overflow-y-auto">
                      {availableCols.map((colKey) => {
                        const checked = selectedCols.some((c) => c.key === colKey)
                        return (
                          <label
                            key={colKey}
                            className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg border text-xs cursor-pointer transition-colors ${
                              checked
                                ? 'bg-white dark:bg-gray-900 border-primary-300 text-gray-900 dark:text-gray-100 font-medium shadow-2xs'
                                : 'bg-gray-100/70 dark:bg-gray-700/70 border-transparent text-gray-500 dark:text-gray-400 hover:bg-white dark:hover:bg-gray-900'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleColumn(colKey)}
                              className="rounded border-gray-300 dark:border-gray-600 text-primary-600 dark:text-primary-400 focus:ring-primary-500"
                            />
                            <span className="truncate" title={colKey}>
                              {colKey}
                            </span>
                          </label>
                        )
                      })}
                    </div>
                  </div>
                ) : (
                  <div>
                    <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">
                      Sheet Column Headers (comma-separated, Row 1 of your Google Sheet)
                    </label>
                    <textarea
                      rows={3}
                      value={manualHeadersText}
                      onChange={(e) => setManualHeadersText(e.target.value)}
                      className="input w-full text-sm font-mono"
                      placeholder="Timestamp, Full Name, Email, Phone, Budget, Notes"
                    />
                    <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                      Tip: Load a Google Sheet above to pick columns with checkboxes, or paste Row 1 headers here.
                    </p>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 flex items-center justify-between shrink-0">
          <div>
            {conn && (
              <button
                type="button"
                onClick={handleDelete}
                disabled={loading}
                className="text-xs text-red-600 dark:text-red-400 hover:text-red-700 dark:hover:text-red-300 font-medium flex items-center gap-1"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Disconnect CRM
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            {step === 1 && (
              <button
                type="button"
                onClick={handleCreateOrNext}
                disabled={loading}
                className="btn-primary px-4 py-2 text-sm flex items-center gap-2"
              >
                {loading && <Loader2 className="h-4 w-4 animate-spin" />}
                Continue
              </button>
            )}
            {step === 2 && (
              <button
                type="button"
                onClick={handleSaveSheetAndActivate}
                disabled={loading}
                className="btn-primary px-4 py-2 text-sm flex items-center gap-2"
              >
                {loading && <Loader2 className="h-4 w-4 animate-spin" />}
                Save & Activate CRM
              </button>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body
  )
}
