import { useState, useCallback, useEffect } from 'react'
import { calendarApi } from '../api/services'
import type {
  CalendarEventResponse,
  CalendarEventListResponse,
  CalendarSource,
  CalendarEventType,
  GoogleAuthUrlResponse,
  CalendarSyncResponse,
} from '../api/types'

export interface UseCalendarReturn {
  events: CalendarEventResponse[]
  total: number
  loading: boolean
  error: string | null
  filters: {
    source: CalendarSource | ''
    eventType: CalendarEventType | ''
    startDate: string
    endDate: string
  }
  setFilters: (updates: Partial<UseCalendarReturn['filters']>) => void
  fetchEvents: () => Promise<void>
  syncGoogle: () => Promise<CalendarSyncResponse | null>
  syncIndian: (months?: number) => Promise<CalendarSyncResponse | null>
  getGoogleAuthUrl: () => Promise<string | null>
  refetch: () => Promise<void>
}

export function useCalendar(): UseCalendarReturn {
  const [events, setEvents] = useState<CalendarEventResponse[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [filters, setFiltersState] = useState({
    source: '' as CalendarSource | '',
    eventType: '' as CalendarEventType | '',
    startDate: '',
    endDate: '',
  })

  const setFilters = useCallback((updates: Partial<typeof filters>) => {
    setFiltersState((prev) => ({ ...prev, ...updates }))
  }, [])

  const fetchEvents = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const pageSize = 100
      const baseParams: Record<string, string | number> = {
        page_size: pageSize,
      }
      if (filters.source) baseParams.source = filters.source
      if (filters.eventType) baseParams.event_type = filters.eventType
      if (filters.startDate) baseParams.start_date = filters.startDate
      if (filters.endDate) baseParams.end_date = filters.endDate

      const firstResp = await calendarApi.listEvents({ ...baseParams, page: 1 })
      const allEvents: CalendarEventResponse[] = [...firstResp.data.events]
      const totalCount = firstResp.data.total

      // Fetch remaining pages so events beyond the first 100 are never truncated
      const totalPages = Math.ceil(totalCount / pageSize)
      if (totalPages > 1) {
        const remaining = await Promise.all(
          Array.from({ length: totalPages - 1 }, (_, idx) =>
            calendarApi.listEvents({ ...baseParams, page: idx + 2 })
          )
        )
        for (const resp of remaining) {
          allEvents.push(...resp.data.events)
        }
      }

      setEvents(allEvents)
      setTotal(totalCount)
    } catch (err: unknown) {
      const axiosErr = err as { response?: { data?: { message?: string }; status?: number } }
      setError(
        axiosErr.response?.data?.message ||
        axiosErr.response?.status?.toString() ||
        'Failed to load calendar events'
      )
    } finally {
      setLoading(false)
    }
  }, [filters.source, filters.eventType, filters.startDate, filters.endDate])

  useEffect(() => {
    fetchEvents()
  }, [fetchEvents])

  const syncGoogle = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const response = await calendarApi.syncGoogle(365)
      const data = response.data
      await fetchEvents()
      return data
    } catch (err: unknown) {
      const axiosErr = err as { response?: { data?: { message?: string } } }
      setError(
        axiosErr.response?.data?.message || 'Failed to sync Google Calendar'
      )
      return null
    } finally {
      setLoading(false)
    }
  }, [fetchEvents])

  const syncIndian = useCallback(
    async (months = 12, startDate?: string) => {
      setLoading(true)
      setError(null)
      try {
        const response = await calendarApi.syncIndian(months, undefined, startDate)
        const data = response.data
        await fetchEvents()
        return data
      } catch (err: unknown) {
        const axiosErr = err as { response?: { data?: { message?: string } } }
        setError(
          axiosErr.response?.data?.message || 'Failed to sync Indian calendar'
        )
        return null
      } finally {
        setLoading(false)
      }
    },
    [fetchEvents]
  )

  const getGoogleAuthUrl = useCallback(async () => {
    try {
      const response = await calendarApi.getGoogleAuthUrl()
      return response.data.auth_url
    } catch (err: unknown) {
      const axiosErr = err as { response?: { data?: { message?: string } } }
      setError(
        axiosErr.response?.data?.message || 'Failed to get Google auth URL'
      )
      return null
    }
  }, [])

  const refetch = useCallback(() => {
    return fetchEvents()
  }, [fetchEvents])

  return {
    events,
    total,
    loading,
    error,
    filters,
    setFilters,
    fetchEvents,
    syncGoogle,
    syncIndian,
    getGoogleAuthUrl,
    refetch,
  }
}
