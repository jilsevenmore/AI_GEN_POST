import { useEffect, useRef, useState } from 'react'
import { format, isToday } from 'date-fns'
import clsx from 'clsx'
import type { CalendarEventResponse } from '../../api/types'
import { CALENDAR_SOURCE_STYLES, formatTimeDisplay } from './EventDetailModal'

interface TimeGridViewProps {
  days: Date[]
  eventsByDate: Map<string, CalendarEventResponse[]>
  onSelectEvent: (event: CalendarEventResponse) => void
  onSlotClick: (day: Date, hour: number) => void
}

const HOUR_HEIGHT = 48 // px per hour
const HOURS = Array.from({ length: 24 }, (_, i) => i)

function parseTimeToMinutes(timeStr?: string | null): number | null {
  if (!timeStr) return null
  const [hStr, mStr] = timeStr.split(':')
  const h = Number(hStr)
  const m = Number(mStr ?? 0)
  if (Number.isNaN(h) || Number.isNaN(m)) return null
  return h * 60 + m
}

function formatHourLabel(hour: number): string {
  if (hour === 0) return ''
  if (hour < 12) return `${hour} AM`
  if (hour === 12) return '12 PM'
  return `${hour - 12} PM`
}

export function TimeGridView({
  days,
  eventsByDate,
  onSelectEvent,
  onSlotClick,
}: TimeGridViewProps) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const [nowMinutes, setNowMinutes] = useState(() => {
    const n = new Date()
    return n.getHours() * 60 + n.getMinutes()
  })

  // Auto-scroll to ~7:30 AM on mount
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = 7.5 * HOUR_HEIGHT
    }
  }, [])

  // Update current time indicator every minute
  useEffect(() => {
    const id = setInterval(() => {
      const n = new Date()
      setNowMinutes(n.getHours() * 60 + n.getMinutes())
    }, 60000)
    return () => clearInterval(id)
  }, [])

  return (
    <div className="flex flex-col flex-1 min-h-0 bg-white dark:bg-gray-900">
      {/* Sticky Day Headers + All-Day Row */}
      <div className="border-b border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 flex-shrink-0">
        <div className="flex">
          {/* Left gutter */}
          <div className="w-16 flex-shrink-0 border-r border-gray-100 dark:border-gray-800 flex items-end justify-end pr-2 pb-1">
            <span className="text-[10px] font-medium text-gray-400 dark:text-gray-500">GMT</span>
          </div>

          {/* Day header columns */}
          <div
            className="flex-1 grid"
            style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}
          >
            {days.map((day) => {
              const today = isToday(day)
              return (
                <div
                  key={day.toISOString()}
                  className="py-2.5 px-2 text-center border-r border-gray-100 dark:border-gray-800 last:border-r-0"
                >
                  <div
                    className={clsx(
                      'text-[11px] font-semibold uppercase tracking-wider',
                      today ? 'text-blue-600 dark:text-blue-400' : 'text-gray-500 dark:text-gray-400'
                    )}
                  >
                    {format(day, 'EEE')}
                  </div>
                  <div
                    className={clsx(
                      'w-9 h-9 mx-auto mt-1 rounded-full flex items-center justify-center text-lg font-medium',
                      today
                        ? 'bg-blue-600 text-white font-semibold shadow-sm'
                        : 'text-gray-800 dark:text-gray-200'
                    )}
                  >
                    {day.getDate()}
                  </div>
                </div>
              )
            })}
          </div>
        </div>

        {/* All-day / Festivals row */}
        <div className="flex border-t border-gray-100 dark:border-gray-800">
          <div className="w-16 flex-shrink-0 border-r border-gray-100 dark:border-gray-800 py-1.5 pr-2 text-right">
            <span className="text-[10px] font-medium text-gray-400 dark:text-gray-500">All day</span>
          </div>
          <div
            className="flex-1 grid"
            style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}
          >
            {days.map((day) => {
              const dateKey = format(day, 'yyyy-MM-dd')
              const allDayEvents = (eventsByDate.get(dateKey) ?? []).filter(
                (ev) => ev.is_all_day || !ev.start_time
              )
              return (
                <div
                  key={dateKey}
                  className="p-1 space-y-1 border-r border-gray-100 dark:border-gray-800 last:border-r-0 min-h-[30px]"
                >
                  {allDayEvents.map((ev) => {
                    const style = CALENDAR_SOURCE_STYLES[ev.source] || CALENDAR_SOURCE_STYLES.google
                    return (
                      <button
                        key={ev.id}
                        type="button"
                        onClick={() => onSelectEvent(ev)}
                        className={clsx(
                          'w-full text-left px-2 py-0.5 rounded text-[11px] font-medium truncate transition-colors',
                          style.solid
                        )}
                        title={ev.title}
                      >
                        {ev.title}
                      </button>
                    )
                  })}
                </div>
              )
            })}
          </div>
        </div>
      </div>

      {/* Scrollable 24-hour Grid */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto scrollbar-thin relative">
        <div className="flex relative" style={{ height: `${HOURS.length * HOUR_HEIGHT}px` }}>
          {/* Hour labels gutter */}
          <div className="w-16 flex-shrink-0 border-r border-gray-100 dark:border-gray-800 relative select-none bg-white dark:bg-gray-900">
            {HOURS.map((hour) => (
              <div
                key={hour}
                className="relative"
                style={{ height: `${HOUR_HEIGHT}px` }}
              >
                {hour > 0 && (
                  <span className="absolute -top-2 right-2 text-[10px] font-medium text-gray-400 dark:text-gray-500">
                    {formatHourLabel(hour)}
                  </span>
                )}
              </div>
            ))}
          </div>

          {/* Day columns */}
          <div
            className="flex-1 grid relative"
            style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}
          >
            {days.map((day) => {
              const dateKey = format(day, 'yyyy-MM-dd')
              const today = isToday(day)
              const timedEvents = (eventsByDate.get(dateKey) ?? []).filter(
                (ev) => !ev.is_all_day && !!ev.start_time
              )

              return (
                <div
                  key={dateKey}
                  className="relative border-r border-gray-100 dark:border-gray-800 last:border-r-0"
                >
                  {/* Hour slot click targets */}
                  {HOURS.map((hour) => (
                    <div
                      key={hour}
                      onClick={() => onSlotClick(day, hour)}
                      style={{ height: `${HOUR_HEIGHT}px` }}
                      className="border-b border-gray-100 dark:border-gray-800 hover:bg-blue-50/30 dark:hover:bg-blue-900/30 transition-colors cursor-pointer"
                    />
                  ))}

                  {/* Live current time line on Today */}
                  {today && (
                    <div
                      className="absolute left-0 right-0 z-20 pointer-events-none flex items-center"
                      style={{ top: `${(nowMinutes / 60) * HOUR_HEIGHT}px` }}
                    >
                      <div className="w-2.5 h-2.5 rounded-full bg-red-500 -ml-1.5 shadow-sm" />
                      <div className="flex-1 h-[2px] bg-red-500" />
                    </div>
                  )}

                  {/* Timed events */}
                  {timedEvents.map((ev) => {
                    const startMin = parseTimeToMinutes(ev.start_time) ?? 540
                    const endMin = parseTimeToMinutes(ev.end_time) ?? startMin + 60
                    const durationMin = Math.max(30, endMin - startMin)
                    const topPx = (startMin / 60) * HOUR_HEIGHT
                    const heightPx = Math.max(24, (durationMin / 60) * HOUR_HEIGHT)
                    const style = CALENDAR_SOURCE_STYLES[ev.source] || CALENDAR_SOURCE_STYLES.google

                    return (
                      <button
                        key={ev.id}
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          onSelectEvent(ev)
                        }}
                        style={{ top: `${topPx}px`, height: `${heightPx}px` }}
                        className={clsx(
                          'absolute left-1 right-1 z-10 rounded-lg px-2 py-1 text-left shadow-sm overflow-hidden transition-all',
                          style.chip
                        )}
                      >
                        <div className="text-[11px] font-semibold truncate leading-tight">
                          {ev.title}
                        </div>
                        {heightPx >= 38 && (
                          <div className="text-[10px] opacity-80 truncate">
                            {formatTimeDisplay(ev.start_time)}
                            {ev.location ? ` • ${ev.location}` : ''}
                          </div>
                        )}
                      </button>
                    )
                  })}
                </div>
              )
            })}
          </div>
        </div>
      </div>
    </div>
  )
}
