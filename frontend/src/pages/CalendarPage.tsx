import { useEffect, useMemo, useState, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Calendar as CalendarIcon,
  RefreshCw,
  Sparkles,
  ChevronLeft,
  ChevronRight,
  X,
  Search,
  Plus,
  Menu,
  Check,
  MapPin,
} from 'lucide-react'
import {
  format,
  startOfMonth,
  startOfWeek,
  endOfWeek,
  addDays,
  addMonths,
  subMonths,
  addWeeks,
  subWeeks,
  isSameMonth,
  isToday,
  isPast,
  parseISO,
} from 'date-fns'
import clsx from 'clsx'
import { SEO } from '../components/SEO'
import { useCalendar } from '../hooks/useCalendar'
import { calendarApi } from '../api/services'
import type { CalendarEventResponse, CalendarEventType, CalendarSource } from '../api/types'
import { MiniCalendar } from '../components/calendar/MiniCalendar'
import {
  EventDetailModal,
  CALENDAR_SOURCE_STYLES,
  formatTimeDisplay,
} from '../components/calendar/EventDetailModal'
import { QuickCreateModal } from '../components/calendar/QuickCreateModal'
import { TimeGridView } from '../components/calendar/TimeGridView'
import { sanitizeCalendarDescription } from '../utils/calendarDescription'

type CalendarView = 'month' | 'week' | 'day' | 'schedule'

const ALL_SOURCES: CalendarSource[] = ['google', 'gujarati', 'hindi', 'international']
const ALL_TYPES: CalendarEventType[] = ['festival', 'birthday', 'meeting', 'reminder']

export function CalendarPage() {
  const navigate = useNavigate()
  const {
    events,
    total,
    loading,
    error,
    syncGoogle,
    syncIndian,
    getGoogleAuthUrl,
  } = useCalendar()

  const [view, setView] = useState<CalendarView>('month')
  const [selectedDate, setSelectedDate] = useState<Date>(new Date())
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(true)
  const [upcomingOpen, setUpcomingOpen] = useState<boolean>(true)
  const [searchQuery, setSearchQuery] = useState('')
  const [connectionStatus, setConnectionStatus] = useState<'connected' | 'disconnected' | 'checking'>('checking')

  // Multi-select source & type filters (Google Calendar sidebar style)
  const [enabledSources, setEnabledSources] = useState<Set<CalendarSource>>(() => new Set(ALL_SOURCES))
  const [enabledTypes, setEnabledTypes] = useState<Set<CalendarEventType>>(() => new Set(ALL_TYPES))
  const [showPastInSchedule, setShowPastInSchedule] = useState(false)

  // Modals
  const [openEvent, setOpenEvent] = useState<CalendarEventResponse | null>(null)
  const [overflowDate, setOverflowDate] = useState<Date | null>(null)
  const [quickCreateState, setQuickCreateState] = useState<{
    isOpen: boolean
    date: Date | null
    hour?: number | null
  }>({ isOpen: false, date: null, hour: null })

  // Check Google connection status on mount
  const checkConnection = useCallback(async () => {
    try {
      const res = await calendarApi.listConnections()
      const hasGoogle = res.data.some((c) => c.provider === 'google' && c.is_active)
      setConnectionStatus(hasGoogle ? 'connected' : 'disconnected')
    } catch {
      setConnectionStatus('disconnected')
    }
  }, [])

  useEffect(() => {
    checkConnection()
  }, [checkConnection])

  // Google Calendar keyboard shortcuts (T, M, W, D, A, J/K)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || (e.target as HTMLElement)?.isContentEditable) {
        return
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return

      const key = e.key.toLowerCase()
      if (key === 't') {
        setSelectedDate(new Date())
      } else if (key === 'm') {
        setView('month')
      } else if (key === 'w') {
        setView('week')
      } else if (key === 'd') {
        setView('day')
      } else if (key === 'a' || key === 's') {
        setView('schedule')
      } else if (key === 'j' || key === 'arrowleft') {
        handleNavigate(-1)
      } else if (key === 'k' || key === 'arrowright') {
        handleNavigate(1)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  })

  // Filtered events (by sidebar checkboxes + search query)
  const filteredEvents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return events.filter((ev) => {
      if (!enabledSources.has(ev.source)) return false
      if (!enabledTypes.has(ev.event_type)) return false
      if (!q) return true
      return (
        ev.title.toLowerCase().includes(q) ||
        (ev.festival_name?.toLowerCase().includes(q) ?? false) ||
        (ev.tithi?.toLowerCase().includes(q) ?? false) ||
        (ev.location?.toLowerCase().includes(q) ?? false) ||
        (ev.description?.toLowerCase().includes(q) ?? false)
      )
    })
  }, [events, enabledSources, enabledTypes, searchQuery])

  // Group ALL filtered events (past + present + future) by YYYY-MM-DD for the calendar grid
  const eventsByDate = useMemo(() => {
    const map = new Map<string, CalendarEventResponse[]>()
    filteredEvents.forEach((ev) => {
      const key = ev.start_date
      const list = map.get(key) ?? []
      // Dedupe same-date same-title events (e.g. duplicate "Day after New Year's Day"
      // observed entries, or multiple international holidays sharing one date/title)
      const alreadyHas = list.some((e) => e.title === ev.title)
      if (!alreadyHas) {
        list.push(ev)
      }
      map.set(key, list)
    })
    return map
  }, [filteredEvents])

  const eventDatesSet = useMemo(() => new Set(eventsByDate.keys()), [eventsByDate])

  // Chronological sorted events
  const sortedEvents = useMemo(() => {
    return [...filteredEvents].sort((a, b) => a.start_date.localeCompare(b.start_date))
  }, [filteredEvents])

  // Upcoming events only (for the event list below the calendar grid)
  const upcomingEvents = useMemo(() => {
    const todayStr = format(new Date(), 'yyyy-MM-dd')
    return sortedEvents.filter((ev) => ev.start_date >= todayStr)
  }, [sortedEvents])

  // Combine same-day, same-occasion events across multiple calendar sources (e.g. Google, Hindi, Gujarati, International)
  const combinedUpcomingEvents = useMemo(() => {
    const normalizeOccasionKey = (title: string) =>
      title
        .toLowerCase()
        .replace(/['’`]/g, '')
        .replace(/[^a-z0-9\s]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/\s+day$/, '')

    const groups = new Map<
      string,
      {
        key: string
        primary: CalendarEventResponse
        sources: CalendarSource[]
        events: CalendarEventResponse[]
      }
    >()

    // Safety dedup set for same-date same-title events
    const seenDupes = new Set<string>()

    for (const ev of upcomingEvents) {
      // Safety dedup: skip exact same-date same-title duplicates that may slip
      // through occasion-key normalization (e.g. "(observed)" variants)
      const dupKey = `${ev.start_date}::${ev.title}`
      if (seenDupes.has(dupKey)) continue
      seenDupes.add(dupKey)

      const timeKey = ev.is_all_day || !ev.start_time ? 'all-day' : ev.start_time
      const occasionKey = normalizeOccasionKey(ev.festival_name || ev.title)
      const groupKey = `${ev.start_date}::${timeKey}::${occasionKey}`

      const existing = groups.get(groupKey)
      if (!existing) {
        groups.set(groupKey, {
          key: groupKey,
          primary: ev,
          sources: [ev.source],
          events: [ev],
        })
      } else {
        existing.events.push(ev)
        if (!existing.sources.includes(ev.source)) {
          existing.sources.push(ev.source)
        }
        // Prefer the event with richer metadata (tithi/festival_name) or a more descriptive title
        const existingScore =
          (existing.primary.tithi ? 2 : 0) +
          (existing.primary.festival_name ? 1 : 0) +
          existing.primary.title.length * 0.01
        const candidateScore =
          (ev.tithi ? 2 : 0) +
          (ev.festival_name ? 1 : 0) +
          ev.title.length * 0.01
        if (candidateScore > existingScore) {
          existing.primary = ev
        }
      }
    }

    return Array.from(groups.values())
  }, [upcomingEvents])

  // Navigation helpers
  const handleNavigate = (dir: -1 | 1) => {
    setSelectedDate((prev) => {
      if (view === 'month' || view === 'schedule') {
        return dir === 1 ? addMonths(prev, 1) : subMonths(prev, 1)
      }
      if (view === 'week') {
        return dir === 1 ? addWeeks(prev, 1) : subWeeks(prev, 1)
      }
      return addDays(prev, dir)
    })
  }

  const periodLabel = useMemo(() => {
    if (view === 'month' || view === 'schedule') {
      return format(selectedDate, 'MMMM yyyy')
    }
    if (view === 'week') {
      const ws = startOfWeek(selectedDate, { weekStartsOn: 0 })
      const we = endOfWeek(selectedDate, { weekStartsOn: 0 })
      if (ws.getMonth() === we.getMonth()) {
        return `${format(ws, 'MMM d')} – ${format(we, 'd, yyyy')}`
      }
      return `${format(ws, 'MMM d')} – ${format(we, 'MMM d, yyyy')}`
    }
    return format(selectedDate, 'EEEE, MMM d, yyyy')
  }, [view, selectedDate])

  // Month grid (6 weeks = 42 days, Sunday start like Google Calendar)
  const monthGrid = useMemo(() => {
    const mStart = startOfMonth(selectedDate)
    const gridStart = startOfWeek(mStart, { weekStartsOn: 0 })
    return Array.from({ length: 42 }, (_, i) => addDays(gridStart, i))
  }, [selectedDate])

  // Week days (7 days, Sunday start)
  const weekDays = useMemo(() => {
    const ws = startOfWeek(selectedDate, { weekStartsOn: 0 })
    return Array.from({ length: 7 }, (_, i) => addDays(ws, i))
  }, [selectedDate])

  // Toggle helpers
  const toggleSource = (src: CalendarSource) => {
    setEnabledSources((prev) => {
      const next = new Set(prev)
      if (next.has(src)) next.delete(src)
      else next.add(src)
      return next
    })
  }

  const toggleType = (type: CalendarEventType) => {
    setEnabledTypes((prev) => {
      const next = new Set(prev)
      if (next.has(type)) next.delete(type)
      else next.add(type)
      return next
    })
  }

  const handleConnectGoogle = async () => {
    const authUrl = await getGoogleAuthUrl()
    if (authUrl) {
      window.location.href = authUrl
    }
  }

  const handleGeneratePost = (event: CalendarEventResponse) => {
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

    navigate('/create/post', {
      state: { sourceContext: context, sourceEventId: event.id, sourceEventTitle: event.title },
    })
  }

  const handleQuickCreateSubmit = ({
    title,
    notes,
    dateStr,
    timeStr,
  }: {
    title: string
    notes: string
    dateStr: string
    timeStr?: string
  }) => {
    const context = [
      `Occasion: ${title}`,
      `Date: ${dateStr}${timeStr ? ` at ${timeStr}` : ''}`,
      notes ? `Context: ${notes}` : null,
    ]
      .filter(Boolean)
      .join('\n')

    setQuickCreateState({ isOpen: false, date: null, hour: null })
    navigate('/create/post', {
      state: { sourceContext: context, sourceEventTitle: title },
    })
  }

  const jumpToNextEvent = () => {
    const todayStr = format(new Date(), 'yyyy-MM-dd')
    const upcoming = sortedEvents.find((ev) => ev.start_date >= todayStr)
    if (upcoming) {
      setSelectedDate(parseISO(upcoming.start_date))
    }
  }

  // Grouped events for Schedule view
  const scheduleGroups = useMemo(() => {
    const todayStr = format(new Date(), 'yyyy-MM-dd')
    const list = showPastInSchedule
      ? sortedEvents
      : sortedEvents.filter((ev) => ev.start_date >= todayStr)

    const groups: { dateStr: string; dateObj: Date; items: CalendarEventResponse[] }[] = []
    list.forEach((ev) => {
      const last = groups[groups.length - 1]
      if (last && last.dateStr === ev.start_date) {
        last.items.push(ev)
      } else {
        groups.push({
          dateStr: ev.start_date,
          dateObj: parseISO(ev.start_date),
          items: [ev],
        })
      }
    })
    return groups
  }, [sortedEvents, showPastInSchedule])

  const overflowEvents = overflowDate
    ? eventsByDate.get(format(overflowDate, 'yyyy-MM-dd')) ?? []
    : []

  return (
    <div className="w-full h-full flex flex-col min-h-0">
      <SEO title="Calendar" description="Your Google, Gujarati, Hindi & International calendar events." path="/calendar" />

      {/* ── Google Calendar Workspace (Left Sidebar + Center Grid + Right Upcoming Panel) ── */}
      <div className="w-full flex-1 flex flex-col min-h-0 bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-700 shadow-sm overflow-hidden">
        {/* Top Toolbar */}
        <header className="px-4 py-2.5 border-b border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 flex flex-wrap items-center justify-between gap-3 flex-shrink-0">
          <div className="flex items-center gap-2 sm:gap-3">
            <button
              type="button"
              onClick={() => setSidebarOpen((o) => !o)}
              className="p-2 rounded-full text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors"
              title="Toggle calendar sidebar"
              aria-label="Toggle calendar sidebar"
            >
              <Menu className="h-5 w-5" />
            </button>

            <div className="hidden sm:flex items-center gap-2 pr-2">
              <div className="w-8 h-8 rounded-lg bg-blue-600 text-white flex items-center justify-center font-bold text-xs shadow-sm">
                {new Date().getDate()}
              </div>
              <span className="text-lg font-semibold text-gray-800 dark:text-gray-200 tracking-tight">Calendar</span>
            </div>

            <button
              type="button"
              onClick={() => setSelectedDate(new Date())}
              className="px-3.5 py-1.5 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-sm font-medium text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors"
              title="Jump to today (T)"
            >
              Today
            </button>

            <div className="flex items-center">
              <button
                type="button"
                onClick={() => handleNavigate(-1)}
                className="p-1.5 rounded-full text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors"
                aria-label="Previous"
              >
                <ChevronLeft className="h-5 w-5" />
              </button>
              <button
                type="button"
                onClick={() => handleNavigate(1)}
                className="p-1.5 rounded-full text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors"
                aria-label="Next"
              >
                <ChevronRight className="h-5 w-5" />
              </button>
            </div>

            <h1 className="text-base sm:text-xl font-normal text-gray-800 dark:text-gray-200 whitespace-nowrap">
              {periodLabel}
            </h1>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <div className="relative hidden md:block">
              <Search className="h-4 w-4 text-gray-400 dark:text-gray-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search events..."
                className="pl-9 pr-7 py-1.5 w-44 lg:w-56 text-sm rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 focus:bg-white dark:focus:bg-gray-800 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 outline-none transition-all"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 dark:text-gray-500 hover:text-gray-600 dark:hover:text-gray-400"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <div className="inline-flex rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 p-0.5">
              {(
                [
                  { id: 'month', label: 'Month', shortcut: 'M' },
                  { id: 'week', label: 'Week', shortcut: 'W' },
                  { id: 'day', label: 'Day', shortcut: 'D' },
                  { id: 'schedule', label: 'Schedule', shortcut: 'A' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setView(tab.id)}
                  title={`${tab.label} view (${tab.shortcut})`}
                  className={clsx(
                    'px-2.5 sm:px-3 py-1 rounded-md text-xs font-medium transition-all',
                    view === tab.id
                      ? 'bg-white dark:bg-gray-900 text-blue-600 dark:text-blue-400 shadow-sm font-semibold'
                      : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-100'
                  )}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {connectionStatus === 'disconnected' ? (
              <button
                type="button"
                onClick={handleConnectGoogle}
                disabled={loading}
                className="btn-primary text-xs px-3 py-1.5 gap-1.5 rounded-lg"
              >
                <CalendarIcon className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Connect Google</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={syncGoogle}
                disabled={loading}
                className="btn-secondary text-xs px-3 py-1.5 gap-1.5 rounded-lg"
                title="Sync Google Calendar"
              >
                <RefreshCw className={clsx('h-3.5 w-3.5', loading && 'animate-spin')} />
                <span className="hidden sm:inline">Sync Google</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => syncIndian(12, format(startOfMonth(selectedDate), 'yyyy-MM-dd'))}
              disabled={loading}
              className="btn-secondary text-xs px-3 py-1.5 gap-1.5 rounded-lg"
              title="Sync Gujarati & Hindi Panchang"
            >
              <Sparkles className="h-3.5 w-3.5 text-orange-500" />
              <span className="hidden lg:inline">Indian Calendar</span>
            </button>

            <button
              type="button"
              onClick={() => setUpcomingOpen((o) => !o)}
              className={clsx(
                'hidden lg:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors',
                upcomingOpen
                  ? 'bg-blue-50 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800'
                  : 'bg-white dark:bg-gray-900 text-gray-700 dark:text-gray-300 border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-800'
              )}
              title="Toggle Upcoming Events panel"
            >
              <CalendarIcon className="h-3.5 w-3.5" />
              <span>Upcoming ({combinedUpcomingEvents.length})</span>
            </button>
          </div>
        </header>

        {error && (
          <div className="px-4 py-2 bg-red-50 dark:bg-red-900/40 border-b border-red-100 dark:border-red-800 flex items-center justify-between text-xs text-red-700 dark:text-red-300">
            <span>{error}</span>
          </div>
        )}

        {/* Body: Left Sidebar + Main Calendar Grid + Right Upcoming Panel */}
        <div className="flex flex-col lg:flex-row flex-1 min-h-0 overflow-hidden">
          {sidebarOpen && (
            <aside className="w-60 flex-shrink-0 border-r border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 p-3.5 overflow-y-auto scrollbar-thin hidden md:flex flex-col gap-4">
              <div>
                <button
                  type="button"
                  onClick={() =>
                    setQuickCreateState({ isOpen: true, date: selectedDate, hour: null })
                  }
                  className="inline-flex items-center gap-3 px-5 py-3 rounded-2xl bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 shadow-md hover:shadow-lg hover:bg-blue-50/40 dark:hover:bg-blue-900/40 text-sm font-medium text-gray-800 dark:text-gray-200 transition-all"
                >
                  <Plus className="h-5 w-5 text-blue-600 dark:text-blue-400" />
                  <span>Create Post</span>
                </button>
              </div>

              <MiniCalendar
                selectedDate={selectedDate}
                onSelectDate={(d) => setSelectedDate(d)}
                eventDates={eventDatesSet}
              />

              <div className="px-3 py-2 rounded-xl bg-gray-50 dark:bg-gray-800 border border-gray-100 dark:border-gray-800 flex items-center justify-between text-xs">
                <div className="flex items-center gap-2">
                  <span
                    className={clsx(
                      'w-2 h-2 rounded-full',
                      connectionStatus === 'connected' ? 'bg-emerald-500' : 'bg-gray-400'
                    )}
                  />
                  <span className="text-gray-600 dark:text-gray-400 font-medium">
                    {connectionStatus === 'connected' ? 'Google Synced' : 'Google Offline'}
                  </span>
                </div>
                <span className="text-gray-400 dark:text-gray-500">{total}</span>
              </div>

              <div>
                <div className="flex items-center justify-between mb-2">
                  <h3 className="text-xs font-semibold text-gray-700 dark:text-gray-300 uppercase tracking-wider">
                    My Calendars
                  </h3>
                  {total > 0 && (
                    <button
                      type="button"
                      onClick={jumpToNextEvent}
                      className="text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline"
                    >
                      Next event
                    </button>
                  )}
                </div>
                <div className="space-y-1.5">
                  {ALL_SOURCES.map((src) => {
                    const checked = enabledSources.has(src)
                    const style = CALENDAR_SOURCE_STYLES[src]
                    return (
                      <label
                        key={src}
                        className="flex items-center gap-2.5 px-2 py-1.5 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-800 cursor-pointer text-sm text-gray-700 dark:text-gray-300 select-none"
                      >
                        <button
                          type="button"
                          role="checkbox"
                          aria-checked={checked}
                          onClick={() => toggleSource(src)}
                          className={clsx(
                            'w-4 h-4 rounded flex items-center justify-center border transition-colors',
                            checked
                              ? `${style.dot} border-transparent text-white`
                              : 'border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900'
                          )}
                        >
                          {checked && <Check className="h-3 w-3 stroke-[3]" />}
                        </button>
                        <span className="text-xs font-medium">{style.label}</span>
                      </label>
                    )
                  })}
                </div>
              </div>

              <div>
                <h3 className="text-xs font-semibold text-gray-700 dark:text-gray-300 uppercase tracking-wider mb-2">
                  Event Types
                </h3>
                <div className="space-y-1.5">
                  {ALL_TYPES.map((type) => {
                    const checked = enabledTypes.has(type)
                    return (
                      <label
                        key={type}
                        className="flex items-center gap-2.5 px-2 py-1 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-800 cursor-pointer text-xs text-gray-700 dark:text-gray-300 capitalize select-none"
                      >
                        <button
                          type="button"
                          role="checkbox"
                          aria-checked={checked}
                          onClick={() => toggleType(type)}
                          className={clsx(
                            'w-4 h-4 rounded flex items-center justify-center border transition-colors',
                            checked
                              ? 'bg-gray-700 border-transparent text-white'
                              : 'border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900'
                          )}
                        >
                          {checked && <Check className="h-3 w-3 stroke-[3]" />}
                        </button>
                        <span>{type}</span>
                      </label>
                    )
                  })}
                </div>
              </div>
            </aside>
          )}

          <main className="flex-1 flex flex-col min-w-0 min-h-0 bg-white dark:bg-gray-900">
            {/* MONTH VIEW (all events including past) */}
            {view === 'month' && (
              <div className="flex-1 flex flex-col min-h-0">
                <div className="grid grid-cols-7 border-b border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 flex-shrink-0">
                  {['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'].map((day) => (
                    <div
                      key={day}
                      className="py-2 text-[11px] font-semibold text-gray-500 dark:text-gray-400 text-center border-r border-gray-100 dark:border-gray-800 last:border-r-0"
                    >
                      {day}
                    </div>
                  ))}
                </div>

                <div className="flex-1 grid grid-cols-7 grid-rows-6 min-h-0">
                  {monthGrid.map((day) => {
                    const dateKey = format(day, 'yyyy-MM-dd')
                    const inMonth = isSameMonth(day, selectedDate)
                    const today = isToday(day)
                    const dayEvents = eventsByDate.get(dateKey) ?? []
                    const maxVisible = dayEvents.length > 3 ? 2 : 3
                    const visibleEvents = dayEvents.slice(0, maxVisible)
                    const hiddenCount = dayEvents.length - visibleEvents.length

                    return (
                      <div
                        key={dateKey}
                        onClick={() =>
                          setQuickCreateState({ isOpen: true, date: day, hour: null })
                        }
                        className={clsx(
                          'border-b border-r border-gray-100 dark:border-gray-800 p-1.5 flex flex-col min-h-0 overflow-hidden cursor-pointer transition-colors hover:bg-gray-50/80 dark:hover:bg-gray-800/80',
                          !inMonth && 'bg-gray-50/50 dark:bg-gray-800/50',
                          today && 'bg-blue-50/35 dark:bg-blue-900/35'
                        )}
                      >
                        <div className="flex items-center justify-center mb-0.5 flex-shrink-0">
                          <span
                            className={clsx(
                              'h-5 min-w-[20px] px-1.5 rounded-full flex items-center justify-center text-[11px] font-medium whitespace-nowrap',
                              today
                                ? 'bg-blue-600 text-white font-semibold'
                                : inMonth
                                  ? 'text-gray-700 dark:text-gray-300'
                                  : 'text-gray-400 dark:text-gray-500'
                            )}
                          >
                            {day.getDate() === 1
                              ? format(day, 'MMM d')
                              : day.getDate()}
                          </span>
                        </div>

                        <div className="space-y-0.5 flex-1 min-h-0 overflow-hidden">
                          {visibleEvents.map((ev) => {
                            const style =
                              CALENDAR_SOURCE_STYLES[ev.source] || CALENDAR_SOURCE_STYLES.google
                            const isAllDay = ev.is_all_day || !ev.start_time
                            return (
                              <button
                                key={ev.id}
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  setOpenEvent(ev)
                                }}
                                className={clsx(
                                  'w-full text-left px-1.5 py-0.5 rounded text-[10px] leading-tight font-medium truncate flex items-center gap-1 transition-colors',
                                  isAllDay ? style.solid : style.chip
                                )}
                                title={ev.title}
                              >
                                {!isAllDay && ev.start_time && (
                                  <span className="opacity-75 flex-shrink-0 text-[9px]">
                                    {formatTimeDisplay(ev.start_time).replace(':00 ', '')}
                                  </span>
                                )}
                                <span className="truncate">{ev.title}</span>
                              </button>
                            )
                          })}

                          {hiddenCount > 0 && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation()
                                setOverflowDate(day)
                              }}
                              className="w-full text-left px-1.5 py-0.5 text-[10px] leading-tight font-semibold text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-900/40 rounded transition-colors"
                            >
                              +{hiddenCount} more
                            </button>
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}

            {/* WEEK VIEW (all events including past) */}
            {view === 'week' && (
              <TimeGridView
                days={weekDays}
                eventsByDate={eventsByDate}
                onSelectEvent={(ev) => setOpenEvent(ev)}
                onSlotClick={(day, hour) =>
                  setQuickCreateState({ isOpen: true, date: day, hour })
                }
              />
            )}

            {/* DAY VIEW (all events including past) */}
            {view === 'day' && (
              <TimeGridView
                days={[selectedDate]}
                eventsByDate={eventsByDate}
                onSelectEvent={(ev) => setOpenEvent(ev)}
                onSlotClick={(day, hour) =>
                  setQuickCreateState({ isOpen: true, date: day, hour })
                }
              />
            )}

            {/* SCHEDULE (AGENDA) VIEW */}
            {view === 'schedule' && (
              <div className="flex-1 flex flex-col min-h-0">
                <div className="px-6 py-3 border-b border-gray-100 dark:border-gray-800 flex items-center justify-between bg-gray-50/50 dark:bg-gray-800/50 flex-shrink-0">
                  <span className="text-xs font-medium text-gray-500 dark:text-gray-400">
                    Showing {scheduleGroups.reduce((acc, g) => acc + g.items.length, 0)} events
                  </span>
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-gray-600 dark:text-gray-400 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showPastInSchedule}
                      onChange={(e) => setShowPastInSchedule(e.target.checked)}
                      className="rounded border-gray-300 dark:border-gray-600 text-blue-600 dark:text-blue-400 focus:ring-blue-500"
                    />
                    Show past events
                  </label>
                </div>

                <div className="flex-1 overflow-y-auto scrollbar-thin divide-y divide-gray-100 dark:divide-gray-800">
                  {scheduleGroups.length === 0 ? (
                    <div className="h-full flex flex-col items-center justify-center p-12 text-center">
                      <CalendarIcon className="h-10 w-10 text-gray-300 mb-3" />
                      <p className="text-sm font-medium text-gray-700 dark:text-gray-300">No events to display</p>
                      <p className="text-xs text-gray-400 dark:text-gray-500 mt-1 mb-4">
                        Try enabling more calendars on the left or sync your Google / Indian calendar.
                      </p>
                      <button
                        type="button"
                        onClick={() =>
                          setQuickCreateState({ isOpen: true, date: selectedDate, hour: null })
                        }
                        className="btn-primary text-xs gap-1.5"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Create Post
                      </button>
                    </div>
                  ) : (
                    scheduleGroups.map((group) => {
                      const today = isToday(group.dateObj)
                      const past = isPast(group.dateObj) && !today
                      return (
                        <div
                          key={group.dateStr}
                          className={clsx(
                            'px-6 py-4 flex flex-col sm:flex-row gap-4',
                            past && 'opacity-70'
                          )}
                        >
                          <div className="w-28 flex-shrink-0 flex items-baseline gap-2.5">
                            <span
                              className={clsx(
                                'w-8 h-8 rounded-full flex items-center justify-center text-sm font-semibold',
                                today ? 'bg-blue-600 text-white' : 'text-gray-800 dark:text-gray-200'
                              )}
                            >
                              {format(group.dateObj, 'd')}
                            </span>
                            <span className="text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
                              {format(group.dateObj, 'MMM, EEE')}
                            </span>
                          </div>

                          <div className="flex-1 space-y-2">
                            {group.items.map((ev) => {
                              const style =
                                CALENDAR_SOURCE_STYLES[ev.source] || CALENDAR_SOURCE_STYLES.google
                              return (
                                <div
                                  key={ev.id}
                                  onClick={() => setOpenEvent(ev)}
                                  className="group flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl hover:bg-gray-50 dark:hover:bg-gray-800 border border-transparent hover:border-gray-200 dark:hover:border-gray-700 cursor-pointer transition-all"
                                >
                                  <div className="flex items-center gap-3 min-w-0">
                                    <span
                                      className={clsx('w-2.5 h-2.5 rounded-full flex-shrink-0', style.dot)}
                                    />
                                    <span className="text-xs text-gray-500 dark:text-gray-400 w-20 flex-shrink-0">
                                      {ev.is_all_day || !ev.start_time
                                        ? 'All day'
                                        : formatTimeDisplay(ev.start_time)}
                                    </span>
                                    <div className="min-w-0">
                                      <p className="text-sm font-medium text-gray-900 dark:text-gray-100 truncate">
                                        {ev.title}
                                      </p>
                                      {(ev.festival_name || ev.tithi || ev.location) && (
                                        <p className="text-xs text-gray-500 dark:text-gray-400 truncate flex items-center gap-2">
                                          {ev.festival_name && (
                                            <span className="text-purple-700 dark:text-purple-300 font-medium">
                                              {ev.festival_name}
                                            </span>
                                          )}
                                          {ev.tithi && <span>Tithi: {ev.tithi}</span>}
                                          {ev.location && (
                                            <span className="inline-flex items-center gap-0.5">
                                              <MapPin className="h-3 w-3" />
                                              {ev.location}
                                            </span>
                                          )}
                                        </p>
                                      )}
                                    </div>
                                  </div>

                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation()
                                      handleGeneratePost(ev)
                                    }}
                                    className="opacity-0 group-hover:opacity-100 btn-secondary text-xs px-2.5 py-1 gap-1 flex-shrink-0 transition-opacity"
                                  >
                                    <Sparkles className="h-3 w-3 text-primary-600 dark:text-primary-400" />
                                    Generate Post
                                  </button>
                                </div>
                              )
                            })}
                          </div>
                        </div>
                      )
                    })
                  )}
                </div>
              </div>
            )}
          </main>

          {/* ── Right Side Panel: Upcoming Events Only ── */}
          {upcomingOpen && (
            <aside className="w-full lg:w-80 xl:w-[340px] flex-shrink-0 border-t lg:border-t-0 lg:border-l border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 flex flex-col min-h-0 max-h-[360px] lg:max-h-none">
              <div className="px-4 py-3 border-b border-gray-100 dark:border-gray-800 flex items-center justify-between flex-shrink-0 bg-gray-50/60 dark:bg-gray-800/60">
                <div>
                  <h2 className="text-sm font-semibold text-gray-900 dark:text-gray-100">
                    Upcoming Events ({combinedUpcomingEvents.length})
                  </h2>
                  <p className="text-[11px] text-gray-400 dark:text-gray-500">
                    Next occasions • Click to view or post
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setUpcomingOpen(false)}
                  className="hidden lg:inline-flex p-1 rounded-full text-gray-400 dark:text-gray-500 hover:text-gray-700 dark:hover:text-gray-300 hover:bg-gray-200/60 transition-colors"
                  title="Collapse panel"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {loading && combinedUpcomingEvents.length === 0 ? (
                <div className="p-6 text-center text-xs text-gray-400 dark:text-gray-500">Loading upcoming events...</div>
              ) : combinedUpcomingEvents.length === 0 ? (
                <div className="p-8 text-center flex-1 flex flex-col items-center justify-center">
                  <CalendarIcon className="h-8 w-8 text-gray-300 mb-2" />
                  <p className="text-xs font-medium text-gray-700 dark:text-gray-300">No upcoming events</p>
                  <p className="text-[11px] text-gray-400 dark:text-gray-500 mt-1">
                    Sync Google or Indian Calendar to populate upcoming events.
                  </p>
                </div>
              ) : (
                <div className="flex-1 overflow-y-auto scrollbar-thin divide-y divide-gray-100 dark:divide-gray-800">
                  {combinedUpcomingEvents.map(({ key, primary: ev, sources, events: groupEvents }) => {
                    const evDate = parseISO(ev.start_date)
                    const todayFlag = isToday(evDate)
                    const festivalOrTithi =
                      groupEvents.find((item) => item.festival_name)?.festival_name ||
                      groupEvents.find((item) => item.tithi)?.tithi

                    return (
                      <div
                        key={key}
                        onClick={() => {
                          setSelectedDate(evDate)
                          setOpenEvent(ev)
                        }}
                        className="group px-4 py-3 flex items-start gap-3 hover:bg-gray-50/90 dark:hover:bg-gray-800/90 transition-colors cursor-pointer"
                      >
                        <div
                          className={clsx(
                            'w-10 h-10 rounded-xl flex flex-col items-center justify-center flex-shrink-0 border',
                            todayFlag
                              ? 'bg-blue-600 text-white border-blue-600'
                              : 'bg-gray-50 dark:bg-gray-800 text-gray-800 dark:text-gray-200 border-gray-100 dark:border-gray-800'
                          )}
                        >
                          <span className={clsx('text-[9px] font-bold uppercase', todayFlag ? 'text-blue-100' : 'text-gray-400 dark:text-gray-500')}>
                            {format(evDate, 'MMM')}
                          </span>
                          <span className="text-xs font-bold leading-none mt-0.5">
                            {format(evDate, 'd')}
                          </span>
                        </div>

                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap mb-0.5">
                            {sources.map((src) => {
                              const s = CALENDAR_SOURCE_STYLES[src] || CALENDAR_SOURCE_STYLES.google
                              return (
                                <span
                                  key={src}
                                  className="inline-flex items-center gap-1 text-[10px] font-medium text-gray-500 dark:text-gray-400"
                                  title={s.label}
                                >
                                  <span className={clsx('w-2 h-2 rounded-full flex-shrink-0', s.dot)} />
                                  <span>{sources.length > 1 ? s.label.replace(' Panchang', '').replace(' Calendar', '') : s.label}</span>
                                </span>
                              )
                            })}
                            <span className="text-[10px] text-gray-400 dark:text-gray-500">
                              • {ev.is_all_day || !ev.start_time ? 'All day' : formatTimeDisplay(ev.start_time)}
                            </span>
                            {todayFlag && (
                              <span className="px-1.5 py-0.2 rounded text-[9px] font-semibold bg-blue-100 dark:bg-blue-900/60 text-blue-700 dark:text-blue-300">
                                Today
                              </span>
                            )}
                          </div>
                          <h4 className="text-xs font-semibold text-gray-900 dark:text-gray-100 truncate">{ev.title}</h4>
                          {festivalOrTithi && (
                            <p className="text-[11px] text-purple-700 dark:text-purple-300 truncate mt-0.5">
                              {groupEvents.find((item) => item.festival_name)?.festival_name ||
                                `Tithi: ${groupEvents.find((item) => item.tithi)?.tithi}`}
                            </p>
                          )}
                        </div>

                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation()
                            handleGeneratePost(ev)
                          }}
                          title="Generate AI Post"
                          className="p-1.5 rounded-lg text-gray-400 dark:text-gray-500 hover:text-primary-600 dark:hover:text-primary-400 hover:bg-primary-50 dark:hover:bg-primary-900/40 opacity-70 group-hover:opacity-100 transition-all flex-shrink-0"
                        >
                          <Sparkles className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )
                  })}
                </div>
              )}
            </aside>
          )}
        </div>
      </div>

      {/* ── Day Overflow Popover Modal (+N more) ── */}
      {overflowDate && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/35 backdrop-blur-[2px]"
          onClick={() => setOverflowDate(null)}
        >
          <div
            className="bg-white dark:bg-gray-900 rounded-2xl shadow-2xl w-full max-w-sm overflow-hidden border border-gray-100 dark:border-gray-800"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-gray-100 dark:border-gray-800 flex items-center justify-between">
              <div>
                <p className="text-xs font-semibold uppercase text-gray-400 dark:text-gray-500">
                  {format(overflowDate, 'EEEE')}
                </p>
                <p className="text-lg font-semibold text-gray-900 dark:text-gray-100">
                  {format(overflowDate, 'MMMM d, yyyy')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOverflowDate(null)}
                className="p-1.5 rounded-full text-gray-400 dark:text-gray-500 hover:text-gray-700 dark:hover:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-4 space-y-1.5 max-h-80 overflow-y-auto">
              {overflowEvents.map((ev) => {
                const style = CALENDAR_SOURCE_STYLES[ev.source] || CALENDAR_SOURCE_STYLES.google
                return (
                  <button
                    key={ev.id}
                    type="button"
                    onClick={() => {
                      setOverflowDate(null)
                      setOpenEvent(ev)
                    }}
                    className={clsx(
                      'w-full text-left px-3 py-2 rounded-lg text-xs font-medium flex items-center justify-between gap-2 transition-colors',
                      style.chip
                    )}
                  >
                    <span className="truncate">{ev.title}</span>
                    <span className="text-[10px] opacity-75 flex-shrink-0">
                      {ev.start_time ? formatTimeDisplay(ev.start_time) : 'All day'}
                    </span>
                  </button>
                )
              })}
            </div>
            <div className="px-4 py-3 border-t border-gray-100 dark:border-gray-800 flex justify-end">
              <button
                type="button"
                onClick={() => {
                  const d = overflowDate
                  setOverflowDate(null)
                  setQuickCreateState({ isOpen: true, date: d, hour: null })
                }}
                className="btn-primary text-xs px-3 py-1.5 gap-1.5"
              >
                <Plus className="h-3.5 w-3.5" />
                Create Post for Day
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Event Detail Modal ── */}
      <EventDetailModal
        event={openEvent}
        onClose={() => setOpenEvent(null)}
        onGeneratePost={handleGeneratePost}
      />

      {/* ── Quick Create Post Modal ── */}
      <QuickCreateModal
        isOpen={quickCreateState.isOpen}
        date={quickCreateState.date}
        initialHour={quickCreateState.hour}
        onClose={() => setQuickCreateState({ isOpen: false, date: null, hour: null })}
        onCreatePost={handleQuickCreateSubmit}
      />
    </div>
  )
}
