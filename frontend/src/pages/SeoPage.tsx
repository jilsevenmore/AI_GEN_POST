import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import {
  Search, FileText, RefreshCw, Sparkles, Maximize, ChevronRight,
} from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { seoApi } from '../api/services'
import type { SEOContentListItem } from '../api/types'
import clsx from 'clsx'
import { useToast } from '../components/Toast'
import { SEO } from '../components/SEO'

export function SeoPage() {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const { toast } = useToast()

  // List state
  const [searchQuery, setSearchQuery] = useState('')

  const { data: contentList, isLoading, error } = useQuery({
    queryKey: ['seo', 'content', searchQuery],
    queryFn: async () => {
      const response = await seoApi.listContent({ page: 1, page_size: 100 })
      return response.data
    },
  })

  const contents = contentList?.filter((c) => {
    if (searchQuery && !c.title.toLowerCase().includes(searchQuery.toLowerCase())) return false
    return true
  }) || []

  const handleOpenContent = (contentId: string) => {
    navigate(`/seo/${contentId}`)
  }

  if (isLoading) {
    return (
      <div className="w-full flex items-center justify-center h-64">
        <RefreshCw className="h-8 w-8 animate-spin text-primary-600 dark:text-primary-400" />
        <p className="ml-2 text-gray-500 dark:text-gray-400">Loading SEO content...</p>
      </div>
    )
  }

  if (error) {
    const status = (error as any).response?.status
    const msg = (error as any).response?.data?.detail || error.message || 'Unknown error'
    if (status === 401 || status === 403) {
      return (
        <div className="w-full card p-12 text-center">
          <p className="text-red-500 mb-2">Please log in to view SEO content.</p>
          <button
            onClick={() => window.location.href = '/login'}
            className="btn-primary"
          >
            Go to Login
          </button>
        </div>
      )
    }
    return (
      <div className="w-full card p-12 text-center">
        <p className="text-red-500 mb-2">Failed to load SEO content (Status: {status || 'unknown'})</p>
        <p className="text-xs text-gray-500 dark:text-gray-400 mb-4">{msg}</p>
        <button
          onClick={() => window.location.reload()}
          className="btn-secondary"
        >
          Retry
        </button>
      </div>
    )
  }

  return (
    <div className="w-full space-y-6 pb-12">
      <SEO title="SEO Keywords & Meta Ads" description="Manage SEO keywords for your published posts and blogs." path="/seo" />

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-gray-100">SEO Keywords & Meta Ads</h1>
          <p className="text-gray-500 dark:text-gray-400">
            Generate and manage SEO keywords for your published posts and blogs. Use these keywords in your Meta Ads campaigns to reach your target audience.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search posts/blogs..."
            className="input pl-10"
          />
        </div>
      </div>

      {/* Summary Stats */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="card p-4">
          <p className="text-xs text-gray-500 dark:text-gray-400 uppercase font-semibold">Published Content</p>
          <p className="text-2xl font-bold text-gray-900 dark:text-gray-100">{contents.length}</p>
        </div>
        <div className="card p-4">
          <p className="text-xs text-gray-500 dark:text-gray-400 uppercase font-semibold">Total Keywords</p>
          <p className="text-2xl font-bold text-gray-900 dark:text-gray-100">
            {contents.reduce((sum, c) => sum + c.keyword_count, 0)}
          </p>
        </div>
        <div className="card p-4">
          <p className="text-xs text-gray-500 dark:text-gray-400 uppercase font-semibold">Platforms</p>
          <p className="text-2xl font-bold text-gray-900 dark:text-gray-100">
            {[
              ...new Set(contents.flatMap((c) => c.platforms)),
            ].length}
          </p>
        </div>
      </div>

      {/* Content List (Grid of Cards) */}
      <div className="card">
        <div className="p-4 border-b border-gray-200 dark:border-gray-700 flex items-center justify-between">
          <h3 className="font-semibold text-gray-900 dark:text-gray-100">Published Content</h3>
          <span className="badge badge-primary">{contents.length} items</span>
        </div>

        {contents.length === 0 ? (
          <div className="p-12 text-center">
            <FileText className="h-16 w-16 text-gray-300 mx-auto mb-4" />
            <h3 className="text-lg font-medium text-gray-900 dark:text-gray-100">No published content</h3>
            <p className="mt-1 text-gray-500 dark:text-gray-400">
              Create and publish a post or blog first, then it will appear here for SEO keyword management.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-gray-100 dark:divide-gray-800">
            {contents.map((item) => (
              <div
                key={`${item.id}-${item.title}-${item.created_at}`}
                onClick={() => handleOpenContent(item.id)}
                className="p-4 hover:bg-gray-50 dark:hover:bg-gray-800 cursor-pointer transition-colors border-b border-gray-50 last:border-0"
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1">
                      <h4 className="font-semibold text-gray-900 dark:text-gray-100 truncate" title={item.title}>
                        {item.title}
                      </h4>
                      <span className={`text-xs px-2 py-0.5 rounded-full ${
                        item.type === 'blog' ? 'bg-blue-100 dark:bg-blue-900/60 text-blue-700 dark:text-blue-300' : 'bg-purple-100 dark:bg-purple-900/60 text-purple-700 dark:text-purple-300'
                      }`}>
                        {item.type.charAt(0).toUpperCase() + item.type.slice(1)}
                      </span>
                    </div>
                    <div className="flex items-center gap-3 text-xs text-gray-500 dark:text-gray-400 mb-2">
                      <span>{item.platforms.map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join(' • ')}</span>
                      <span>•</span>
                      <span>{new Date(item.created_at).toLocaleDateString()}</span>
                      <span>•</span>
                      <span className="font-medium">{item.keyword_count} keywords</span>
                    </div>
                    {item.hashtags.length > 0 && (
                      <div className="flex flex-wrap gap-1 mb-3">
                        {item.hashtags.slice(0, 6).map((tag) => (
                          <span key={tag} className="text-xs bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-400 px-2 py-0.5 rounded">
                            #{tag}
                          </span>
                        ))}
                        {item.hashtags.length > 6 && (
                          <span className="text-xs text-gray-400 dark:text-gray-500">+{item.hashtags.length - 6} more</span>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <Maximize className="h-4 w-4 text-gray-400 dark:text-gray-500 hover:text-primary-600 dark:hover:text-primary-400" />
                    <ChevronRight className="h-4 w-4 text-gray-400 dark:text-gray-500" />
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
