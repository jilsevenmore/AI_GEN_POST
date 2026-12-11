import { useState, useEffect } from 'react'
import { Calendar, Clock, Sparkles, X } from 'lucide-react'
import { format } from 'date-fns'

interface QuickCreateModalProps {
  isOpen: boolean
  date: Date | null
  initialHour?: number | null
  onClose: () => void
  onCreatePost: (payload: { title: string; notes: string; dateStr: string; timeStr?: string }) => void
}

export function QuickCreateModal({
  isOpen,
  date,
  initialHour,
  onClose,
  onCreatePost,
}: QuickCreateModalProps) {
  const [title, setTitle] = useState('')
  const [notes, setNotes] = useState('')

  useEffect(() => {
    if (isOpen) {
      setTitle('')
      setNotes('')
    }
  }, [isOpen, date, initialHour])

  if (!isOpen || !date) return null

  const dateStr = format(date, 'yyyy-MM-dd')
  const timeStr =
    initialHour !== null && initialHour !== undefined
      ? `${String(initialHour).padStart(2, '0')}:00`
      : undefined

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!title.trim()) return
    onCreatePost({
      title: title.trim(),
      notes: notes.trim(),
      dateStr,
      timeStr,
    })
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/35 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="bg-white dark:bg-gray-900 rounded-2xl shadow-2xl w-full max-w-md overflow-hidden border border-gray-100 dark:border-gray-800"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 py-4 border-b border-gray-100 dark:border-gray-800 flex items-center justify-between bg-gray-50/70 dark:bg-gray-800/70">
          <div className="flex items-center gap-2 text-sm font-semibold text-gray-800 dark:text-gray-200">
            <Sparkles className="h-4 w-4 text-primary-600 dark:text-primary-400" />
            <span>Plan Post for Date</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-full text-gray-400 dark:text-gray-500 hover:text-gray-700 dark:hover:text-gray-300 hover:bg-gray-200/60 transition-colors"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <div>
            <input
              type="text"
              autoFocus
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Add occasion or post topic..."
              className="w-full text-lg font-medium text-gray-900 dark:text-gray-100 placeholder-gray-400 dark:placeholder-gray-500 border-0 border-b-2 border-gray-200 dark:border-gray-700 focus:border-blue-600 focus:ring-0 pb-2 outline-none transition-colors"
            />
          </div>

          <div className="flex items-center gap-4 text-xs text-gray-600 dark:text-gray-400">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-gray-100 dark:bg-gray-700 font-medium">
              <Calendar className="h-3.5 w-3.5 text-gray-500 dark:text-gray-400" />
              {format(date, 'EEEE, MMM d, yyyy')}
            </span>
            {timeStr && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-blue-50 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300 font-medium">
                <Clock className="h-3.5 w-3.5" />
                {initialHour !== null && initialHour !== undefined
                  ? `${initialHour % 12 === 0 ? 12 : initialHour % 12}:00 ${initialHour >= 12 ? 'PM' : 'AM'}`
                  : ''}
              </span>
            )}
          </div>

          <div>
            <label className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1.5">
              Context / Notes (optional)
            </label>
            <textarea
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Key points, target audience, or campaign angle..."
              className="input resize-none"
            />
          </div>

          <div className="pt-2 flex items-center justify-end gap-2">
            <button type="button" onClick={onClose} className="btn-secondary text-sm">
              Cancel
            </button>
            <button type="submit" disabled={!title.trim()} className="btn-primary text-sm gap-2">
              <Sparkles className="h-4 w-4" />
              Generate Post
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
