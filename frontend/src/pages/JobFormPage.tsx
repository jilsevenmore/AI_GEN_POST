import { useParams, useNavigate, useLocation } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useState, useCallback, useEffect } from 'react'
import { ArrowLeft, Sparkles, Loader2, Image, X, Search, Check, RefreshCw } from 'lucide-react'
import { jobsApi, libraryApi, seoApi, brandApi } from '../api/services'
import type { JobCreate, JobType, Platform, LibraryImageResponse, ImageAspectRatio, SEOKeywordGenerateRequest } from '../api/types'
import clsx from 'clsx'
import { useToast } from '../components/Toast'
import { PlatformIcon } from '../components/PlatformIcon'
import { AIImagePreview } from '../components/AIImagePreview'

const jobSchema = z.object({
  title: z.string().min(1, 'Title is required').max(1000),
  topic: z.string().min(1, 'Topic is required').max(2000),
  tone: z.string().optional(),
  audience: z.string().optional(),
  keywords: z.string().optional(),
  image_description: z.string().optional(),
  platforms: z.array(z.enum(['instagram', 'facebook', 'linkedin'])).default([]),
  use_references: z.boolean().default(false),
  instagram_post_type: z.enum(['feed', 'story', 'reel']).optional(),
  instagram_cover_image_url: z.string().url().optional().or(z.literal('')),
  aspect_ratios: z.array(z.enum(['1:1', '4:5', '1.91:1', '9:16'])).default([]),
  generate_image: z.boolean().default(false),
  include_logo: z.boolean().default(true),
  include_address: z.boolean().default(false),
  include_company_name: z.boolean().default(true),
})

type JobForm = z.infer<typeof jobSchema>

const PLATFORM_OPTIONS: { value: Platform; label: string }[] = [
  { value: 'instagram', label: 'Instagram' },
  { value: 'facebook', label: 'Facebook' },
  { value: 'linkedin', label: 'LinkedIn' },
]

// Platforms hidden from the selector for now (kept in PLATFORM_OPTIONS for
// quick re-enable — just remove the value from this set).
const HIDDEN_PLATFORM_VALUES = new Set<Platform>(['linkedin'])

const TONE_OPTIONS = [
  'Professional', 'Friendly', 'Casual', 'Authoritative', 'Conversational',
  'Inspirational', 'Educational', 'Humorous', 'Minimalist', 'Bold',
]

const AUDIENCE_OPTIONS = [
  'General audience', 'Professionals', 'Students', 'Entrepreneurs',
  'Marketers', 'Developers', 'Small business owners', 'C-suite executives',
]

const ASPECT_RATIOS: { value: ImageAspectRatio; label: string; shortLabel: string }[] = [
  { value: '1:1', label: 'Square (1:1)', shortLabel: '1:1 Square' },
  { value: '4:5', label: 'Portrait (4:5)', shortLabel: '4:5 Portrait' },
  { value: '1.91:1', label: 'Landscape (1.91:1)', shortLabel: '1.91:1 Landscape' },
  { value: '9:16', label: 'Story / Reel (9:16)', shortLabel: '9:16 Story/Reel' },
]

// Platform-specific aspect ratio limits (feed, landscape, story/reel support differs by platform)
const PLATFORM_ASPECT_RATIO_CONFIG: Record<
  Platform,
  {
    label: string
    allowed: ImageAspectRatio[]
    recommended: ImageAspectRatio
    limitHint: string
    ratioNotes: Partial<Record<ImageAspectRatio, string>>
  }
> = {
  instagram: {
    label: 'Instagram',
    allowed: ['1:1', '4:5', '1.91:1', '9:16'],
    recommended: '4:5',
    limitHint: 'Feed: 4:5 to 1.91:1 • Story / Reel: 9:16',
    ratioNotes: {
      '1:1': 'Feed Square',
      '4:5': 'Feed Portrait',
      '1.91:1': 'Feed Landscape',
      '9:16': 'Story / Reel',
    },
  },
  facebook: {
    label: 'Facebook',
    allowed: ['1:1', '4:5', '1.91:1', '9:16'],
    recommended: '1:1',
    limitHint: 'Feed: 1:1, 4:5, 1.91:1 • Story / Reel: 9:16',
    ratioNotes: {
      '1:1': 'Feed Square',
      '4:5': 'Feed Portrait',
      '1.91:1': 'Feed Landscape',
      '9:16': 'Story / Reel',
    },
  },
  linkedin: {
    label: 'LinkedIn',
    allowed: ['1.91:1', '1:1', '4:5'],
    recommended: '1.91:1',
    limitHint: 'Single image limit: 1.91:1 (Landscape) to 4:5 (Portrait)',
    ratioNotes: {
      '1.91:1': 'Landscape',
      '1:1': 'Square',
      '4:5': 'Portrait',
    },
  },
}

const ASPECT_RATIO_LABEL_MAP = Object.fromEntries(
  ASPECT_RATIOS.map((a) => [a.value, a.label])
) as Record<ImageAspectRatio, string>

function getAllowedAspectRatios(platforms: Platform[]): ImageAspectRatio[] {
  if (!platforms.length) return ASPECT_RATIOS.map((a) => a.value)
  const allowed = new Set<ImageAspectRatio>()
  for (const p of platforms) {
    for (const r of PLATFORM_ASPECT_RATIO_CONFIG[p]?.allowed || []) {
      allowed.add(r)
    }
  }
  return ASPECT_RATIOS.map((a) => a.value).filter((v) => allowed.has(v))
}

// Reference Picker Modal Component
function ReferencePickerModal({
  isOpen,
  onClose,
  selectedIds,
  onToggle,
  searchQuery,
  setSearchQuery,
  selectedTags,
  setSelectedTags,
  aspectRatio,
  setAspectRatio,
  page,
  setPage,
  images,
  isLoading,
  totalPages,
}: {
  isOpen: boolean
  onClose: () => void
  selectedIds: string[]
  onToggle: (id: string) => void
  searchQuery: string
  setSearchQuery: (q: string) => void
  selectedTags: string[]
  setSelectedTags: (tags: string[]) => void
  aspectRatio: string
  setAspectRatio: (ar: string) => void
  page: number
  setPage: (value: number | ((prev: number) => number)) => void
  images: { id: string; url: string; thumbnail_url?: string; prompt: string; tags: string[]; aspect_ratio: string; is_global: boolean }[]
  isLoading: boolean
  totalPages: number
}) {
  if (!isOpen) return null

  const isSelected = (id: string) => selectedIds.includes(id)

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50" onClick={onClose}>
      <div className="bg-white dark:bg-gray-900 rounded-xl max-w-3xl w-full max-h-[80vh] flex flex-col" onClick={e => e.stopPropagation()}>
        <div className="p-4 border-b border-gray-200 dark:border-gray-700 flex items-center justify-between">
          <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Select Reference Images</h2>
          <div className="flex items-center gap-2">
            <span className="text-sm text-gray-500 dark:text-gray-400">{selectedIds.length} selected</span>
            <button onClick={onClose} className="text-gray-400 dark:text-gray-500 hover:text-gray-600 dark:hover:text-gray-400">
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <div className="p-4 border-b border-gray-200 dark:border-gray-700 space-y-3">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-5 w-5 text-gray-400 dark:text-gray-500" />
            <input type="text" value={searchQuery} onChange={e => { setSearchQuery(e.target.value); setPage(1); }}
              placeholder="Search by prompt, tags..." className="input pl-10" />
          </div>
          <div className="flex flex-wrap gap-2">
            <select value={aspectRatio} onChange={e => { setAspectRatio(e.target.value); setPage(1); }} className="input w-auto">
              <option value="">All Aspect Ratios</option>
              <option value="1:1">Square (1:1)</option>
              <option value="4:5">Portrait (4:5)</option>
              <option value="1.91:1">Landscape (1.91:1)</option>
              <option value="9:16">Story (9:16)</option>
            </select>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4">
          {isLoading ? (
            <div className="flex items-center justify-center h-48">
              <Loader2 className="h-8 w-8 animate-spin text-primary-600 dark:text-primary-400" />
            </div>
          ) : images.length === 0 ? (
            <div className="text-center py-12 text-gray-500 dark:text-gray-400">
              <Image className="h-12 w-12 mx-auto mb-2" />
              <p>No images found</p>
            </div>
          ) : (
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
              {images.map((image) => (
                <button key={image.id} onClick={() => onToggle(image.id)}
                  className={`relative group cursor-pointer rounded-lg overflow-hidden border-2 transition-all ${
                    isSelected(image.id) ? 'ring-2 ring-primary-500 border-primary-500' : 'border-transparent hover:border-gray-300 dark:hover:border-gray-600'
                  }`}>
                  <div className="aspect-square relative">
                    <img src={image.thumbnail_url || image.url} alt={image.prompt} className="w-full h-full object-cover" loading="lazy" />
                    {image.is_global && (
                      <span className="absolute top-1 right-1 bg-black/50 text-white text-xs px-1.5 py-0.5 rounded">Global</span>
                    )}
                    {isSelected(image.id) && (
                      <div className="absolute inset-0 bg-primary-600/30 flex items-center justify-center">
                        <Check className="h-8 w-8 text-primary-600 dark:text-primary-400" />
                      </div>
                    )}
                  </div>
                  <div className="p-1.5 text-xs text-gray-600 dark:text-gray-400 truncate">{image.prompt}</div>
                </button>
              ))}
            </div>
          )}

          {totalPages > 1 && (
            <div className="px-4 py-3 border-t border-gray-200 dark:border-gray-700 flex items-center justify-between">
              <span className="text-sm text-gray-500 dark:text-gray-400">Page {page} of {totalPages}</span>
              <div className="flex gap-2">
                <button onClick={() => setPage(prev => Math.max(1, prev - 1))} disabled={page === 1} className="btn-secondary text-sm">Previous</button>
                <button onClick={() => setPage(prev => Math.min(totalPages, prev + 1))} disabled={page === totalPages} className="btn-secondary text-sm">Next</button>
              </div>
            </div>
          )}
        </div>

        <div className="p-4 border-t border-gray-200 dark:border-gray-700 flex justify-end gap-2">
          <button onClick={onClose} className="btn-secondary">Cancel</button>
          <button onClick={onClose} className="btn-primary">Done</button>
        </div>
      </div>
    </div>
  )
}

export function JobFormPage() {
  const { type } = useParams<{ type: JobType }>()
  const navigate = useNavigate()
  const location = useLocation()
  const jobType = type || 'post'

  // Pre-fill from calendar event context (navigated from CalendarPage)
  const calendarContext = (location.state as { sourceContext?: string; sourceEventId?: string; sourceEventTitle?: string } | undefined) ?? {}
  const [calendarContextApplied, setCalendarContextApplied] = useState(false)

  const {
    register,
    handleSubmit,
    watch,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<JobForm>({
    resolver: zodResolver(jobSchema),
    defaultValues: {
      platforms: [],
      use_references: false,
      tone: 'Professional',
      generate_image: false,
      include_logo: true,
      include_address: false,
      include_company_name: true,
    },
  })

  const selectedPlatforms = watch('platforms')
  const useReferences = watch('use_references')
  const generateImage = watch('generate_image')
  const { toast } = useToast()

  // Apply calendar context to form defaults once
  useEffect(() => {
    if (calendarContextApplied || !calendarContext.sourceEventTitle) return
    setValue('title', calendarContext.sourceEventTitle)
    setValue('topic', calendarContext.sourceContext || calendarContext.sourceEventTitle)
    setValue('tone', 'Friendly')
    setCalendarContextApplied(true)
  }, [calendarContext, calendarContextApplied, setValue])

  const [selectedReferenceIds, setSelectedReferenceIds] = useState<string[]>([])
  const [showReferencePicker, setShowReferencePicker] = useState(false)
  const [refSearchQuery, setRefSearchQuery] = useState('')
  const [refSelectedTags, setRefSelectedTags] = useState<string[]>([])
  const [refAspectRatio, setRefAspectRatio] = useState<ImageAspectRatio | ''>('')
  const [refPage, setRefPage] = useState(1)

  // Attached source document (.md, .txt, .csv, .pdf, .pptx, .docx) used as generation context
  const SOURCE_FILE_ACCEPT = '.md,.markdown,.txt,.pdf,.pptx,.docx,.csv'
  const SOURCE_ALLOWED_EXTENSIONS = ['md', 'markdown', 'txt', 'pdf', 'pptx', 'docx', 'csv']
  const SOURCE_TEXT_EXTENSIONS = ['md', 'markdown', 'txt', 'csv']
  // Backend AI nodes read only the first 12,000 extracted characters as context
  const SOURCE_AI_CONTEXT_CHARS = 12000
  const [sourceFile, setSourceFile] = useState<File | null>(null)
  const [sourceFileText, setSourceFileText] = useState<string>('')
  const [sourceFileName, setSourceFileName] = useState<string>('')
  const [sourceFileUploading, setSourceFileUploading] = useState(false)
  const [sourceFileExtracting, setSourceFileExtracting] = useState(false)

  // AI Keyword Generator state
  const [showKeywordGenerator, setShowKeywordGenerator] = useState(false)
  const [kwGenPrompt, setKwGenPrompt] = useState('')
  const [kwGenerating, setKwGenerating] = useState(false)

  // SEO Meta Elements state
  const [metaTitle, setMetaTitle] = useState('')
  const [metaDescription, setMetaDescription] = useState('')
  const [metaVariations, setMetaVariations] = useState<{ meta_title: string; meta_description: string }[]>([])
  const [showMetaSelector, setShowMetaSelector] = useState(false)

  // Aspect ratio selection for generated images
  const [selectedAspectRatios, setSelectedAspectRatios] = useState<ImageAspectRatio[]>([])
  const [platformAspectRatios, setPlatformAspectRatios] = useState<Partial<Record<Platform, ImageAspectRatio>>>({})
  const allowedAspectRatios = getAllowedAspectRatios(selectedPlatforms || [])

  // Aspect ratio used for the create-page AI image preview.
  // For blogs (no social platform selected) fall back to Instagram frame
  // and the blog's chosen aspect ratio.
  const previewPlatform: Platform =
    selectedPlatforms?.[0] ?? (jobType === 'blog' ? 'instagram' : undefined) ??
    'instagram'
  const previewAspectRatio: ImageAspectRatio | undefined =
    selectedPlatforms.length === 1 || jobType === 'blog'
      ? selectedAspectRatios[0] ??
        PLATFORM_ASPECT_RATIO_CONFIG[previewPlatform].recommended
      : platformAspectRatios[previewPlatform] ??
        PLATFORM_ASPECT_RATIO_CONFIG[previewPlatform].recommended

  // Smart context-aware default for Include Address (auto-enabled for launch/event/location posts)
  const watchedTitle = watch('title') || ''
  const watchedTopic = watch('topic') || ''
  const [addressManuallyToggled, setAddressManuallyToggled] = useState(false)

  useEffect(() => {
    if (addressManuallyToggled) return
    const combined = `${watchedTitle} ${watchedTopic}`.trim()
    if (!combined) return
    const needsAddress = /\b(launch|event|opening|grand opening|visit|office|store|showroom|branch|venue|meetup|workshop|seminar|conference|exhibition|expo|walk-in|address|location|invite|invitation|inauguration)\b/i.test(
      combined
    )
    setValue('include_address', needsAddress)
  }, [watchedTitle, watchedTopic, addressManuallyToggled, setValue])

  useEffect(() => {
    const activePlatforms = selectedPlatforms || []
    setSelectedAspectRatios((prev) => prev.filter((r) => allowedAspectRatios.includes(r)))
    setPlatformAspectRatios((prev) => {
      const next: Partial<Record<Platform, ImageAspectRatio>> = {}
      for (const p of activePlatforms) {
        const chosen = prev[p]
        if (chosen && PLATFORM_ASPECT_RATIO_CONFIG[p]?.allowed.includes(chosen)) {
          next[p] = chosen
        }
      }
      return next
    })
  }, [selectedPlatforms?.join(',')])

  const toggleAspectRatio = (ratio: ImageAspectRatio) => {
    setSelectedAspectRatios((prev) =>
      prev.includes(ratio) ? prev.filter((r) => r !== ratio) : [...prev, ratio]
    )
  }

  const selectPlatformAspectRatio = (platform: Platform, ratio?: ImageAspectRatio) => {
    setPlatformAspectRatios((prev) => {
      const next = { ...prev }
      if (!ratio || prev[platform] === ratio) {
        delete next[platform]
      } else {
        next[platform] = ratio
      }
      return next
    })
  }

  // Instagram-specific settings
  const [instagramPostType, setInstagramPostType] = useState<'feed' | 'story' | 'reel'>('feed')
  const [instagramCoverImageUrl, setInstagramCoverImageUrl] = useState<string>('')

  const showInstagramOptions = selectedPlatforms.includes('instagram') && jobType === 'blog'

  useEffect(() => {
    if (jobType === 'blog' && selectedPlatforms.includes('instagram')) {
      setValue(
        'platforms',
        selectedPlatforms.filter((p) => p !== 'instagram')
      )
    }
  }, [jobType, selectedPlatforms, setValue])

  const createMutation = useMutation({
    mutationFn: (data: JobCreate) => jobsApi.create(data),
    onSuccess: (response) => {
      navigate(`/review/${response.data.id}`)
    },
  })

  const { data: refSearchResponse, isLoading: refLoading } = useQuery({
    queryKey: ['library', 'reference-picker', refSearchQuery, refSelectedTags, refAspectRatio, refPage],
    queryFn: () => libraryApi.search({
      query: refSearchQuery || undefined,
      tags: refSelectedTags,
      aspect_ratio: refAspectRatio || undefined,
      is_global: undefined,
      page: refPage,
      page_size: 12,
    }),
    enabled: showReferencePicker,
  })

  const refImages = refSearchResponse?.data?.images || []
  const refTotalPages = Math.ceil((refSearchResponse?.data?.total || 0) / 12)

  // Brand kit (for personalizing the AI image preview header)
  const { data: brandResponse } = useQuery({
    queryKey: ['brand'],
    queryFn: () => brandApi.get(),
    retry: false,
  })
  const brand = brandResponse?.data

  const handlePlatformToggle = (platform: Platform) => {
    const current = selectedPlatforms || []
    const isRemoving = current.includes(platform)
    const nextPlatforms = isRemoving
      ? current.filter((p) => p !== platform)
      : [...current, platform]

    // Preserve selection smoothly when transitioning between single and multiple platforms
    if (current.length === 1 && nextPlatforms.length === 2 && selectedAspectRatios.length === 1) {
      const singlePlatform = current[0]
      const chosen = selectedAspectRatios[0]
      if (PLATFORM_ASPECT_RATIO_CONFIG[singlePlatform]?.allowed.includes(chosen)) {
        setPlatformAspectRatios((prev) => ({ ...prev, [singlePlatform]: prev[singlePlatform] || chosen }))
      }
    } else if (current.length > 1 && nextPlatforms.length === 1) {
      const remaining = nextPlatforms[0]
      const chosen = platformAspectRatios[remaining]
      if (chosen) {
        setSelectedAspectRatios([chosen])
      }
    }

    setValue('platforms', nextPlatforms)
  }

  const handleKeywordsChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setValue('keywords', e.target.value)
  }

  const toggleReference = (imageId: string) => {
    setSelectedReferenceIds(prev =>
      prev.includes(imageId) ? prev.filter(id => id !== imageId) : [...prev, imageId]
    )
  }

  const MAX_SOURCE_BYTES = 5 * 1024 * 1024 // 5 MB

  const resetSourceFileInput = () => {
    const input = document.querySelector(`input[type="file"][accept="${SOURCE_FILE_ACCEPT}"]`) as HTMLInputElement | null
    if (input) input.value = ''
  }

  const handleSourceFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    const ext = file.name.toLowerCase().split('.').pop() ?? ''
    if (!SOURCE_ALLOWED_EXTENSIONS.includes(ext)) {
      alert('Please upload a .md, .markdown, .txt, .pdf, .pptx, .docx, or .csv file.')
      return
    }
    if (file.size > MAX_SOURCE_BYTES) {
      alert('File too large. Max 5 MB.')
      return
    }

    setSourceFile(file)
    setSourceFileName(file.name)

    // Text formats: fast client-side read
    if (SOURCE_TEXT_EXTENSIONS.includes(ext)) {
      const reader = new FileReader()
      reader.onload = (ev) => {
        const text = ev.target?.result as string
        setSourceFileText(text)
      }
      reader.onerror = () => {
        alert('Could not read the file. Make sure it is valid UTF-8 text.')
        setSourceFile(null)
        setSourceFileName('')
        setSourceFileText('')
        resetSourceFileInput()
      }
      reader.readAsText(file)
      return
    }

    // Binary formats (.pdf/.pptx/.docx): extract text server-side before job creation
    setSourceFileText('')
    setSourceFileExtracting(true)
    try {
      const { data } = await jobsApi.extractSourceText(file)
      setSourceFileText(data.extracted_text)
    } catch (err) {
      const detail = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail
      alert(detail || 'Could not extract text from this file. It may be corrupt, encrypted, or (for PDFs) a scanned image with no selectable text.')
      setSourceFile(null)
      setSourceFileName('')
      setSourceFileText('')
      resetSourceFileInput()
    } finally {
      setSourceFileExtracting(false)
    }
  }

  const removeSourceFile = () => {
    setSourceFile(null)
    setSourceFileText('')
    setSourceFileName('')
    // Reset the file input so the same file can be re-selected
    resetSourceFileInput()
  }

  const handleGenerateAIKeywords = async () => {
    setKwGenerating(true)
    try {
      const topic = watch('topic') || ''
      const imageDescription = watch('image_description') || ''
      const audience = watch('audience') || 'general audience'
      const platforms = watch('platforms') || []

      const textParts: string[] = []
      if (topic) textParts.push(`Topic: ${topic}`)
      if (imageDescription) textParts.push(`Image Description: ${imageDescription}`)
      if (sourceFileText) textParts.push(`Source Document: ${sourceFileText.slice(0, 3000)}`)
      if (kwGenPrompt) textParts.push(`Additional Prompt: ${kwGenPrompt}`)

      const combinedText = textParts.join('\n')
      const resolvedPlatforms = platforms.length > 0 ? platforms : ['instagram', 'facebook']

      const response = await seoApi.generateKeywordsFromText({
        content_id: '00000000-0000-0000-0000-000000000000',
        prompt: combinedText,
        source_context: undefined,
        platforms: resolvedPlatforms,
      })

      const extracted = response.data.keywords.map((k: { keyword: string }) => k.keyword)

      const current = (watch('keywords') as string) ? (watch('keywords') as string).split(',').map((k) => k.trim()).filter(Boolean) : []
      const merged = [...current, ...extracted.filter((k) => !current.includes(k))]
      setValue('keywords', merged.join(', '))

      // Generate SEO meta title + description from the keywords
      try {
        const metaResponse = await seoApi.generateMetaElements({
          keywords: merged,
          topic: watch('topic') || undefined,
          brand_name: brand?.company_name,
          number_of_variations: 5,
        })
        setMetaVariations(metaResponse.data.variations)
        setMetaTitle(metaResponse.data.recommended.meta_title)
        setMetaDescription(metaResponse.data.recommended.meta_description)
        setShowMetaSelector(true)
        setKwGenerating(false)
        setShowKeywordGenerator(false)
        setKwGenPrompt('')
        toast({
          message: `Added ${extracted.length} AI-generated keywords + ${metaResponse.data.variations.length} meta variations`,
          type: 'success',
        })
      } catch (metaErr) {
        setKwGenerating(false)
        setShowKeywordGenerator(false)
        setKwGenPrompt('')
        toast({
          message: `Added ${extracted.length} keywords. Meta generation failed.`,
          type: 'info',
        })
      }
      return
    } catch {
      setKwGenerating(false)
      toast({ message: 'Failed to generate keywords', type: 'error' })
    }
  }

  // extractKeywordsFromText removed - now using backend API
  function extractKeywordsFromText(text: string, audience: string, platforms: string[]): string[] {
    const base: string[] = []
    const lower = text.toLowerCase()

    // Common business/software keyword patterns
    const patterns = [
      /crm\s+software/gi, /customer\s+relationship\s+management/gi, /lead\s+management/gi,
      /erp\s+system/gi, /business\s+management/gi, /automation\s+tool/gi,
      /social\s+media\s+marketing/gi, /content\s+marketing/gi, /lead\s+generation/gi,
      /small\s+business/gi, /enterprise\s+software/gi, /saas/gi,
    ]

    for (const p of patterns) {
      const matches = text.match(p)
      if (matches) {
        matches.forEach((m) => base.push(m.trim()))
      }
    }

    // Add topic-derived keywords (capitalized phrases, 2-4 words)
    const topicWords = text.split(/\s+/).filter((w) => w.length > 3)
    const unique = [...new Set(topicWords.map((w) => w.replace(/[^a-zA-Z0-9]/g, '').toLowerCase()))]
    base.push(...unique.slice(0, 10))

    // Add audience and platform modifiers
    if (audience) base.push(`${audience} software`, `${audience} tool`)
    platforms.forEach((p) => base.push(`${p} marketing`, `${p} strategy`))

    // Deduplicate and clean
    const seen = new Set<string>()
    const result: string[] = []
    for (const k of base) {
      const clean = k.trim().replace(/[^a-zA-Z0-9\s]/g, '')
      if (clean.length > 2 && !seen.has(clean.toLowerCase())) {
        seen.add(clean.toLowerCase())
        result.push(clean)
      }
    }
    return result.slice(0, 15)
  }

  const onSubmit = async (data: JobForm) => {
    const keywords = data.keywords
      ? data.keywords.split(',').map((k) => k.trim()).filter(Boolean)
      : []

    const isMultiPlatform = data.platforms.length > 1
    const singlePlatform = data.platforms.length === 1 ? data.platforms[0] : undefined
    const resolvedPlatformRatios: Partial<Record<Platform, ImageAspectRatio>> = isMultiPlatform
      ? platformAspectRatios
      : singlePlatform && selectedAspectRatios.length === 1
      ? { [singlePlatform]: selectedAspectRatios[0] }
      : {}

    // Send source context text with the job create so the AI has it from the start.
    const jobPayload: JobCreate = {
      type: jobType,
      title: data.title,
      topic: data.topic,
      tone: data.tone,
      audience: data.audience,
      keywords,
      image_description: data.image_description,
      platforms: data.platforms,
      meta_title: metaTitle || undefined,
      meta_description: metaDescription || undefined,
      use_references: jobType === 'blog' ? false : data.use_references,
      reference_image_ids: jobType === 'blog' ? [] : selectedReferenceIds,
      // Cap at the backend storage limit (200k chars); the file itself is
      // separately uploaded after creation and re-extracted server-side.
      source_context: sourceFileText ? sourceFileText.slice(0, 200000) : undefined,
      instagram_post_type: showInstagramOptions ? instagramPostType : undefined,
      instagram_cover_image_url: showInstagramOptions && instagramCoverImageUrl ? instagramCoverImageUrl : undefined,
      aspect_ratios: isMultiPlatform ? [] : selectedAspectRatios,
      platform_aspect_ratios: resolvedPlatformRatios,
      generate_image: data.generate_image,
      include_logo: data.include_logo,
      include_address: data.include_address,
      include_company_name: data.include_company_name,
    }

    try {
      const response = await createMutation.mutateAsync(jobPayload)
      const jobId = response.data.id

      // Upload the attached source document after the job is created.
      if (sourceFile) {
        setSourceFileUploading(true)
        try {
          await jobsApi.uploadSourceFile(jobId, sourceFile)
        } finally {
          setSourceFileUploading(false)
        }
      }

      navigate(`/review/${jobId}`)
    } catch {
      // createMutation already surfaces errors via react-query; keep UI responsive
    }
  }

  return (
    <>
      <div className="w-full space-y-6 pb-12">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="flex items-center gap-4">
            <button onClick={() => navigate('/dashboard')} className="btn-ghost p-2" aria-label="Go back">
              <ArrowLeft className="h-5 w-5" />
            </button>
            <div>
              <h1 className="text-2xl sm:text-3xl font-bold text-gray-900 dark:text-gray-100 tracking-tight">
                {jobType === 'blog' ? 'Write Blog Post' : 'Create Social Post'}
              </h1>
              <p className="text-sm text-gray-500 dark:text-gray-400">
                {jobType === 'blog'
                  ? 'Generate a comprehensive blog article with matching AI visuals'
                  : 'Generate tailored posts for Instagram, Facebook & LinkedIn'}
              </p>
            </div>
          </div>

          <div className="inline-flex rounded-xl bg-gray-100 dark:bg-gray-700 p-1 self-start sm:self-auto" role="tablist" aria-label="Content type">
            {(
              [
                { value: 'post', label: 'Social Post' },
                { value: 'blog', label: 'Blog Post' },
              ] as const
            ).map((option) => (
              <button
                key={option.value}
                type="button"
                role="tab"
                aria-selected={jobType === option.value}
                onClick={() => {
                  if (jobType !== option.value) {
                    navigate(`/create/${option.value}`, { replace: true, state: location.state })
                  }
                }}
                className={clsx(
                  'px-3.5 py-1.5 rounded-lg text-xs font-medium transition-all',
                  jobType === option.value
                    ? 'bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 shadow-sm'
                    : 'text-gray-500 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-200'
                )}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Main Form (8 cols on lg) */}
          <div className="lg:col-span-8 space-y-6">
            <form onSubmit={handleSubmit(onSubmit)} className="card p-6 sm:p-7 space-y-6" noValidate>
          <div className="space-y-4">
            <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Content Details</h2>

            <div>
              <label htmlFor="title" className="label">Title *</label>
              <input {...register('title')} id="title" type="text" className="input"
                placeholder={jobType === 'blog' ? 'e.g., "The Future of AI in Content Marketing"' : 'e.g., "Announcing Our New Feature"'}
                disabled={isSubmitting} aria-invalid={!!errors.title} />
              {errors.title && <p className="mt-1 text-sm text-red-600 dark:text-red-400">{errors.title.message}</p>}
            </div>

            <div>
              <label htmlFor="topic" className="label">What's this about? *</label>
              <textarea {...register('topic')} id="topic" rows={3} className="input"
                placeholder={jobType === 'blog' ? 'Describe the main topic, key points, and angle...' : 'Describe the announcement, event, or message...'}
                disabled={isSubmitting} aria-invalid={!!errors.topic} />
              {errors.topic && <p className="mt-1 text-sm text-red-600 dark:text-red-400">{errors.topic.message}</p>}
              <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">Be specific — the AI uses this to create a detailed brief.</p>
            </div>

            {/* Source document attachment */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <label className="label">Source Document (optional)</label>
                {sourceFile && (
                  <button
                    type="button"
                    onClick={removeSourceFile}
                    className="text-xs text-red-600 dark:text-red-400 hover:text-red-800 dark:hover:text-red-200 underline"
                    disabled={isSubmitting || sourceFileUploading || sourceFileExtracting}
                  >
                    Remove
                  </button>
                )}
              </div>

              {!sourceFile ? (
                <>
                  <div
                    className="flex items-center justify-center gap-2 px-4 py-3 rounded-lg border-2 border-dashed border-gray-300 dark:border-gray-600 bg-gray-50/50 dark:bg-gray-800/50 text-sm text-gray-600 dark:text-gray-400 hover:border-primary-300 hover:bg-primary-50/50 dark:hover:bg-primary-900/50 transition-colors"
                    role="button"
                    onClick={() => {
                      const input = document.querySelector(`input[type="file"][accept="${SOURCE_FILE_ACCEPT}"]`) as HTMLInputElement | null
                      input?.click()
                    }}
                  >
                    <span className="text-lg">+</span>
                    <span>Upload source file (.md, .txt, .csv, .pdf, .pptx, .docx)</span>
                  </div>
                  <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                    Max 5 MB · .md, .markdown, .txt, .pdf, .pptx, .docx, .csv · AI uses the first 12,000 characters.
                  </p>
                  <input
                    type="file"
                    accept={SOURCE_FILE_ACCEPT}
                    className="hidden"
                    onChange={handleSourceFileChange}
                  />
                </>
              ) : (
                <div className="flex items-center gap-3 px-4 py-3 rounded-lg border border-primary-200 dark:border-primary-800 bg-primary-50 dark:bg-primary-900/40">
                  <div className="flex items-center gap-2">
                    <span className="text-sm text-primary-700 dark:text-primary-300">📄</span>
                    <span className="text-sm font-medium text-primary-800 dark:text-primary-200 truncate max-w-[200px]" title={sourceFileName}>
                      {sourceFileName}
                    </span>
                    <span className="text-xs text-primary-500">{((sourceFile?.size || 0) / 1024).toFixed(1)} KB</span>
                  </div>
                  {sourceFileExtracting && (
                    <span className="text-xs text-primary-500 animate-pulse">Extracting text…</span>
                  )}
                  {sourceFileUploading && (
                    <span className="text-xs text-primary-500 animate-pulse">Uploading context…</span>
                  )}
                  {sourceFileText.length > SOURCE_AI_CONTEXT_CHARS ? (
                    <p className="mt-1 text-xs text-amber-600 dark:text-amber-400">
                      {sourceFileText.length.toLocaleString()} characters — AI uses the first 12,000.
                    </p>
                  ) : (
                    <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                      The AI will ground the post/blog in this document when generating content.
                      {sourceFileText && ` (${sourceFileText.length.toLocaleString()} characters)`}
                    </p>
                  )}
                </div>
              )}
            </div>

            {/* Instagram Post Type (only for blog + Instagram) */}
            {showInstagramOptions && (
              <div className="space-y-4 border-t border-purple-200 dark:border-purple-800 pt-6 bg-purple-5">
                <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Instagram Post Settings</h2>

                <div>
                  <label htmlFor="instagram_post_type" className="label">Post Type</label>
                  <div className="flex flex-wrap gap-2">
                    {[
                      { value: 'feed', label: 'Feed Post', icon: '📸', desc: 'Square post in feed' },
                      { value: 'story', label: 'Story', icon: '⭕', desc: 'Vertical story (24h)' },
                      { value: 'reel', label: 'Reel', icon: '🎬', desc: 'Vertical short video' },
                    ].map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setInstagramPostType(opt.value as 'feed' | 'story' | 'reel')}
                        className={clsx(
                          'flex flex-col items-center gap-1 px-3 py-2 rounded-lg border-2 text-sm font-medium transition-all min-w-[80px]',
                          instagramPostType === opt.value
                            ? 'border-purple-500 bg-purple-50 dark:bg-purple-900/40 text-purple-700 dark:text-purple-300'
                            : 'border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-400 hover:border-gray-300 dark:hover:border-gray-600'
                        )} disabled={isSubmitting}
                      >
                        <span className="text-lg">{opt.icon}</span>
                        <span>{opt.label}</span>
                        <span className="text-xs text-gray-400 dark:text-gray-500">{opt.desc}</span>
                      </button>
                    ))}
                  </div>
                  <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                    The AI will optimize the Instagram caption and image aspect ratio for {instagramPostType}.
                  </p>
                </div>

                <div>
                  <label htmlFor="instagram_cover_image_url" className="label">Cover Image URL (optional)</label>
                  <input
                    {...register('instagram_cover_image_url')}
                    id="instagram_cover_image_url"
                    type="text"
                    className="input"
                    placeholder="https://example.com/cover.jpg"
                    disabled={isSubmitting}
                    value={instagramCoverImageUrl}
                    onChange={(e) => setInstagramCoverImageUrl(e.target.value)}
                  />
                  <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                    Optional cover image URL for Instagram stories and reels.
                  </p>
                </div>
              </div>
            )}

            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="tone" className="label">Tone</label>
                <select {...register('tone')} id="tone" className="input" disabled={isSubmitting}>
                  {TONE_OPTIONS.map((tone) => <option key={tone} value={tone}>{tone}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="audience" className="label">Target Audience</label>
                <select {...register('audience')} id="audience" className="input" disabled={isSubmitting}>
                  <option value="">Select audience...</option>
                  {AUDIENCE_OPTIONS.map((audience) => <option key={audience} value={audience}>{audience}</option>)}
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="keywords" className="label">Keywords (comma-separated)</label>
              <div className="flex gap-2">
                <input {...register('keywords')} id="keywords" type="text" className="input flex-1"
                  placeholder="AI, content marketing, automation, productivity" onChange={handleKeywordsChange} disabled={isSubmitting} />
                <button
                  type="button"
                  onClick={() => setShowKeywordGenerator(true)}
                  disabled={isSubmitting}
                  className="btn-secondary px-4"
                >
                  <Sparkles className="h-4 w-4 mr-1" />
                  AI Generate
                </button>
              </div>
              <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">Optional: Keywords to include for SEO and Meta Ads targeting.</p>
            </div>

            {/* SEO Meta Elements Display */}
            {(metaTitle || metaDescription) && (
              <div className="bg-primary-50 dark:bg-primary-900/20 border border-primary-200 dark:border-primary-800 rounded-lg p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="font-semibold text-primary-800 dark:text-primary-200 flex items-center gap-2">
                    <Sparkles className="h-5 w-5" />
                    SEO Meta Elements
                  </h4>
                  <button
                    type="button"
                    onClick={() => setShowMetaSelector(true)}
                    className="text-xs text-primary-600 dark:text-primary-400 hover:text-primary-800 dark:hover:text-primary-200"
                  >
                    Choose different variation
                  </button>
                </div>
                <div>
                  <label className="text-xs font-medium text-gray-600 dark:text-gray-400 uppercase tracking-wider">Meta Title</label>
                  <input
                    value={metaTitle}
                    onChange={(e) => setMetaTitle(e.target.value)}
                    disabled={isSubmitting}
                    className="input text-sm"
                    maxLength={60}
                  />
                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    {metaTitle.length}/60 characters
                  </p>
                </div>
                <div>
                  <label className="text-xs font-medium text-gray-600 dark:text-gray-400 uppercase tracking-wider">Meta Description</label>
                  <textarea
                    value={metaDescription}
                    onChange={(e) => setMetaDescription(e.target.value)}
                    disabled={isSubmitting}
                    rows={2}
                    className="input text-sm"
                    maxLength={160}
                  />
                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    {metaDescription.length}/160 characters
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* AI Keyword Generator Modal */}
          {showKeywordGenerator && (
            <div className="fixed inset-0 !mt-0 z-[100] flex items-center justify-center bg-black/50 p-4">
              <div className="bg-white dark:bg-gray-900 rounded-xl shadow-xl max-w-lg w-full overflow-hidden">
                <div className="flex items-center justify-between px-6 py-4 border-b border-gray-200 dark:border-gray-700">
                  <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Generate SEO Keywords</h2>
                  <button
                    type="button"
                    onClick={() => setShowKeywordGenerator(false)}
                    className="text-gray-400 dark:text-gray-500 hover:text-gray-600 dark:hover:text-gray-400"
                  >
                    ✕
                  </button>
                </div>
                <div className="p-6 space-y-4">
                  <p className="text-sm text-gray-600 dark:text-gray-400">
                    Generate AI-powered SEO keywords based on your topic, prompt, and source document. These will be added to your keywords field for Meta Ads targeting.
                  </p>

                  <div>
                    <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                      Additional Prompt (optional)
                    </label>
                    <textarea
                      value={kwGenPrompt}
                      onChange={(e) => setKwGenPrompt(e.target.value)}
                      rows={3}
                      placeholder="e.g., focus on small business owners, emphasize CRM automation..."
                      className="input"
                    />
                  </div>

                  <div className="text-xs text-gray-500 dark:text-gray-400">
                    Keywords will be generated from: Topic, Image Description, Source Document, and your additional prompt.
                  </div>

                  <div className="flex justify-end gap-3 pt-2 border-t border-gray-100 dark:border-gray-800">
                    <button
                      type="button"
                      onClick={() => setShowKeywordGenerator(false)}
                      className="btn-secondary"
                      disabled={kwGenerating}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={handleGenerateAIKeywords}
                      disabled={kwGenerating}
                      className="btn-primary"
                    >
                      {kwGenerating ? (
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

          {/* SEO Meta Selector Modal */}
          {showMetaSelector && (
            <div className="fixed inset-0 !mt-0 z-[100] flex items-center justify-center bg-black/50 p-4">
              <div className="bg-white dark:bg-gray-900 rounded-xl shadow-xl max-w-lg w-full overflow-hidden">
                <div className="flex items-center justify-between px-6 py-4 border-b border-gray-200 dark:border-gray-700">
                  <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Choose SEO Meta Variation</h2>
                  <button
                    type="button"
                    onClick={() => setShowMetaSelector(false)}
                    className="text-gray-400 dark:text-gray-500 hover:text-gray-600 dark:hover:text-gray-400"
                  >
                    ✕
                  </button>
                </div>
                <div className="p-6 space-y-4">
                  <p className="text-sm text-gray-600 dark:text-gray-400">
                    Select the meta title and description you want to use. You can edit them below.
                  </p>
                  {metaVariations.map((variation, idx) => (
                    <div
                      key={idx}
                      onClick={() => {
                        setMetaTitle(variation.meta_title)
                        setMetaDescription(variation.meta_description)
                        setShowMetaSelector(false)
                      }}
                      className={clsx(
                        'p-3 rounded-lg border cursor-pointer hover:bg-primary-50 dark:hover:bg-primary-900/20 transition-colors',
                        metaTitle === variation.meta_title && metaDescription === variation.meta_description
                          ? 'border-primary-500 bg-primary-50 dark:bg-primary-900/40'
                          : 'border-gray-200 dark:border-gray-700'
                      )}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-xs font-medium text-gray-600 dark:text-gray-400 uppercase tracking-wider">
                            Variation {idx + 1}
                          </div>
                          <div className="font-medium text-gray-900 dark:text-gray-100">{variation.meta_title}</div>
                          <div className="text-sm text-gray-500 dark:text-gray-400 mt-1">
                            {variation.meta_description}
                          </div>
                        </div>
                        {metaTitle === variation.meta_title && metaDescription === variation.meta_description && (
                          <span className="text-primary-500">
                            ✓ Selected
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                  <div className="flex justify-end gap-3 pt-4 border-t border-gray-100 dark:border-gray-800">
                    <button
                      type="button"
                      onClick={() => setShowMetaSelector(false)}
                      className="btn-secondary"
                      disabled={kwGenerating}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowMetaSelector(false)}
                      className="btn-primary"
                    >
                      Use Selected
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
          
          <div className="space-y-4 border-t border-gray-200 dark:border-gray-700 pt-6">
            <div>
              <label className="label">Platforms</label>
              <div className="flex flex-wrap gap-2">
                {PLATFORM_OPTIONS.filter((platform) => !HIDDEN_PLATFORM_VALUES.has(platform.value) && (jobType !== 'blog' || platform.value !== 'instagram')).map((platform) => (
                  <button key={platform.value} type="button" onClick={() => handlePlatformToggle(platform.value)}
                    className={clsx('flex items-center gap-2 px-4 py-2.5 rounded-lg border-2 text-sm font-medium transition-all',
                      selectedPlatforms.includes(platform.value) ? 'border-primary-500 bg-primary-50 dark:bg-primary-900/40 text-primary-700 dark:text-primary-300 shadow-sm' : 'border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-400 hover:border-gray-300 dark:hover:border-gray-600')} disabled={isSubmitting}>
                    <PlatformIcon platform={platform.value} className="h-4 w-4" />
                    <span>{platform.label}</span>
                  </button>
                ))}
              </div>
              {selectedPlatforms.length === 0 && <p className="mt-1 text-sm text-yellow-600 dark:text-yellow-400">Select at least one platform for publishing.</p>}
            </div>

            {/* Generate Image Toggle */}
            <div className="flex items-center justify-between pt-2">
              <div className="flex items-center gap-3">
                <input
                  {...register('generate_image')}
                  id="generate_image"
                  type="checkbox"
                  className="h-4 w-4 rounded border-gray-300 dark:border-gray-600 text-primary-600 dark:text-primary-400 focus:ring-primary-500" disabled={isSubmitting}
                />
                <label htmlFor="generate_image" className="text-sm font-semibold text-gray-700 dark:text-gray-300">
                  Generate AI Image
                </label>
                <p className="text-xs text-gray-500 dark:text-gray-400">
                  {generateImage ? 'Image will be created alongside your content' : 'Skip image generation (text only)'}
                </p>
              </div>
            </div>

            {generateImage && (
              <>
                <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Image Settings</h2>

            <div>
              <label htmlFor="image_description" className="label">Image Description</label>
              <textarea {...register('image_description')} id="image_description" rows={2} className="input"
                placeholder="Describe the image you want (style, colors, composition, elements...)" disabled={isSubmitting} />
              <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">Optional: The AI will create a detailed image prompt from your content.</p>
            </div>

            <div>
              <label className="label">
                {selectedPlatforms.length > 1 ? 'Aspect Ratios by Platform' : 'Aspect Ratios'}
              </label>

              {selectedPlatforms.length === 0 ? (
                jobType === 'blog' ? (
                  <div>
                    <p className="text-xs text-gray-500 dark:text-gray-400 mb-2">
                      Blog featured image — choose an aspect ratio:
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {ASPECT_RATIOS.map((ratio) => {
                        const isSelected = selectedAspectRatios.includes(ratio.value)
                        return (
                          <button
                            key={ratio.value}
                            type="button"
                            onClick={() => toggleAspectRatio(ratio.value)}
                            className={clsx(
                              'flex items-center gap-2 px-4 py-2 rounded-lg border-2 text-sm font-medium transition-all',
                              isSelected
                                ? 'border-primary-500 bg-primary-50 dark:bg-primary-900/40 text-primary-700 dark:text-primary-300'
                                : 'border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-400 hover:border-gray-300 dark:hover:border-gray-600'
                            )} disabled={isSubmitting}>
                            {ratio.label}
                          </button>
                        )
                      })}
                    </div>
                    <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
                      Leave empty to auto-select Square (1:1) for your blog featured image.
                    </p>
                  </div>
                ) : (
                  <div className="rounded-lg border border-dashed border-gray-300 dark:border-gray-600 bg-gray-50 dark:bg-gray-800 px-4 py-3 text-sm text-gray-500 dark:text-gray-400">
                    Select one or more platforms above to choose aspect ratios tailored to each platform&apos;s size limits.
                  </div>
                )
              ) : selectedPlatforms.length === 1 ? (
                <>
                  <div className="mb-2 flex items-center gap-2 text-xs text-gray-500 dark:text-gray-400">
                    <PlatformIcon platform={selectedPlatforms[0]} className="h-3.5 w-3.5" />
                    <span>{PLATFORM_ASPECT_RATIO_CONFIG[selectedPlatforms[0]].limitHint}</span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {PLATFORM_ASPECT_RATIO_CONFIG[selectedPlatforms[0]].allowed.map((ratio) => {
                      const isSelected = selectedAspectRatios.includes(ratio)
                      const note = PLATFORM_ASPECT_RATIO_CONFIG[selectedPlatforms[0]].ratioNotes[ratio]
                      return (
                        <button
                          key={ratio}
                          type="button"
                          onClick={() => toggleAspectRatio(ratio)}
                          className={clsx(
                            'flex items-center gap-2 px-4 py-2 rounded-lg border-2 text-sm font-medium transition-all',
                            isSelected
                              ? 'border-primary-500 bg-primary-50 dark:bg-primary-900/40 text-primary-700 dark:text-primary-300'
                              : 'border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-400 hover:border-gray-300 dark:hover:border-gray-600'
                          )} disabled={isSubmitting}>
                          <span>{ASPECT_RATIO_LABEL_MAP[ratio]}</span>
                          {note && ratio === '9:16' ? null : note && (
                            <span className="text-xs font-normal text-gray-400 dark:text-gray-500">({note})</span>
                          )}
                        </button>
                      )
                    })}
                  </div>
                  <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
                    Leave empty to auto-select the recommended ratio ({PLATFORM_ASPECT_RATIO_CONFIG[selectedPlatforms[0]].recommended}) for {PLATFORM_ASPECT_RATIO_CONFIG[selectedPlatforms[0]].label}.
                  </p>
                </>
              ) : (
                <div className="space-y-3">
                  <div className="space-y-2.5">
                    {selectedPlatforms.map((platform) => {
                      const cfg = PLATFORM_ASPECT_RATIO_CONFIG[platform]
                      const selectedRatio = platformAspectRatios[platform]
                      return (
                        <div key={platform} className="rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50/60 dark:bg-gray-800/60 p-3.5 space-y-2.5">
                          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
                            <div className="flex items-center gap-2 font-medium text-sm text-gray-900 dark:text-gray-100">
                              <PlatformIcon platform={platform} className="h-4 w-4" />
                              <span>{cfg.label}</span>
                            </div>
                            <span className="text-xs text-gray-500 dark:text-gray-400">{cfg.limitHint}</span>
                          </div>
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              onClick={() => selectPlatformAspectRatio(platform, undefined)}
                              className={clsx(
                                'px-3 py-1.5 rounded-lg border-2 text-xs sm:text-sm font-medium transition-all',
                                !selectedRatio
                                  ? 'border-primary-500 bg-primary-50 dark:bg-primary-900/40 text-primary-700 dark:text-primary-300'
                                  : 'border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-600 dark:text-gray-400 hover:border-gray-300 dark:hover:border-gray-600'
                              )}
                              disabled={isSubmitting}
                            >
                              Auto ({cfg.recommended})
                            </button>
                            {cfg.allowed.map((ratio) => {
                              const isSelected = selectedRatio === ratio
                              return (
                                <button
                                  key={ratio}
                                  type="button"
                                  onClick={() => selectPlatformAspectRatio(platform, ratio)}
                                  className={clsx(
                                    'px-3 py-1.5 rounded-lg border-2 text-xs sm:text-sm font-medium transition-all',
                                    isSelected
                                      ? 'border-primary-500 bg-primary-50 dark:bg-primary-900/40 text-primary-700 dark:text-primary-300'
                                      : 'border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-600 dark:text-gray-400 hover:border-gray-300 dark:hover:border-gray-600'
                                  )}
                                  disabled={isSubmitting}
                                >
                                  {ASPECT_RATIO_LABEL_MAP[ratio]}
                                </button>
                              )
                            })}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                  <p className="text-sm text-gray-500 dark:text-gray-400">
                    Each selected platform receives an image matching its own size limit (e.g., Story/Reel 9:16 for Instagram/Facebook, Landscape 1.91:1 for LinkedIn). Platforms sharing the same ratio reuse one generated image.
                  </p>
                </div>
              )}
            </div>
          </>)}

            {/* Brand Kit Options */}
            <div className="border-t border-gray-200 dark:border-gray-700 pt-6">
              <div className="flex items-center justify-between pt-2">
                <div className="flex items-center gap-3">
                  <input
                    {...register('include_logo')}
                    id="include_logo"
                    type="checkbox"
                    className="h-4 w-4 rounded border-gray-300 dark:border-gray-600 text-primary-600 dark:text-primary-400 focus:ring-primary-500" disabled={isSubmitting}
                  />
                  <label htmlFor="include_logo" className="text-sm font-semibold text-gray-700 dark:text-gray-300">
                    Include Logo
                  </label>
                </div>
                <div className="flex items-center gap-3">
                  <input
                    {...register('include_address', {
                      onChange: () => setAddressManuallyToggled(true),
                    })}
                    id="include_address"
                    type="checkbox"
                    className="h-4 w-4 rounded border-gray-300 dark:border-gray-600 text-primary-600 dark:text-primary-400 focus:ring-primary-500" disabled={isSubmitting}
                  />
                  <label htmlFor="include_address" className="text-sm font-semibold text-gray-700 dark:text-gray-300">
                    Include Address
                  </label>
                </div>
              </div>
              <div className="flex items-center gap-3 mt-2">
                <input
                  {...register('include_company_name')}
                  id="include_company_name"
                  type="checkbox"
                  className="h-4 w-4 rounded border-gray-300 dark:border-gray-600 text-primary-600 dark:text-primary-400 focus:ring-primary-500" disabled={isSubmitting}
                />
                <label htmlFor="include_company_name" className="text-sm font-semibold text-gray-700 dark:text-gray-300">
                  Include Company Name
                </label>
                <p className="text-xs text-gray-500 dark:text-gray-400">Add company name to top-left corner</p>
              </div>
              <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                Brand elements are composited onto generated images. Logo &amp; company name are enabled by default; address is auto-enabled for launch/event posts.
              </p>
            </div>

            {jobType !== 'blog' && (
              <div className="border-t border-gray-200 dark:border-gray-700 pt-6">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <input {...register('use_references')} id="use_references" type="checkbox"
                      className="h-4 w-4 rounded border-gray-300 dark:border-gray-600 text-primary-600 dark:text-primary-400 focus:ring-primary-500" disabled={isSubmitting} />
                    <label htmlFor="use_references" className="text-sm text-gray-700 dark:text-gray-300">Use reference images from library</label>
                  </div>
                  {useReferences && selectedReferenceIds.length > 0 && (
                    <span className="badge badge-primary">{selectedReferenceIds.length} reference{selectedReferenceIds.length !== 1 ? 's' : ''} selected</span>
                  )}
                </div>

                {useReferences && (
                  <div className="mt-4 space-y-3">
                    {selectedReferenceIds.length > 0 && (
                      <div className="flex flex-wrap gap-2">
                        {selectedReferenceIds.map((id) => (
                          <span key={id} className="flex items-center gap-1 px-3 py-1 bg-primary-50 dark:bg-primary-900/40 text-primary-700 dark:text-primary-300 rounded-full text-sm">
                            Reference #{id.slice(0, 8)}
                            <button onClick={() => setSelectedReferenceIds(prev => prev.filter(x => x !== id))} className="ml-1 hover:text-primary-900 dark:hover:text-primary-300">✕</button>
                          </span>
                        ))}
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={() => { setRefPage(1); setShowReferencePicker(true); }}
                      className={clsx('w-full flex items-center justify-center gap-2 px-4 py-3 rounded-lg border-2 text-sm font-medium transition-colors',
                        'border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-400 hover:border-gray-300 dark:hover:border-gray-600 hover:bg-gray-50 dark:hover:bg-gray-800')}
                      disabled={isSubmitting}
                    >
                      <Image className="h-4 w-4" />
                      {selectedReferenceIds.length > 0 ? 'Change References' : 'Select Reference Images'}
                    </button>
                  </div>
                )}
              </div>
            )}
              </div>

          <div className="flex justify-end gap-3 border-t border-gray-200 dark:border-gray-700 pt-6">
            <button type="button" onClick={() => navigate('/dashboard')} className="btn-secondary" disabled={isSubmitting}>Cancel</button>
            <button type="submit" className="btn-primary" disabled={isSubmitting || (jobType !== 'blog' && generateImage && selectedPlatforms.length === 0)}>
              {isSubmitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin mr-2" />
                  Starting generation...
                </>
              ) : (
                <>
                  <Sparkles className="h-4 w-4 mr-2" />
                  Generate with AI
                </>
              )}
            </button>
          </div>
        </form>
      </div>

      {/* Right Sidebar Guide (4 cols on lg) */}
      <div className="lg:col-span-4 space-y-5 lg:sticky lg:top-20">
        <div className="card p-5 bg-primary-50/70 dark:bg-primary-900/30 border border-primary-100 dark:border-primary-800 rounded-2xl space-y-4">
          <div className="flex items-center gap-2 text-primary-800 dark:text-primary-200 font-semibold text-sm">
            <Sparkles className="h-4 w-4 text-primary-600 dark:text-primary-400" />
            <span>AI Pipeline Workflow</span>
          </div>
          <ol className="space-y-2.5 text-xs text-primary-900 dark:text-primary-100 font-medium">
            <li className="flex items-start gap-2">
              <span className="w-5 h-5 rounded-full bg-primary-200 dark:bg-primary-800 text-primary-800 dark:text-primary-100 flex items-center justify-center text-xs flex-shrink-0">1</span>
              <span><strong>Prompt Expansion:</strong> AI analyzes your topic and brand voice</span>
            </li>
            <li className="flex items-start gap-2">
              <span className="w-5 h-5 rounded-full bg-primary-200 dark:bg-primary-800 text-primary-800 dark:text-primary-100 flex items-center justify-center text-xs flex-shrink-0">2</span>
              <span><strong>Content Draft:</strong> Writes tailored copy for each selected platform</span>
            </li>
            {generateImage && (
              <li className="flex items-start gap-2">
                <span className="w-5 h-5 rounded-full bg-primary-200 dark:bg-primary-800 text-primary-800 dark:text-primary-100 flex items-center justify-center text-xs flex-shrink-0">3</span>
                <span><strong>Image Generation:</strong> Renders imagery matched to aspect ratios</span>
              </li>
            )}
            <li className="flex items-start gap-2">
              <span className="w-5 h-5 rounded-full bg-primary-200 dark:bg-primary-800 text-primary-800 dark:text-primary-100 flex items-center justify-center text-xs flex-shrink-0">
                {jobType !== 'blog' && generateImage ? '4' : '3'}
              </span>
              <span><strong>Human Review:</strong> Edit, regenerate, or publish directly</span>
            </li>
          </ol>
        </div>

        {generateImage && (selectedPlatforms.length > 0 || jobType === 'blog') && (
          <div className="card p-5 rounded-2xl border border-gray-200 dark:border-gray-700 space-y-3">
            <div className="flex items-center gap-2">
              <Image className="h-4 w-4 text-gray-600 dark:text-gray-400" />
              <h4 className="font-semibold text-gray-900 dark:text-gray-100 text-sm">
                AI Image Preview
              </h4>
            </div>
            {previewAspectRatio ? (
              <AIImagePreview
                platform={previewPlatform!}
                aspectRatio={previewAspectRatio}
                brandName={brand?.company_name}
                brandLogoUrl={brand?.logo_url}
                imageDescription={watch('image_description') || undefined}
              />
            ) : (
              <div className="rounded-lg border border-dashed border-gray-300 dark:border-gray-600 bg-gray-50 dark:bg-gray-800 px-4 py-4 text-center">
                <p className="text-sm text-gray-500 dark:text-gray-400">
                  Select an aspect ratio above to see how your generated image
                  will look.
                </p>
              </div>
            )}
          </div>
        )}

        <div className="card p-5 rounded-2xl border border-gray-200 dark:border-gray-700 space-y-3">
          <h4 className="font-semibold text-gray-900 dark:text-gray-100 text-sm">Tips for Great Results</h4>
          <ul className="space-y-2 text-xs text-gray-600 dark:text-gray-400 leading-relaxed">
            <li>• <strong>Be descriptive:</strong> Mention concrete details, target outcomes, or themes.</li>
            <li>• <strong>Source context:</strong> Upload notes or briefs to ground the AI generation in factual data.</li>
            <li>• <strong>Aspect ratios:</strong> Choose 1:1 for Instagram feed, 4:5 for LinkedIn/FB, and 9:16 for Stories/Reels.</li>
          </ul>
        </div>
      </div>
    </div>
  </div>

      <ReferencePickerModal
        isOpen={showReferencePicker}
        onClose={() => setShowReferencePicker(false)}
        selectedIds={selectedReferenceIds}
        onToggle={toggleReference}
        searchQuery={refSearchQuery}
        setSearchQuery={setRefSearchQuery}
        selectedTags={refSelectedTags}
        setSelectedTags={setRefSelectedTags}
        aspectRatio={refAspectRatio}
        setAspectRatio={(ar: string) => setRefAspectRatio(ar as ImageAspectRatio | '')}
        page={refPage}
        setPage={setRefPage}
        images={refImages}
        isLoading={refLoading}
        totalPages={refTotalPages}
      />
    </>
  )
}

