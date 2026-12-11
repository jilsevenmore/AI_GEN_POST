import { Calendar, Clock, MapPin, Sparkles, X } from 'lucide-react'
import { format, parseISO } from 'date-fns'
import clsx from 'clsx'
import type { CalendarEventResponse } from '../../api/types'

export const CALENDAR_SOURCE_STYLES: Record<
  string,
  {
    label: string
    dot: string
    chip: string
    solid: string
    headerBg: string
    badge: string
  }
> = {
  google: {
    label: 'Google Calendar',
    dot: 'bg-blue-600',
    chip: 'bg-blue-50 dark:bg-blue-900/40 text-blue-800 dark:text-blue-200 border-l-2 border-blue-600 hover:bg-blue-100 dark:hover:bg-blue-900/60',
    solid: 'bg-blue-600 text-white hover:bg-blue-700',
    headerBg: 'bg-blue-600',
    badge: 'bg-blue-50 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800',
  },
  gujarati: {
    label: 'Gujarati Panchang',
    dot: 'bg-orange-500',
    chip: 'bg-orange-50 dark:bg-orange-900/40 text-orange-800 dark:text-orange-200 border-l-2 border-orange-500 hover:bg-orange-100 dark:hover:bg-orange-900/60',
    solid: 'bg-orange-500 text-white hover:bg-orange-600',
    headerBg: 'bg-orange-500',
    badge: 'bg-orange-50 dark:bg-orange-900/40 text-orange-700 dark:text-orange-300 border border-orange-200 dark:border-orange-800',
  },
  hindi: {
    label: 'Hindi Panchang',
    dot: 'bg-emerald-600',
    chip: 'bg-emerald-50 dark:bg-emerald-900/40 text-emerald-800 dark:text-emerald-200 border-l-2 border-emerald-600 hover:bg-emerald-100 dark:hover:bg-emerald-900/60',
    solid: 'bg-emerald-600 text-white hover:bg-emerald-700',
    headerBg: 'bg-emerald-600',
    badge: 'bg-emerald-50 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800',
  },
  international: {
    label: 'International',
    dot: 'bg-purple-600',
    chip: 'bg-purple-50 dark:bg-purple-900/40 text-purple-800 dark:text-purple-200 border-l-2 border-purple-600 hover:bg-purple-100 dark:hover:bg-purple-900/60',
    solid: 'bg-purple-600 text-white hover:bg-purple-700',
    headerBg: 'bg-purple-600',
    badge: 'bg-purple-50 dark:bg-purple-900/40 text-purple-700 dark:text-purple-300 border border-purple-200 dark:border-purple-800',
  },
}

interface EventDetailModalProps {
  event: CalendarEventResponse | null
  onClose: () => void
  onGeneratePost: (event: CalendarEventResponse) => void
}

export function formatTimeDisplay(timeStr?: string | null): string {
  if (!timeStr) return ''
  const [hStr, mStr] = timeStr.split(':')
  const h = Number(hStr)
  const m = Number(mStr ?? 0)
  if (Number.isNaN(h)) return timeStr
  const period = h >= 12 ? 'PM' : 'AM'
  const hour12 = h % 12 === 0 ? 12 : h % 12
  return `${hour12}:${String(m).padStart(2, '0')} ${period}`
}

export function EventDetailModal({ event, onClose, onGeneratePost }: EventDetailModalProps) {
  if (!event) return null
  const style = CALENDAR_SOURCE_STYLES[event.source] || CALENDAR_SOURCE_STYLES.google
  const parsedDate = parseISO(event.start_date)

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/35 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="bg-white dark:bg-gray-900 rounded-2xl shadow-2xl w-full max-w-md overflow-hidden border border-gray-100 dark:border-gray-800 animate-in fade-in zoom-in-95 duration-150"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Colored top bar */}
        <div className={clsx('h-2 w-full', style.headerBg)} />

        {/* Header */}
        <div className="px-6 pt-4 pb-2 flex items-start justify-between gap-3">
          <div className="flex items-center gap-2 flex-wrap">
            <span className={clsx('px-2.5 py-0.5 rounded-full text-xs font-medium', style.badge)}>
              {style.label}
            </span>
            <span className="px-2.5 py-0.5 rounded-full text-xs font-medium bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-300 capitalize">
              {event.event_type}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-full text-gray-400 dark:text-gray-500 hover:text-gray-700 dark:hover:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors"
            aria-label="Close event details"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="px-6 pb-6 pt-2 space-y-4">
          <div>
            <h2 className="text-xl font-semibold text-gray-900 dark:text-gray-100 leading-snug">{event.title}</h2>
            {event.festival_name && (
              <p className="text-sm text-purple-700 dark:text-purple-300 font-medium mt-1">
                {event.festival_name}
                {event.tithi ? ` • Tithi: ${event.tithi}` : ''}
              </p>
            )}
          </div>

          <div className="space-y-2.5 text-sm text-gray-600 dark:text-gray-400">
            <div className="flex items-center gap-3">
              <Clock className="h-4 w-4 text-gray-400 dark:text-gray-500 flex-shrink-0" />
              <span>
                {format(parsedDate, 'EEEE, MMMM d, yyyy')}
                {event.is_all_day || !event.start_time
                  ? ' • All day'
                  : ` • ${formatTimeDisplay(event.start_time)}${event.end_time ? ` – ${formatTimeDisplay(event.end_time)}` : ''}`}
              </span>
            </div>

            {event.location && (
              <div className="flex items-center gap-3">
                <MapPin className="h-4 w-4 text-gray-400 dark:text-gray-500 flex-shrink-0" />
                <span>{event.location}</span>
              </div>
            )}

            {event.tithi && !event.festival_name && (
              <div className="flex items-center gap-3">
                <Calendar className="h-4 w-4 text-gray-400 dark:text-gray-500 flex-shrink-0" />
                <span>Tithi: {event.tithi}</span>
              </div>
            )}
          </div>

          {event.description && (
            <div className="p-3.5 rounded-xl bg-gray-50 dark:bg-gray-800 border border-gray-100 dark:border-gray-800 text-sm text-gray-600 dark:text-gray-400 leading-relaxed max-h-36 overflow-y-auto">
              {event.description}
            </div>
          )}

          <div className="pt-2 flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => {
                onClose()
                onGeneratePost(event)
              }}
              className="btn-primary flex-1 py-2.5 gap-2"
            >
              <Sparkles className="h-4 w-4" />
              Generate AI Post
            </button>
            <button type="button" onClick={onClose} className="btn-secondary py-2.5 px-4">
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
