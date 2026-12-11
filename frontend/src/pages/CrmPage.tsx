import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Users,
  Search,
  Download,
  RefreshCw,
  Settings2,
  Sparkles,
  X,
  Trash2,
  Loader2,
  Radio,
  CheckCircle2,
  Link2,
} from 'lucide-react'
import { formatDistanceToNow } from 'date-fns'
import clsx from 'clsx'
import { crmApi, CrmConnection, CrmLead, LeadStatus } from '../api/crm'
import { CrmSetupModal } from '../components/CrmSetupModal'
import { SwevenConnectModal } from '../components/SwevenConnectModal'
import { useToast } from '../components/Toast'
import { SEO } from '../components/SEO'

const STATUS_OPTIONS: { value: LeadStatus; label: string; badge: string }[] = [
  { value: 'new', label: 'New', badge: 'bg-blue-100 dark:bg-blue-900/60 text-blue-700 dark:text-blue-300' },
  { value: 'contacted', label: 'Contacted', badge: 'bg-amber-100 dark:bg-amber-900/60 text-amber-700 dark:text-amber-300' },
  { value: 'qualified', label: 'Qualified', badge: 'bg-purple-100 dark:bg-purple-900/60 text-purple-700 dark:text-purple-300' },
  { value: 'won', label: 'Won', badge: 'bg-emerald-100 dark:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300' },
  { value: 'lost', label: 'Lost', badge: 'bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-400' },
]

export function CrmPage() {
  const { toast } = useToast()
  const queryClient = useQueryClient()

  const [statusFilter, setStatusFilter] = useState<string>('all')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [selectedLead, setSelectedLead] = useState<CrmLead | null>(null)
  const [notesDraft, setNotesDraft] = useState('')
  const [setupModalOpen, setSetupModalOpen] = useState(false)
  const [swevenModalOpen, setSwevenModalOpen] = useState(false)
  const [sseConnected, setSseConnected] = useState(false)
  const [highlightedIds, setHighlightedIds] = useState<Set<string>>(new Set())

  useEffect(() => {
    if (!selectedLead) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelectedLead(null)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [selectedLead])

  const { data: swevenConnection } = useQuery({
    queryKey: ['crm', 'sweven', 'connection'],
    queryFn: () => crmApi.getSwevenConnection(),
  })

  const { data: connections = [], isLoading: connLoading } = useQuery({
    queryKey: ['crm', 'connections'],
    queryFn: () => crmApi.listConnections(),
  })

  const activeConnection: CrmConnection | null = connections[0] || null

  const { data: leadsData, isLoading: leadsLoading } = useQuery({
    queryKey: ['crm', 'leads', page, statusFilter, search, activeConnection?.id],
    queryFn: () =>
      crmApi.listLeads({
        page,
        page_size: 25,
        status: statusFilter,
        search: search.trim() || undefined,
        connection_id: activeConnection?.id,
      }),
    enabled: Boolean(activeConnection),
    refetchInterval: sseConnected ? false : 15000,
  })

  // Live SSE subscription for real-time incoming leads
  useEffect(() => {
    if (!activeConnection) return
    const streamUrl = crmApi.getLeadStreamUrl()
    if (!streamUrl) return

    const source = new EventSource(streamUrl)
    source.addEventListener('connected', () => setSseConnected(true))
    source.addEventListener('lead', (event) => {
      try {
        const parsed = JSON.parse((event as MessageEvent).data)
        if (parsed?.lead?.id) {
          setHighlightedIds((prev) => new Set(prev).add(parsed.lead.id))
          setTimeout(() => {
            setHighlightedIds((prev) => {
              const next = new Set(prev)
              next.delete(parsed.lead.id)
              return next
            })
          }, 5000)
          if (parsed?.type === 'lead_created') {
            toast({
              message: `New lead received: ${parsed.lead.display_name || parsed.lead.email || 'Lead'}`,
              type: 'success',
            })
          }
        }
      } catch {
        // ignore parse errors
      }
      queryClient.invalidateQueries({ queryKey: ['crm', 'leads'] })
      queryClient.invalidateQueries({ queryKey: ['crm', 'connections'] })
    })
    source.onerror = () => setSseConnected(false)

    return () => {
      source.close()
      setSseConnected(false)
    }
  }, [activeConnection?.id, queryClient, toast])

  const updateLeadMutation = useMutation({
    mutationFn: ({ id, payload }: { id: string; payload: { status?: LeadStatus; notes?: string } }) =>
      crmApi.updateLead(id, payload),
    onSuccess: (updated) => {
      queryClient.invalidateQueries({ queryKey: ['crm', 'leads'] })
      if (selectedLead?.id === updated.id) {
        setSelectedLead(updated)
      }
      toast({ message: 'Lead updated', type: 'success' })
    },
    onError: () => toast({ message: 'Failed to update lead', type: 'error' }),
  })

  const deleteLeadMutation = useMutation({
    mutationFn: (id: string) => crmApi.deleteLead(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['crm', 'leads'] })
      setSelectedLead(null)
      toast({ message: 'Lead deleted', type: 'success' })
    },
  })

  const syncMutation = useMutation({
    mutationFn: (connId: string) => crmApi.syncConnection(connId),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['crm', 'leads'] })
      toast({
        message: `Synced ${res.synced_rows} rows (${res.created} new)`,
        type: 'success',
      })
    },
    onError: () => toast({ message: 'Sync failed. Check Google OAuth connection.', type: 'error' }),
  })

  const testLeadMutation = useMutation({
    mutationFn: (connId: string) => crmApi.sendTestLead(connId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['crm', 'leads'] })
      toast({ message: 'Test lead received!', type: 'success' })
    },
    onError: () => toast({ message: 'Failed to create test lead', type: 'error' }),
  })

  const displayColumns = useMemo(() => {
    const cols = activeConnection?.selected_columns || []
    return [...cols].sort((a, b) => a.order - b.order)
  }, [activeConnection])

  const summary = leadsData?.summary || {
    total: 0,
    today_count: 0,
    new_count: 0,
    contacted_count: 0,
    qualified_count: 0,
    won_count: 0,
    lost_count: 0,
  }

  const leads = leadsData?.items || []
  const totalLeads = leadsData?.total ?? 0
  const pageSize = leadsData?.page_size ?? 25
  const totalPages = Math.max(1, Math.ceil(totalLeads / pageSize))
  const hasActiveFilters = Boolean(search.trim() || statusFilter !== 'all')

  if (connLoading) {
    return (
      <div className="flex items-center justify-center py-24">
        <Loader2 className="h-8 w-8 animate-spin text-primary-600 dark:text-primary-400" />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <SEO title="CRM Live Leads" description="Manage live leads synced from your Google Forms and Sheets." />

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-bold text-gray-900 dark:text-gray-100">CRM Live Leads</h1>
            {activeConnection && (
              <span
                className={clsx(
                  'inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium',
                  sseConnected ? 'bg-emerald-100 dark:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300' : 'bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-400'
                )}
              >
                <Radio className={clsx('h-3 w-3', sseConnected && 'animate-pulse')} />
                {sseConnected ? 'Live Stream' : 'Auto-Refresh'}
              </span>
            )}
          </div>
          <p className="text-sm text-gray-500 dark:text-gray-400 mt-0.5">
            {activeConnection
              ? `${activeConnection.name} • ${activeConnection.spreadsheet_name || 'Google Sheet'} (${activeConnection.sheet_name || 'Form Responses 1'})`
              : 'Connect a Google Form / Sheet in Settings to stream leads here in real time.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {activeConnection && (
            <>
              <button
                onClick={() => testLeadMutation.mutate(activeConnection.id)}
                disabled={testLeadMutation.isPending}
                className="btn-secondary px-3 py-2 text-xs flex items-center gap-1.5"
              >
                <Sparkles className="h-3.5 w-3.5 text-primary-600 dark:text-primary-400" />
                Send Test Lead
              </button>
              {activeConnection.has_google_oauth && (
                <button
                  onClick={() => syncMutation.mutate(activeConnection.id)}
                  disabled={syncMutation.isPending}
                  className="btn-secondary px-3 py-2 text-xs flex items-center gap-1.5"
                >
                  <RefreshCw className={clsx('h-3.5 w-3.5', syncMutation.isPending && 'animate-spin')} />
                  Sync Sheet
                </button>
              )}
              <a
                href={crmApi.getExportCsvUrl(statusFilter)}
                className="btn-secondary px-3 py-2 text-xs flex items-center gap-1.5"
              >
                <Download className="h-3.5 w-3.5" />
                Export CSV
              </a>
            </>
          )}
          <button
            onClick={() => setSwevenModalOpen(true)}
            className="btn-secondary px-3.5 py-2 text-xs flex items-center gap-1.5"
          >
            <Link2 className="h-3.5 w-3.5" />
            Sweven Sync
            {swevenConnection?.is_active && (
              <span className="w-2 h-2 rounded-full bg-emerald-500" />
            )}
          </button>
          <button
            onClick={() => setSetupModalOpen(true)}
            className="btn-primary px-3.5 py-2 text-xs flex items-center gap-1.5"
          >
            <Settings2 className="h-3.5 w-3.5" />
            {activeConnection ? 'Configure Columns' : 'Connect CRM'}
          </button>
        </div>
      </div>

      {/* Empty state if no CRM connection yet */}
      {!activeConnection ? (
        <div className="card p-12 text-center max-w-xl mx-auto">
          <div className="w-14 h-14 rounded-2xl bg-primary-50 dark:bg-primary-900/40 text-primary-600 dark:text-primary-400 flex items-center justify-center mx-auto mb-4">
            <Users className="h-7 w-7" />
          </div>
          <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">No CRM Connected Yet</h2>
          <p className="text-sm text-gray-500 dark:text-gray-400 mt-1.5 mb-6">
            Connect your tenant&apos;s Google Form / Google Sheet, pick the exact columns you want to keep, and watch live leads arrive here automatically.
          </p>
          <button
            onClick={() => setSetupModalOpen(true)}
            className="btn-primary px-5 py-2.5 text-sm inline-flex items-center gap-2"
          >
            <Sparkles className="h-4 w-4" />
            Connect CRM Now
          </button>
        </div>
      ) : (
        <>
          {/* KPI Summary Cards */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div className="card p-4">
              <p className="text-xs font-medium text-gray-500 dark:text-gray-400">Total Leads</p>
              <p className="text-2xl font-bold text-gray-900 dark:text-gray-100 mt-1 tabular-nums">{summary.total}</p>
            </div>
            <div className="card p-4">
              <p className="text-xs font-medium text-gray-500 dark:text-gray-400">New Today</p>
              <p className="text-2xl font-bold text-blue-600 dark:text-blue-400 mt-1 tabular-nums">{summary.today_count}</p>
            </div>
            <div className="card p-4">
              <p className="text-xs font-medium text-gray-500 dark:text-gray-400">Qualified</p>
              <p className="text-2xl font-bold text-purple-600 dark:text-purple-400 mt-1 tabular-nums">{summary.qualified_count}</p>
            </div>
            <div className="card p-4">
              <p className="text-xs font-medium text-gray-500 dark:text-gray-400">Won</p>
              <p className="text-2xl font-bold text-emerald-600 dark:text-emerald-400 mt-1 tabular-nums">{summary.won_count}</p>
            </div>
          </div>

          {/* Filters */}
          <div className="card p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-sm">
              <Search className="h-4 w-4 text-gray-400 dark:text-gray-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value)
                  setPage(1)
                }}
                placeholder="Search name, email, phone, or notes..."
                className="input pl-9 pr-8 w-full text-sm"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => {
                    setSearch('')
                    setPage(1)
                  }}
                  aria-label="Clear search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 text-gray-400 dark:text-gray-500 hover:text-gray-600 dark:hover:text-gray-400 rounded"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {[{ value: 'all', label: 'All' }, ...STATUS_OPTIONS].map((opt) => (
                <button
                  key={opt.value}
                  onClick={() => {
                    setStatusFilter(opt.value)
                    setPage(1)
                  }}
                  className={clsx(
                    'px-3 py-1.5 rounded-lg text-xs font-medium transition-colors',
                    statusFilter === opt.value
                      ? 'bg-primary-600 text-white'
                      : 'bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-400 hover:bg-gray-200'
                  )}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Dynamic Leads Table */}
          <div className="card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700 text-sm">
                <thead className="bg-gray-50 dark:bg-gray-800">
                  <tr>
                    {displayColumns.length > 0 ? (
                      displayColumns.map((col) => (
                        <th
                          key={col.key}
                          className="px-4 py-3 text-left text-xs font-semibold text-gray-600 dark:text-gray-400 uppercase tracking-wider whitespace-nowrap"
                        >
                          {col.label}
                        </th>
                      ))
                    ) : (
                      <th className="px-4 py-3 text-left text-xs font-semibold text-gray-600 dark:text-gray-400 uppercase tracking-wider">
                        Lead
                      </th>
                    )}
                    <th className="px-4 py-3 text-left text-xs font-semibold text-gray-600 dark:text-gray-400 uppercase tracking-wider">
                      Status
                    </th>
                    <th className="px-4 py-3 text-left text-xs font-semibold text-gray-600 dark:text-gray-400 uppercase tracking-wider whitespace-nowrap">
                      Received
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 dark:divide-gray-800 bg-white dark:bg-gray-900">
                  {leadsLoading ? (
                    <tr>
                      <td colSpan={Math.max(displayColumns.length, 1) + 2} className="py-12 text-center">
                        <Loader2 className="h-6 w-6 animate-spin text-primary-600 dark:text-primary-400 mx-auto" />
                      </td>
                    </tr>
                  ) : leads.length === 0 ? (
                    <tr>
                      <td
                        colSpan={Math.max(displayColumns.length, 1) + 2}
                        className="py-12 text-center text-sm text-gray-500 dark:text-gray-400"
                      >
                        {hasActiveFilters ? (
                          <div className="space-y-2">
                            <p>No leads match your current filter.</p>
                            <button
                              type="button"
                              onClick={() => {
                                setSearch('')
                                setStatusFilter('all')
                                setPage(1)
                              }}
                              className="text-xs font-medium text-primary-600 dark:text-primary-400 hover:text-primary-700 dark:hover:text-primary-300 underline"
                            >
                              Clear filters
                            </button>
                          </div>
                        ) : (
                          <>
                            No leads yet. Submit your Google Form or click <strong>Send Test Lead</strong> above.
                          </>
                        )}
                      </td>
                    </tr>
                  ) : (
                    leads.map((lead) => {
                      const isNewHighlight = highlightedIds.has(lead.id)
                      return (
                        <tr
                          key={lead.id}
                          onClick={() => {
                            setSelectedLead(lead)
                            setNotesDraft(lead.notes || '')
                          }}
                          className={clsx(
                            'cursor-pointer transition-colors hover:bg-gray-50 dark:hover:bg-gray-800',
                            isNewHighlight && 'bg-emerald-50/70 dark:bg-emerald-900/70'
                          )}
                        >
                          {displayColumns.length > 0 ? (
                            displayColumns.map((col) => {
                              const rawVal = lead.data?.[col.key]
                              const displayVal = String(rawVal ?? '—')
                              return (
                                <td
                                  key={col.key}
                                  title={rawVal != null ? displayVal : undefined}
                                  className="px-4 py-3 text-gray-800 dark:text-gray-200 max-w-[240px] truncate"
                                >
                                  {displayVal}
                                </td>
                              )
                            })
                          ) : (
                            <td className="px-4 py-3 text-gray-800 dark:text-gray-200 font-medium">
                              {lead.display_name || lead.email || 'Unnamed Lead'}
                            </td>
                          )}

                          <td
                            className="px-4 py-3 whitespace-nowrap"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <select
                              value={lead.status}
                              onChange={(e) =>
                                updateLeadMutation.mutate({
                                  id: lead.id,
                                  payload: { status: e.target.value as LeadStatus },
                                })
                              }
                              className={clsx(
                                'text-xs font-semibold rounded-full px-2.5 py-1 border-0 cursor-pointer',
                                STATUS_OPTIONS.find((s) => s.value === lead.status)?.badge ||
                                  'bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-300'
                              )}
                            >
                              {STATUS_OPTIONS.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="px-4 py-3 text-xs text-gray-500 dark:text-gray-400 whitespace-nowrap">
                            {formatDistanceToNow(new Date(lead.created_at), { addSuffix: true })}
                          </td>
                        </tr>
                      )
                    })
                  )}
                </tbody>
              </table>
            </div>

            {totalPages > 1 && (
              <div className="px-4 py-3 border-t border-gray-100 dark:border-gray-800 bg-gray-50/60 dark:bg-gray-800/60 flex items-center justify-between text-xs text-gray-600 dark:text-gray-400">
                <span>
                  Showing {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, totalLeads)} of {totalLeads} leads
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    disabled={page <= 1}
                    className="btn-secondary px-2.5 py-1 text-xs disabled:opacity-50"
                  >
                    Previous
                  </button>
                  <span className="px-2 text-gray-500 dark:text-gray-400 tabular-nums">
                    Page {page} of {totalPages}
                  </span>
                  <button
                    type="button"
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    disabled={page >= totalPages}
                    className="btn-secondary px-2.5 py-1 text-xs disabled:opacity-50"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </div>
        </>
      )}

      {/* Lead Detail Slide-Over Drawer */}
      {selectedLead &&
        createPortal(
          <div
            className="fixed inset-0 z-[100] flex justify-end bg-black/50 backdrop-blur-[1px]"
            onClick={(e) => {
              if (e.target === e.currentTarget) setSelectedLead(null)
            }}
          >
            <div className="bg-white dark:bg-gray-900 w-full max-w-md h-full shadow-2xl flex flex-col">
            <div className="px-6 py-4 border-b border-gray-200 dark:border-gray-700 flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold text-gray-900 dark:text-gray-100">
                  {selectedLead.display_name || selectedLead.email || 'Lead Details'}
                </h3>
                <p className="text-xs text-gray-500 dark:text-gray-400">
                  Received {formatDistanceToNow(new Date(selectedLead.created_at), { addSuffix: true })}
                </p>
              </div>
              <button
                onClick={() => setSelectedLead(null)}
                className="p-1.5 text-gray-400 dark:text-gray-500 hover:text-gray-700 dark:hover:text-gray-300 rounded-lg"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-5">
              <div>
                <label className="block text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">Pipeline Status</label>
                <select
                  value={selectedLead.status}
                  onChange={(e) =>
                    updateLeadMutation.mutate({
                      id: selectedLead.id,
                      payload: { status: e.target.value as LeadStatus },
                    })
                  }
                  className="input w-full text-sm"
                >
                  {STATUS_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-3">
                <h4 className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">
                  Selected Sheet Fields
                </h4>
                <div className="border border-gray-200 dark:border-gray-700 rounded-xl divide-y divide-gray-100 dark:divide-gray-800">
                  {Object.entries(selectedLead.data || {}).map(([key, val]) => (
                    <div key={key} className="px-3.5 py-2.5 text-sm">
                      <p className="text-xs font-medium text-gray-500 dark:text-gray-400">{key}</p>
                      <p className="text-gray-900 dark:text-gray-100 mt-0.5 break-words">{String(val ?? '—')}</p>
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">Internal Notes</label>
                <textarea
                  rows={4}
                  value={notesDraft}
                  onChange={(e) => setNotesDraft(e.target.value)}
                  placeholder="Add call notes, follow-up reminders..."
                  className="input w-full text-sm"
                />
                <button
                  onClick={() =>
                    updateLeadMutation.mutate({
                      id: selectedLead.id,
                      payload: { notes: notesDraft },
                    })
                  }
                  disabled={updateLeadMutation.isPending}
                  className="btn-primary mt-2 px-3 py-1.5 text-xs inline-flex items-center gap-1.5"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Save Notes
                </button>
              </div>
            </div>

            <div className="px-6 py-4 border-t border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 flex justify-between">
              <button
                onClick={() => {
                  if (confirm('Delete this lead?')) {
                    deleteLeadMutation.mutate(selectedLead.id)
                  }
                }}
                className="text-xs text-red-600 dark:text-red-400 hover:text-red-700 dark:hover:text-red-300 font-medium inline-flex items-center gap-1"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Delete Lead
              </button>
              <button onClick={() => setSelectedLead(null)} className="btn-secondary px-4 py-1.5 text-xs">
                Close
              </button>
            </div>
          </div>
        </div>,
          document.body
        )}

      {/* Setup / Column Configuration Modal */}
      <CrmSetupModal
        isOpen={setupModalOpen}
        onClose={() => setSetupModalOpen(false)}
        existingConnection={activeConnection}
        onSaved={() => {
          queryClient.invalidateQueries({ queryKey: ['crm', 'connections'] })
          queryClient.invalidateQueries({ queryKey: ['crm', 'leads'] })
        }}
        onDeleted={() => {
          queryClient.invalidateQueries({ queryKey: ['crm', 'connections'] })
          queryClient.invalidateQueries({ queryKey: ['crm', 'leads'] })
        }}
      />

      <SwevenConnectModal
        open={swevenModalOpen}
        onClose={() => setSwevenModalOpen(false)}
      />
    </div>
  )
}
