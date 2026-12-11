import { useEffect, useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Save, Image, Loader2, AlertCircle, CheckCircle, Trash2 } from 'lucide-react'
import { brandApi } from '../api/services'
import type { BrandKitResponse, BrandKitCreate, BrandKitUpdate } from '../api/types'
import clsx from 'clsx'

const brandKitSchema = z.object({
  company_name: z.string().min(1, 'Company name is required'),
  tagline: z.string().optional(),
  address: z.string().optional(),
  primary_color: z.string().regex(/^#[0-9A-Fa-f]{6}$/, 'Invalid color format').optional().or(z.literal('')),
  secondary_color: z.string().regex(/^#[0-9A-Fa-f]{6}$/, 'Invalid color format').optional().or(z.literal('')),
  tone: z.string().optional(),
  use_openai_only: z.boolean().default(false),
})

type BrandKitForm = z.infer<typeof brandKitSchema>

const TONE_OPTIONS = [
  'Professional', 'Friendly', 'Casual', 'Authoritative', 'Conversational',
  'Inspirational', 'Educational', 'Humorous', 'Minimalist', 'Bold',
]

export function BrandKitPage() {
  const queryClient = useQueryClient()
  const [logoFile, setLogoFile] = useState<File | null>(null)
  const [logoPreview, setLogoPreview] = useState<string | null>(null)
  const [logoLoadError, setLogoLoadError] = useState(false)
  const [activeTab, setActiveTab] = useState<'details' | 'logo' | 'advanced'>('details')

  const { data: brandResponse, isLoading, error } = useQuery({
    queryKey: ['brand'],
    queryFn: () => brandApi.get(),
  })

  const brand = brandResponse?.data

  const updateMutation = useMutation({
    mutationFn: (data: BrandKitCreate) => brandApi.upsert(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['brand'] })
    },
  })

  const uploadLogoMutation = useMutation({
    mutationFn: (file: File) => brandApi.uploadLogo(file),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['brand'] })
      setLogoFile(null)
      setLogoPreview(null)
    },
  })

  const deleteLogoMutation = useMutation({
    mutationFn: () => brandApi.deleteLogo(),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['brand'] })
    },
  })

  const {
    register,
    handleSubmit,
    setValue,
    watch,
    reset,
    formState: { errors, isDirty },
  } = useForm<BrandKitForm>({
    resolver: zodResolver(brandKitSchema),
    defaultValues: {
      company_name: '',
      tagline: '',
      address: '',
      primary_color: '#2563EB',
      secondary_color: '#7C3AED',
      tone: 'Professional',
      use_openai_only: false,
    },
  })

  // Initialize form with brand data when loaded/updated
  useEffect(() => {
    setLogoLoadError(false)
    if (brand) {
      reset({
        company_name: brand.company_name,
        tagline: brand.tagline || '',
        address: brand.address || '',
        primary_color: brand.primary_color || '#2563EB',
        secondary_color: brand.secondary_color || '#7C3AED',
        tone: brand.tone || 'Professional',
        use_openai_only: brand.use_openai_only,
      })
    }
  }, [brand, reset])

  const primaryColor = watch('primary_color') || '#2563EB'
  const secondaryColor = watch('secondary_color') || '#7C3AED'

  const onSubmit = (data: BrandKitForm) => {
    const submitData: BrandKitCreate = {
      company_name: data.company_name,
      tagline: data.tagline || undefined,
      address: data.address || undefined,
      primary_color: data.primary_color || undefined,
      secondary_color: data.secondary_color || undefined,
      tone: data.tone || undefined,
      use_openai_only: data.use_openai_only,
    }
    updateMutation.mutate(submitData)
  }

  const handleLogoChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (file) {
      if (!file.type.startsWith('image/')) {
        alert('Please select an image file')
        return
      }
      if (file.size > 5 * 1024 * 1024) {
        alert('File size must be less than 5MB')
        return
      }
      setLogoFile(file)
      setLogoPreview(URL.createObjectURL(file))
    }
  }

  const handleLogoUpload = () => {
    if (logoFile) {
      uploadLogoMutation.mutate(logoFile)
    }
  }

  const handleDeleteLogo = () => {
    if (confirm('Are you sure you want to remove the logo?')) {
      deleteLogoMutation.mutate()
    }
  }

  if (isLoading) {
    return (
      <div className="w-full">
        <div className="flex items-center justify-center h-64">
          <Loader2 className="h-12 w-12 animate-spin text-primary-600 dark:text-primary-400" />
        </div>
      </div>
    )
  }

  if (error) {
    return (
      <div className="w-full">
        <div className="card p-8 text-center">
          <AlertCircle className="h-12 w-12 text-red-500 mx-auto mb-4" />
          <h2 className="text-lg font-medium text-gray-900 dark:text-gray-100">Failed to load brand kit</h2>
        </div>
      </div>
    )
  }

  const watchedCompanyName = watch('company_name') || brand?.company_name || 'Your Company'
  const watchedTagline = watch('tagline') || brand?.tagline || 'Your brand tagline goes here'
  const watchedTone = watch('tone') || brand?.tone || 'Professional'

  return (
    <div className="w-full space-y-6 pb-12">
      {/* Header */}
      <div>
        <h1 className="text-2xl sm:text-3xl font-bold text-gray-900 dark:text-gray-100 tracking-tight">Brand Kit</h1>
        <p className="text-sm text-gray-500 dark:text-gray-400">Configure your company identity, styling guidelines, and AI generation tone</p>
      </div>

      {/* Tabs */}
      <div className="card">
        <div className="border-b border-gray-200 dark:border-gray-700">
          <nav className="flex gap-1 p-1.5" aria-label="Brand kit tabs">
            {[
              { id: 'details', label: 'Brand Details', icon: null },
              { id: 'logo', label: 'Company Logo', icon: Image },
              { id: 'advanced', label: 'AI Privacy & Settings', icon: null },
            ].map((tab) => (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id as typeof activeTab)}
                className={clsx(
                  'flex items-center gap-2 px-4 py-2.5 rounded-lg text-sm font-medium transition-colors',
                  activeTab === tab.id
                    ? 'bg-primary-50 dark:bg-primary-900/40 text-primary-700 dark:text-primary-300 shadow-xs'
                    : 'text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-700'
                )}
              >
                {tab.icon && <tab.icon className="h-4 w-4" />}
                {tab.label}
              </button>
            ))}
          </nav>
        </div>

        <div className="p-5 sm:p-7">
          {activeTab === 'details' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
              {/* Form on left (7 cols on lg) */}
              <form onSubmit={handleSubmit(onSubmit)} className="lg:col-span-7 space-y-5" noValidate>
                <div>
                  <label htmlFor="company_name" className="label font-medium">Company Name *</label>
                  <input
                    {...register('company_name')}
                    id="company_name"
                    type="text"
                    className="input"
                    placeholder="Acme Inc."
                  />
                  {errors.company_name && <p className="mt-1 text-sm text-red-600 dark:text-red-400">{errors.company_name.message}</p>}
                </div>

                <div>
                  <label htmlFor="tagline" className="label font-medium">Tagline</label>
                  <input
                    {...register('tagline')}
                    id="tagline"
                    type="text"
                    className="input"
                    placeholder="Empowering businesses with AI"
                  />
                </div>

                <div>
                  <label htmlFor="address" className="label font-medium">Address</label>
                  <textarea
                    {...register('address')}
                    id="address"
                    rows={2}
                    className="input"
                    placeholder="123 Main St, San Francisco, CA 94102"
                  />
                  <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">Rendered accurately onto generated images via deterministic code.</p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="primary_color" className="label font-medium">Primary Brand Color</label>
                    <div className="flex items-center gap-3">
                      <input
                        id="primary_color_picker"
                        type="color"
                        aria-label="Primary Brand Color Picker"
                        value={/^#[0-9A-Fa-f]{6}$/.test(primaryColor) ? primaryColor : '#2563EB'}
                        onChange={(e) =>
                          setValue('primary_color', e.target.value, {
                            shouldDirty: true,
                            shouldValidate: true,
                          })
                        }
                        className="h-10 w-10 rounded-lg border border-gray-300 dark:border-gray-600 cursor-pointer flex-shrink-0"
                      />
                      <input
                        {...register('primary_color')}
                        id="primary_color"
                        type="text"
                        className="input flex-1 font-mono text-sm"
                        placeholder="#2563EB"
                      />
                    </div>
                    {errors.primary_color && (
                      <p className="mt-1 text-xs text-red-600 dark:text-red-400">{errors.primary_color.message}</p>
                    )}
                  </div>

                  <div>
                    <label htmlFor="secondary_color" className="label font-medium">Secondary Accent Color</label>
                    <div className="flex items-center gap-3">
                      <input
                        id="secondary_color_picker"
                        type="color"
                        aria-label="Secondary Accent Color Picker"
                        value={/^#[0-9A-Fa-f]{6}$/.test(secondaryColor) ? secondaryColor : '#7C3AED'}
                        onChange={(e) =>
                          setValue('secondary_color', e.target.value, {
                            shouldDirty: true,
                            shouldValidate: true,
                          })
                        }
                        className="h-10 w-10 rounded-lg border border-gray-300 dark:border-gray-600 cursor-pointer flex-shrink-0"
                      />
                      <input
                        {...register('secondary_color')}
                        id="secondary_color"
                        type="text"
                        className="input flex-1 font-mono text-sm"
                        placeholder="#7C3AED"
                      />
                    </div>
                    {errors.secondary_color && (
                      <p className="mt-1 text-xs text-red-600 dark:text-red-400">{errors.secondary_color.message}</p>
                    )}
                  </div>
                </div>

                <div>
                  <label htmlFor="tone" className="label font-medium">Default Tone of Voice</label>
                  <select
                    {...register('tone')}
                    id="tone"
                    className="input"
                  >
                    {TONE_OPTIONS.map((tone) => (
                      <option key={tone} value={tone}>{tone}</option>
                    ))}
                  </select>
                </div>

                <div className="flex items-center justify-end gap-3 pt-4 border-t border-gray-200 dark:border-gray-700">
                  <button
                    type="submit"
                    disabled={updateMutation.isPending || !isDirty}
                    className="btn-primary px-6"
                  >
                    {updateMutation.isPending ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin mr-2" />
                        Saving...
                      </>
                    ) : (
                      <>
                        <Save className="h-4 w-4 mr-2" />
                        Save Changes
                      </>
                    )}
                  </button>
                </div>
              </form>

              {/* Live Preview on right (5 cols on lg) */}
              <div className="lg:col-span-5 space-y-4 lg:sticky lg:top-20">
                <div className="p-5 rounded-2xl border border-gray-200 dark:border-gray-700 bg-gray-50/70 dark:bg-gray-800/70 space-y-4">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">Live Brand Preview</h3>
                  
                  {/* Brand Card Mockup */}
                  <div 
                    className="p-5 rounded-xl shadow-xs text-white space-y-3 transition-colors duration-200"
                    style={{
                      background: `linear-gradient(135deg, ${primaryColor} 0%, ${secondaryColor} 100%)`
                    }}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-white/20 dark:bg-gray-900/20 backdrop-blur-xs">
                        {watchedTone}
                      </span>
                      {brand?.logo_url && !logoLoadError && (
                        <div className="bg-white/95 dark:bg-gray-900/95 rounded-md p-1 shadow-xs">
                          <img
                            src={brand.logo_url}
                            alt="Logo"
                            onError={() => setLogoLoadError(true)}
                            className="h-6 w-auto max-w-[96px] object-contain"
                          />
                        </div>
                      )}
                    </div>
                    <div>
                      <h4 className="text-xl font-bold leading-tight">{watchedCompanyName}</h4>
                      <p className="text-xs text-white/80 mt-1">{watchedTagline}</p>
                    </div>
                  </div>

                  {/* Color Palettes Breakdown */}
                  <div className="space-y-2 pt-2">
                    <p className="text-xs font-medium text-gray-600 dark:text-gray-400">Palette Values</p>
                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <div className="flex items-center gap-2 p-2 rounded-lg bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700">
                        <div className="w-5 h-5 rounded-md flex-shrink-0 shadow-2xs" style={{ backgroundColor: primaryColor }} />
                        <span className="font-mono text-gray-700 dark:text-gray-300">{primaryColor}</span>
                      </div>
                      <div className="flex items-center gap-2 p-2 rounded-lg bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700">
                        <div className="w-5 h-5 rounded-md flex-shrink-0 shadow-2xs" style={{ backgroundColor: secondaryColor }} />
                        <span className="font-mono text-gray-700 dark:text-gray-300">{secondaryColor}</span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'logo' && (
            <div className="space-y-6">
              <div className="text-center">
                {logoPreview || brand?.logo_url ? (
                  logoLoadError && !logoPreview ? (
                    <div className="w-72 py-6 px-4 mx-auto rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-900/70 flex flex-col items-center justify-center gap-2 text-amber-800 dark:text-amber-200">
                      <AlertCircle className="h-7 w-7 text-amber-500" />
                      <p className="text-xs font-medium">Saved logo could not be loaded</p>
                      <button
                        type="button"
                        onClick={handleDeleteLogo}
                        disabled={deleteLogoMutation.isPending}
                        className="text-xs text-red-600 dark:text-red-400 hover:text-red-700 dark:hover:text-red-300 font-medium inline-flex items-center gap-1 mt-1"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Remove broken logo
                      </button>
                    </div>
                  ) : (
                    <div className="relative inline-flex items-center justify-center p-3 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50/70 dark:bg-gray-800/70 min-w-[140px] min-h-[96px]">
                      <img
                        src={logoPreview || brand?.logo_url!}
                        alt="Company logo"
                        onError={() => setLogoLoadError(true)}
                        onLoad={() => setLogoLoadError(false)}
                        className="max-w-xs max-h-36 object-contain rounded-md"
                      />
                      {!logoPreview && brand?.logo_url && (
                        <button
                          type="button"
                          onClick={handleDeleteLogo}
                          disabled={deleteLogoMutation.isPending}
                          title="Remove logo"
                          className="absolute -top-2 -right-2 p-1.5 rounded-full bg-red-500 text-white shadow-sm hover:bg-red-600 transition-colors"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  )
                ) : (
                  <div className="w-64 h-32 mx-auto rounded-lg border-2 border-dashed border-gray-300 dark:border-gray-600 flex flex-col items-center justify-center text-gray-500 dark:text-gray-400">
                    <Image className="h-12 w-12 mb-2" />
                    <p>No logo uploaded</p>
                  </div>
                )}
              </div>

              {logoFile && (
                <div className="card p-4 bg-yellow-50 dark:bg-yellow-900/40 border-yellow-200 dark:border-yellow-800">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-lg bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 flex items-center justify-center overflow-hidden">
                        <img src={logoPreview!} alt="Preview" className="w-full h-full object-cover" />
                      </div>
                      <div>
                        <p className="font-medium text-yellow-800 dark:text-yellow-200">{logoFile.name}</p>
                        <p className="text-sm text-yellow-700 dark:text-yellow-300">{(logoFile.size / 1024).toFixed(1)} KB</p>
                      </div>
                    </div>
                    <div className="flex gap-2">
                      <button
                        onClick={() => { setLogoFile(null); setLogoPreview(null); }}
                        className="btn-secondary text-sm"
                      >
                        Cancel
                      </button>
                      <button
                        onClick={handleLogoUpload}
                        disabled={uploadLogoMutation.isPending}
                        className="btn-primary text-sm"
                      >
                        {uploadLogoMutation.isPending ? (
                          <>
                            <Loader2 className="h-4 w-4 animate-spin mr-2" />
                            Uploading...
                          </>
                        ) : (
                          'Upload'
                        )}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {!logoFile && !logoPreview && !brand?.logo_url && (
                <div className="text-center">
                  <label className="btn-secondary cursor-pointer">
                    <Image className="h-4 w-4 mr-2" />
                    Upload Logo
                    <input
                      type="file"
                      accept="image/*"
                      onChange={handleLogoChange}
                      className="hidden"
                    />
                  </label>
                  <p className="mt-2 text-sm text-gray-500 dark:text-gray-400">PNG, JPG up to 5MB. Recommended: 512x512px with transparent background.</p>
                </div>
              )}

              {brand?.logo_url && !logoFile && (
                <div className="text-center">
                  <label className="btn-secondary cursor-pointer">
                    <Image className="h-4 w-4 mr-2" />
                    Replace Logo
                    <input
                      type="file"
                      accept="image/*"
                      onChange={handleLogoChange}
                      className="hidden"
                    />
                  </label>
                </div>
              )}
            </div>
          )}

          {activeTab === 'advanced' && (
            <div className="space-y-6">
              <div className="card p-4 bg-gray-50 dark:bg-gray-800 border-gray-200 dark:border-gray-700">
                <div className="flex items-start gap-3">
                  <div className="flex-shrink-0 w-10 h-10 rounded-lg bg-primary-100 dark:bg-primary-900/60 flex items-center justify-center">
                    <CheckCircle className="h-5 w-5 text-primary-600 dark:text-primary-400" />
                  </div>
                  <div className="flex-1">
                    <h3 className="font-medium text-gray-900 dark:text-gray-100">OpenAI Only Mode</h3>
                    <p className="text-sm text-gray-600 dark:text-gray-400 mt-1">
                      When enabled, all AI generation uses OpenAI models instead of free OpenRouter models.
                      This ensures your prompts and brand data are not logged by free model providers.
                    </p>
                  </div>
                </div>
              </div>

              <div>
                <label className="flex items-center gap-3 cursor-pointer">
                  <input
                    {...register('use_openai_only')}
                    type="checkbox"
                    className="h-5 w-5 rounded border-gray-300 dark:border-gray-600 text-primary-600 dark:text-primary-400 focus:ring-primary-500"
                  />
                  <div>
                    <p className="font-medium text-gray-900 dark:text-gray-100">Use OpenAI models only (no free models)</p>
                    <p className="text-sm text-gray-500 dark:text-gray-400">Recommended for sensitive brands and regulated industries</p>
                  </div>
                </label>
              </div>

              <div className="card p-4 border-l-4 border-primary-500">
                <h4 className="font-medium text-gray-900 dark:text-gray-100 mb-2">How Brand Kit is Used</h4>
                <ul className="space-y-1 text-sm text-gray-600 dark:text-gray-400">
                  <li>• Company name, tagline, and tone are injected into every AI prompt</li>
                  <li>• Logo and address are composited onto images via code (not AI) for accuracy</li>
                  <li>• Primary/secondary colors guide image generation style</li>
                  <li>• OpenAI Only mode prevents prompt logging by free model providers</li>
                </ul>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}