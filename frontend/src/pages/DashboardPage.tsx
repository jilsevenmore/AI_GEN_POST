import { useState, useMemo } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  Plus,
  FileText,
  Image,
  Clock,
  CheckCircle,
  AlertCircle,
  RefreshCw,
  Palette,
  TrendingUp,
  Layers,
  Send,
  Sparkles,
  Calendar,
  ArrowRight,
  Users,
  BarChart3,
  X,
} from 'lucide-react'
import { useJobPolling, useJobsList, useJobActions } from '../hooks/useJobs'
import type { JobStatus } from '../api/types'
import { format, formatDistanceToNow } from 'date-fns'
import clsx from 'clsx'
import { SEO } from '../components/SEO'
import { TableRowSkeleton, JobCardSkeleton, QuickActionSkeleton } from '../components/Skeleton'
import { useAuth } from '../hooks/useAuth'
import { DashboardCalendarWidget } from '../components/DashboardCalendarWidget'
import { sanitizeCalendarDescription } from '../utils/calendarDescription'

const statusConfig: Record<JobStatus, { label: string; icon: React.ComponentType<{ className?: string }>; color: string }> = {
  pending: { label: 'Queued', icon: Clock, color: 'gray' },
  expanding_prompt: { label: 'Expanding', icon: RefreshCw, color: 'blue' },
  writing_text: { label: 'Writing', icon: FileText, color: 'blue' },
  generating_image: { label: 'Generating', icon: Image, color: 'purple' },
  safety_check: { label: 'Safety check', icon: AlertCircle, color: 'yellow' },
  adapting: { label: 'Adapting', icon: RefreshCw, color: 'blue' },
  awaiting_review: { label: 'Ready for review', icon: CheckCircle, color: 'green' },
  approved: { label: 'Approved', icon: CheckCircle, color: 'green' },
  regenerating: { label: 'Regenerating', icon: RefreshCw, color: 'blue' },
  publishing: { label: 'Publishing', icon: Send, color: 'purple' },
  published: { label: 'Published', icon: CheckCircle, color: 'green' },
  failed: { label: 'Failed', icon: AlertCircle, color: 'red' },
}

const statusColors: Record<string, string> = {
  gray: 'bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-300',
  blue: 'bg-blue-50 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300 border border-blue-100 dark:border-blue-800',
  purple: 'bg-purple-50 dark:bg-purple-900/40 text-purple-700 dark:text-purple-300 border border-purple-100 dark:border-purple-800',
  yellow: 'bg-amber-50 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300 border border-amber-100 dark:border-amber-800',
  green: 'bg-emerald-50 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300 border border-emerald-100 dark:border-emerald-800',
  red: 'bg-red-50 dark:bg-red-900/40 text-red-700 dark:text-red-300 border border-red-100 dark:border-red-800',
}

const ACTIVE_STATUSES: JobStatus[] = [
  'pending', 'expanding_prompt', 'writing_text',
  'generating_image', 'safety_check', 'adapting', 'regenerating', 'publishing',
]

// Generation jobs that can be cancelled by the user. Excludes 'publishing',
// which is handled by the publish queue, not the generation pipeline.
const CANCELLABLE_STATUSES: JobStatus[] = [
  'pending', 'expanding_prompt', 'writing_text',
  'generating_image', 'safety_check', 'adapting', 'regenerating',
]

type JobFilter = 'all' | 'review' | 'active' | 'published' | 'failed'

function getGreeting() {
  const h = new Date().getHours()
  if (h < 12) return 'Good morning'
  if (h < 17) return 'Good afternoon'
  return 'Good evening'
}

export function DashboardPage() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const [page, setPage] = useState(1)
  const [jobFilter, setJobFilter] = useState<JobFilter>('all')
  const { jobs, total, isLoading, error, refetch } = useJobsList({ page, page_size: 10 })
  const { cancelJob } = useJobActions()
  const [cancellingId, setCancellingId] = useState<string | null>(null)

  const handleCancelJob = async (jobId: string, title: string) => {
    if (!window.confirm(`Cancel "${title}"? This marks the job as failed and stops it right away.`)) {
      return
    }
    setCancellingId(jobId)
    try {
      await cancelJob(jobId)
      refetch()
    } catch {
      refetch()
    } finally {
      setCancellingId(null)
    }
  }

  const activeJob = jobs.find((j) => ACTIVE_STATUSES.includes(j.status))
  const { job: polledJob } = useJobPolling(activeJob?.id || null, !!activeJob)

  const displayJobs = useMemo(
    () =>
      jobs.map((job) => {
        if (polledJob && polledJob.id === job.id) return polledJob
        return job
      }),
    [jobs, polledJob]
  )

  const filteredJobs = useMemo(() => {
    if (jobFilter === 'all') return displayJobs
    if (jobFilter === 'review') return displayJobs.filter((j) => j.status === 'awaiting_review')
    if (jobFilter === 'active') return displayJobs.filter((j) => ACTIVE_STATUSES.includes(j.status))
    if (jobFilter === 'published') return displayJobs.filter((j) => ['approved', 'published'].includes(j.status))
    if (jobFilter === 'failed') return displayJobs.filter((j) => j.status === 'failed')
    return displayJobs
  }, [displayJobs, jobFilter])

  const getStatusConfig = (status: JobStatus) => statusConfig[status] || statusConfig.pending

  // Stats derived from loaded jobs
  const approvedCount = displayJobs.filter((j) => ['approved', 'published'].includes(j.status)).length
  const publishedCount = displayJobs.filter((j) => j.status === 'published').length
  const reviewCount = displayJobs.filter((j) => j.status === 'awaiting_review').length
  const reviewJobs = displayJobs.filter((j) => j.status === 'awaiting_review')
  const activeCount = displayJobs.filter((j) => ACTIVE_STATUSES.includes(j.status)).length
  const failedCount = displayJobs.filter((j) => j.status === 'failed').length

  const totalPages = Math.ceil(total / 10)
  const firstName = user?.email?.split('@')[0] ?? 'there'

  const paginationItems = useMemo<(number | 'ellipsis')[]>(() => {
    if (totalPages <= 7) {
      return Array.from({ length: totalPages }, (_, i) => i + 1)
    }
    const items: (number | 'ellipsis')[] = [1]
    const start = Math.max(2, page - 1)
    const end = Math.min(totalPages - 1, page + 1)
    if (start > 2) items.push('ellipsis')
    for (let p = start; p <= end; p++) items.push(p)
    if (end < totalPages - 1) items.push('ellipsis')
    items.push(totalPages)
    return items
  }, [page, totalPages])

  const handleGeneratePostFromCalendar = (event: {
    id: string
    title: string
    festival_name?: string | null
    tithi?: string | null
    start_date: string
    description?: string | null
  }) => {
    const cleanDescription = sanitizeCalendarDescription(event.description)
    const context = [
      `Occasion: ${event.title}`,
      event.festival_name ? `Festival: ${event.festival_name}` : null,
      event.tithi ? `Tithi: ${event.tithi}` : null,
      `Date: ${event.start_date}`,
      cleanDescription ? `Context: ${cleanDescription}` : null,
    ]
      .filter(Boolean)
      .join('\n')

    navigate(`/create/post`, {
      state: { sourceContext: context, sourceEventId: event.id, sourceEventTitle: event.title },
    })
  }

  if (error) {
    return (
      <div className="card p-8 text-center">
        <AlertCircle className="h-12 w-12 text-red-500 mx-auto mb-4" />
        <h2 className="text-lg font-medium text-gray-900 dark:text-gray-100">Failed to load jobs</h2>
        <p className="mt-1 text-gray-500 dark:text-gray-400">{(error as Error).message}</p>
        <button onClick={() => refetch()} className="mt-4 btn-primary">Try again</button>
      </div>
    )
  }

  return (
    <div className="w-full space-y-4 pb-8">
      <SEO title="Dashboard" description="Manage your AI-generated content." path="/dashboard" />

      {/* ── Header with greeting ── */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-primary-50 dark:bg-primary-900/40 text-primary-700 dark:text-primary-300 text-xs font-medium mb-2 border border-primary-100 dark:border-primary-800">
            <Calendar className="h-3.5 w-3.5" />
            {format(new Date(), 'EEEE, MMM d, yyyy')}
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold text-gray-900 dark:text-gray-100 tracking-tight">
            {getGreeting()}, {firstName}
          </h1>
          <p className="text-gray-500 dark:text-gray-400 text-sm mt-1">
            Here&apos;s an overview of your content pipeline and upcoming calendar occasions.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <Link to="/calendar" className="btn-secondary gap-2">
            <Calendar className="h-4 w-4 text-gray-500 dark:text-gray-400" />
            Calendar
          </Link>
          <Link to="/create/blog" className="btn-secondary gap-2">
            <FileText className="h-4 w-4 text-gray-500 dark:text-gray-400" />
            Write Blog
          </Link>
          <Link to="/create/post" className="btn-primary gap-2">
            <Plus className="h-4 w-4" />
            Create Post
          </Link>
        </div>
      </div>

      {/* ── Stats row ── */}
      {isLoading ? (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[...Array(4)].map((_, i) => (
            <div key={i} className="card p-5 space-y-2">
              <div className="h-3 w-20 bg-gray-100 dark:bg-gray-700 rounded animate-pulse" />
              <div className="h-7 w-12 bg-gray-100 dark:bg-gray-700 rounded animate-pulse" />
            </div>
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[
            { label: 'Total Generations', value: total, sub: 'All time', icon: Layers, color: 'text-primary-600 dark:text-primary-400', bg: 'bg-primary-50 dark:bg-primary-900/40 ring-primary-100 dark:ring-primary-800' },
            { label: 'Approved', value: approvedCount, sub: 'This page', icon: CheckCircle, color: 'text-emerald-600 dark:text-emerald-400', bg: 'bg-emerald-50 dark:bg-emerald-900/40 ring-emerald-100 dark:ring-emerald-800' },
            { label: 'Published', value: publishedCount, sub: 'This page', icon: TrendingUp, color: 'text-blue-600 dark:text-blue-400', bg: 'bg-blue-50 dark:bg-blue-900/40 ring-blue-100 dark:ring-blue-800' },
            { label: 'Needs Review', value: reviewCount, sub: 'This page', icon: AlertCircle, color: 'text-amber-600 dark:text-amber-400', bg: 'bg-amber-50 dark:bg-amber-900/40 ring-amber-100 dark:ring-amber-800' },
          ].map(({ label, value, sub, icon: Icon, color, bg }) => (
            <div key={label} className="card p-5 flex items-center gap-4 hover:border-gray-200 dark:hover:border-gray-700 transition-colors">
              <div className={clsx('w-11 h-11 rounded-2xl flex items-center justify-center flex-shrink-0 ring-1', bg)}>
                <Icon className={clsx('h-5 w-5', color)} />
              </div>
              <div className="min-w-0">
                <p className="text-xs text-gray-500 dark:text-gray-400 font-medium truncate">{label}</p>
                <div className="flex items-baseline gap-2">
                  <p className="text-2xl font-bold text-gray-900 dark:text-gray-100">{value}</p>
                  <span className="text-[11px] text-gray-400 dark:text-gray-500 hidden sm:inline">{sub}</span>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* ── Quick Actions ── */}
      {isLoading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[...Array(4)].map((_, i) => <QuickActionSkeleton key={i} />)}
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[
            {
              to: '/create/post',
              title: 'Create Social Post',
              desc: 'Generate posts for Instagram, Facebook & LinkedIn',
              icon: Plus,
              gradient: 'from-primary-500 to-primary-700',
            },
            {
              to: '/create/blog',
              title: 'Write Blog Post',
              desc: 'Create long-form blog content with matching images',
              icon: FileText,
              gradient: 'from-blue-500 to-indigo-600',
            },
            {
              to: '/library',
              title: 'Image Library',
              desc: 'Browse and reuse approved image assets',
              icon: Image,
              gradient: 'from-purple-500 to-violet-700',
            },
            {
              to: '/brand',
              title: 'Brand Kit',
              desc: 'Manage identity, colors, tone & AI mode',
              icon: Palette,
              gradient: 'from-emerald-500 to-teal-600',
            },
          ].map((action) => (
            <Link key={action.to} to={action.to} className="card-hover p-5 group block relative">
              <div className="flex items-start justify-between">
                <div className={clsx(
                  'w-11 h-11 rounded-2xl bg-gradient-to-br flex items-center justify-center mb-4 text-white shadow-sm group-hover:scale-105 transition-transform duration-200',
                  action.gradient
                )}>
                  <action.icon className="h-5 w-5" />
                </div>
                <ArrowRight className="h-4 w-4 text-gray-300 dark:text-gray-500 group-hover:text-primary-600 dark:group-hover:text-primary-400 group-hover:translate-x-0.5 transition-all" />
              </div>
              <h3 className="font-semibold text-gray-900 dark:text-gray-100 text-sm">{action.title}</h3>
              <p className="mt-1 text-xs text-gray-500 dark:text-gray-400 leading-relaxed">{action.desc}</p>
            </Link>
          ))}
        </div>
      )}

      {/* ── Calendar & Pipeline Bento Row ── */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-stretch">
        <div className="lg:col-span-2">
          <DashboardCalendarWidget onGeneratePost={handleGeneratePostFromCalendar} />
        </div>

        {/* Right column: Content Queue + Workspace Tools (original font sizes;
            compactness comes from module layout: tools side-by-side, capped rows) */}
        <div className="lg:col-span-1">
          <div className="card h-full flex flex-col">
            <div className="px-5 py-4 flex-1 flex flex-col">
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-base font-semibold text-gray-900 dark:text-gray-100">Content Queue</h2>
                <span
                  className={clsx(
                    'badge',
                    activeJob
                      ? 'bg-primary-100 dark:bg-primary-900/60 text-primary-700 dark:text-primary-300'
                      : reviewCount > 0
                        ? 'bg-emerald-100 dark:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300'
                        : 'bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-400'
                  )}
                >
                  {activeJob ? 'Generating' : reviewCount > 0 ? `${reviewCount} ready` : 'Live'}
                </span>
              </div>

              <div className="space-y-3">
                {activeJob && (
                  <div className="p-3.5 rounded-xl bg-primary-50/70 dark:bg-primary-900/70 border border-primary-100 dark:border-primary-800 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-primary-700 dark:text-primary-300 flex items-center gap-1.5">
                        <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                        {getStatusConfig(activeJob.status).label}
                        {activeJob.current_step && <span className="font-normal text-primary-500">· {activeJob.current_step}</span>}
                      </span>
                      <span className="text-xs font-bold text-primary-700 dark:text-primary-300">{activeJob.progress}%</span>
                    </div>
                    <p className="text-sm font-medium text-gray-900 dark:text-gray-100 truncate">{activeJob.title}</p>
                    <div className="h-1.5 bg-white dark:bg-gray-900 rounded-full overflow-hidden" role="progressbar" aria-valuenow={activeJob.progress} aria-valuemin={0} aria-valuemax={100}>
                      <div className="h-full bg-primary-600 rounded-full transition-all duration-500" style={{ width: `${activeJob.progress}%` }} />
                    </div>
                  </div>
                )}

                {reviewJobs.length > 0 ? (
                  <>
                    {reviewJobs.slice(0, 1).map((job) => (
                      <div key={job.id} className="p-3.5 rounded-xl bg-emerald-50/70 dark:bg-emerald-900/70 border border-emerald-100 dark:border-emerald-800 space-y-2.5">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5">
                            <CheckCircle className="h-3.5 w-3.5" />
                            {reviewCount} ready for review
                          </span>
                          <span className="text-xs text-gray-400 dark:text-gray-500">
                            {formatDistanceToNow(new Date(job.updated_at), { addSuffix: true })}
                          </span>
                        </div>
                        <p className="text-sm font-medium text-gray-900 dark:text-gray-100 truncate">{job.title}</p>
                        <Link to={`/review/${job.id}`} className="btn-primary w-full text-xs py-2 gap-1.5">
                          Review &amp; Publish
                          <ArrowRight className="h-3.5 w-3.5" />
                        </Link>
                      </div>
                    ))}
                    {reviewJobs.slice(1, 3).map((job) => (
                      <Link
                        key={job.id}
                        to={`/review/${job.id}`}
                        className="group flex items-center gap-2.5 px-3 py-2.5 rounded-xl border border-gray-100 dark:border-gray-800 hover:border-emerald-200 dark:hover:border-emerald-800 hover:bg-emerald-50/50 dark:hover:bg-emerald-900/50 transition-colors"
                      >
                        <CheckCircle className="h-4 w-4 text-emerald-500 flex-shrink-0" />
                        <span className="flex-1 min-w-0">
                          <span className="block text-sm font-medium text-gray-900 dark:text-gray-100 truncate">{job.title}</span>
                          <span className="block text-xs text-gray-400 dark:text-gray-500 truncate">
                            {formatDistanceToNow(new Date(job.updated_at), { addSuffix: true })}
                          </span>
                        </span>
                        <ArrowRight className="h-4 w-4 text-gray-300 dark:text-gray-500 group-hover:text-emerald-600 dark:group-hover:text-emerald-400 transition-colors flex-shrink-0" />
                      </Link>
                    ))}
                    {reviewJobs.length > 3 && (
                      <button
                        onClick={() => setJobFilter('review')}
                        className="text-xs font-semibold text-primary-600 dark:text-primary-400 hover:text-primary-700 dark:hover:text-primary-300 inline-flex items-center gap-1 px-1"
                      >
                        +{reviewJobs.length - 3} more in Recent Generations
                        <ArrowRight className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </>
                ) : !activeJob ? (
                  <div className="p-4 rounded-xl bg-gray-50 dark:bg-gray-800 border border-gray-100 dark:border-gray-800 text-center">
                    <Sparkles className="h-5 w-5 text-primary-500 mx-auto mb-1.5" />
                    <p className="text-xs font-medium text-gray-700 dark:text-gray-300">All caught up!</p>
                    <p className="text-[11px] text-gray-400 dark:text-gray-500 mt-0.5">No pending reviews or active jobs.</p>
                    <Link to="/create/post" className="btn-primary text-xs px-3 py-1.5 gap-1.5 mt-3">
                      <Plus className="h-3.5 w-3.5" />
                      Create Post
                    </Link>
                  </div>
                ) : null}

                {failedCount > 0 && (
                  <button
                    onClick={() => setJobFilter('failed')}
                    className="w-full flex items-center gap-2 px-3 py-2.5 rounded-xl bg-red-50/70 dark:bg-red-900/70 border border-red-100 dark:border-red-800 text-left hover:bg-red-50 dark:hover:bg-red-900/40 transition-colors"
                  >
                    <AlertCircle className="h-4 w-4 text-red-500 flex-shrink-0" />
                    <span className="flex-1 text-sm font-medium text-red-700 dark:text-red-300">{failedCount} failed generation{failedCount === 1 ? '' : 's'}</span>
                    <span className="text-xs font-semibold text-red-600 dark:text-red-400">View</span>
                  </button>
                )}
              </div>

              {/* Workspace shortcuts — side by side (module layout, same font sizes) */}
              <div className="mt-auto pt-4">
                <div className="border-t border-gray-100 dark:border-gray-800 pt-4">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-gray-400 dark:text-gray-500 mb-2">
                    Workspace Tools
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <Link
                      to="/seo"
                      className="flex items-center gap-2.5 p-2.5 rounded-xl hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors group min-w-0"
                    >
                      <div className="w-8 h-8 rounded-lg bg-indigo-50 dark:bg-indigo-900/40 text-indigo-600 dark:text-indigo-400 flex items-center justify-center flex-shrink-0">
                        <BarChart3 className="h-4 w-4" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-gray-800 dark:text-gray-200 truncate">SEO Keywords</p>
                        <p className="text-[11px] text-gray-400 dark:text-gray-500 truncate">Optimize search visibility</p>
                      </div>
                    </Link>
                    <Link
                      to="/crm"
                      className="flex items-center gap-2.5 p-2.5 rounded-xl hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors group min-w-0"
                    >
                      <div className="w-8 h-8 rounded-lg bg-amber-50 dark:bg-amber-900/40 text-amber-600 dark:text-amber-400 flex items-center justify-center flex-shrink-0">
                        <Users className="h-4 w-4" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-gray-800 dark:text-gray-200 truncate">CRM Sync</p>
                        <p className="text-[11px] text-gray-400 dark:text-gray-500 truncate">Leads &amp; campaign contacts</p>
                      </div>
                    </Link>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* ── Recent Jobs ── */}
      <div className="card">
        <div className="px-6 py-5 border-b border-gray-100 dark:border-gray-800 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Recent Generations</h2>
            <p className="text-xs text-gray-400 dark:text-gray-500 mt-0.5">
              {jobFilter === 'all'
                ? `${total} jobs total`
                : `${filteredJobs.length} matching on this page (${total} total)`}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-xl bg-gray-100 dark:bg-gray-700 p-1">
              {(
                [
                  { key: 'all', label: 'All' },
                  { key: 'review', label: 'Review' },
                  { key: 'active', label: 'In Progress' },
                  { key: 'published', label: 'Published' },
                  { key: 'failed', label: 'Failed' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.key}
                  onClick={() => setJobFilter(tab.key)}
                  className={clsx(
                    'px-2.5 py-1 rounded-lg text-xs font-medium transition-all',
                    jobFilter === tab.key
                      ? 'bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 shadow-sm'
                      : 'text-gray-500 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-200'
                  )}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            <button onClick={() => refetch()} className="btn-secondary text-xs px-3 py-2 gap-1.5">
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </button>
          </div>
        </div>

        {isLoading ? (
          <>
            <div className="sm:hidden divide-y divide-gray-50 p-4 space-y-3">
              {[...Array(3)].map((_, i) => <JobCardSkeleton key={i} />)}
            </div>
            <div className="hidden sm:block overflow-x-auto">
              <table className="w-full">
                <tbody className="divide-y divide-gray-50">
                  {[...Array(3)].map((_, i) => <TableRowSkeleton key={i} />)}
                </tbody>
              </table>
            </div>
          </>
        ) : filteredJobs.length === 0 ? (
          <div className="p-14 text-center">
            <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-primary-100 to-purple-100 flex items-center justify-center mx-auto mb-4">
              <Plus className="h-7 w-7 text-primary-600 dark:text-primary-400" />
            </div>
            <h3 className="text-base font-semibold text-gray-900 dark:text-gray-100">
              {jobFilter === 'all' ? 'Ready to create?' : 'No matching generations'}
            </h3>
            <p className="mt-1.5 text-gray-500 dark:text-gray-400 text-sm max-w-xs mx-auto">
              {jobFilter === 'all'
                ? 'Generate your first AI post or blog — it only takes a minute.'
                : 'Try switching the filter tab above or create a new post.'}
            </p>
            {jobFilter === 'all' ? (
              <div className="mt-5 flex justify-center gap-3">
                <Link to="/create/post" className="btn-primary text-xs">
                  <Plus className="h-4 w-4 mr-1.5" />
                  Create Post
                </Link>
                <Link to="/create/blog" className="btn-secondary text-xs">Write Blog</Link>
              </div>
            ) : (
              <button onClick={() => setJobFilter('all')} className="mt-4 btn-secondary text-xs">
                Show all jobs
              </button>
            )}
          </div>
        ) : (
          <>
            {/* ── Mobile: card list ── */}
            <div className="sm:hidden divide-y divide-gray-100 dark:divide-gray-800">
              {filteredJobs.map((job) => {
                const config = getStatusConfig(job.status)
                const Icon = config.icon
                const isActive = ACTIVE_STATUSES.includes(job.status)
                return (
                  <div key={job.id} className="p-4 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-semibold text-gray-900 dark:text-gray-100 truncate">{job.title}</p>
                        <p className="text-xs text-gray-400 dark:text-gray-500 truncate mt-0.5">{job.topic}</p>
                      </div>
                      <span className={clsx('badge flex-shrink-0', job.type === 'blog' ? 'badge-blue' : 'badge-purple')}>
                        {job.type === 'blog' ? 'Blog' : 'Post'}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className={clsx('badge', statusColors[config.color])}>
                        <Icon className={clsx('h-3 w-3', isActive && 'animate-spin')} />
                        {config.label}
                      </span>
                      <span className="text-xs text-gray-400 dark:text-gray-500">
                        {formatDistanceToNow(new Date(job.updated_at), { addSuffix: true })}
                      </span>
                    </div>
                    <div className="h-1.5 bg-gray-100 dark:bg-gray-700 rounded-full overflow-hidden">
                      <div
                        className={clsx(
                          'h-full rounded-full bg-gradient-to-r from-primary-500 to-primary-600',
                          isActive && 'animate-pulse'
                        )}
                        style={{ width: `${job.progress}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-xs text-gray-400 dark:text-gray-500">{job.progress}% complete</span>
                      <div className="flex gap-2">
                        {job.status === 'awaiting_review' && (
                          <Link to={`/review/${job.id}`} className="btn-primary text-xs px-3 py-1.5">Review</Link>
                        )}
                        {['approved', 'published', 'failed'].includes(job.status) && (
                          <Link to={`/review/${job.id}`} className="btn-secondary text-xs px-3 py-1.5">View</Link>
                        )}
                        {isActive && !CANCELLABLE_STATUSES.includes(job.status) && (
                          <button className="btn-secondary text-xs px-3 py-1.5" disabled>
                            <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                          </button>
                        )}
                        {CANCELLABLE_STATUSES.includes(job.status) && (
                          <button
                            className="btn-secondary text-xs px-3 py-1.5 hover:bg-red-50 dark:hover:bg-red-900/40 hover:text-red-600 dark:hover:text-red-400 hover:border-red-200 dark:hover:border-red-800"
                            onClick={() => handleCancelJob(job.id, job.title)}
                            disabled={cancellingId === job.id}
                            title="Cancel job"
                          >
                            <X className="h-3.5 w-3.5" />
                            {cancellingId === job.id ? 'Cancelling…' : 'Cancel'}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>

            {/* ── Desktop: table ── */}
            <div className="hidden sm:block overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr className="bg-gray-50/80 dark:bg-gray-800/80 border-b border-gray-100 dark:border-gray-800">
                    <th className="px-6 py-3 text-left text-[11px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">Title</th>
                    <th className="px-6 py-3 text-left text-[11px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">Type</th>
                    <th className="px-6 py-3 text-left text-[11px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">Status</th>
                    <th className="px-6 py-3 text-left text-[11px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">Progress</th>
                    <th className="px-6 py-3 text-left text-[11px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">Updated</th>
                    <th className="px-6 py-3 text-right text-[11px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                  {filteredJobs.map((job) => {
                    const config = getStatusConfig(job.status)
                    const Icon = config.icon
                    const isActive = ACTIVE_STATUSES.includes(job.status)
                    return (
                      <tr key={job.id} className="hover:bg-gray-50/70 dark:hover:bg-gray-800/70 transition-colors duration-100">
                        <td className="px-6 py-4">
                          <div>
                            <p className="text-sm font-medium text-gray-900 dark:text-gray-100 truncate max-w-xs">{job.title}</p>
                            <p className="text-xs text-gray-400 dark:text-gray-500 truncate max-w-xs mt-0.5">{job.topic}</p>
                          </div>
                        </td>
                        <td className="px-6 py-4">
                          <span className={clsx('badge', job.type === 'blog' ? 'badge-blue' : 'badge-purple')}>
                            {job.type === 'blog' ? 'Blog' : 'Post'}
                          </span>
                        </td>
                        <td className="px-6 py-4">
                          <span className={clsx('badge', statusColors[config.color])}>
                            <Icon className={clsx('h-3 w-3', isActive && 'animate-spin')} />
                            {config.label}
                          </span>
                        </td>
                        <td className="px-6 py-4">
                          <div className="w-28 flex items-center gap-2">
                            <div className="flex-1 h-1.5 bg-gray-100 dark:bg-gray-700 rounded-full overflow-hidden">
                              <div
                                className={clsx(
                                  'h-full rounded-full transition-all duration-500 bg-gradient-to-r from-primary-500 to-primary-600',
                                  isActive && 'animate-pulse'
                                )}
                                style={{ width: `${job.progress}%` }}
                              />
                            </div>
                            <span className="text-xs text-gray-400 dark:text-gray-500 w-8 text-right">{job.progress}%</span>
                          </div>
                        </td>
                        <td className="px-6 py-4 text-xs text-gray-500 dark:text-gray-400 whitespace-nowrap">
                          {formatDistanceToNow(new Date(job.updated_at), { addSuffix: true })}
                        </td>
                        <td className="px-6 py-4 text-right">
                          <div className="flex items-center justify-end gap-2">
                            {job.status === 'awaiting_review' && (
                              <Link to={`/review/${job.id}`} className="btn-primary text-xs px-3 py-1.5">Review</Link>
                            )}
                            {['approved', 'published', 'failed'].includes(job.status) && (
                              <Link to={`/review/${job.id}`} className="btn-secondary text-xs px-3 py-1.5">View</Link>
                            )}
                            {isActive && !CANCELLABLE_STATUSES.includes(job.status) && (
                              <button className="btn-secondary text-xs px-3 py-1.5" disabled>
                                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                              </button>
                            )}
                            {CANCELLABLE_STATUSES.includes(job.status) && (
                              <button
                                className="btn-secondary text-xs px-3 py-1.5 hover:bg-red-50 dark:hover:bg-red-900/40 hover:text-red-600 dark:hover:text-red-400 hover:border-red-200 dark:hover:border-red-800"
                                onClick={() => handleCancelJob(job.id, job.title)}
                                disabled={cancellingId === job.id}
                                title="Cancel job"
                              >
                                <X className="h-3.5 w-3.5" />
                                {cancellingId === job.id ? 'Cancelling…' : 'Cancel'}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>

            {/* ── Pagination (single shared block) ── */}
            {totalPages > 1 && (
              <div className="px-6 py-3.5 border-t border-gray-100 dark:border-gray-800 flex flex-col sm:flex-row items-center justify-between gap-3">
                <span className="text-xs text-gray-500 dark:text-gray-400">
                  Page {page} of {totalPages}
                </span>
                <div className="flex gap-1.5 items-center flex-wrap">
                  <button
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    disabled={page === 1}
                    className="btn-secondary text-xs px-3 py-1.5"
                  >
                    Previous
                  </button>
                  {paginationItems.map((item, idx) =>
                    item === 'ellipsis' ? (
                      <span key={`ellipsis-${idx}`} className="px-2 text-xs text-gray-400 dark:text-gray-500">
                        …
                      </span>
                    ) : (
                      <button
                        key={item}
                        onClick={() => setPage(item)}
                        disabled={page === item}
                        className={clsx(
                          'text-xs px-2.5 py-1.5 rounded-lg border transition-colors',
                          page === item
                            ? 'bg-primary-600 text-white border-primary-600 font-semibold'
                            : 'border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800'
                        )}
                      >
                        {item}
                      </button>
                    )
                  )}
                  <button
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    disabled={page === totalPages}
                    className="btn-secondary text-xs px-3 py-1.5"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>

    </div>
  )
}
