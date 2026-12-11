import {
  Calendar,
  Sparkles,
  Clock,
  Cake,
  AlertCircle,
  ChevronRight,
  RefreshCw,
  ArrowUpRight,
} from 'lucide-react'
import { Link } from 'react-router-dom'
import { format, formatDistanceToNowStrict, isToday, isTomorrow, parseISO } from 'date-fns'
import { useAuth } from '../hooks/useAuth'
import { useDashboardCalendar } from '../hooks/useDashboardCalendar'
import clsx from 'clsx'
import type { CalendarEventResponse } from '../api/types'

const sourceConfig: Record<string, { label: string; color: string; bg: string; bar: string }> = {
  google: { label: 'Google', color: 'text-blue-700 dark:text-blue-300', bg: 'bg-blue-50 dark:bg-blue-900/40', bar: 'bg-blue-500' },
  gujarati: { label: 'Gujarati', color: 'text-orange-700 dark:text-orange-300', bg: 'bg-orange-50 dark:bg-orange-900/40', bar: 'bg-orange-500' },
  hindi: { label: 'Hindi', color: 'text-emerald-700 dark:text-emerald-300', bg: 'bg-emerald-50 dark:bg-emerald-900/40', bar: 'bg-emerald-500' },
}

const typeConfig: Record<string, { label: string; color: string; icon: React.ComponentType<{ className?: string }> }> = {
  festival: { label: 'Festival', color: 'text-purple-700 dark:text-purple-300', icon: Sparkles },
  birthday: { label: 'Birthday', color: 'text-pink-700 dark:text-pink-300', icon: Cake },
  meeting: { label: 'Meeting', color: 'text-blue-700 dark:text-blue-300', icon: Clock },
  reminder: { label: 'Reminder', color: 'text-gray-700 dark:text-gray-300', icon: Clock },
}

interface DashboardCalendarWidgetProps {
  onGeneratePost?: (event: CalendarEventResponse) => void
}

export function DashboardCalendarWidget({ onGeneratePost }: DashboardCalendarWidgetProps) {
  const { user } = useAuth()
  // Module adjustment (not smaller text): show the next 3 occasions here;
  // the rest live under "View full calendar", keeping Recent Generations visible.
  const { upcomingEvents, loading, error, refetch } = useDashboardCalendar(3)
  const firstName = user?.email?.split('@')[0] ?? 'there'

  return (
    <div className="card h-full flex flex-col">
      {/* Header */}
      <div className="px-6 py-4 border-b border-gray-100 dark:border-gray-800 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-blue-50 dark:bg-blue-900/40 text-blue-600 dark:text-blue-400 flex items-center justify-center font-bold text-xs border border-blue-100 dark:border-blue-800">
            {format(new Date(), 'd')}
          </div>
          <div>
            <h2 className="text-base font-semibold text-gray-900 dark:text-gray-100 leading-tight">Upcoming Calendar</h2>
            <p className="text-xs text-gray-400 dark:text-gray-500">{format(new Date(), 'EEEE, MMMM d')}</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={refetch}
            disabled={loading}
            title="Refresh events"
            className="p-2 rounded-xl text-gray-500 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors disabled:opacity-50"
          >
            <RefreshCw className={clsx('h-4 w-4', loading && 'animate-spin')} />
          </button>
          <Link
            to="/calendar"
            className="btn-secondary text-xs px-3 py-1.5 gap-1.5"
          >
            Open Calendar
            <ArrowUpRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      </div>

      {/* Body */}
      <div className="p-5 flex-1">
        {error ? (
          <div className="p-4 rounded-xl border border-red-100 dark:border-red-800 bg-red-50/70 dark:bg-red-900/70 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-red-700 dark:text-red-300 text-sm">
              <AlertCircle className="h-4 w-4 flex-shrink-0" />
              <span>{error}</span>
            </div>
            <button onClick={refetch} className="text-xs font-semibold text-red-700 dark:text-red-300 hover:underline">
              Retry
            </button>
          </div>
        ) : loading ? (
          <div className="space-y-3">
            {[...Array(3)].map((_, i) => (
              <div key={i} className="flex items-center gap-3.5 p-3 rounded-xl border border-gray-100 dark:border-gray-800">
                <div className="w-11 h-11 rounded-xl bg-gray-100 dark:bg-gray-700 animate-pulse flex-shrink-0" />
                <div className="flex-1 space-y-2">
                  <div className="h-3.5 w-2/3 bg-gray-100 dark:bg-gray-700 rounded animate-pulse" />
                  <div className="h-3 w-1/3 bg-gray-100 dark:bg-gray-700 rounded animate-pulse" />
                </div>
              </div>
            ))}
          </div>
        ) : upcomingEvents.length === 0 ? (
          <div className="h-48 flex flex-col items-center justify-center text-center px-4">
            <div className="w-12 h-12 rounded-2xl bg-blue-50 dark:bg-blue-900/40 text-blue-600 dark:text-blue-400 flex items-center justify-center mb-3">
              <Calendar className="h-6 w-6" />
            </div>
            <p className="text-sm font-medium text-gray-800 dark:text-gray-200">
              No upcoming events, {firstName}
            </p>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-1 mb-4 max-w-xs">
              Connect Google Calendar or sync Indian festivals to turn upcoming occasions into posts.
            </p>
            <Link to="/calendar" className="btn-primary text-xs px-4 py-2 gap-1.5">
              <Calendar className="h-3.5 w-3.5" />
              Go to Calendar
            </Link>
          </div>
        ) : (
          <div className="space-y-2.5">
            {upcomingEvents.map((ev) => {
              const config = sourceConfig[ev.source] || sourceConfig.google
              const typeInfo = typeConfig[ev.event_type] || typeConfig.reminder
              const start = parseISO(ev.start_date)
              const relativeLabel = isToday(start)
                ? 'Today'
                : isTomorrow(start)
                  ? 'Tomorrow'
                  : formatDistanceToNowStrict(start, { addSuffix: true })

              return (
                <div
                  key={ev.id}
                  onClick={() => onGeneratePost?.(ev)}
                  className="group relative flex items-center gap-3.5 p-3 rounded-xl border border-gray-100 dark:border-gray-800 hover:border-primary-200 dark:hover:border-primary-800 hover:bg-primary-50/30 dark:hover:bg-primary-900/30 transition-all cursor-pointer"
                >
                  {/* Date Square */}
                  <div className="w-12 h-12 rounded-xl bg-gray-50 dark:bg-gray-800 group-hover:bg-white dark:group-hover:bg-gray-700 border border-gray-100 dark:border-gray-800 flex flex-col items-center justify-center flex-shrink-0 transition-colors">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-gray-400 dark:text-gray-500 group-hover:text-gray-500 dark:group-hover:text-gray-300">
                      {format(start, 'MMM')}
                    </span>
                    <span className="text-base font-bold text-gray-900 dark:text-gray-100 leading-none mt-0.5">
                      {format(start, 'd')}
                    </span>
                  </div>

                  {/* Color Accent Bar */}
                  <div className={clsx('w-1 self-stretch rounded-full flex-shrink-0', config.bar)} />

                  {/* Event Details */}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap mb-0.5">
                      <span className={clsx('px-2 py-0.5 rounded-md text-[10px] font-semibold', config.bg, config.color)}>
                        {config.label}
                      </span>
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-medium bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-400">
                        <typeInfo.icon className="h-2.5 w-2.5" />
                        {typeInfo.label}
                      </span>
                      <span className="text-[11px] font-medium text-primary-600 dark:text-primary-400 ml-auto sm:ml-1">
                        {relativeLabel}
                      </span>
                    </div>
                    <h4 className="text-sm font-semibold text-gray-900 dark:text-gray-100 truncate">
                      {ev.title}
                    </h4>
                    {(ev.festival_name || ev.tithi || ev.start_time) && (
                      <p className="text-xs text-gray-500 dark:text-gray-400 truncate mt-0.5">
                        {ev.start_time ? `${ev.start_time} • ` : ''}
                        {ev.festival_name || ''}
                        {ev.festival_name && ev.tithi ? ' • ' : ''}
                        {ev.tithi ? `Tithi: ${ev.tithi}` : ''}
                      </p>
                    )}
                  </div>

                  {/* Action */}
                  <div className="flex items-center gap-1.5 flex-shrink-0">
                    <span className="hidden sm:inline-flex items-center gap-1 text-xs font-medium text-primary-600 dark:text-primary-400 opacity-0 group-hover:opacity-100 transition-opacity bg-white dark:bg-gray-900 px-2.5 py-1 rounded-lg border border-primary-100 dark:border-primary-800 shadow-sm">
                      <Sparkles className="h-3 w-3" />
                      Create Post
                    </span>
                    <ChevronRight className="h-4 w-4 text-gray-300 dark:text-gray-500 group-hover:text-primary-500 dark:group-hover:text-primary-400 transition-colors" />
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* Footer */}
      <div className="px-6 py-3 border-t border-gray-100 dark:border-gray-800 bg-gray-50/50 dark:bg-gray-800/50 flex items-center justify-between text-xs">
        <span className="text-gray-400 dark:text-gray-500">Click any event to generate a post</span>
        <Link
          to="/calendar"
          className="text-primary-600 dark:text-primary-400 hover:text-primary-700 dark:hover:text-primary-300 font-semibold inline-flex items-center gap-1"
        >
          View full calendar
          <ChevronRight className="h-3.5 w-3.5" />
        </Link>
      </div>
    </div>
  )
}
