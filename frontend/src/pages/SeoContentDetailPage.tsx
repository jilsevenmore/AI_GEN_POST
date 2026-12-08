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
  const [generating, setGenerating] = useState(false)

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
    setGenerating(true)
    genMutation.mutate({
      content_id: contentId,
      prompt: genPrompt.trim() || undefined,
      source_context: genSourceContext.trim() || undefined,
      platforms: content?.platforms || [],
      regenerate: false,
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

  if (isLoading) {
    return (
      <div className="w-full flex items-center justify-center h-64">
        <RefreshCw className="h-8 w-8 animate-spin text-primary-600" />
        <p className="ml-2 text-gray-500">Loading content details...</p>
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
        <p className="text-xs text-gray-500 mb-4">{msg}</p>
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
    <div className="w-full space-y-6 pb-12">
      <SEO title={`SEO Keywords — ${content.title}`} description="Manage SEO keywords for your published post." path={`/seo/${contentId}`} />

      {/* Header */}
      <div className="flex items-center justify-between mb-6">
        <div>
          <button
            onClick={() => navigate('/seo')}
            className="btn-ghost p-2 inline-flex items-center gap-2"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to SEO List
          </button>
        </div>
        <div className="flex items-center gap-3">
          <span className={`badge ${content.type === 'blog' ? 'badge-blue-100 text-blue-700' : 'badge-purple-100 text-purple-700'}`}>
            {content.type.charAt(0).toUpperCase() + content.type.slice(1)}
          </span>
          <span className="badge badge-primary">{keywords?.length || 0} keywords</span>
        </div>
      </div>

      {/* Content Details Card */}
      <div className="card mb-6">
        <div className="p-6">
          <h2 className="text-xl font-bold text-gray-900 mb-2">{content.title}</h2>
          <div className="flex items-center gap-4 text-sm text-gray-600 mb-4">
            <span><Tag className="h-3 w-3 mr-1" /> {content.type.charAt(0).toUpperCase() + content.type.slice(1)}</span>
            <span><Share2 className="h-3 w-3 mr-1" /> {content.platforms.map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join(', ')}</span>
            <span><BarChart3 className="h-3 w-3 mr-1" /> {new Date(content.created_at).toLocaleDateString()}</span>
          </div>

          {/* Hashtags Section */}
          <div className="mb-6">
            <h3 className="font-semibold text-gray-900 mb-3">Hashtags from Post</h3>
            <div className="flex flex-wrap gap-2">
              {content.hashtags.length > 0 ? (
                content.hashtags.map((tag) => (
                  <span key={tag} className="text-sm bg-primary-50 text-primary-700 px-3 py-1.5 rounded border border-primary-100">
                    #{tag}
                  </span>
                ))
              ) : (
                <span className="text-sm text-gray-400 italic">No hashtags</span>
              )}
            </div>
          </div>

          {/* Keywords Section */}
          <div>
            <h3 className="font-semibold text-gray-900 mb-3">SEO Keywords for Meta Ads</h3>
            <p className="text-sm text-gray-500 mb-4">
              Use these keywords in your Meta Ads campaigns to target your audience
            </p>

            {/* Manual Add Keyword */}
            <div className="flex gap-2 mb-6">
              <input
                type="text"
                value={newKeyword}
                onChange={(e) => setNewKeyword(e.target.value)}
                placeholder="Add a custom keyword..."
                className="input flex-1"
              />
              <select
                value={newKeywordPlatform}
                onChange={(e) => setNewKeywordPlatform(e.target.value)}
                className="input w-auto"
              >
                <option value="meta_ads">Meta Ads</option>
                <option value="instagram">Instagram</option>
                <option value="facebook">Facebook</option>
                <option value="linkedin">LinkedIn</option>
              </select>
              <button
                onClick={handleAddKeyword}
                disabled={addKwMutation.isPending || !newKeyword.trim()}
                className="btn-primary px-4"
              >
                {addKwMutation.isPending ? 'Adding...' : 'Add'}
              </button>
            </div>

            {/* Keywords Grid */}
            <div className="mb-6">
              {keywords?.length === 0 && !kwLoading ? (
                <div className="p-8 text-center text-gray-400">
                  <Sparkles className="h-8 w-8 mx-auto mb-3 opacity-50" />
                  <p>No keywords yet.</p>
                  <p className="text-xs mt-1">
                    Click <strong>Generate AI Keywords</strong> to create SEO keywords from your content.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
                  {keywords?.map((kw) => (
                    <div
                      key={kw.id}
                      className="p-3 rounded-lg border border-gray-200 bg-white flex items-center justify-between"
                    >
                      <div className="flex-1 min-w-0">
                        <span className="text-sm font-medium text-gray-900 truncate block" title={kw.keyword}>
                          {kw.keyword}
                        </span>
                        <div className="flex items-center gap-1 mt-1">
                          <span className="text-xs px-1.5 py-0.5 rounded bg-gray-100 text-gray-600">
                            {kw.source}
                          </span>
                          <span className="text-xs px-1.5 py-0.5 rounded bg-primary-50 text-primary-700 border border-primary-100">
                            {kw.platform}
                          </span>
                          {kw.search_volume && (
                            <span className="text-xs px-1.5 py-0.5 rounded bg-gray-100 text-gray-600">
                              SV: {kw.search_volume}
                            </span>
                          )}
                          {kw.difficulty && (
                            <span className="text-xs px-1.5 py-0.5 rounded bg-gray-100 text-gray-600">
                              KD: {kw.difficulty}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 ml-2">
                        <button
                          onClick={() => handleCopyKeyword(kw.keyword)}
                          className="text-gray-400 hover:text-primary-600 p-1"
                          title="Copy"
                        >
                          <Copy className="h-3 w-3" />
                        </button>
                        <button
                          onClick={() => handleDeleteKeyword(kw.id)}
                          className="text-gray-400 hover:text-red-600 p-1"
                          title="Delete"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Generate AI Keywords Button */}
            <div className="flex justify-end">
              <button
                onClick={() => setGenModalOpen(true)}
                className="btn-primary py-2.5 px-6"
                disabled={generating}
              >
                {generating ? (
                  <>
                    <RefreshCw className="h-4 w-4 animate-spin mr-2" />
                    Generating...
                  </>
                ) : (
                  <>
                    <Sparkles className="h-4 w-4 mr-2" />
                    Generate AI Keywords
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Keyword Generation Modal (Popup - small, won't have sizing issues) */}
      {genModalOpen && (
        <div className="fixed inset-0 !mt-0 z-[100] flex items-center justify-center bg-black/50 backdrop-blur-[2px] p-4">
          <div className="bg-white rounded-xl shadow-xl max-w-md w-full overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-gray-200">
              <h2 className="text-lg font-semibold text-gray-900">Generate SEO Keywords</h2>
              <button
                type="button"
                onClick={() => setGenModalOpen(false)}
                className="text-gray-400 hover:text-gray-600"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-6 space-y-4">
              <p className="text-sm text-gray-600">
                Generate AI-powered SEO keywords from your content. The AI will analyze your post/blog text,
                source document, and target audience to suggest keywords for your Meta Ads campaigns.
              </p>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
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
                <label className="block text-sm font-medium text-gray-700 mb-1">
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

              <div className="flex justify-end gap-3 pt-2 border-t border-gray-100">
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
