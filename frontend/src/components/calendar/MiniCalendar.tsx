import { useState, useEffect } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import {
  format,
  startOfMonth,
  endOfMonth,
  startOfWeek,
  endOfWeek,
  addDays,
  addMonths,
  subMonths,
  isSameMonth,
  isSameDay,
  isToday,
} from 'date-fns'
import clsx from 'clsx'

interface MiniCalendarProps {
  selectedDate: Date
  onSelectDate: (date: Date) => void
  eventDates: Set<string>
}

export function MiniCalendar({ selectedDate, onSelectDate, eventDates }: MiniCalendarProps) {
  const [displayMonth, setDisplayMonth] = useState<Date>(startOfMonth(selectedDate))

  useEffect(() => {
    setDisplayMonth(startOfMonth(selectedDate))
  }, [selectedDate])

  const monthStart = startOfMonth(displayMonth)
  const monthEnd = endOfMonth(displayMonth)
  const gridStart = startOfWeek(monthStart, { weekStartsOn: 0 })
  const gridEnd = endOfWeek(monthEnd, { weekStartsOn: 0 })

  const days: Date[] = []
  let cursor = gridStart
  while (cursor <= gridEnd) {
    days.push(cursor)
    cursor = addDays(cursor, 1)
  }

  return (
    <div className="select-none">
      <div className="flex items-center justify-between mb-2 px-1">
        <span className="text-xs font-semibold text-gray-800 dark:text-gray-200">
          {format(displayMonth, 'MMMM yyyy')}
        </span>
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={() => setDisplayMonth(subMonths(displayMonth, 1))}
            className="p-1 rounded-full text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-700 hover:text-gray-800 dark:hover:text-gray-200 transition-colors"
            aria-label="Previous month"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setDisplayMonth(addMonths(displayMonth, 1))}
            className="p-1 rounded-full text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-700 hover:text-gray-800 dark:hover:text-gray-200 transition-colors"
            aria-label="Next month"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div className="grid grid-cols-7 text-center mb-1">
        {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, idx) => (
          <span key={idx} className="text-[10px] font-medium text-gray-400 dark:text-gray-500 py-1">
            {d}
          </span>
        ))}
      </div>

      <div className="grid grid-cols-7 gap-y-0.5 text-center">
        {days.map((day) => {
          const dateKey = format(day, 'yyyy-MM-dd')
          const inMonth = isSameMonth(day, displayMonth)
          const today = isToday(day)
          const selected = isSameDay(day, selectedDate)
          const hasEvents = eventDates.has(dateKey)

          return (
            <button
              key={dateKey}
              type="button"
              onClick={() => onSelectDate(day)}
              className={clsx(
                'relative w-7 h-7 mx-auto rounded-full text-[11px] flex flex-col items-center justify-center transition-colors',
                !inMonth && 'text-gray-300',
                inMonth && !today && !selected && 'text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700',
                today && 'bg-blue-600 text-white font-semibold hover:bg-blue-700',
                selected && !today && 'bg-blue-100 dark:bg-blue-900/60 text-blue-700 dark:text-blue-300 font-semibold'
              )}
            >
              <span>{day.getDate()}</span>
              {hasEvents && !today && (
                <span className="absolute bottom-0.5 w-1 h-1 rounded-full bg-blue-500" />
              )}
            </button>
          )
        })}
      </div>
    </div>
  )
}
