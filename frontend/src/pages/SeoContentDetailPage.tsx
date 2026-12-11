import { useState, useEffect } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useParams, useNavigate } from 'react-router-dom'
import {
  Search, FileText, Layout, Copy, Trash2, Sparkles,
  RefreshCw, Share2, Tag, BarChart3, X, ArrowLeft,
  Maximize,
} from 'lucide-react'
import { seoApi } from '../api/services'
import type { SEOKeywordResponse, SEOKeywordGenerateRequest } from '../api/types'
import clsx from 'clsx'
import { useToast } from '../components/Toast'
import { SEO } from '../components/SEO'

export function SeoContentDetailPage() {
  const queryClient = useQueryClient()
  const { toast } = useToast()
  const navigate = useNavigate()
  const { contentId } = useParams<{ contentId: string }>()

  // Keyword generation modal state
  const [genModalOpen, setGenModalOpen] = useState(false)
  const [genPrompt, setGenPrompt] = useState('')
  const [genSourceContext, setGenSourceContext] = useState('')
  const [genNumKeywords, setGenNumKeywords] = useState(25)
  const [generating, setGenerating] = useState(false)

  // Keyword selection state (for bulk delete)
  const [selectedKeywordIds, setSelectedKeywordIds] = useState<Set<string>>(new Set())

  // Manual keyword add state
  const [newKeyword, setNewKeyword] = useState('')
  const [newKeywordPlatform, setNewKeywordPlatform] = useState('meta_ads')

  const { data: content, isLoading, error } = useQuery({
    queryKey: ['seo', 'content-detail', contentId],
    queryFn: async () => {
      // Fetch the content detail via list endpoint and find by ID
      const response = await seoApi.listContent({ page: 1, page_size: 100 })
      const item = response.data.find((c) => c.id === contentId)
      if (!item) throw new Error('Content not found')
      return item
    },
    enabled: !!contentId,
  })

  const { data: keywords, isLoading: kwLoading } = useQuery({
    queryKey: ['seo', 'keywords', contentId],
    queryFn: async () => {
      if (!contentId) return [] as SEOKeywordResponse[]
      const response = await seoApi.getContentKeywords(contentId)
      return response.data
    },
    enabled: !!contentId,
  })

  // Generate keywords mutation
  const genMutation = useMutation({
    mutationFn: (data: SEOKeywordGenerateRequest) => seoApi.generateKeywords(data),
    onSuccess: (response) => {
      const dataRes = response.data
      queryClient.invalidateQueries({ queryKey: ['seo', 'keywords', dataRes.content_id] })
      queryClient.invalidateQueries({ queryKey: ['seo', 'content'] })
      setGenerating(false)
      setGenModalOpen(false)
      setGenPrompt('')
      setGenSourceContext('')
      toast({
        message: `Generated ${dataRes.keywords.length} SEO keywords`,
        type: 'success',
      })
    },
    onError: (err: any) => {
      setGenerating(false)
      toast({
        message: err?.response?.data?.detail || 'Failed to generate keywords',
        type: 'error',
      })
    },
  })

  // Add keyword mutation
  const addKwMutation = useMutation({
    mutationFn: () => {
      if (!contentId || !newKeyword.trim()) throw new Error('Missing content or keyword')
      return seoApi.addKeyword({
        content_id: contentId,
        keyword: newKeyword.trim(),
        source: 'manual',
        platform: newKeywordPlatform,
      })
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['seo', 'keywords', contentId] })
      setNewKeyword('')
      toast({ message: 'Keyword added', type: 'success' })
    },
    onError: (err: any) => {
      toast({
        message: err?.response?.data?.detail || 'Failed to add keyword',
        type: 'error',
      })
    },
  })

  // Delete keyword mutation
  const delKwMutation = useMutation({
    mutationFn: (keywordId: string) => seoApi.deleteKeyword(keywordId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['seo', 'keywords', contentId] })
      toast({ message: 'Keyword deleted', type: 'success' })
    },
    onError: (err: any) => {
      toast({
        message: err?.response?.data?.detail || 'Failed to delete keyword',
        type: 'error',
      })
    },
  })

  const handleGenerateKeywords = () => {
    if (!contentId) return
    if (!genNumKeywords || genNumKeywords < 1) {
      toast({ message: 'Please enter at least 1 keyword', type: 'error' })
      return
    }
    setGenerating(true)
    genMutation.mutate({
      content_id: contentId,
      prompt: genPrompt.trim() || undefined,
      source_context: genSourceContext.trim() || undefined,
      platforms: content?.platforms || [],
      regenerate: false,
      number_of_keywords: genNumKeywords,
    })
  }

  const handleAddKeyword = () => {
    addKwMutation.mutate()
  }

  const handleDeleteKeyword = (keywordId: string) => {
    if (!window.confirm('Delete this keyword?')) return
    delKwMutation.mutate(keywordId)
  }

  const handleCopyKeyword = (keyword: string) => {
    navigator.clipboard.writeText(keyword)
    toast({ message: 'Keyword copied to clipboard', type: 'success' })
  }

  const handleCopyAll = () => {
    if (keywords?.length) {
      const text = keywords.map((k) => k.keyword).join(', ')
      navigator.clipboard.writeText(text)
      toast({ message: 'All keywords copied', type: 'success' })
    }
  }

  // Keyword selection handlers
  const toggleKeywordSelection = (keywordId: string) => {
    setSelectedKeywordIds((prev) => {
      const next = new Set(prev)
      if (next.has(keywordId)) {
        next.delete(keywordId)
      } else {
        next.add(keywordId)
      }
      return next
    })
  }

  const toggleSelectAll = () => {
    if (keywords && keywords.length > 0 && selectedKeywordIds.size === keywords.length) {
      setSelectedKeywordIds(new Set())
    } else {
      setSelectedKeywordIds(new Set(keywords?.map((k) => k.id) || []))
    }
  }

  const handleDeleteSelected = async () => {
    if (selectedKeywordIds.size === 0) return
    if (!window.confirm(`Delete ${selectedKeywordIds.size} selected keyword(s)?`)) return
    const errors: string[] = []
    await Promise.all(
      Array.from(selectedKeywordIds).map(async (id) => {
        try {
          await delKwMutation.mutateAsync(id)
        } catch {
          errors.push(id)
        }
      })
    )
    setSelectedKeywordIds(new Set())
    if (errors.length === 0) {
      toast({ message: `Deleted ${selectedKeywordIds.size} keyword(s)`, type: 'success' })
    } else {
      toast({
        message: `Deleted ${selectedKeywordIds.size - errors.length} of ${selectedKeywordIds.size} keyword(s)`,
        type: 'error',
      })
    }
  }

  // Formatters for human-readable labels
  const formatLabel = (value?: string) => {
    if (!value) return ''
    const map: Record<string, string> = {
      meta_ads: 'Meta Ads',
      social_post: 'Social Post',
      ai_generated: 'AI',
      manual: 'Manual',
      instagram: 'Instagram',
      facebook: 'Facebook',
      linkedin: 'LinkedIn',
      blog: 'Blog',
    }
    return map[value.toLowerCase()] || value.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
  }

  const uniqueHashtags = Array.from(new Set(content?.hashtags || []))

  if (isLoading) {
    return (
      <div className="w-full flex items-center justify-center h-64">
        <RefreshCw className="h-8 w-8 animate-spin text-primary-600 dark:text-primary-400" />
        <p className="ml-2 text-gray-500 dark:text-gray-400">Loading content details...</p>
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
        <p className="text-red-500 mb-2">Failed to load content details (Status: {status || 'unknown'})</p>
        <p className="text-xs text-gray-500 dark:text-gray-400 mb-4">{msg}</p>
        <button
          onClick={() => navigate('/seo')}
          className="btn-secondary"
        >
          Back to List
        </button>
      </div>
    )
  }

  if (!content) {
    return (
      <div className="w-full card p-12 text-center">
        <p className="text-red-500">Content not found</p>
        <button
          onClick={() => navigate('/seo')}
          className="btn-secondary"
        >
          Back to List
        </button>
      </div>
    )
  }

  return (
    <div className="w-full space-y-5 pb-12">
      <SEO title={`SEO Keywords — ${content.title}`} description="Manage SEO keywords for your published post." path={`/seo/${contentId}`} />

      {/* Top Navigation */}
      <div className="flex items-center justify-between">
        <button
          onClick={() => navigate('/seo')}
          className="btn-ghost px-2 py-1.5 inline-flex items-center gap-1.5 text-sm text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-100"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to SEO List
        </button>
        <span className="text-xs font-medium text-gray-500 dark:text-gray-400">
          {keywords?.length || 0} {(keywords?.length || 0) === 1 ? 'keyword' : 'keywords'}
        </span>
      </div>

      {/* Main Minimal Card */}
      <div className="card p-6 space-y-6">
        {/* Post Header */}
        <div className="border-b border-gray-100 dark:border-gray-800 pb-5">
          <h1 className="text-xl font-bold text-gray-900 dark:text-gray-100 mb-2">{content.title}</h1>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-500 dark:text-gray-400">
            <span className="inline-flex items-center gap-1">
              <Tag className="h-3.5 w-3.5 text-gray-400 dark:text-gray-500" />
              {formatLabel(content.type)}
            </span>
            <span className="inline-flex items-center gap-1">
              <Share2 className="h-3.5 w-3.5 text-gray-400 dark:text-gray-500" />
              {content.platforms.map((p) => formatLabel(p)).join(', ')}
            </span>
            <span className="inline-flex items-center gap-1">
              <BarChart3 className="h-3.5 w-3.5 text-gray-400 dark:text-gray-500" />
              {new Date(content.created_at).toLocaleDateString()}
            </span>
          </div>
        </div>

        {/* Hashtags (Compact & Deduplicated) */}
        <div>
          <h2 className="text-xs font-semibold uppercase tracking-wider text-gray-400 dark:text-gray-500 mb-2.5">
            Hashtags from Post
          </h2>
          {uniqueHashtags.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {uniqueHashtags.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  onClick={() => handleCopyKeyword(`#${tag}`)}
                  title="Click to copy hashtag"
                  className="text-xs bg-gray-50 dark:bg-gray-800 hover:bg-primary-50 dark:hover:bg-primary-900/40 text-gray-600 dark:text-gray-400 hover:text-primary-700 dark:hover:text-primary-300 px-2.5 py-1 rounded-full border border-gray-200 dark:border-gray-700 hover:border-primary-200 dark:hover:border-primary-800 transition-colors"
                >
                  #{tag}
                </button>
              ))}
            </div>
          ) : (
            <span className="text-sm text-gray-400 dark:text-gray-500 italic">No hashtags</span>
          )}
        </div>

        {/* SEO Keywords Section */}
        <div className="pt-2 border-t border-gray-100 dark:border-gray-800">
          {/* Section Header + Primary Actions */}
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div>
              <h2 className="text-base font-semibold text-gray-900 dark:text-gray-100">SEO Keywords</h2>
              <p className="text-xs text-gray-500 dark:text-gray-400">
                Click any keyword to copy, or select multiple to remove.
              </p>
            </div>
            <div className="flex items-center gap-2">
              {keywords && keywords.length > 0 && (
                <button
                  type="button"
                  onClick={handleCopyAll}
                  className="btn-secondary text-xs py-1.5 px-3 inline-flex items-center gap-1.5"
                >
                  <Copy className="h-3.5 w-3.5" />
                  Copy All
                </button>
              )}
              <button
                type="button"
                onClick={() => setGenModalOpen(true)}
                className="btn-primary text-xs py-1.5 px-3.5 inline-flex items-center gap-1.5"
                disabled={generating}
              >
                {generating ? (
                  <>
                    <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                    Generating...
                  </>
                ) : (
                  <>
                    <Sparkles className="h-3.5 w-3.5" />
                    Generate AI Keywords
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Manual Add Keyword */}
          <div className="flex flex-col sm:flex-row gap-2 mb-5">
            <input
              type="text"
              value={newKeyword}
              onChange={(e) => setNewKeyword(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && newKeyword.trim() && !addKwMutation.isPending) {
                  e.preventDefault()
                  handleAddKeyword()
                }
              }}
              placeholder="Add a custom keyword..."
              className="input flex-1 text-sm"
            />
            <div className="flex gap-2">
              <select
                value={newKeywordPlatform}
                onChange={(e) => setNewKeywordPlatform(e.target.value)}
                className="input w-auto text-sm"
              >
                <option value="meta_ads">Meta Ads</option>
                <option value="instagram">Instagram</option>
                <option value="facebook">Facebook</option>
                <option value="linkedin">LinkedIn</option>
              </select>
              <button
                type="button"
                onClick={handleAddKeyword}
                disabled={addKwMutation.isPending || !newKeyword.trim()}
                className="btn-primary px-4 text-sm"
              >
                {addKwMutation.isPending ? 'Adding...' : 'Add'}
              </button>
            </div>
          </div>

          {/* Keywords Minimal Chip List */}
          {kwLoading ? (
            <div className="py-8 flex items-center justify-center text-sm text-gray-400 dark:text-gray-500">
              <RefreshCw className="h-4 w-4 animate-spin mr-2" />
              Loading keywords...
            </div>
          ) : !keywords || keywords.length === 0 ? (
            <div className="py-10 px-4 text-center rounded-xl border border-dashed border-gray-200 dark:border-gray-700 bg-gray-50/50 dark:bg-gray-800/50 text-gray-400 dark:text-gray-500">
              <Sparkles className="h-6 w-6 mx-auto mb-2 opacity-50" />
              <p className="text-sm text-gray-500 dark:text-gray-400">No keywords yet.</p>
              <p className="text-xs mt-1">
                Add one above or click <strong>Generate AI Keywords</strong>.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {/* Bulk Selection Bar */}
              <div className="flex items-center justify-between text-xs text-gray-500 dark:text-gray-400 px-1">
                <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={keywords.length > 0 && selectedKeywordIds.size === keywords.length}
                    onChange={toggleSelectAll}
                    className="w-3.5 h-3.5 rounded border-gray-300 dark:border-gray-600 text-primary-600 dark:text-primary-400 focus:ring-primary-500"
                  />
                  <span>
                    Select all ({selectedKeywordIds.size}/{keywords.length})
                  </span>
                </label>
                {selectedKeywordIds.size > 0 && (
                  <button
                    type="button"
                    onClick={handleDeleteSelected}
                    className="inline-flex items-center gap-1 font-medium text-red-600 dark:text-red-400 hover:text-red-700 dark:hover:text-red-300"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Delete selected ({selectedKeywordIds.size})
                  </button>
                )}
              </div>

              {/* Clean Wrapping Word Pills */}
              <div className="flex flex-wrap gap-2">
                {keywords.map((kw) => {
                  const isSelected = selectedKeywordIds.has(kw.id)
                  const metaParts = [
                    formatLabel(kw.source),
                    formatLabel(kw.platform),
                    kw.search_volume ? `SV: ${kw.search_volume}` : null,
                    kw.difficulty ? `KD: ${kw.difficulty}` : null,
                  ].filter(Boolean)

                  return (
                    <div
                      key={kw.id}
                      onClick={() => toggleKeywordSelection(kw.id)}
                      className={clsx(
                        'group inline-flex items-center gap-2 px-3 py-1.5 rounded-full border text-sm transition-all cursor-pointer select-none',
                        isSelected
                          ? 'border border-primary-600 bg-primary-50 dark:bg-primary-900/40 text-primary-900 dark:text-primary-100 ring-1 ring-primary-500/40'
                          : 'border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-800 dark:text-gray-200 hover:border-gray-300 dark:hover:border-gray-600 hover:shadow-sm'
                      )}
                    >

                      {kw.source === 'ai_generated' && (
                        <span title={metaParts.join(' · ')} className="text-primary-500 flex items-center">
                          <Sparkles className="h-3 w-3" />
                        </span>
                      )}

                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); handleCopyKeyword(kw.keyword); }}
                        title={`Click to copy • ${metaParts.join(' · ')}`}
                        className="font-medium text-left hover:text-primary-600 dark:hover:text-primary-400 transition-colors cursor-pointer"
                      >
                        {kw.keyword}
                      </button>

                      <span className="text-[11px] text-gray-400 dark:text-gray-500 hidden sm:inline">
                        {[
                          formatLabel(kw.platform),
                          kw.search_volume ? `SV ${kw.search_volume}` : '',
                          kw.difficulty ? `KD ${kw.difficulty}` : '',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>

                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); handleCopyKeyword(kw.keyword); }}
                        className="p-0.5 rounded-full text-gray-300 hover:text-primary-600 dark:hover:text-primary-400 hover:bg-gray-100 dark:hover:bg-gray-700 opacity-0 group-hover:opacity-100 transition-all"
                        title="Copy keyword"
                        aria-label={`Copy ${kw.keyword}`}
                      >
                        <Copy className="h-3 w-3" />
                      </button>

                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); handleDeleteKeyword(kw.id); }}
                        className="p-0.5 rounded-full text-gray-400 dark:text-gray-500 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/40 transition-colors"
                        title="Delete keyword"
                        aria-label={`Delete ${kw.keyword}`}
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )
                })}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Keyword Generation Modal (Popup - small, won't have sizing issues) */}
      {genModalOpen && (
        <div className="fixed inset-0 !mt-0 z-[100] flex items-center justify-center bg-black/50 backdrop-blur-[2px] p-4">
          <div className="bg-white dark:bg-gray-900 rounded-xl shadow-xl max-w-md w-full overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-gray-200 dark:border-gray-700">
              <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Generate SEO Keywords</h2>
              <button
                type="button"
                onClick={() => setGenModalOpen(false)}
                className="text-gray-400 dark:text-gray-500 hover:text-gray-600 dark:hover:text-gray-400"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-6 space-y-4">
              <p className="text-sm text-gray-600 dark:text-gray-400">
                Generate AI-powered SEO keywords from your content. The AI will analyze your post/blog text,
                source document, and target audience to suggest keywords for your Meta Ads campaigns.
              </p>

              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                  Additional Context / Prompt (optional)
                </label>
                <textarea
                  value={genPrompt}
                  onChange={(e) => setGenPrompt(e.target.value)}
                  rows={3}
                  placeholder="e.g., target small business owners, focus on CRM automation benefits..."
                  className="input"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                  Source Document Context (optional)
                </label>
                <textarea
                  value={genSourceContext}
                  onChange={(e) => setGenSourceContext(e.target.value)}
                  rows={3}
                  placeholder="Paste any additional source text or competitor notes..."
                  className="input"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                  Number of Keywords
                </label>
                <input
                  type="number"
                  value={genNumKeywords === 0 ? '' : genNumKeywords}
                  onChange={(e) => {
                    const v = parseInt(e.target.value)
                    setGenNumKeywords(Number.isNaN(v) || v < 0 ? 0 : Math.min(v, 100))
                  }}
                  max={100}
                  placeholder="0"
                  className="input w-24"
                />
                <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">How many SEO keywords to generate (1–100).</p>
              </div>

              <div className="flex justify-end gap-3 pt-2 border-t border-gray-100 dark:border-gray-800">
                <button
                  type="button"
                  onClick={() => setGenModalOpen(false)}
                  className="btn-secondary"
                  disabled={generating}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleGenerateKeywords}
                  disabled={generating}
                  className="btn-primary"
                >
                  {generating ? (
                    <>
                      <RefreshCw className="h-4 w-4 animate-spin mr-2" />
                      Generating...
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-4 w-4 mr-2" />
                      Generate Keywords
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
