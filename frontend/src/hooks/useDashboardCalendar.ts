import { useState, useEffect, useCallback } from 'react'
import { calendarApi } from '../api/services'
import type { CalendarEventResponse } from '../api/types'

export interface UseDashboardCalendarReturn {
  upcomingEvents: CalendarEventResponse[]
  loading: boolean
  error: string | null
  refetch: () => Promise<void>
}

export function useDashboardCalendar(limit = 5): UseDashboardCalendarReturn {
  const [upcomingEvents, setUpcomingEvents] = useState<CalendarEventResponse[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const fetchEvents = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const today = new Date().toISOString().split('T')[0]
      const response = await calendarApi.listEvents({
        start_date: today,
        page: 1,
        page_size: limit,
      })
      const data = response.data
      setUpcomingEvents(data.events)
    } catch (err: unknown) {
      const axiosErr = err as { response?: { data?: { message?: string } } }
      setError(
        axiosErr.response?.data?.message || 'Failed to load upcoming events'
      )
    } finally {
      setLoading(false)
    }
  }, [limit])

  useEffect(() => {
    fetchEvents()
  }, [fetchEvents])

  return {
    upcomingEvents,
    loading,
    error,
    refetch: fetchEvents,
  }
}
