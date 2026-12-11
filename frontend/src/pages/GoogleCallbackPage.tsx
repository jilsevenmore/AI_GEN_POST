import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Loader2, CheckCircle2, AlertCircle } from 'lucide-react'
import { crmApi } from '../api/crm'

export function GoogleCallbackPage() {
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)

  useEffect(() => {
    const code = searchParams.get('code')
    const state = searchParams.get('state') // connection_id
    const oauthError = searchParams.get('error')

    if (oauthError) {
      setError(`Google authorization was cancelled or failed: ${oauthError}`)
      return
    }
    if (!code || !state) {
      setError('Missing authorization code or CRM connection state.')
      return
    }

    crmApi
      .handleGoogleCallback(code, state)
      .then(() => {
        setDone(true)
        setTimeout(() => navigate('/settings', { replace: true }), 1200)
      })
      .catch(() => {
        setError('Failed to complete Google Sheets authorization. Please try again.')
      })
  }, [searchParams, navigate])

  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50 dark:bg-gray-800 p-4">
      <div className="card p-8 max-w-md w-full text-center space-y-4">
        {error ? (
          <>
            <AlertCircle className="h-10 w-10 text-red-500 mx-auto" />
            <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Google Connection Failed</h2>
            <p className="text-sm text-gray-600 dark:text-gray-400">{error}</p>
            <button
              onClick={() => navigate('/settings', { replace: true })}
              className="btn-primary px-4 py-2 text-sm"
            >
              Back to Settings
            </button>
          </>
        ) : done ? (
          <>
            <CheckCircle2 className="h-10 w-10 text-emerald-500 mx-auto" />
            <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Google Account Connected!</h2>
            <p className="text-sm text-gray-500 dark:text-gray-400">Redirecting back to Settings…</p>
          </>
        ) : (
          <>
            <Loader2 className="h-10 w-10 animate-spin text-primary-600 dark:text-primary-400 mx-auto" />
            <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Connecting Google Sheets…</h2>
            <p className="text-sm text-gray-500 dark:text-gray-400">Completing OAuth handshake securely.</p>
          </>
        )}
      </div>
    </div>
  )
}
