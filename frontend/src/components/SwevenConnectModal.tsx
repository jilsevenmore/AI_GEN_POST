import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, Link2, Loader2, RefreshCw, Send, Unplug, X, AlertCircle } from 'lucide-react'
import { crmApi } from '../api/crm'
import { useToast } from './Toast'

interface SwevenConnectModalProps {
  open: boolean
  onClose: () => void
}

export function SwevenConnectModal({ open, onClose }: SwevenConnectModalProps) {
  const { toast } = useToast()
  const queryClient = useQueryClient()

  const [swevenUrl, setSwevenUrl] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [tenantSlug, setTenantSlug] = useState('')

  const { data: connection, isLoading } = useQuery({
    queryKey: ['crm', 'sweven', 'connection'],
    queryFn: () => crmApi.getSwevenConnection(),
    enabled: open,
  })

  const { data: deliveries = [] } = useQuery({
    queryKey: ['crm', 'sweven', 'deliveries'],
    queryFn: () => crmApi.listSwevenDeliveries(10),
    enabled: open && Boolean(connection?.is_active),
  })

  const connectMutation = useMutation({
    mutationFn: () =>
      crmApi.connectSweven({
        sweven_base_url: swevenUrl.trim(),
        email: email.trim(),
        password,
        tenant_slug: tenantSlug.trim() || undefined,
      }),
    onSuccess: () => {
      setPassword('')
      queryClient.invalidateQueries({ queryKey: ['crm', 'sweven'] })
      toast({ message: 'Connected to Sweven tenant successfully', type: 'success' })
    },
    onError: (err: unknown) => {
      const detail =
        (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
        'Failed to connect to Sweven'
      toast({ message: detail, type: 'error' })
    },
  })

  const testMutation = useMutation({
    mutationFn: () => crmApi.testSwevenWebhook(),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['crm', 'sweven'] })
      toast({
        message: res.delivered
          ? 'Test lead delivered to Sweven!'
          : `Delivery failed: ${res.delivery.last_error || 'Check ngrok URL'}`,
        type: res.delivered ? 'success' : 'error',
      })
    },
  })

  const retryMutation = useMutation({
    mutationFn: () => crmApi.retrySwevenDeliveries(),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['crm', 'sweven'] })
      toast({ message: 'Retried pending Sweven deliveries', type: 'info' })
    },
  })

  const disconnectMutation = useMutation({
    mutationFn: () => crmApi.disconnectSweven(),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['crm', 'sweven'] })
      toast({ message: 'Disconnected Sweven sync', type: 'info' })
    },
  })

  if (!open) return null

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center">
              <Link2 className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-gray-900">Sweven Tenant Connection</h2>
              <p className="text-xs text-gray-500">Sync CMS leads to Sweven over HMAC-signed webhooks</p>
            </div>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg text-gray-400 hover:bg-gray-100">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-6 space-y-5 max-h-[80vh] overflow-y-auto">
          {isLoading ? (
            <div className="py-8 flex justify-center">
              <Loader2 className="h-6 w-6 animate-spin text-gray-400" />
            </div>
          ) : connection?.is_active ? (
            <div className="space-y-4">
              <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-800">
                    <CheckCircle2 className="h-4 w-4" />
                    Connected to {connection.sweven_tenant_name || connection.sweven_tenant_slug}
                  </span>
                  <span className="text-[11px] font-mono text-emerald-700">
                    {connection.sweven_tenant_slug}
                  </span>
                </div>
                <p className="text-xs text-emerald-700 break-all">{connection.webhook_url}</p>
                {connection.connected_by_email && (
                  <p className="text-[11px] text-emerald-600">
                    Authorized by {connection.connected_by_email}
                  </p>
                )}
              </div>

              {connection.last_error && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 flex items-start gap-2 text-xs text-red-700">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>Last error: {connection.last_error}</span>
                </div>
              )}

              <div className="flex flex-wrap gap-2">
                <button
                  onClick={() => testMutation.mutate()}
                  disabled={testMutation.isPending}
                  className="btn-primary px-3.5 py-2 text-xs inline-flex items-center gap-1.5"
                >
                  {testMutation.isPending ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Send className="h-3.5 w-3.5" />
                  )}
                  Send Test Ping
                </button>
                <button
                  onClick={() => retryMutation.mutate()}
                  disabled={retryMutation.isPending}
                  className="btn-secondary px-3.5 py-2 text-xs inline-flex items-center gap-1.5"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Retry Failed
                </button>
                <button
                  onClick={() => disconnectMutation.mutate()}
                  disabled={disconnectMutation.isPending}
                  className="ml-auto px-3.5 py-2 text-xs rounded-lg border border-red-200 text-red-600 hover:bg-red-50 inline-flex items-center gap-1.5"
                >
                  <Unplug className="h-3.5 w-3.5" />
                  Disconnect
                </button>
              </div>

              {deliveries.length > 0 && (
                <div>
                  <h3 className="text-xs font-semibold text-gray-700 mb-2">Recent Deliveries</h3>
                  <div className="divide-y divide-gray-100 border border-gray-200 rounded-xl overflow-hidden">
                    {deliveries.map((d) => (
                      <div key={d.id} className="px-3 py-2 text-xs flex items-center justify-between gap-2">
                        <div>
                          <span className="font-medium text-gray-800">{d.event_type}</span>
                          {d.last_error && (
                            <p className="text-[11px] text-red-600 truncate max-w-[260px]">{d.last_error}</p>
                          )}
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${
                            d.status === 'delivered'
                              ? 'bg-emerald-100 text-emerald-700'
                              : d.status === 'failed'
                              ? 'bg-red-100 text-red-700'
                              : 'bg-amber-100 text-amber-700'
                          }`}
                        >
                          {d.status} {d.http_status ? `(${d.http_status})` : ''}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                connectMutation.mutate()
              }}
              className="space-y-3.5"
            >
              <div>
                <label className="block text-xs font-medium text-gray-700 mb-1">
                  Sweven Server URL (ngrok / HTTPS)
                </label>
                <input
                  type="url"
                  required
                  value={swevenUrl}
                  onChange={(e) => setSwevenUrl(e.target.value)}
                  placeholder="https://your-tunnel.ngrok-free.app"
                  className="input w-full text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-gray-700 mb-1">
                  Sweven Tenant Slug <span className="text-gray-400">(optional if email is unique)</span>
                </label>
                <input
                  type="text"
                  value={tenantSlug}
                  onChange={(e) => setTenantSlug(e.target.value)}
                  placeholder="acme-workspace"
                  className="input w-full text-sm"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1">Sweven Email</label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="admin@company.com"
                    className="input w-full text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1">Sweven Password</label>
                  <input
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="input w-full text-sm"
                  />
                </div>
              </div>

              <p className="text-[11px] text-gray-500">
                Your password is used once to verify tenant authorization and is never stored.
              </p>

              <div className="pt-2 flex justify-end gap-2">
                <button type="button" onClick={onClose} className="btn-secondary px-4 py-2 text-xs">
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={connectMutation.isPending}
                  className="btn-primary px-4 py-2 text-xs inline-flex items-center gap-1.5"
                >
                  {connectMutation.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Authorize &amp; Connect
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  )
}
