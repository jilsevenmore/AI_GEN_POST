import { Image as ImageIcon } from 'lucide-react'
import clsx from 'clsx'
import type { Platform, ImageAspectRatio } from '../api/types'

const RATIO_MAP: Record<ImageAspectRatio, string> = {
  '1:1': '1 / 1',
  '4:5': '4 / 5',
  '1.91:1': '1.91 / 1',
  '9:16': '9 / 16',
}

const RATIO_LABEL: Record<ImageAspectRatio, string> = {
  '1:1': 'Square (1:1)',
  '4:5': 'Portrait (4:5)',
  '1.91:1': 'Landscape (1.91:1)',
  '9:16': 'Story / Reel (9:16)',
}

const PLATFORM_NAME: Record<Platform, string> = {
  instagram: 'Instagram',
  facebook: 'Facebook',
  linkedin: 'LinkedIn',
}

const PLATFORM_COLOR: Record<Platform, string> = {
  instagram: 'from-purple-500 to-pink-500',
  facebook: 'bg-blue-600',
  linkedin: 'bg-blue-700',
}

interface AIImagePreviewProps {
  platform: Platform
  aspectRatio: ImageAspectRatio
  brandName?: string
  brandLogoUrl?: string
  imageDescription?: string
  deviceMode?: 'mobile' | 'desktop'
}

export function AIImagePreview({
  platform,
  aspectRatio,
  brandName = 'Your Brand',
  brandLogoUrl,
  imageDescription,
  deviceMode = 'mobile',
}: AIImagePreviewProps) {
  const cleaned = brandName.toLowerCase().replace(/[^a-z0-9._]/g, '')
  const handle = cleaned || 'yourbrand'
  const initials = brandName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() || '')
    .join('') || 'YB'

  const containerWidthClass =
    deviceMode === 'mobile' ? 'max-w-[390px]' : 'max-w-[560px]'

  return (
    <div className="flex flex-col items-center space-y-3">
      <div className={clsx(containerWidthClass)}>
        <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm overflow-hidden text-gray-900 dark:text-gray-100">
          {/* Header */}
          <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-gray-200 dark:border-gray-700">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="p-[2px] rounded-full bg-gradient-to-tr from-amber-400 via-rose-500 to-purple-600 flex-shrink-0">
                <div className="p-[2px] bg-white dark:bg-gray-900 rounded-full flex-shrink-0">
                  {brandLogoUrl ? (
                    <img
                      src={brandLogoUrl}
                      alt={brandName}
                      className="w-8 h-8 rounded-full object-cover"
                      onError={(e) => {
                        ;(e.target as HTMLImageElement).style.display = 'none'
                      }}
                    />
                  ) : (
                    <div className="w-8 h-8 rounded-full bg-gradient-to-br from-primary-600 to-primary-700 text-white font-semibold text-xs flex items-center justify-center flex-shrink-0">
                      {initials}
                    </div>
                  )}
                </div>
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1">
                  <span className="text-sm font-semibold truncate">{handle}</span>
                  <span
                    className="inline-flex items-center justify-center w-3.5 h-3.5 rounded-full bg-[#0095F6] text-white text-[9px] font-bold flex-shrink-0"
                    title="Verified preview"
                  >
                    ✓
                  </span>
                </div>
                <p className="text-[11px] text-gray-500 dark:text-gray-400 truncate">
                  {brandName}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 text-xs text-gray-400 dark:text-gray-500 bg-gray-50 dark:bg-gray-800 rounded-full px-2 py-1 border border-gray-200 dark:border-gray-700">
              <ImageIcon className="h-3 w-3 mr-1" />
              {PLATFORM_NAME[platform]}
            </div>
          </div>

          {/* Media area - placeholder sized by aspect ratio */}
          <div
            className="bg-gray-100 dark:bg-gray-700 w-full flex items-center justify-center relative overflow-hidden"
            style={{ aspectRatio: RATIO_MAP[aspectRatio] }}
          >
            <div className="absolute inset-0 bg-gradient-to-br from-gray-900/10 to-gray-700/30 dark:from-gray-800/40 dark:to-gray-600/40 flex flex-col items-center justify-center text-center p-4">
              <ImageIcon className="h-12 w-12 text-gray-400 dark:text-gray-500 mb-2" />
              <p className="text-sm font-medium text-gray-600 dark:text-gray-400">
                AI Image Preview
              </p>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                {RATIO_LABEL[aspectRatio]}
              </p>
            </div>
            <div className="absolute bottom-2 right-2 text-[10px] text-gray-500 dark:text-gray-500 bg-white/20 px-1.5 py-0.5 rounded">
              {RATIO_LABEL[aspectRatio]}
            </div>
          </div>

          {/* Caption / description area */}
          <div className="px-3.5 py-3 space-y-1.5">
            {imageDescription ? (
              <>
                <p className="text-sm leading-snug whitespace-pre-wrap break-words text-gray-900 dark:text-gray-100">
                  {imageDescription}
                </p>
                <p className="text-xs text-gray-500 dark:text-gray-400">
                  AI will generate an image matching this description.
                </p>
              </>
            ) : (
              <>
                <p className="text-sm leading-snug whitespace-pre-wrap break-words text-gray-900 dark:text-gray-100 italic">
                  AI will generate an image from your content for this aspect ratio.
                </p>
                <p className="text-xs text-gray-500 dark:text-gray-400">
                  Preview only — image generates after you click Generate with AI.
                </p>
              </>
            )}
          </div>
        </div>
      </div>

      <div className="flex items-center justify-center gap-2 text-xs text-gray-500 dark:text-gray-400">
        <span className="px-2 py-0.5 rounded border border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-400 bg-gray-50 dark:bg-gray-800">
          Aspect: {aspectRatio}
        </span>
        <span className="text-gray-400 dark:text-gray-500">Simulated feed preview</span>
      </div>
    </div>
  )
}
