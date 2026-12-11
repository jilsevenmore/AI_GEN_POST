import { Clock, Calendar, Sparkles, ExternalLink } from 'lucide-react'
import { format, formatDistanceToNowStrict } from 'date-fns'
import clsx from 'clsx'

interface CalendarEventCardProps {
  event: {
    id: string
    source: string
    title: string
    description?: string | null
    start_date: string
    start_time?: string | null
    is_all_day: boolean
    tithi?: string | null
    festival_name?: string | null
    event_type: string
    location?: string | null
    metadata_?: Record<string, unknown>
    // Fields present in CalendarEventResponse but optional here
    user_id?: string
    created_at?: string
    updated_at?: string
  }
  onGeneratePost?: (event: CalendarEventCardProps['event']) => void
}

const sourceConfig: Record<string, { label: string; color: string; bg: string; icon: React.ComponentType<{ className?: string }> }> = {
  google: { label: 'Google', color: 'text-blue-700 dark:text-blue-300', bg: 'bg-blue-50 dark:bg-blue-900/40', icon: Calendar },
  gujarati: { label: 'Gujarati', color: 'text-orange-700 dark:text-orange-300', bg: 'bg-orange-50 dark:bg-orange-900/40', icon: Sparkles },
  hindi: { label: 'Hindi', color: 'text-green-700 dark:text-green-300', bg: 'bg-green-50 dark:bg-green-900/40', icon: Sparkles },
}

const typeConfig: Record<string, { label: string; color: string }> = {
  festival: { label: 'Festival', color: 'text-purple-700 dark:text-purple-300' },
  birthday: { label: 'Birthday', color: 'text-pink-700 dark:text-pink-300' },
  meeting: { label: 'Meeting', color: 'text-blue-700 dark:text-blue-300' },
  reminder: { label: 'Reminder', color: 'text-gray-700 dark:text-gray-300' },
}

export function CalendarEventCard({ event, onGeneratePost }: CalendarEventCardProps) {
  const config = sourceConfig[event.source] || sourceConfig.google
  const typeInfo = typeConfig[event.event_type] || typeConfig.reminder
  const start = new Date(event.start_date)
  const dateStr = format(start, 'MMM d, yyyy')
  const timeStr = event.start_time ? format(new Date(`2000-01-01T${event.start_time}`), 'h:mm a') : 'All day'

  const isPast = start < new Date(new Date().setHours(0, 0, 0, 0))

  return (
    <div className="card p-4 hover:border-primary-200 dark:hover:border-primary-800 transition-colors border border-gray-100/50 dark:border-gray-800/50 rounded-2xl group">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-3">
        <div className="flex items-center gap-2">
          <span
            className={clsx(
              'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium',
              config.bg,
              config.color
            )}
          >
            <config.icon className="h-3 w-3" />
            {config.label}
          </span>
          <span
            className={clsx(
              'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium',
              'bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-300'
            )}
          >
            <Clock className="h-3 w-3" />
            {typeInfo.label}
          </span>
        </div>
        {event.festival_name && (
          <span
            className={clsx(
              'inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs font-medium',
              'bg-purple-50 dark:bg-purple-900/40 text-purple-700 dark:text-purple-300'
            )}
          >
            <Sparkles className="h-3 w-3" />
            {event.festival_name}
          </span>
        )}
      </div>

      <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100 leading-tight">{event.title}</h3>

      {event.tithi && (
        <p className="mt-1 text-xs text-gray-500 dark:text-gray-400 font-medium">
          <span className="font-semibold text-gray-700 dark:text-gray-300">Tithi:</span> {event.tithi}
        </p>
      )}

      <div className="mt-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs text-gray-500 dark:text-gray-400">
        <span>
          <Calendar className="h-3.5 w-3.5 mr-1.5" />
          {dateStr} {event.is_all_day ? '' : `• ${timeStr}`}
        </span>
        {!isPast && (
          <span>
            {formatDistanceToNowStrict(start, { addSuffix: true })}
          </span>
        )}
      </div>

      {event.location && (
        <p className="mt-2 text-xs text-gray-400 dark:text-gray-500 truncate max-w-xs">
          {event.location}
        </p>
      )}

      <div className="mt-4 pt-3 border-t border-gray-50 flex sm:flex-row flex-col sm:items-center sm:justify-between gap-3">
        {onGeneratePost && (
          <button
            onClick={() => onGeneratePost(event)}
            className="btn-primary text-sm px-4 py-2 flex items-center gap-2"
          >
            <Sparkles className="h-3.5 w-3.5" />
            Generate Post
          </button>
        )}
        {event.metadata_ && 'html_link' in event.metadata_ && (
          <a
            href={String(event.metadata_['html_link'])}
            target="_blank"
            rel="noopener noreferrer"
            className="btn-secondary text-sm px-4 py-2 flex items-center gap-2"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            View in Google
          </a>
        )}
      </div>
    </div>
  )
}
