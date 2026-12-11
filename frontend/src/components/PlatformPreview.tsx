import React, { useState, useMemo } from 'react'
import {
  Heart,
  MessageCircle,
  Send,
  Bookmark,
  MoreHorizontal,
  ThumbsUp,
  Share2,
  Repeat2,
  Globe,
  X,
  Building2,
  ChevronDown,
  ChevronUp,
} from 'lucide-react'
import clsx from 'clsx'
import type { Platform } from '../api/types'

export interface PlatformPreviewProps {
  platform: Platform
  text: string
  hashtags?: string[]
  imageUrl?: string
  imageAspectRatio?: string
  brandName?: string
  brandLogoUrl?: string
  deviceMode?: 'mobile' | 'desktop'
}

const PLATFORM_CHAR_LIMITS: Record<Platform, number> = {
  instagram: 2200,
  facebook: 63206,
  linkedin: 3000,
}

const TRUNCATE_LIMITS: Record<Platform, number> = {
  instagram: 125,
  facebook: 250,
  linkedin: 210,
}

/**
 * Formats post text with highlighted #hashtags, @mentions, and URLs
 * matching each platform's link styling.
 */
function renderFormattedText(
  text: string,
  hashtags: string[],
  linkColorClass: string
): React.ReactNode {
  const normalizedExisting = new Set(
    (text.match(/#[A-Za-z0-9_]+/g) || []).map((t) => t.toLowerCase())
  )
  const extraTags = hashtags
    .map((h) => h.replace(/^#+/, '').trim())
    .filter((h) => h && !normalizedExisting.has(`#${h.toLowerCase()}`))
    .map((h) => `#${h}`)

  const fullText = extraTags.length > 0 ? `${text.trimEnd()}\n\n${extraTags.join(' ')}` : text

  // Split on hashtags, @mentions, or URLs while keeping delimiters
  const parts = fullText.split(/(#[A-Za-z0-9_]+|@[A-Za-z0-9_.]+|https?:\/\/[^\s]+)/g)

  return parts.map((part, idx) => {
    if (/^(#[A-Za-z0-9_]+|@[A-Za-z0-9_.]+|https?:\/\/[^\s]+)$/.test(part)) {
      return (
        <span key={idx} className={clsx('font-normal hover:underline cursor-pointer', linkColorClass)}>
          {part}
        </span>
      )
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>
  })
}

function BrandAvatar({
  brandName,
  brandLogoUrl,
  sizeClass = 'w-9 h-9',
  roundedClass = 'rounded-full',
}: {
  brandName: string
  brandLogoUrl?: string
  sizeClass?: string
  roundedClass?: string
}) {
  const [imgError, setImgError] = useState(false)
  const initials = brandName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() || '')
    .join('') || 'YB'

  if (brandLogoUrl && !imgError) {
    return (
      <img
        src={brandLogoUrl}
        alt={brandName}
        onError={() => setImgError(true)}
        className={clsx(sizeClass, roundedClass, 'object-cover bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 flex-shrink-0')}
      />
    )
  }

  return (
    <div
      className={clsx(
        sizeClass,
        roundedClass,
        'bg-gradient-to-br from-primary-600 to-primary-700 text-white font-semibold text-xs flex items-center justify-center flex-shrink-0'
      )}
    >
      {initials || <Building2 className="w-4 h-4" />}
    </div>
  )
}

export function PlatformPreview({
  platform,
  text,
  hashtags = [],
  imageUrl,
  imageAspectRatio,
  brandName = 'Your Brand',
  brandLogoUrl,
  deviceMode = 'mobile',
}: PlatformPreviewProps) {
  const [expanded, setExpanded] = useState(false)
  const [liked, setLiked] = useState(false)
  const [saved, setSaved] = useState(false)

  const charLimit = PLATFORM_CHAR_LIMITS[platform] ?? 2200
  const truncateAt = TRUNCATE_LIMITS[platform] ?? 150
  const isOverLimit = text.length > charLimit
  const isNearLimit = text.length > charLimit * 0.9 && !isOverLimit

  const handle = useMemo(() => {
    const cleaned = brandName.toLowerCase().replace(/[^a-z0-9._]/g, '')
    return cleaned || 'yourbrand'
  }, [brandName])

  const needsTruncation = text.length > truncateAt
  const displayText = useMemo(() => {
    if (expanded || !needsTruncation) return text
    // Cut cleanly at word boundary near truncateAt
    const slice = text.slice(0, truncateAt)
    const lastSpace = slice.lastIndexOf(' ')
    return lastSpace > truncateAt * 0.6 ? slice.slice(0, lastSpace) : slice
  }, [text, expanded, needsTruncation, truncateAt])

  const containerWidthClass =
    deviceMode === 'mobile' ? 'max-w-[390px]' : 'max-w-[560px]'

  return (
    <div className="flex flex-col items-center space-y-3">
      <div className={clsx('w-full transition-all duration-200', containerWidthClass)}>
        {platform === 'instagram' && (
          <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm overflow-hidden text-gray-900 dark:text-gray-100">
            {/* Instagram Header */}
            <div className="flex items-center justify-between px-3.5 py-2.5">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="p-[2px] rounded-full bg-gradient-to-tr from-amber-400 via-rose-500 to-purple-600 flex-shrink-0">
                  <div className="p-[2px] bg-white dark:bg-gray-900 rounded-full">
                    <BrandAvatar
                      brandName={brandName}
                      brandLogoUrl={brandLogoUrl}
                      sizeClass="w-8 h-8"
                      roundedClass="rounded-full"
                    />
                  </div>
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1">
                    <span className="text-sm font-semibold text-gray-900 dark:text-gray-100 truncate">{handle}</span>
                    <span
                      className="inline-flex items-center justify-center w-3.5 h-3.5 rounded-full bg-[#0095F6] text-white text-[9px] font-bold flex-shrink-0"
                      title="Verified preview"
                    >
                      ✓
                    </span>
                  </div>
                  <p className="text-[11px] text-gray-500 dark:text-gray-400 truncate">{brandName}</p>
                </div>
              </div>
              <MoreHorizontal className="w-5 h-5 text-gray-700 dark:text-gray-300 flex-shrink-0" />
            </div>

            {/* Instagram Media */}
            {imageUrl ? (
              <div className="bg-gray-100 dark:bg-gray-700 w-full flex items-center justify-center overflow-hidden max-h-[460px]">
                <img
                  src={imageUrl}
                  alt="Instagram post preview"
                  className="w-full h-auto max-h-[460px] object-cover"
                />
              </div>
            ) : (
              <div className="bg-gray-100 dark:bg-gray-700 h-64 flex items-center justify-center text-xs text-gray-400 dark:text-gray-500">
                No image attached
              </div>
            )}

            {/* Instagram Actions */}
            <div className="px-3.5 pt-2.5 pb-1 flex items-center justify-between">
              <div className="flex items-center gap-4">
                <button
                  type="button"
                  onClick={() => setLiked((v) => !v)}
                  className="hover:opacity-70 transition-opacity"
                  aria-label="Toggle like preview"
                >
                  <Heart
                    className={clsx(
                      'w-6 h-6 transition-colors',
                      liked ? 'fill-red-500 text-red-500' : 'text-gray-900 dark:text-gray-100'
                    )}
                  />
                </button>
                <MessageCircle className="w-6 h-6 text-gray-900 dark:text-gray-100" />
                <Send className="w-6 h-6 text-gray-900 dark:text-gray-100" />
              </div>
              <button
                type="button"
                onClick={() => setSaved((v) => !v)}
                className="hover:opacity-70 transition-opacity"
                aria-label="Toggle save preview"
              >
                <Bookmark
                  className={clsx(
                    'w-6 h-6 transition-colors',
                    saved ? 'fill-gray-900 text-gray-900 dark:text-gray-100' : 'text-gray-900 dark:text-gray-100'
                  )}
                />
              </button>
            </div>

            {/* Likes & Caption */}
            <div className="px-3.5 pb-3.5 space-y-1.5">
              <p className="text-sm font-semibold text-gray-900 dark:text-gray-100">
                {liked ? '1,249' : '1,248'} likes
              </p>
              <div className="text-sm leading-snug text-gray-900 dark:text-gray-100 whitespace-pre-wrap break-words">
                <span className="font-semibold mr-1.5">{handle}</span>
                {renderFormattedText(
                  displayText,
                  expanded || !needsTruncation ? hashtags : [],
                  'text-[#00376B]'
                )}
                {needsTruncation && !expanded && (
                  <>
                    {'... '}
                    <button
                      type="button"
                      onClick={() => setExpanded(true)}
                      className="text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-300 font-normal"
                    >
                      more
                    </button>
                  </>
                )}
                {needsTruncation && expanded && (
                  <button
                    type="button"
                    onClick={() => setExpanded(false)}
                    className="block mt-1 text-xs text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-300"
                  >
                    Show less
                  </button>
                )}
              </div>
              <p className="text-xs text-gray-400 dark:text-gray-500">View all 18 comments</p>
              <p className="text-[10px] uppercase tracking-wide text-gray-400 dark:text-gray-500">Just now</p>
            </div>
          </div>
        )}

        {platform === 'facebook' && (
          <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm overflow-hidden text-[#050505]">
            {/* Facebook Header */}
            <div className="flex items-start justify-between px-4 pt-3 pb-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <BrandAvatar
                  brandName={brandName}
                  brandLogoUrl={brandLogoUrl}
                  sizeClass="w-10 h-10"
                  roundedClass="rounded-full"
                />
                <div className="min-w-0">
                  <p className="text-[15px] font-semibold leading-tight text-[#050505] truncate">
                    {brandName}
                  </p>
                  <div className="flex items-center gap-1 text-xs text-[#65676B] mt-0.5">
                    <span>Just now</span>
                    <span>·</span>
                    <Globe className="w-3 h-3" />
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2 text-[#65676B]">
                <MoreHorizontal className="w-5 h-5" />
                <X className="w-5 h-5" />
              </div>
            </div>

            {/* Facebook Caption (above image) */}
            <div className="px-4 pb-3 text-[15px] leading-normal whitespace-pre-wrap break-words">
              {renderFormattedText(
                displayText,
                expanded || !needsTruncation ? hashtags : [],
                'text-[#1877F2]'
              )}
              {needsTruncation && !expanded && (
                <>
                  {'... '}
                  <button
                    type="button"
                    onClick={() => setExpanded(true)}
                    className="font-semibold text-[#65676B] hover:underline"
                  >
                    See more
                  </button>
                </>
              )}
              {needsTruncation && expanded && (
                <button
                  type="button"
                  onClick={() => setExpanded(false)}
                  className="block mt-1 text-xs font-semibold text-[#65676B] hover:underline"
                >
                  See less
                </button>
              )}
            </div>

            {/* Facebook Media */}
            {imageUrl && (
              <div className="bg-gray-100 dark:bg-gray-700 w-full overflow-hidden max-h-[460px]">
                <img
                  src={imageUrl}
                  alt="Facebook post preview"
                  className="w-full h-auto max-h-[460px] object-cover"
                />
              </div>
            )}

            {/* Facebook Engagement Summary */}
            <div className="px-4 py-2.5 flex items-center justify-between text-[13px] text-[#65676B] border-b border-gray-200 dark:border-gray-700 mx-3">
              <div className="flex items-center gap-1.5">
                <span className="inline-flex items-center -space-x-1">
                  <span className="w-[18px] h-[18px] rounded-full bg-[#1877F2] text-white text-[10px] flex items-center justify-center ring-1 ring-white">
                    👍
                  </span>
                  <span className="w-[18px] h-[18px] rounded-full bg-[#F33E58] text-white text-[10px] flex items-center justify-center ring-1 ring-white">
                    ❤️
                  </span>
                </span>
                <span>{liked ? '43' : '42'}</span>
              </div>
              <div className="flex items-center gap-3">
                <span>8 comments</span>
                <span>3 shares</span>
              </div>
            </div>

            {/* Facebook Action Bar */}
            <div className="grid grid-cols-3 px-2 py-1 text-[14px] font-semibold text-[#65676B]">
              <button
                type="button"
                onClick={() => setLiked((v) => !v)}
                className={clsx(
                  'flex items-center justify-center gap-2 py-2 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors',
                  liked && 'text-[#1877F2]'
                )}
              >
                <ThumbsUp className={clsx('w-4 h-4', liked && 'fill-[#1877F2]')} />
                <span>Like</span>
              </button>
              <button
                type="button"
                className="flex items-center justify-center gap-2 py-2 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors"
              >
                <MessageCircle className="w-4 h-4" />
                <span>Comment</span>
              </button>
              <button
                type="button"
                className="flex items-center justify-center gap-2 py-2 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors"
              >
                <Share2 className="w-4 h-4" />
                <span>Share</span>
              </button>
            </div>
          </div>
        )}

        {platform === 'linkedin' && (
          <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm overflow-hidden text-gray-900 dark:text-gray-100">
            {/* LinkedIn Header */}
            <div className="flex items-start justify-between px-4 pt-3 pb-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <BrandAvatar
                  brandName={brandName}
                  brandLogoUrl={brandLogoUrl}
                  sizeClass="w-11 h-11"
                  roundedClass="rounded-md"
                />
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-gray-900 dark:text-gray-100 truncate">{brandName}</p>
                  <p className="text-xs text-gray-500 dark:text-gray-400">1,420 followers</p>
                  <div className="flex items-center gap-1 text-xs text-gray-500 dark:text-gray-400">
                    <span>Just now</span>
                    <span>•</span>
                    <Globe className="w-3 h-3" />
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-[#0A66C2]">+ Follow</span>
                <MoreHorizontal className="w-5 h-5 text-gray-600 dark:text-gray-400" />
              </div>
            </div>

            {/* LinkedIn Caption (above image) */}
            <div className="px-4 pb-3 text-sm leading-relaxed text-gray-900 dark:text-gray-100 whitespace-pre-wrap break-words">
              {renderFormattedText(
                displayText,
                expanded || !needsTruncation ? hashtags : [],
                'text-[#0A66C2] font-semibold'
              )}
              {needsTruncation && !expanded && (
                <>
                  {'... '}
                  <button
                    type="button"
                    onClick={() => setExpanded(true)}
                    className="text-gray-500 dark:text-gray-400 hover:text-[#0A66C2] font-medium inline-flex items-center gap-0.5"
                  >
                    see more <ChevronDown className="w-3.5 h-3.5" />
                  </button>
                </>
              )}
              {needsTruncation && expanded && (
                <button
                  type="button"
                  onClick={() => setExpanded(false)}
                  className="mt-1 text-xs text-gray-500 dark:text-gray-400 hover:text-[#0A66C2] font-medium inline-flex items-center gap-0.5"
                >
                  see less <ChevronUp className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* LinkedIn Media */}
            {imageUrl && (
              <div className="bg-gray-100 dark:bg-gray-700 w-full overflow-hidden max-h-[460px] border-y border-gray-100 dark:border-gray-800">
                <img
                  src={imageUrl}
                  alt="LinkedIn post preview"
                  className="w-full h-auto max-h-[460px] object-cover"
                />
              </div>
            )}

            {/* LinkedIn Engagement Summary */}
            <div className="px-4 py-2 flex items-center justify-between text-xs text-gray-500 dark:text-gray-400 border-b border-gray-200 dark:border-gray-700 mx-3">
              <div className="flex items-center gap-1.5">
                <span className="inline-flex items-center -space-x-1">
                  <span className="w-4 h-4 rounded-full bg-[#0A66C2] text-white text-[9px] flex items-center justify-center ring-1 ring-white">
                    👍
                  </span>
                  <span className="w-4 h-4 rounded-full bg-emerald-600 text-white text-[9px] flex items-center justify-center ring-1 ring-white">
                    👏
                  </span>
                  <span className="w-4 h-4 rounded-full bg-amber-500 text-white text-[9px] flex items-center justify-center ring-1 ring-white">
                    💡
                  </span>
                </span>
                <span>{liked ? '49' : '48'}</span>
              </div>
              <div className="flex items-center gap-2">
                <span>6 comments</span>
                <span>•</span>
                <span>3 reposts</span>
              </div>
            </div>

            {/* LinkedIn Action Bar */}
            <div className="grid grid-cols-4 px-2 py-1 text-xs font-semibold text-gray-600 dark:text-gray-400">
              <button
                type="button"
                onClick={() => setLiked((v) => !v)}
                className={clsx(
                  'flex items-center justify-center gap-1.5 py-2.5 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors',
                  liked && 'text-[#0A66C2]'
                )}
              >
                <ThumbsUp className={clsx('w-4 h-4', liked && 'fill-[#0A66C2]')} />
                <span>Like</span>
              </button>
              <button
                type="button"
                className="flex items-center justify-center gap-1.5 py-2.5 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors"
              >
                <MessageCircle className="w-4 h-4" />
                <span>Comment</span>
              </button>
              <button
                type="button"
                className="flex items-center justify-center gap-1.5 py-2.5 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors"
              >
                <Repeat2 className="w-4 h-4" />
                <span>Repost</span>
              </button>
              <button
                type="button"
                className="flex items-center justify-center gap-1.5 py-2.5 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors"
              >
                <Send className="w-4 h-4" />
                <span>Send</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Platform spec & character limit footer */}
      <div className="flex flex-wrap items-center justify-center gap-3 text-xs text-gray-500 dark:text-gray-400">
        <span
          className={clsx(
            'px-2.5 py-1 rounded-full border font-medium',
            isOverLimit
              ? 'bg-red-50 dark:bg-red-900/40 text-red-700 dark:text-red-300 border-red-200 dark:border-red-800'
              : isNearLimit
              ? 'bg-amber-50 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800'
              : 'bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-400 border-gray-200 dark:border-gray-700'
          )}
        >
          {text.length.toLocaleString()} / {charLimit.toLocaleString()} chars
        </span>
        {imageAspectRatio && (
          <span className="px-2.5 py-1 rounded-full bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-400">
            Aspect: {imageAspectRatio}
          </span>
        )}
        <span className="text-gray-400 dark:text-gray-500">
          Simulated {platform.charAt(0).toUpperCase() + platform.slice(1)} feed preview
        </span>
      </div>
    </div>
  )
}
