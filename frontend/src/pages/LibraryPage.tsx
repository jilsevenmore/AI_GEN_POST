import { useState, useRef } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Search, Filter, Tag, Plus, Image, Download, Trash2, Globe, Building2, Upload, X, MoreHorizontal } from 'lucide-react'
import { libraryApi } from '../api/services'
import type { LibraryImageResponse, LibrarySearchRequest, ImageAspectRatio } from '../api/types'
import { useToast } from '../components/Toast'
import clsx from 'clsx'

const ASPECT_RATIOS: { value: ImageAspectRatio; label: string }[] = [
  { value: '1:1', label: 'Square (1:1)' },
  { value: '4:5', label: 'Portrait (4:5)' },
  { value: '1.91:1', label: 'Landscape (1.91:1)' },
  { value: '9:16', label: 'Story (9:16)' },
]

export function LibraryPage() {
  const queryClient = useQueryClient()
  const { toast } = useToast()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedTags, setSelectedTags] = useState<string[]>([])
  const [selectedAspectRatio, setSelectedAspectRatio] = useState<ImageAspectRatio | ''>('')
  const [showGlobalOnly, setShowGlobalOnly] = useState(false)
  const [page, setPage] = useState(1)
  const [selectedImages, setSelectedImages] = useState<string[]>([])

  // Upload modal state
  const [uploadModalOpen, setUploadModalOpen] = useState(false)
  const [uploadFile, setUploadFile] = useState<File | null>(null)
  const [uploadPreviewUrl, setUploadPreviewUrl] = useState<string | null>(null)
  const [uploadPrompt, setUploadPrompt] = useState('')
  const [uploadTags, setUploadTags] = useState('')
  const [uploadAspectRatio, setUploadAspectRatio] = useState<ImageAspectRatio | ''>('')
  const [uploadIsGlobal, setUploadIsGlobal] = useState(false)

  // Bulk edit-tags modal state (applies to selectedImages)
  const [editTagsModalOpen, setEditTagsModalOpen] = useState(false)
  const [editTagsInput, setEditTagsInput] = useState('')

  // Per-image action state
  const [imageToDelete, setImageToDelete] = useState<string | null>(null)
  const [menuImageId, setMenuImageId] = useState<string | null>(null)
  const [savingTags, setSavingTags] = useState(false)

  const resetUploadModal = () => {
    if (uploadPreviewUrl) {
      URL.revokeObjectURL(uploadPreviewUrl)
    }
    setUploadFile(null)
    setUploadPreviewUrl(null)
    setUploadPrompt('')
    setUploadTags('')
    setUploadAspectRatio('')
    setUploadIsGlobal(false)
    setUploadModalOpen(false)
    if (fileInputRef.current) {
      fileInputRef.current.value = ''
    }
  }

  const handleFileSelect = (file: File | undefined) => {
    if (!file) return
    if (!file.type.startsWith('image/')) {
      toast({ message: 'Please select a valid image file.', type: 'error' })
      return
    }
    if (file.size > 10 * 1024 * 1024) {
      toast({ message: 'Image must be smaller than 10MB.', type: 'error' })
      return
    }
    if (uploadPreviewUrl) {
      URL.revokeObjectURL(uploadPreviewUrl)
    }
    setUploadFile(file)
    setUploadPreviewUrl(URL.createObjectURL(file))
    if (!uploadPrompt) {
      setUploadPrompt(file.name.replace(/\.[^/.]+$/, ''))
    }
  }

  const uploadMutation = useMutation({
    mutationFn: () => {
      if (!uploadFile) throw new Error('No file selected')
      return libraryApi.upload(uploadFile, {
        prompt: uploadPrompt.trim() || undefined,
        tags: uploadTags.trim() || undefined,
        aspectRatio: uploadAspectRatio || undefined,
        isGlobal: uploadIsGlobal,
      })
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['library'] })
      toast({ message: 'Image uploaded to library', type: 'success' })
      resetUploadModal()
    },
    onError: (err: any) => {
      const detail = err?.response?.data?.detail
      toast({ message: detail || 'Failed to upload image', type: 'error' })
    },
  })

  const { data: searchResponse, isLoading, error } = useQuery({
    queryKey: ['library', searchQuery, selectedTags, selectedAspectRatio, showGlobalOnly, page],
    queryFn: () => libraryApi.search({
      query: searchQuery || undefined,
      tags: selectedTags,
      aspect_ratio: selectedAspectRatio || undefined,
      is_global: showGlobalOnly || undefined,
      page,
      page_size: 20,
    }),
  })

  const { data: popularTags } = useQuery({
    queryKey: ['library', 'tags'],
    queryFn: () => libraryApi.getPopularTags(20),
  })

  const images = searchResponse?.data?.images || []
  const total = searchResponse?.data?.total || 0
  const totalPages = Math.ceil(total / 20)

  const toggleTag = (tag: string) => {
    setSelectedTags((prev) => prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag])
    setPage(1)
  }

  const toggleImageSelection = (imageId: string) => {
    setSelectedImages((prev) => prev.includes(imageId) ? prev.filter((id) => id !== imageId) : [...prev, imageId])
  }

  const selectAllImages = () => {
    if (selectedImages.length === images.length) {
      setSelectedImages([])
    } else {
      setSelectedImages(images.map((img) => img.id))
    }
  }

  // ---------- Bulk actions ----------

  const openBulkEditTags = () => {
    setEditTagsInput('')
    setEditTagsModalOpen(true)
  }

  const handleSaveBulkTags = async () => {
    const tags = editTagsInput.split(',').map((t) => t.trim()).filter(Boolean)
    setSavingTags(true)
    try {
      await Promise.all(selectedImages.map((id) => libraryApi.updateTags(id, tags)))
      queryClient.invalidateQueries({ queryKey: ['library'] })
      toast({
        message: `Updated tags for ${selectedImages.length} image(s)`,
        type: 'success',
      })
      setEditTagsModalOpen(false)
      setEditTagsInput('')
    } catch (err: any) {
      toast({
        message: err?.response?.data?.detail || 'Failed to update tags',
        type: 'error',
      })
    } finally {
      setSavingTags(false)
    }
  }

  const handleBulkDownload = () => {
    if (selectedImages.length === 0) return
    selectedImages.forEach((id) => {
      const image = images.find((img) => img.id === id)
      if (image?.url) {
        window.open(image.url, '_blank')
      }
    })
    toast({ message: `Downloading ${selectedImages.length} image(s)`, type: 'success' })
  }

  const handleBulkDelete = async () => {
    if (!window.confirm(`Delete ${selectedImages.length} selected image(s)?`)) return
    try {
      await Promise.all(selectedImages.map((id) => libraryApi.delete(id)))
      queryClient.invalidateQueries({ queryKey: ['library'] })
      setSelectedImages([])
      toast({
        message: `Deleted ${selectedImages.length} image(s)`,
        type: 'success',
      })
    } catch (err: any) {
      toast({
        message: err?.response?.data?.detail || 'Failed to delete images',
        type: 'error',
      })
    }
  }

  // ---------- Per-image actions ----------

  const handleEditImageTags = (imageId: string, currentTags: string[]) => {
    setEditTagsInput(currentTags.join(', '))
    setSelectedImages([imageId])
    setEditTagsModalOpen(true)
  }

  const handleDeleteImage = (imageId: string) => {
    setImageToDelete(imageId)
  }

  const confirmDeleteImage = async () => {
    if (!imageToDelete) return
    try {
      await libraryApi.delete(imageToDelete)
      queryClient.invalidateQueries({ queryKey: ['library'] })
      setSelectedImages((prev) => prev.filter((id) => id !== imageToDelete))
      setImageToDelete(null)
      toast({ message: 'Image deleted', type: 'success' })
    } catch (err: any) {
      setImageToDelete(null)
      toast({
        message: err?.response?.data?.detail || 'Failed to delete image',
        type: 'error',
      })
    }
  }

  return (
    <div className="w-full space-y-6 pb-12">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-gray-100">Image Library</h1>
          <p className="text-gray-500 dark:text-gray-400">Browse and manage your approved images</p>
        </div>
        <button
          type="button"
          onClick={() => setUploadModalOpen(true)}
          className="btn-primary"
        >
          <Plus className="h-4 w-4 mr-2" />
          Upload Image
        </button>
      </div>

      {/* Search & Filters */}
      <div className="card p-4 space-y-4">
        <div className="flex flex-col sm:flex-row gap-4">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-5 w-5 text-gray-400 dark:text-gray-500" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => { setSearchQuery(e.target.value); setPage(1); }}
              placeholder="Search by prompt, tags..."
              className="input pl-10"
            />
          </div>

          <div className="flex flex-wrap gap-2">
            <select
              value={selectedAspectRatio}
              onChange={(e) => { setSelectedAspectRatio(e.target.value as ImageAspectRatio); setPage(1); }}
              className="input w-auto"
            >
              <option value="">All Aspect Ratios</option>
              {ASPECT_RATIOS.map((ar) => (
                <option key={ar.value} value={ar.value}>{ar.label}</option>
              ))}
            </select>

            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={showGlobalOnly}
                onChange={(e) => { setShowGlobalOnly(e.target.checked); setPage(1); }}
                className="h-4 w-4 rounded border-gray-300 dark:border-gray-600 text-primary-600 dark:text-primary-400 focus:ring-primary-500"
              />
              <span className="text-sm text-gray-700 dark:text-gray-300">Global only</span>
            </label>
          </div>
        </div>

        {/* Popular Tags */}
        {popularTags?.data && popularTags.data.length > 0 && (
          <div className="flex flex-wrap gap-2">
            <Tag className="h-4 w-4 text-gray-400 dark:text-gray-500 mt-1" />
            {popularTags.data.slice(0, 10).map((tag) => (
              <button
                key={tag.name}
                onClick={() => toggleTag(tag.name)}
                className={clsx(
                  'px-3 py-1 rounded-full text-sm transition-colors',
                  selectedTags.includes(tag.name)
                    ? 'bg-primary-100 dark:bg-primary-900/60 text-primary-700 dark:text-primary-300'
                    : 'bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-400 hover:bg-gray-200'
                )}
              >
                {tag.name} <span className="ml-1 opacity-50">({tag.count})</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Results */}
      <div className="card">
        <div className="p-4 border-b border-gray-200 dark:border-gray-700 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-sm text-gray-500 dark:text-gray-400">
              {total} image{total !== 1 ? 's' : ''} found
            </span>
            {selectedImages.length > 0 && (
              <span className="inline-flex items-center gap-1.5 badge badge-primary">
                <span>{selectedImages.length} selected</span>
                <button
                  type="button"
                  onClick={() => setSelectedImages([])}
                  title="Clear selection"
                  className="hover:text-primary-900 dark:hover:text-primary-300 ml-0.5 leading-none"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2">
            {selectedImages.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  className="btn-primary text-xs py-1.5 px-3 whitespace-nowrap"
                  onClick={openBulkEditTags}
                  disabled={uploadMutation.isPending}
                >
                  <Tag className="h-3.5 w-3.5 mr-1.5" />
                  Edit Tags
                </button>
                <button
                  type="button"
                  className="btn-secondary text-xs py-1.5 px-3 whitespace-nowrap"
                  onClick={handleBulkDownload}
                  disabled={uploadMutation.isPending}
                >
                  <Download className="h-3.5 w-3.5 mr-1.5" />
                  Download
                </button>
                <button
                  type="button"
                  className="btn-danger text-xs py-1.5 px-3 whitespace-nowrap"
                  onClick={handleBulkDelete}
                  disabled={uploadMutation.isPending}
                >
                  <Trash2 className="h-3.5 w-3.5 mr-1.5" />
                  Delete
                </button>
              </div>
            )}

            <select
              value={page}
              onChange={(e) => setPage(Number(e.target.value))}
              className="input w-auto text-sm py-1.5"
              disabled={totalPages <= 1}
            >
              {Array.from({ length: totalPages }, (_, i) => i + 1).map((p) => (
                <option key={p} value={p}>Page {p}</option>
              ))}
            </select>
          </div>
        </div>

        {isLoading ? (
          <div className="p-12 text-center">
            <div className="animate-spin rounded-full h-12 w-12 border-4 border-primary-600 border-t-transparent mx-auto" />
          </div>
        ) : error ? (
          <div className="p-12 text-center text-red-500">Failed to load images</div>
        ) : images.length === 0 ? (
          <div className="p-12 text-center">
            <Image className="h-16 w-16 text-gray-300 mx-auto mb-4" />
            <h3 className="text-lg font-medium text-gray-900 dark:text-gray-100">No images found</h3>
            <p className="mt-1 text-gray-500 dark:text-gray-400">Try adjusting your search or filters</p>
          </div>
        ) : (
          <>
            {/* Grid */}
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4 p-4">
              {images.map((image) => (
                <div
                  key={image.id}
                  className={clsx(
                    'relative group cursor-pointer rounded-lg overflow-hidden bg-gray-100 dark:bg-gray-700 transition-shadow',
                    selectedImages.includes(image.id) ? 'ring-2 ring-primary-500' : 'hover:shadow-lg'
                  )}
                  onClick={() => toggleImageSelection(image.id)}
                >
                  <div className="aspect-square relative">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        setMenuImageId(menuImageId === image.id ? null : image.id)
                      }}
                      className="absolute top-2 right-2 opacity-0 group-hover:opacity-100 bg-black/60 text-white rounded-full p-1.5 transition-opacity"
                      aria-label="More actions"
                    >
                      <MoreHorizontal className="h-4 w-4" />
                    </button>
                    <img
                      src={image.thumbnail_url || image.url}
                      alt={image.prompt}
                      className="w-full h-full object-cover"
                      loading="lazy"
                    />
                    {image.is_global && (
                      <div className="absolute top-2 right-2">
                        <Globe className="h-4 w-4 text-white bg-black/50 rounded-full p-1" />
                      </div>
                    )}
                    <div className="absolute bottom-2 left-2 right-2 flex justify-between">
                      <span className="badge badge-gray">{image.aspect_ratio}</span>
                      <input
                        type="checkbox"
                        checked={selectedImages.includes(image.id)}
                        onChange={() => toggleImageSelection(image.id)}
                        className="h-4 w-4 rounded border-gray-300 dark:border-gray-600 text-primary-600 dark:text-primary-400 focus:ring-primary-500"
                      />
                    </div>
                  </div>

                  {menuImageId === image.id && (
                    <div className="absolute right-2 top-10 w-48 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-lg shadow-lg py-1 z-20">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          setMenuImageId(null)
                          handleEditImageTags(image.id, image.tags)
                        }}
                        className="w-full text-left px-3 py-2 text-sm text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700"
                      >
                        Edit tags
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          setMenuImageId(null)
                          handleDeleteImage(image.id)
                        }}
                        className="w-full text-left px-3 py-2 text-sm text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/40"
                      >
                        Delete
                      </button>
                    </div>
                  )}

                  <div className="p-2 space-y-1">
                    <p className="text-xs font-medium text-gray-900 dark:text-gray-100 truncate" title={image.prompt}>
                      {image.prompt}
                    </p>
                    <div className="flex flex-wrap gap-1">
                      {image.tags.slice(0, 3).map((tag) => (
                        <span key={tag} className="badge badge-gray text-xs">{tag}</span>
                      ))}
                      {image.tags.length > 3 && (
                        <span className="badge badge-gray text-xs">+{image.tags.length - 3}</span>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {/* Pagination */}
            {totalPages > 1 && (
              <div className="px-4 py-3 border-t border-gray-200 dark:border-gray-700 flex items-center justify-between">
                <span className="text-sm text-gray-500 dark:text-gray-400">
                  Page {page} of {totalPages}
                </span>
                <div className="flex gap-2">
                  <button
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    disabled={page === 1}
                    className="btn-secondary text-sm"
                  >
                    Previous
                  </button>
                  <button
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    disabled={page === totalPages}
                    className="btn-secondary text-sm"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Upload Image Modal */}
      {uploadModalOpen && (
        <div className="fixed inset-0 !mt-0 z-[100] flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white dark:bg-gray-900 rounded-xl shadow-xl max-w-lg w-full overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-gray-200 dark:border-gray-700">
              <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Upload Image</h2>
              <button
                type="button"
                onClick={resetUploadModal}
                className="text-gray-400 dark:text-gray-500 hover:text-gray-600 dark:hover:text-gray-400"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault()
                if (uploadFile) uploadMutation.mutate()
              }}
              className="p-6 space-y-4"
            >
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={(e) => handleFileSelect(e.target.files?.[0])}
                className="hidden"
              />

              {uploadPreviewUrl ? (
                <div className="relative rounded-lg overflow-hidden border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800">
                  <img
                    src={uploadPreviewUrl}
                    alt="Upload preview"
                    className="w-full max-h-56 object-contain mx-auto"
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="absolute bottom-2 right-2 btn-secondary text-xs py-1 px-2.5"
                  >
                    Change file
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full border-2 border-dashed border-gray-300 dark:border-gray-600 rounded-lg p-8 text-center hover:border-primary-400 hover:bg-primary-50/30 dark:hover:bg-primary-900/30 transition-colors"
                >
                  <Upload className="h-10 w-10 text-gray-400 dark:text-gray-500 mx-auto mb-2" />
                  <p className="text-sm font-medium text-gray-700 dark:text-gray-300">Click to select an image</p>
                  <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">PNG, JPG, WebP, GIF, or SVG up to 10MB</p>
                </button>
              )}

              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                  Description / Prompt
                </label>
                <input
                  type="text"
                  value={uploadPrompt}
                  onChange={(e) => setUploadPrompt(e.target.value)}
                  placeholder="Describe this image for search..."
                  className="input"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                    Tags (comma-separated)
                  </label>
                  <input
                    type="text"
                    value={uploadTags}
                    onChange={(e) => setUploadTags(e.target.value)}
                    placeholder="e.g. product, hero, banner"
                    className="input"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                    Aspect Ratio
                  </label>
                  <select
                    value={uploadAspectRatio}
                    onChange={(e) => setUploadAspectRatio(e.target.value as ImageAspectRatio | '')}
                    className="input"
                  >
                    <option value="">Auto-detect</option>
                    {ASPECT_RATIOS.map((ar) => (
                      <option key={ar.value} value={ar.value}>{ar.label}</option>
                    ))}
                  </select>
                </div>
              </div>

              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={uploadIsGlobal}
                  onChange={(e) => setUploadIsGlobal(e.target.checked)}
                  className="h-4 w-4 rounded border-gray-300 dark:border-gray-600 text-primary-600 dark:text-primary-400 focus:ring-primary-500"
                />
                <span className="text-sm text-gray-700 dark:text-gray-300">Make available globally</span>
              </label>

              <div className="flex justify-end gap-3 pt-2 border-t border-gray-100 dark:border-gray-800">
                <button
                  type="button"
                  onClick={resetUploadModal}
                  className="btn-secondary"
                  disabled={uploadMutation.isPending}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn-primary"
                  disabled={!uploadFile || uploadMutation.isPending}
                >
                  {uploadMutation.isPending ? 'Uploading...' : 'Upload Image'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Tags Modal */}
      {editTagsModalOpen && (
        <div className="fixed inset-0 !mt-0 z-[100] flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white dark:bg-gray-900 rounded-xl shadow-xl max-w-md w-full overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-gray-200 dark:border-gray-700">
              <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Edit Tags</h2>
              <button
                type="button"
                onClick={() => setEditTagsModalOpen(false)}
                className="text-gray-400 dark:text-gray-500 hover:text-gray-600 dark:hover:text-gray-400"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="p-6 space-y-4">
              <p className="text-sm text-gray-600 dark:text-gray-400">
                Tags will be applied to {selectedImages.length} image{selectedImages.length !== 1 ? 's' : ''}.
              </p>
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                  Tags (comma-separated)
                </label>
                <input
                  type="text"
                  value={editTagsInput}
                  onChange={(e) => setEditTagsInput(e.target.value)}
                  placeholder="e.g. product, hero, banner"
                  className="input"
                  autoFocus
                />
              </div>
              <p className="text-xs text-gray-500 dark:text-gray-400">
                Leave empty to clear all tags.
              </p>
              <div className="flex justify-end gap-3 pt-2 border-t border-gray-100 dark:border-gray-800">
                <button
                  type="button"
                  onClick={() => setEditTagsModalOpen(false)}
                  className="btn-secondary"
                  disabled={savingTags}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSaveBulkTags}
                  className="btn-primary"
                  disabled={savingTags}
                >
                  {savingTags ? 'Updating...' : 'Save Tags'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}