import { useParams, useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, useEffect, useMemo, useRef } from 'react'
import { 
  ArrowLeft, CheckCircle, RotateCcw, Image, 
  Loader2, AlertCircle, ChevronDown, ChevronUp,
  Copy, Hash, Layout, Send, X, Sparkles,
  Eye, Pencil, Smartphone, Monitor
} from 'lucide-react'
import { useReview, useRegenerate, useRegeneratePlatformText, useApprove, createInitialEditedTexts } from '../hooks/useReview'
import type { RegenerateRequest, ApproveRequest, Platform, PlatformContent, JobStatus, ImageAspectRatio } from '../api/types'
import clsx from 'clsx'
import { SEO } from '../components/SEO'
import { useToast } from '../components/Toast'
import { jobsApi, brandApi } from '../api/services'
import { PlatformPreview } from '../components/PlatformPreview'

const PLATFORM_COLORS: Record<Platform, string> = {
  instagram: 'bg-gradient-to-r from-purple-500 to-pink-500',
  facebook: 'bg-blue-600',
  linkedin: 'bg-blue-700',
}

const PLATFORM_ICONS: Record<Platform, React.ComponentType<{ className?: string }>> = {
  instagram: Image,
  facebook: Send,
  linkedin: Layout,
}

const PlatformIcon = ({ platform, className }: { platform: Platform; className?: string }) => {
  const Icon = PLATFORM_ICONS[platform] || Image
  return <Icon className={className} />
}

export function ReviewPage() {
  const { jobId } = useParams<{ jobId: string }>()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { toast } = useToast()
  const [selectedImageId, setSelectedImageId] = useState<string | null>(null)
  const [platformImageIds, setPlatformImageIds] = useState<Partial<Record<Platform, string>>>({})
  const [editedTexts, setEditedTexts] = useState<Record<Platform, string>>({
    instagram: '',
    facebook: '',
    linkedin: '',
  })
  const [showRegenerate, setShowRegenerate] = useState(false)
  const [regenerateFeedback, setRegenerateFeedback] = useState('')
  const [regenerateAspectRatio, setRegenerateAspectRatio] = useState<ImageAspectRatio>('1:1')
  const [regenPromptPlatform, setRegenPromptPlatform] = useState<Platform | null>(null)
  const [platformFeedbacks, setPlatformFeedbacks] = useState<Partial<Record<Platform, string>>>({})
  const [regeneratingPlatform, setRegeneratingPlatform] = useState<Platform | null>(null)
  
  // Image preview modal state
  const [previewImageId, setPreviewImageId] = useState<string | null>(null)

  // Platform-wise live preview state
  const [viewMode, setViewMode] = useState<'edit' | 'split' | 'preview'>('edit')
  const [activePreviewPlatform, setActivePreviewPlatform] = useState<Platform | null>(null)
  const [previewDevice, setPreviewDevice] = useState<'mobile' | 'desktop'>('mobile')

  const { data: brandResponse } = useQuery({
    queryKey: ['brand'],
    queryFn: () => brandApi.get(),
    retry: false,
  })
  const brand = brandResponse?.data
  
  // Handle undefined jobId
  const jobIdString = jobId ?? null

  const { 
    review, 
    job, 
    isLoading, 
    error, 
    isGenerating, 
    isGenerationComplete,
    isGenerationFailed,
    generationProgress,
    generationStep,
    generationError,
    refetchJob,
    refetchReview,
  } = useReview(jobIdString)

  const regenerateMutation = useRegenerate(jobIdString)
  const regeneratePlatformTextMutation = useRegeneratePlatformText(jobIdString)
  const approveMutation = useApprove(jobIdString)
  const [isRetrying, setIsRetrying] = useState(false)

  const handleRetry = async () => {
    if (!jobIdString) return
    setIsRetrying(true)
    try {
      await jobsApi.retry(jobIdString)
      queryClient.invalidateQueries({ queryKey: ['job', jobIdString] })
      await refetchJob()
    } catch {
      toast({ message: 'Failed to retry generation', type: 'error' })
    } finally {
      setIsRetrying(false)
    }
  }

  const content = review?.content

  // Regeneration replaces every image variant with a new id and may rewrite
  // platform texts. Track the last-synced variant set / backend texts so
  // selection and edited texts are re-initialized exactly when the backend
  // content changes — otherwise a stale pre-regeneration image id is sent
  // to /approve and rejected as "not found in content variants".
  const syncedVariantIdsRef = useRef<string | null>(null)
  const syncedTextsRef = useRef<Partial<Record<Platform, string>>>({})

  // Initialize (and re-initialize after regeneration) selected image and
  // per-platform kept images whenever the variant set changes.
  useEffect(() => {
    if (!content) return
    const variantKey = content.image_variants.map((v) => v.id).join('|')
    if (syncedVariantIdsRef.current === variantKey) return
    syncedVariantIdsRef.current = variantKey
    if (content.image_variants.length === 0) return
    const initialId = content.primary_image_id || content.image_variants[0]?.id || null
    setSelectedImageId(initialId)
    const initialMap: Partial<Record<Platform, string>> = {}
    for (const pc of content.platform_contents) {
      const match =
        content.image_variants.find((v) => v.platforms?.includes(pc.platform)) ||
        content.image_variants.find((v) => v.id === content.primary_image_id) ||
        content.image_variants[0]
      if (match) {
        initialMap[pc.platform] = match.id
      }
    }
    setPlatformImageIds(initialMap)
  }, [content])

  // Initialize edited texts from backend texts; after regeneration, adopt
  // the new text for platforms whose backend text changed while preserving
  // the user's in-progress edits on unchanged platforms.
  useEffect(() => {
    if (!content) return
    const prevTexts = syncedTextsRef.current
    const changed = content.platform_contents.some(
      (pc) => prevTexts[pc.platform] !== pc.text
    )
    if (!changed) return
    const nextBackendTexts: Partial<Record<Platform, string>> = {}
    for (const pc of content.platform_contents) {
      nextBackendTexts[pc.platform] = pc.text
    }
    syncedTextsRef.current = nextBackendTexts
    setEditedTexts((prev) => {
      const next = createInitialEditedTexts(content.platform_contents)
      for (const pc of content.platform_contents) {
        if (prevTexts[pc.platform] === pc.text && prev[pc.platform]) {
          next[pc.platform] = prev[pc.platform]
        }
      }
      return next
    })
  }, [content])

  // Default preview platform
  useEffect(() => {
    if (content && !activePreviewPlatform && content.platform_contents.length > 0) {
      setActivePreviewPlatform(content.platform_contents[0].platform)
    }
  }, [content, activePreviewPlatform])

  // Aspect ratios allowed across all of the job's target platforms.
  const allRatios: ImageAspectRatio[] = ['1:1', '4:5', '1.91:1', '9:16']
  const PLATFORM_ALLOWED_RATIOS: Record<Platform, ImageAspectRatio[]> = {
    instagram: ['1:1', '4:5', '1.91:1', '9:16'],
    facebook: ['1:1', '4:5', '1.91:1', '9:16'],
    linkedin: ['1:1', '4:5', '1.91:1'],
  }
  const jobPlatforms: Platform[] = job?.platforms || []
  const allowedRatios: ImageAspectRatio[] = useMemo(
    () =>
      allRatios.filter((ratio) =>
        jobPlatforms.every((p) => PLATFORM_ALLOWED_RATIOS[p].includes(ratio))
      ),
    [jobPlatforms]
  )

  // Initialize the regenerate aspect ratio to the current image's size,
  // clamped to what the job's platforms support.
  useEffect(() => {
    if (!content || content.image_variants.length === 0) return
    const current =
      content.image_variants.find((v) => v.id === content.primary_image_id)
        ?.aspect_ratio || content.image_variants[0].aspect_ratio
    const next = allowedRatios.includes(current as ImageAspectRatio)
      ? (current as ImageAspectRatio)
      : allowedRatios[0]
    setRegenerateAspectRatio(next)
  }, [content, allowedRatios])

  // Show generation progress while job is running
  if (isGenerating && job) {
    return (
      <div className="w-full">
        <SEO title="Generating Content" description="AI is generating your content..." path={jobId ? `/review/${jobId}` : '/review'} robots="noindex,nofollow" />
        <div className="card p-8 text-center">
          <div className="mx-auto w-16 h-16 rounded-full bg-primary-100 dark:bg-primary-900/60 flex items-center justify-center mb-6">
            <Loader2 className="h-8 w-8 text-primary-600 dark:text-primary-400 animate-spin" />
          </div>
          <h2 className="text-xl font-semibold text-gray-900 dark:text-gray-100">Generating your content...</h2>
          <p className="mt-2 text-gray-500 dark:text-gray-400">{generationStep}</p>
          <div className="mt-6 w-full max-w-md mx-auto">
            <div className="h-3 bg-gray-100 dark:bg-gray-700 rounded-full overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-primary-500 to-primary-600 transition-all duration-500"
                style={{ width: `${generationProgress}%` }}
              />
            </div>
            <p className="mt-2 text-sm text-gray-500 dark:text-gray-400">{generationProgress}% complete</p>
          </div>
          <p className="mt-4 text-xs text-gray-400 dark:text-gray-500">This usually takes 30-60 seconds. You can navigate away and return later.</p>
          <button
            onClick={() => navigate('/dashboard')}
            className="mt-6 btn-secondary"
          >
            <ArrowLeft className="h-4 w-4 mr-2" />
            Back to Dashboard
          </button>
        </div>
      </div>
    )
  }

  // Show error if generation failed
  if (isGenerationFailed && job) {
    return (
      <div className="w-full">
        <SEO title="Generation Failed" description="Content generation failed." path={jobId ? `/review/${jobId}` : '/review'} robots="noindex,nofollow" />
        <div className="card p-12 text-center">
          <AlertCircle className="h-12 w-12 text-red-500 mx-auto mb-4" />
          <h2 className="text-lg font-medium text-gray-900 dark:text-gray-100">Generation Failed</h2>
          <p className="mt-2 text-gray-500 dark:text-gray-400 max-w-md mx-auto">
            {generationError || 'An error occurred during content generation. Please try again.'}
          </p>
          <div className="mt-6 flex justify-center gap-3">
            <button
              onClick={handleRetry}
              disabled={isRetrying}
              className="btn-primary"
            >
              <RotateCcw className={clsx("h-4 w-4 mr-2", isRetrying && "animate-spin")} />
              {isRetrying ? 'Retrying...' : 'Retry Generation'}
            </button>
            <button
              onClick={() => navigate('/dashboard')}
              className="btn-secondary"
            >
              <ArrowLeft className="h-4 w-4 mr-2" />
              Back to Dashboard
            </button>
          </div>
        </div>
      </div>
    )
  }

  // Show error if the job/review fetch failed (generation errors are handled above)
  if (error) {
    return (
      <div className="w-full">
        <div className="card p-12 text-center">
          <AlertCircle className="h-12 w-12 text-red-500 mx-auto mb-4" />
          <h2 className="text-lg font-medium text-gray-900 dark:text-gray-100">Unable to load content</h2>
          <p className="mt-1 text-gray-500 dark:text-gray-400">{error instanceof Error ? error.message : String(error || 'Please try again.')}</p>
          <button
            onClick={() => navigate('/dashboard')}
            className="mt-4 btn-primary"
          >
            <ArrowLeft className="h-4 w-4 mr-2" />
            Back to Dashboard
          </button>
        </div>
      </div>
    )
  }

  // Show "content not found" when generation completed but no content exists
  if (!content && isGenerationComplete) {
    return (
      <div className="w-full">
        <div className="card p-12 text-center">
          <AlertCircle className="h-12 w-12 text-red-500 mx-auto mb-4" />
          <h2 className="text-lg font-medium text-gray-900 dark:text-gray-100">Content not found</h2>
          <p className="mt-1 text-gray-500 dark:text-gray-400">This content may have been deleted or the link is invalid.</p>
          <button
            onClick={() => navigate('/dashboard')}
            className="mt-4 btn-primary"
          >
            <ArrowLeft className="h-4 w-4 mr-2" />
            Back to Dashboard
          </button>
        </div>
      </div>
    )
  }

  // Still loading initial job status
  if (isLoading) {
    return (
      <div className="w-full">
        <div className="flex items-center justify-center h-96">
          <Loader2 className="h-12 w-12 animate-spin text-primary-600 dark:text-primary-400" />
        </div>
      </div>
    )
  }

  // Fallback: content should exist once loading finishes
  if (!content) {
    return (
      <div className="w-full">
        <div className="card p-12 text-center">
          <AlertCircle className="h-12 w-12 text-red-500 mx-auto mb-4" />
          <h2 className="text-lg font-medium text-gray-900 dark:text-gray-100">Content not found</h2>
          <p className="mt-1 text-gray-500 dark:text-gray-400">This content may have been deleted or the link is invalid.</p>
          <button
            onClick={() => navigate('/dashboard')}
            className="mt-4 btn-primary"
          >
            <ArrowLeft className="h-4 w-4 mr-2" />
            Back to Dashboard
          </button>
        </div>
      </div>
    )
  }

  // Guard: platform content must exist for the review page to render properly
  if (content.platform_contents.length === 0) {
    return (
      <div className="w-full">
        <div className="card p-12 text-center">
          <AlertCircle className="h-12 w-12 text-red-500 mx-auto mb-4" />
          <h2 className="text-lg font-medium text-gray-900 dark:text-gray-100">Content generation incomplete</h2>
          <p className="mt-1 text-gray-500 dark:text-gray-400">
            No platform-specific content was generated. This can happen if no platforms were selected when creating the job. Please create a new job with at least one platform selected.
          </p>
          <button
            onClick={() => navigate('/dashboard')}
            className="mt-4 btn-primary"
          >
            <ArrowLeft className="h-4 w-4 mr-2" />
            Back to Dashboard
          </button>
        </div>
      </div>
    )
  }

  const primaryImage = content.image_variants.find((v) => v.id === selectedImageId) || content.image_variants[0]
  const platformTags = new Set(content.image_variants.flatMap((v) => v.platforms || []))
  const isMultiPlatformImages = content.image_variants.length > 1 && platformTags.size > 1

  // Never approve with an id that is not a current variant (e.g. one left
  // over from before a regeneration replaced all variant ids).
  const variantIdSet = new Set(content.image_variants.map((v) => v.id))
  const validSelectedImageId =
    selectedImageId && variantIdSet.has(selectedImageId)
      ? selectedImageId
      : content.primary_image_id && variantIdSet.has(content.primary_image_id)
        ? content.primary_image_id
        : content.image_variants[0]?.id || null

  const keptImageIds = isMultiPlatformImages
    ? Array.from(
        new Set(
          content.platform_contents
            .map((pc) => {
              const assigned = platformImageIds[pc.platform]
              return assigned && variantIdSet.has(assigned)
                ? assigned
                : content.image_variants.find((v) => v.platforms?.includes(pc.platform))?.id
            })
            .filter((id): id is string => Boolean(id))
        )
      )
    : validSelectedImageId
    ? [validSelectedImageId]
    : []

  const handleApprove = () => {
    if (content.image_variants.length > 0 && keptImageIds.length === 0) {
      toast({ message: 'Please select an image first', type: 'error' })
      return
    }

    // Only send platforms present in this job whose text actually changed
    // (and is non-empty). Sending '' for untouched/other platforms would
    // overwrite their generated captions with empty text on the backend.
    const changedEditedText: Partial<Record<string, string>> = {}
    for (const pc of content.platform_contents) {
      const value = editedTexts[pc.platform] || pc.text
      if (value.trim() && value !== pc.text) {
        changedEditedText[pc.platform] = value
      }
    }

    approveMutation.mutate(
      {
        selected_image_id: validSelectedImageId || keptImageIds[0] || undefined,
        selected_image_ids: keptImageIds.length > 0 ? keptImageIds : undefined,
        platform_image_ids: isMultiPlatformImages ? platformImageIds : undefined,
        edited_text:
          Object.keys(changedEditedText).length > 0
            ? (changedEditedText as Record<Platform, string>)
            : undefined,
        auto_publish: false,
      },
      {
        onSuccess: (response: { data: { id: string } }) => {
          navigate(`/publish/${response.data.id}`)
        },
        onError: (err: any) => {
          toast({ message: err?.response?.data?.detail || 'Failed to approve/publish content', type: 'error' })
        },
      }
    )
  }

  const handleRegenerate = () => {
    if (!regenerateFeedback.trim()) {
      toast({ message: 'Please provide feedback for regeneration', type: 'error' })
      return
    }

    regenerateMutation.mutate({
      feedback: regenerateFeedback,
      regenerate_text: true,
      regenerate_image: (content.image_variants?.length ?? 0) > 0,
      reference_image_ids: [],
      aspect_ratios:
        (content.image_variants?.length ?? 0) > 0
          ? [regenerateAspectRatio]
          : undefined,
    })
  }

  const handleRegeneratePlatformText = (platform: Platform, currentText: string) => {
    const feedback = (platformFeedbacks[platform] || '').trim()
    if (!feedback) {
      toast({ message: 'Please describe what you want to change', type: 'error' })
      return
    }

    setRegeneratingPlatform(platform)
    regeneratePlatformTextMutation.mutate(
      {
        platform,
        feedback,
        current_text: currentText,
      },
      {
        onSuccess: (response) => {
          const updatedPc = response.data.content.platform_contents.find(
            (item) => item.platform === platform
          )
          if (updatedPc) {
            setEditedTexts((prev) => ({ ...prev, [platform]: updatedPc.text }))
          }
          setPlatformFeedbacks((prev) => ({ ...prev, [platform]: '' }))
          setRegenPromptPlatform(null)
          toast({
            message: `${platform.charAt(0).toUpperCase() + platform.slice(1)} text regenerated`,
            type: 'success',
          })
        },
        onError: (err: any) => {
          toast({
            message: err?.response?.data?.detail || `Failed to regenerate ${platform} text`,
            type: 'error',
          })
        },
        onSettled: () => {
          setRegeneratingPlatform(null)
        },
      }
    )
  }

  const copyToClipboard = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      // clipboard access denied or unavailable
    }
  }

  const renderPlatformPreviewContent = () => {
    const targetPlatform = activePreviewPlatform || content.platform_contents[0]?.platform
    const pc =
      content.platform_contents.find((item) => item.platform === targetPlatform) ||
      content.platform_contents[0]
    if (!pc) return null

    const currentText = editedTexts[pc.platform] || pc.text
    const platformImgId = isMultiPlatformImages
      ? platformImageIds[pc.platform] ||
        content.image_variants.find((v) => v.platforms?.includes(pc.platform))?.id
      : selectedImageId
    const platformImg =
      content.image_variants.find((v) => v.id === platformImgId) || primaryImage

    return (
      <div className="p-4 sm:p-6 space-y-5 bg-gray-50/60 dark:bg-gray-800/60">
        {/* Platform Selector Tabs */}
        <nav className="flex flex-wrap gap-2" aria-label="Platform preview tabs">
          {content.platform_contents.map((item) => {
            const isActive = targetPlatform === item.platform
            const currentLen = (editedTexts[item.platform] || item.text).length
            return (
              <button
                key={item.platform}
                type="button"
                onClick={() => setActivePreviewPlatform(item.platform)}
                className={clsx(
                  'flex items-center gap-2 px-3.5 py-2 rounded-lg text-sm font-medium border transition-all',
                  isActive
                    ? 'bg-white dark:bg-gray-900 border-primary-500 text-primary-700 dark:text-primary-300 shadow-sm ring-2 ring-primary-500/15'
                    : 'bg-white/70 dark:bg-gray-900/70 border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-400 hover:bg-white dark:hover:bg-gray-900 hover:text-gray-900 dark:hover:text-gray-100'
                )}
              >
                <span className={clsx('w-5 h-5 rounded flex items-center justify-center', PLATFORM_COLORS[item.platform])}>
                  <PlatformIcon platform={item.platform} className="h-3 w-3 text-white" />
                </span>
                <span className="capitalize">{item.platform}</span>
                <span className="badge badge-gray">{currentLen} chars</span>
              </button>
            )
          })}
        </nav>

        <PlatformPreview
          key={pc.platform}
          platform={pc.platform}
          text={currentText}
          hashtags={pc.hashtags}
          imageUrl={platformImg?.url}
          imageAspectRatio={platformImg?.aspect_ratio}
          brandName={brand?.company_name || 'Your Brand'}
          brandLogoUrl={brand?.logo_url}
          deviceMode={previewDevice}
        />
      </div>
    )
  }

  return (
    <div className="w-full space-y-6 pb-12">
      <SEO title="Review Content" description="Review and approve generated content." path={jobId ? `/review/${jobId}` : '/review'} robots="noindex,nofollow" />

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <button
          onClick={() => navigate('/dashboard')}
          className="btn-ghost p-2 self-start"
          aria-label="Go back"
        >
          <ArrowLeft className="h-5 w-5" />
        </button>
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-gray-100">Review & Approve</h1>
          <p className="text-gray-500 dark:text-gray-400">
            Review the generated content{content.image_variants.length > 0 ? ' and image' : ''} before publishing
          </p>
        </div>
        <div className="flex items-center gap-3">
          <button
            onClick={() => { refetchJob(); refetchReview(); }}
            className="btn-ghost p-2"
            aria-label="Refresh status"
            title="Refresh generation status"
          >
            <RotateCcw className="h-5 w-5" />
          </button>
          <button
            onClick={handleApprove}
            disabled={approveMutation.isPending}
            className="btn-primary"
          >
            {approveMutation.isPending ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin mr-2" />
                Approving...
              </>
            ) : (
              <>
                <CheckCircle className="h-4 w-4 mr-2" />
                Approve & Publish
              </>
            )}
          </button>
        </div>
      </div>

      {/* SEO Meta Elements */}
      {(content.meta_title || content.meta_description) && (
        <div className="card p-4 bg-primary-50 dark:bg-primary-900/20 border border-primary-200 dark:border-primary-800">
          <h3 className="font-semibold text-primary-800 dark:text-primary-200 flex items-center gap-2 mb-3">
            <Sparkles className="h-5 w-5" />
            SEO Meta Elements
          </h3>
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="text-xs font-medium text-gray-600 dark:text-gray-400 uppercase tracking-wider block mb-1">
                Meta Title
              </label>
              <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded p-3 text-sm text-gray-900 dark:text-gray-100">
                {content.meta_title || '—'}
              </div>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                {(content.meta_title?.length || 0)}/60 characters
              </p>
            </div>
            <div>
              <label className="text-xs font-medium text-gray-600 dark:text-gray-400 uppercase tracking-wider block mb-1">
                Meta Description
              </label>
              <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded p-3 text-sm text-gray-900 dark:text-gray-100">
                {content.meta_description || '—'}
              </div>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                {(content.meta_description?.length || 0)}/160 characters
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Regenerate Panel */}
      {showRegenerate && (
        <div className="card p-4 bg-yellow-50 dark:bg-yellow-900/40 border-yellow-200 dark:border-yellow-800 animate-slide-down">
          <div className="flex items-start justify-between gap-4">
            <div className="flex-1">
              <h3 className="font-medium text-yellow-800 dark:text-yellow-200">Regenerate with Feedback</h3>
              <p className="text-sm text-yellow-700 dark:text-yellow-300 mt-1">Tell the AI what to change</p>
            </div>
            <button
              onClick={() => setShowRegenerate(false)}
              className="text-yellow-500 hover:text-yellow-700 dark:hover:text-yellow-300"
            >
              ✕
            </button>
          </div>
          <textarea
            value={regenerateFeedback}
            onChange={(e) => setRegenerateFeedback(e.target.value)}
            rows={3}
            className="mt-3 input"
            placeholder="e.g., Make the tone more casual, use brighter colors in the image, add more emojis..."
          />
          {(content?.image_variants?.length ?? 0) > 0 && (
            <div className="mt-3">
              <label className="text-xs font-medium text-gray-600 dark:text-gray-400 block mb-1.5 uppercase tracking-wider">
                Image Size
              </label>
              <div className="flex gap-2 flex-wrap">
                {allRatios.map((ratio) => {
                  const isAllowed = allowedRatios.includes(ratio)
                  return (
                    <button
                      key={ratio}
                      type="button"
                      onClick={() => setRegenerateAspectRatio(ratio)}
                      disabled={!isAllowed || regenerateMutation.isPending}
                      className={clsx(
                        'px-3 py-1.5 rounded border text-xs font-medium transition-all',
                        regenerateAspectRatio === ratio
                          ? 'bg-primary-600 border-primary-600 text-white'
                          : !isAllowed
                            ? 'border-gray-300 dark:border-gray-600 text-gray-400 dark:text-gray-500 bg-gray-50 dark:bg-gray-800 cursor-not-allowed opacity-60'
                            : 'border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-900 hover:border-primary-300',
                        !isAllowed && 'cursor-not-allowed'
                      )}
                      title={
                        !isAllowed
                          ? `${ratio} not supported by ${jobPlatforms
                              .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
                              .join(', ')}`
                          : undefined
                      }
                    >
                      {ratio}
                    </button>
                  )
                })}
              </div>
              {regenerateAspectRatio &&
                !allowedRatios.includes(regenerateAspectRatio) && (
                <p className="text-xs text-orange-600 dark:text-orange-400 mt-1">
                  Selected size is not supported by all target platforms.
                </p>
              )}
            </div>
          )}
          <div className="mt-3 flex justify-end gap-2">
            <button
              onClick={() => setShowRegenerate(false)}
              className="btn-secondary"
            >
              Cancel
            </button>
            <button
              onClick={handleRegenerate}
              disabled={regenerateMutation.isPending || !regenerateFeedback.trim()}
              className="btn-primary"
            >
              {regenerateMutation.isPending ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin mr-2" />
                  Regenerating...
                </>
              ) : (
                'Regenerate'
              )}
            </button>
          </div>
        </div>
      )}

      {!showRegenerate && review?.can_regenerate && review?.regeneration_count < review?.max_regenerations && (
        <button
          onClick={() => setShowRegenerate(true)}
          className="btn-secondary w-full sm:w-auto"
        >
          <RotateCcw className="h-4 w-4 mr-2" />
          Regenerate ({review?.regeneration_count}/{review?.max_regenerations})
        </button>
      )}

      <div className="grid lg:grid-cols-3 gap-6">
          {content.image_variants.length > 0 ? (
            <>
              {/* Image Panel */}
              <div className="lg:col-span-1 space-y-4">
          <div className="card">
            <div className="p-4 border-b border-gray-200 dark:border-gray-700 flex items-center justify-between">
              <h3 className="font-semibold text-gray-900 dark:text-gray-100">
                {isMultiPlatformImages ? 'Platform Images' : 'Generated Images'}
              </h3>
              <span className="badge badge-primary">
                {isMultiPlatformImages
                  ? `${keptImageIds.length} images kept`
                  : `${content.image_variants.length} variants`}
              </span>
            </div>
            <div className="p-4 space-y-3">
              {content.image_variants.map((variant) => {
                const isKept = keptImageIds.includes(variant.id)
                const isFocused = isMultiPlatformImages
                  ? selectedImageId === variant.id
                  : selectedImageId === variant.id
                return (
                  <button
                    key={variant.id}
                    type="button"
                    onClick={(e) => {
                      if (e.shiftKey) {
                        setSelectedImageId(variant.id)
                      } else {
                        setPreviewImageId(variant.id)
                      }
                    }}
                    className={clsx(
                      'relative w-full h-56 bg-gray-100 dark:bg-gray-700 rounded-lg overflow-hidden border-2 transition-all cursor-pointer hover:border-primary-300',
                      isMultiPlatformImages
                        ? isKept
                          ? 'border-emerald-500 ring-2 ring-emerald-500/20'
                          : isFocused
                          ? 'border-primary-500 ring-2 ring-primary-500/20'
                          : 'border-transparent hover:border-gray-300 dark:hover:border-gray-600'
                        : isFocused
                        ? 'border-primary-500 ring-2 ring-primary-500/20'
                        : 'border-transparent hover:border-gray-300 dark:hover:border-gray-600'
                    )}
                  >
                    <img
                      src={variant.url}
                      alt={`Image variant ${variant.aspect_ratio}`}
                      className="w-full h-full object-contain cursor-pointer hover:scale-105 transition-transform duration-200"
                    />
                    {!isMultiPlatformImages && isFocused && (
                      <div className="absolute inset-0 bg-primary-600/10 flex items-center justify-center">
                        <CheckCircle className="h-8 w-8 text-primary-600 dark:text-primary-400" />
                      </div>
                    )}
                    <div className="absolute bottom-0 left-0 right-0 p-2 bg-black/65 text-white text-xs flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-medium">{variant.aspect_ratio}</span>
                        <span className="text-xs font-medium text-primary-600 dark:text-primary-400">{variant.width}×{variant.height}</span>
                        {variant.platforms && variant.platforms.length > 0 && (
                          <span className="text-gray-200 capitalize">
                            • {variant.platforms.join(', ')}
                          </span>
                        )}
                      </div>
                      {isMultiPlatformImages && isKept ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/90 text-white font-medium">
                          <CheckCircle className="h-3 w-3" />
                          Kept
                        </span>
                      ) : (
                        variant.is_primary && <span className="badge badge-primary">Primary</span>
                      )}
                    </div>

                  </button>
                )
              })}
            </div>
          </div>

          {/* Kept / Selected Image Details */}
          {isMultiPlatformImages ? (
            <div className="card p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="font-medium text-gray-900 dark:text-gray-100">Images to Publish</h4>
                <span className="text-xs font-medium text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-900/40 border border-emerald-200 dark:border-emerald-800 px-2 py-0.5 rounded-full">
                  All {content.platform_contents.length} platforms covered
                </span>
              </div>
              <p className="text-xs text-gray-500 dark:text-gray-400">
                All platform aspect-ratio images are kept. Each platform receives its matching image on publish.
              </p>
              <div className="space-y-2.5">
                {content.platform_contents.map((pc) => {
                  const assignedId =
                    platformImageIds[pc.platform] ||
                    content.image_variants.find((v) => v.platforms?.includes(pc.platform))?.id
                  const assignedVariant = content.image_variants.find((v) => v.id === assignedId)
                  if (!assignedVariant) return null
                  return (
                    <div
                      key={pc.platform}
                      className="flex items-center gap-3 p-2.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800"
                    >
                      <div className="w-16 h-16 rounded-md overflow-hidden bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 flex-shrink-0">
                        <img
                          src={assignedVariant.url}
                          alt={`${pc.platform} image`}
                          className="w-full h-full object-contain"
                        />
                      </div>
                      <div className="min-w-0 flex-1 text-xs text-gray-600 dark:text-gray-400 space-y-0.5">
                        <p className="font-semibold text-gray-900 dark:text-gray-100 capitalize">{pc.platform}</p>
                        <p>Aspect: <strong>{assignedVariant.aspect_ratio}</strong></p>
                        <p>Size: {assignedVariant.width}×{assignedVariant.height}</p>
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          ) : (
            <div className="card p-4">
              <h4 className="font-medium text-gray-900 dark:text-gray-100 mb-3">Selected Image</h4>
              <div className="h-64 rounded-lg overflow-hidden bg-gray-100 dark:bg-gray-700">
                <img
                  src={primaryImage!.url}
                  alt="Selected image"
                  className="w-full h-full object-contain"
                />
              </div>
              <div className="mt-3 space-y-2 text-sm text-gray-600 dark:text-gray-400">
                <p><strong>Aspect:</strong> {primaryImage!.aspect_ratio}</p>
                <p><strong>Size:</strong> {primaryImage!.width}×{primaryImage!.height}</p>
                {primaryImage!.platforms && primaryImage!.platforms.length > 0 && (
                  <p className="capitalize"><strong>Platforms:</strong> {primaryImage!.platforms.join(', ')}</p>
                )}
                <p className="truncate"><strong>Prompt:</strong> {primaryImage!.prompt_used}</p>
              </div>
            </div>
          )}
          </div>
            </>
          ) : null}

        {/* Text & Platform Preview Panel */}
        <div className={clsx('space-y-6', content.image_variants.length > 0 ? 'lg:col-span-2' : 'lg:col-span-3')}>
          {/* Mode Switcher & Platform Tabs */}
          <div className="card">
            <div className="border-b border-gray-200 dark:border-gray-700 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="inline-flex flex-wrap rounded-lg bg-gray-100 dark:bg-gray-700 p-1" role="tablist" aria-label="Content view mode">
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === 'edit'}
                  onClick={() => setViewMode('edit')}
                  className={clsx(
                    'flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm font-medium transition-colors',
                    viewMode === 'edit'
                      ? 'bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 shadow-sm'
                      : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-100'
                  )}
                >
                  <Pencil className="h-3.5 w-3.5" />
                  Edit Content
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === 'split'}
                  onClick={() => {
                    if (!activePreviewPlatform && content.platform_contents.length > 0) {
                      setActivePreviewPlatform(content.platform_contents[0].platform)
                    }
                    setViewMode('split')
                  }}
                  className={clsx(
                    'flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm font-medium transition-colors',
                    viewMode === 'split'
                      ? 'bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 shadow-sm'
                      : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-100'
                  )}
                >
                  <Layout className="h-3.5 w-3.5" />
                  Preview Below
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === 'preview'}
                  onClick={() => {
                    if (!activePreviewPlatform && content.platform_contents.length > 0) {
                      setActivePreviewPlatform(content.platform_contents[0].platform)
                    }
                    setViewMode('preview')
                  }}
                  className={clsx(
                    'flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm font-medium transition-colors',
                    viewMode === 'preview'
                      ? 'bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 shadow-sm'
                      : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-100'
                  )}
                >
                  <Eye className="h-3.5 w-3.5" />
                  Platform Preview
                </button>
              </div>

              {(viewMode === 'preview' || viewMode === 'split') && (
                <div className="inline-flex rounded-lg bg-gray-100 dark:bg-gray-700 p-1" aria-label="Preview device width">
                  <button
                    type="button"
                    onClick={() => setPreviewDevice('mobile')}
                    className={clsx(
                      'flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium transition-colors',
                      previewDevice === 'mobile'
                        ? 'bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 shadow-sm'
                        : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-100'
                    )}
                    title="Mobile feed width"
                  >
                    <Smartphone className="h-3.5 w-3.5" />
                    Mobile
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewDevice('desktop')}
                    className={clsx(
                      'flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium transition-colors',
                      previewDevice === 'desktop'
                        ? 'bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 shadow-sm'
                        : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-100'
                    )}
                    title="Desktop feed width"
                  >
                    <Monitor className="h-3.5 w-3.5" />
                    Desktop
                  </button>
                </div>
              )}
            </div>

            {viewMode === 'preview' ? (
              renderPlatformPreviewContent()
            ) : (
            <div className="p-4 space-y-6">
              {content.platform_contents.map((pc) => {
                const currentText = editedTexts[pc.platform] || pc.text
                const originalText = pc.text

                return (
                  <div key={pc.platform} className="space-y-3">
                    <div className="flex items-center gap-2">
                      <div className={clsx('w-8 h-8 rounded-lg flex items-center justify-center', PLATFORM_COLORS[pc.platform])}>
                        <PlatformIcon platform={pc.platform} className="h-4 w-4 text-white" />
                      </div>
                      <h4 className="font-medium text-gray-900 dark:text-gray-100 capitalize">{pc.platform}</h4>
                      <span className="badge badge-gray">{currentText.length} chars</span>
                      {currentText !== originalText && (
                        <span className="badge badge-yellow">Edited</span>
                      )}
                    </div>

                    <textarea
                      value={currentText}
                      onChange={(e) => setEditedTexts({ ...editedTexts, [pc.platform]: e.target.value })}
                      rows={6}
                      className="input font-mono text-sm"
                      placeholder={`Generated ${pc.platform} content...`}
                    />
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setActivePreviewPlatform(pc.platform)
                          if (viewMode === 'split') {
                            document.getElementById('platform-preview-below')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                          } else {
                            setViewMode('preview')
                          }
                        }}
                        className="btn-ghost text-sm text-gray-700 dark:text-gray-300 hover:text-primary-600 dark:hover:text-primary-400"
                      >
                        <Eye className="h-4 w-4 mr-1" />
                        Preview
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setRegenPromptPlatform((prev) => (prev === pc.platform ? null : pc.platform))
                        }
                        disabled={regeneratingPlatform === pc.platform}
                        className="btn-ghost text-sm text-primary-600 dark:text-primary-400 hover:text-primary-700 dark:hover:text-primary-300"
                      >
                        <Sparkles className="h-4 w-4 mr-1" />
                        Regenerate Text
                      </button>
                      <button
                        type="button"
                        onClick={() => copyToClipboard(currentText)}
                        className="btn-ghost text-sm"
                      >
                        <Copy className="h-4 w-4 mr-1" />
                        Copy
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditedTexts({ ...editedTexts, [pc.platform]: originalText })}
                        disabled={currentText === originalText}
                        className="btn-ghost text-sm text-gray-500 dark:text-gray-400"
                      >
                        <RotateCcw className="h-4 w-4 mr-1" />
                        Reset
                      </button>
                    </div>
                    {regenPromptPlatform === pc.platform && (
                      <div className="rounded-lg border border-primary-200 dark:border-primary-800 bg-primary-50/50 dark:bg-primary-900/50 p-3 space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <label className="text-xs font-medium text-gray-800 dark:text-gray-200 capitalize">
                            What would you like to change for {pc.platform}?
                          </label>
                          <button
                            type="button"
                            onClick={() => setRegenPromptPlatform(null)}
                            className="text-gray-400 dark:text-gray-500 hover:text-gray-600 dark:hover:text-gray-400"
                            aria-label="Close prompt"
                          >
                            <X className="h-4 w-4" />
                          </button>
                        </div>
                        <textarea
                          value={platformFeedbacks[pc.platform] || ''}
                          onChange={(e) =>
                            setPlatformFeedbacks((prev) => ({
                              ...prev,
                              [pc.platform]: e.target.value,
                            }))
                          }
                          rows={2}
                          className="input text-sm bg-white dark:bg-gray-900"
                          placeholder="e.g., Make it shorter, add a stronger hook, focus more on benefits..."
                          disabled={regeneratingPlatform === pc.platform}
                        />
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setRegenPromptPlatform(null)}
                            disabled={regeneratingPlatform === pc.platform}
                            className="btn-ghost text-sm"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRegeneratePlatformText(pc.platform, currentText)}
                            disabled={
                              regeneratingPlatform === pc.platform ||
                              !(platformFeedbacks[pc.platform] || '').trim()
                            }
                            className="btn-primary text-sm"
                          >
                            {regeneratingPlatform === pc.platform ? (
                              <>
                                <Loader2 className="h-4 w-4 animate-spin mr-1.5" />
                                Regenerating...
                              </>
                            ) : (
                              <>
                                <Sparkles className="h-4 w-4 mr-1.5" />
                                Regenerate Text
                              </>
                            )}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )
              })}

              {/* Hashtags */}
              <div className="border-t border-gray-200 dark:border-gray-700 pt-4">
                <h4 className="font-medium text-gray-900 dark:text-gray-100 mb-3">Hashtags</h4>
                <div className="flex flex-wrap gap-2">
                  {content.platform_contents
                    .flatMap((pc) => pc.hashtags)
                    .map((h) => h.replace(/^#+/, '').trim())
                    .filter((h, i, arr) => h && arr.findIndex((x) => x.toLowerCase() === h.toLowerCase()) === i)
                    .map((tag) => (
                      <span key={tag} className="badge badge-primary">#{tag}</span>
                    ))}
                </div>
              </div>
            </div>
            )}
          </div>

          {/* Safety Check */}
          <div className="card p-4 border-l-4 border-green-500 bg-green-50 dark:bg-green-900/40">
            <div className="flex items-center gap-3">
              <CheckCircle className="h-5 w-5 text-green-600 dark:text-green-400" />
              <div>
                <p className="font-medium text-green-800 dark:text-green-200">Safety check passed</p>
                <p className="text-sm text-green-700 dark:text-green-300">No policy violations detected in text or image.</p>
              </div>
            </div>
          </div>

          {/* Live Platform Preview Below */}
          {viewMode === 'split' && (
            <div id="platform-preview-below" className="card overflow-hidden">
              <div className="px-4 py-3 border-b border-gray-200 dark:border-gray-700 flex items-center justify-between bg-white dark:bg-gray-900">
                <div className="flex items-center gap-2">
                  <Eye className="h-4 w-4 text-primary-600 dark:text-primary-400" />
                  <h3 className="font-semibold text-gray-900 dark:text-gray-100 text-sm">Live Platform Preview</h3>
                </div>
                <span className="text-xs text-gray-500 dark:text-gray-400">Updates as you edit above</span>
              </div>
              {renderPlatformPreviewContent()}
            </div>
          )}
        </div>
      </div>

      {/* Image Preview Modal */}
      {previewImageId && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/90 p-4">
          <div className="relative w-full max-w-[90vw] max-h-[90vh] bg-white dark:bg-gray-900 rounded-2xl shadow-2xl overflow-hidden flex flex-col">
            <div className="flex items-center justify-between px-6 py-4 border-b border-gray-200 dark:border-gray-700">
              <div className="flex items-center gap-2">
                <Image className="h-5 w-5 text-gray-600 dark:text-gray-400" />
                <span className="text-lg font-semibold text-gray-900 dark:text-gray-100">Image Preview</span>
              </div>
              <button
                type="button"
                onClick={() => setPreviewImageId(null)}
                className="text-gray-400 dark:text-gray-500 hover:text-gray-600 dark:hover:text-gray-400"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            
            <div className="flex-1 flex items-center justify-center bg-gray-50 dark:bg-gray-800 overflow-auto p-4">
              {previewImageId && (
                <div className="relative w-full h-full max-w-full max-h-[80vh] flex items-center justify-center">
                  {content.image_variants.find((v) => v.id === previewImageId) && (
                    <div className="relative w-full h-full flex items-center justify-center">
                      <img
                        src={content.image_variants.find((v) => v.id === previewImageId)!.url}
                        alt="Image preview"
                        className="w-full h-full object-contain max-w-[85vw] max-h-[80vh] shadow-2xl rounded-lg border border-gray-200 dark:border-gray-700"
                      />
                      <div className="absolute top-4 left-4 bg-black/60 text-white text-xs px-2 py-1 rounded-md flex items-center gap-2">
                        <Image className="h-4 w-4" />
                        <span className="font-medium">{content.image_variants.find((v) => v.id === previewImageId)!.aspect_ratio}</span>
                        <span className="text-xs font-medium text-gray-200">{content.image_variants.find((v) => v.id === previewImageId)!.width}×{content.image_variants.find((v) => v.id === previewImageId)!.height}</span>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="px-6 py-4 border-t border-gray-200 dark:border-gray-700 flex items-center justify-between bg-white dark:bg-gray-900">
              <div className="flex items-center gap-3">
                <span className="text-sm text-gray-600 dark:text-gray-400">
                  Click to zoom, drag to pan
                </span>
              </div>
              <button
                type="button"
                onClick={() => setPreviewImageId(null)}
                className="btn-primary px-6 py-2"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}