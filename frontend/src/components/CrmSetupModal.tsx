import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  X,
  Check,
  Copy,
  ArrowUp,
  ArrowDown,
  Loader2,
  Sparkles,
  FileSpreadsheet,
  Webhook,
  Columns,
  ExternalLink,
  Trash2,
} from 'lucide-react'
import { crmApi, CrmConnection, SelectedColumnConfig, ColumnRole } from '../api/crm'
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
  const [step, setStep] = useState<1 | 2 | 3>(1)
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
  const [copiedKey, setCopiedKey] = useState<string | null>(null)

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

  const copyText = async (label: string, text: string) => {
    await navigator.clipboard.writeText(text)
    setCopiedKey(label)
    showToast(`${label} copied to clipboard`, 'success')
    setTimeout(() => setCopiedKey(null), 2000)
  }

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

  const handleApplyManualHeaders = async () => {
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
    setLoading(true)
    try {
      const updated = await crmApi.updateConnection(conn.id, {
        spreadsheet_name: spreadsheetName.trim() || 'Google Form Sheet',
        sheet_name: sheetName.trim() || 'Form Responses 1',
        available_columns: headers,
        ...(selectedCols.length > 0 ? { selected_columns: selectedCols } : {}),
      })
      let finalConn = updated
      if (selectedCols.length === 0) {
        finalConn = await crmApi.discoverColumns(updated.id, { headers })
      }
      setConn(finalConn)
      setAvailableCols(finalConn.available_columns)
      setSelectedCols(finalConn.selected_columns)
      onSaved(finalConn)
      setStep(3)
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

  const moveColumn = (index: number, direction: -1 | 1) => {
    const target = index + direction
    if (target < 0 || target >= selectedCols.length) return
    const next = [...selectedCols]
    const [moved] = next.splice(index, 1)
    next.splice(target, 0, moved)
    setSelectedCols(next.map((c, idx) => ({ ...c, order: idx })))
  }

  const updateColField = (
    colKey: string,
    patch: Partial<{ label: string; role: ColumnRole }>
  ) => {
    setSelectedCols(selectedCols.map((c) => (c.key === colKey ? { ...c, ...patch } : c)))
  }

  const handleSaveColumnsAndFinish = async () => {
    if (!conn) return
    if (selectedCols.length === 0) {
      showToast('Select at least one column to display in the CRM tab', 'error')
      return
    }
    setLoading(true)
    try {
      const updated = await crmApi.updateConnection(conn.id, {
        selected_columns: selectedCols,
        is_active: true,
        status: 'active',
      })
      setConn(updated)
      onSaved(updated)
      showToast('CRM column configuration saved!', 'success')
      onClose()
    } catch {
      showToast('Failed to save column selection', 'error')
    } finally {
      setLoading(false)
    }
  }

  const handleSendTestLead = async () => {
    if (!conn) return
    setLoading(true)
    try {
      await crmApi.updateConnection(conn.id, {
        selected_columns: selectedCols,
        is_active: true,
      })
      await crmApi.sendTestLead(conn.id)
      showToast('Test lead ingested! Check the CRM tab.', 'success')
    } catch {
      showToast('Failed to send test lead', 'error')
    } finally {
      setLoading(false)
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
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden border border-gray-200">
        {/* Header */}
        <div className="px-6 py-4 border-b border-gray-200 flex items-center justify-between shrink-0">
          <div>
            <h2 className="text-lg font-semibold text-gray-900">
              {conn ? 'Configure CRM Integration' : 'Connect CRM (Google Forms & Sheets)'}
            </h2>
            <p className="text-xs text-gray-500 mt-0.5">
              Per-tenant lead pipeline synced via webhook & Google Sheets
            </p>
          </div>
          <button onClick={onClose} className="p-1.5 text-gray-400 hover:text-gray-700 rounded-lg">
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Stepper */}
        <div className="px-6 py-3 bg-gray-50 border-b border-gray-200 flex flex-wrap items-center gap-2 sm:gap-4 text-xs font-medium shrink-0">
          {[
            { id: 1, label: '1. Tenant Connection', icon: Webhook },
            { id: 2, label: '2. Google Sheet & Headers', icon: FileSpreadsheet },
            { id: 3, label: '3. Columns & Webhook Script', icon: Columns },
          ].map((item) => {
            const Icon = item.icon
            const active = step === item.id
            const done = step > item.id
            return (
              <button
                key={item.id}
                type="button"
                disabled={!conn && item.id > 1}
                onClick={() => conn && setStep(item.id as 1 | 2 | 3)}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition-colors ${
                  active
                    ? 'bg-primary-600 text-white'
                    : done
                    ? 'bg-emerald-50 text-emerald-700'
                    : 'text-gray-500 hover:bg-gray-200/60'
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
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  CRM Source Name
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g., Website Contact Form"
                  className="input w-full"
                />
                <p className="text-xs text-gray-500 mt-1">
                  Each organization/tenant gets its own isolated webhook token, signing secret, and lead table.
                </p>
              </div>
              <div className="p-4 rounded-xl bg-blue-50 border border-blue-200 text-xs text-blue-900 space-y-1">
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
              <div className="p-4 rounded-xl border border-gray-200 bg-gray-50 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h4 className="text-sm font-semibold text-gray-900">
                      Google Account (Share Sheet Access)
                    </h4>
                    <p className="text-xs text-gray-500">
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
                    <span className="text-[11px] font-medium px-2.5 py-1 rounded-full bg-amber-100 text-amber-800 shrink-0">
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
                              ? 'border-primary-500 bg-primary-50 text-primary-900 font-medium'
                              : 'border-gray-200 bg-white hover:border-gray-300'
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
                              : 'bg-white text-gray-700 border-gray-200'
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
                    <label className="block text-xs font-medium text-gray-700 mb-1">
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
                    <label className="block text-xs font-medium text-gray-700 mb-1">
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
                      <label className="block text-xs font-medium text-gray-700">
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
                          className="text-primary-600 hover:text-primary-700 font-medium"
                        >
                          Select All
                        </button>
                        <span className="text-gray-300">|</span>
                        <button
                          type="button"
                          onClick={() => setSelectedCols([])}
                          className="text-gray-500 hover:text-gray-700 font-medium"
                        >
                          Deselect All
                        </button>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 p-3 border border-gray-200 rounded-xl bg-gray-50 max-h-48 overflow-y-auto">
                      {availableCols.map((colKey) => {
                        const checked = selectedCols.some((c) => c.key === colKey)
                        return (
                          <label
                            key={colKey}
                            className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg border text-xs cursor-pointer transition-colors ${
                              checked
                                ? 'bg-white border-primary-300 text-gray-900 font-medium shadow-2xs'
                                : 'bg-gray-100/70 border-transparent text-gray-500 hover:bg-white'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleColumn(colKey)}
                              className="rounded border-gray-300 text-primary-600 focus:ring-primary-500"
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
                    <label className="block text-xs font-medium text-gray-700 mb-1">
                      Sheet Column Headers (comma-separated, Row 1 of your Google Sheet)
                    </label>
                    <textarea
                      rows={3}
                      value={manualHeadersText}
                      onChange={(e) => setManualHeadersText(e.target.value)}
                      className="input w-full text-sm font-mono"
                      placeholder="Timestamp, Full Name, Email, Phone, Budget, Notes"
                    />
                    <p className="text-xs text-gray-500 mt-1">
                      Tip: Load a Google Sheet above to pick columns with checkboxes, or paste Row 1 headers here.
                    </p>
                  </div>
                )}
              </div>
            </div>
          )}

          {step === 3 && conn && (
            <div className="space-y-5">
              {/* Column Selector */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <div>
                    <h4 className="text-sm font-semibold text-gray-900">
                      Select Columns to Keep & Display
                    </h4>
                    <p className="text-xs text-gray-500">
                      Unchecked columns are discarded on ingestion so your CRM stays clean.
                    </p>
                  </div>
                  <span className="text-xs font-medium text-primary-700 bg-primary-50 px-2.5 py-1 rounded-full">
                    {selectedCols.length} of {availableCols.length} selected
                  </span>
                </div>

                <div className="border border-gray-200 rounded-xl divide-y divide-gray-100 max-h-60 overflow-y-auto">
                  {availableCols.map((colKey) => {
                    const selectedIdx = selectedCols.findIndex((c) => c.key === colKey)
                    const selected = selectedIdx >= 0 ? selectedCols[selectedIdx] : null
                    return (
                      <div
                        key={colKey}
                        className="px-3 py-2.5 flex flex-wrap items-center gap-3 text-xs bg-white hover:bg-gray-50"
                      >
                        <label className="flex items-center gap-2 min-w-[150px] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean(selected)}
                            onChange={() => toggleColumn(colKey)}
                            className="rounded border-gray-300 text-primary-600 focus:ring-primary-500"
                          />
                          <span className="font-medium text-gray-800 truncate">{colKey}</span>
                        </label>

                        {selected && (
                          <>
                            <input
                              type="text"
                              value={selected.label}
                              onChange={(e) => updateColField(colKey, { label: e.target.value })}
                              placeholder="Display label"
                              className="input py-1 px-2 text-xs w-36"
                            />
                            <select
                              value={selected.role || ''}
                              onChange={(e) =>
                                updateColField(colKey, {
                                  role: (e.target.value || null) as ColumnRole,
                                })
                              }
                              className="input py-1 px-2 text-xs w-36"
                            >
                              <option value="">Custom Field</option>
                              <option value="name">Primary Name</option>
                              <option value="email">Email</option>
                              <option value="phone">Phone</option>
                              <option value="submitted_at">Submission Time</option>
                            </select>
                            <div className="ml-auto flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => moveColumn(selectedIdx, -1)}
                                disabled={selectedIdx === 0}
                                className="p-1 text-gray-400 hover:text-gray-700 disabled:opacity-30"
                              >
                                <ArrowUp className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => moveColumn(selectedIdx, 1)}
                                disabled={selectedIdx === selectedCols.length - 1}
                                className="p-1 text-gray-400 hover:text-gray-700 disabled:opacity-30"
                              >
                                <ArrowDown className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>

              {/* Live Sync Instructions + Apps Script */}
              <div className="p-4 rounded-xl bg-blue-50 border border-blue-200 text-xs text-blue-950 space-y-2">
                <p className="font-semibold text-sm text-blue-900">
                  How to Enable Live Sync (2-Minute Setup)
                </p>
                <ol className="list-decimal list-inside space-y-1 text-blue-900/90">
                  <li>
                    Open your Google Sheet (<strong>{sheetName || 'Form Responses 1'}</strong>) and click{' '}
                    <strong>Extensions → Apps Script</strong>.
                  </li>
                  <li>
                    Click <strong>Copy Apps Script</strong> below, replace the editor code, and press{' '}
                    <strong>Save</strong> (<kbd className="px-1 py-0.5 bg-white rounded border border-blue-200">Ctrl+S</kbd>).
                  </li>
                  <li>
                    In Apps Script, click the <strong>Triggers</strong> (clock icon) on the left →{' '}
                    <strong>+ Add Trigger</strong>.
                  </li>
                  <li>
                    Set Function: <code>onFormSubmit</code>, Event source: <strong>From spreadsheet</strong>, Event type:{' '}
                    <strong>On form submit</strong> (or <strong>On change</strong> for ad/CRM sheets), then click{' '}
                    <strong>Save</strong> and allow permissions.
                  </li>
                </ol>
                <p className="text-[11px] text-blue-800 pt-1">
                  Optional: If you prefer not to use Apps Script, you can skip this and click <strong>Sync Sheet</strong> in the <strong>CRM</strong> tab anytime.
                </p>
              </div>

              {/* Webhook & Apps Script */}
              <div className="p-4 rounded-xl bg-gray-900 text-gray-100 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-emerald-400">
                    Webhook & Google Apps Script (Real-Time Sync)
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => copyText('Webhook URL', conn.webhook_url)}
                      className="text-xs px-2.5 py-1 rounded bg-gray-800 hover:bg-gray-700 flex items-center gap-1"
                    >
                      {copiedKey === 'Webhook URL' ? (
                        <Check className="h-3 w-3 text-emerald-400" />
                      ) : (
                        <Copy className="h-3 w-3" />
                      )}
                      Copy URL
                    </button>
                    <button
                      type="button"
                      onClick={() => copyText('Apps Script', conn.apps_script_snippet)}
                      className="text-xs px-2.5 py-1 rounded bg-primary-600 hover:bg-primary-500 flex items-center gap-1"
                    >
                      {copiedKey === 'Apps Script' ? (
                        <Check className="h-3 w-3" />
                      ) : (
                        <Copy className="h-3 w-3" />
                      )}
                      Copy Apps Script
                    </button>
                  </div>
                </div>
                <pre className="text-[11px] leading-relaxed overflow-x-auto max-h-40 text-gray-300 font-mono">
                  {conn.apps_script_snippet}
                </pre>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-gray-200 bg-gray-50 flex items-center justify-between shrink-0">
          <div>
            {conn && (
              <button
                type="button"
                onClick={handleDelete}
                disabled={loading}
                className="text-xs text-red-600 hover:text-red-700 font-medium flex items-center gap-1"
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
                onClick={handleApplyManualHeaders}
                disabled={loading}
                className="btn-primary px-4 py-2 text-sm flex items-center gap-2"
              >
                {loading && <Loader2 className="h-4 w-4 animate-spin" />}
                Save Sheet & Pick Columns
              </button>
            )}
            {step === 3 && (
              <>
                <button
                  type="button"
                  onClick={handleSendTestLead}
                  disabled={loading}
                  className="btn-secondary px-3 py-2 text-sm flex items-center gap-1.5"
                >
                  <Sparkles className="h-4 w-4 text-primary-600" />
                  Send Test Lead
                </button>
                <button
                  type="button"
                  onClick={handleSaveColumnsAndFinish}
                  disabled={loading}
                  className="btn-primary px-4 py-2 text-sm flex items-center gap-2"
                >
                  {loading && <Loader2 className="h-4 w-4 animate-spin" />}
                  Save & Activate CRM
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body
  )
}
