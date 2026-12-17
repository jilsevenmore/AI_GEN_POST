import api from './client'
import type {
  Token, UserRegister, UserLogin, UserResponse,
  ForgotPasswordRequest, ForgotPasswordResponse,
  ResetPasswordRequest, ResetPasswordResponse,
  JobCreate, JobResponse, JobListResponse, JobStatus, SourceFileUploadResponse, SourceTextExtractionResponse,
  ContentResponse, ReviewResponse, RegenerateRequest, RegeneratePlatformTextRequest, ApproveRequest,
  ChannelConnection, PublishRequest, PublishAttemptResponse,
  BufferConnectResponse, BufferConnectRequest,
  LibraryImageResponse, LibrarySearchResponse, LibrarySearchRequest, SaveToLibraryRequest, ImageTag,
  BrandKitResponse, BrandKitCreate, BrandKitUpdate,
  QuotaResponse,
  SEOKeywordResponse, SEOKeywordCreate, SEOKeywordUpdate,
  SEOKeywordGenerateRequest, SEOKeywordGenerateResponse, SEOContentListItem,
  SEOMetaGenerateRequest, SEOMetaGenerateResponse,
  CalendarSource, CalendarEventType, GoogleAuthUrlResponse,
  CalendarEventListResponse, CalendarSyncResponse,
} from './types'

// Auth
export const authApi = {
  register: (data: UserRegister) => api.post<UserResponse>('/auth/register', data),
  login: (data: UserLogin) => api.post<Token>('/auth/login', data),
  refresh: (refreshToken: string) => api.post<Token>('/auth/refresh', { refresh_token: refreshToken }),
  me: () => api.get<UserResponse>('/auth/me'),
  logout: () => api.post('/auth/logout'),
  forgotPassword: (data: ForgotPasswordRequest) =>
    api.post<ForgotPasswordResponse>('/auth/forgot-password', data),
  resetPassword: (data: ResetPasswordRequest) =>
    api.post<ResetPasswordResponse>('/auth/reset-password', data),
}

// Jobs
export const jobsApi = {
  create: (data: JobCreate) => api.post<JobResponse>('/jobs', data),
  list: (params?: { page?: number; page_size?: number; status?: JobStatus }) => 
    api.get<JobListResponse>('/jobs', { params }),
  get: (id: string) => api.get<JobResponse>(`/jobs/${id}`),
  cancel: (id: string) => api.delete(`/jobs/${id}`),
  retry: (id: string) => api.post<JobResponse>(`/jobs/${id}/retry`),
  simulateProgress: (id: string) => api.post<JobResponse>(`/jobs/${id}/simulate-progress`),
  uploadSourceFile: (jobId: string, file: File) => {
    const formData = new FormData()
    formData.append('file', file)
    return api.post<SourceFileUploadResponse>(`/jobs/${jobId}/source-files`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    })
  },
  extractSourceText: (file: File) => {
    const formData = new FormData()
    formData.append('file', file)
    return api.post<SourceTextExtractionResponse>('/jobs/extract-source-text', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    })
  },
}

// Review
export const reviewApi = {
  get: (jobId: string) => api.get<ReviewResponse>(`/review/${jobId}`),
  regenerate: (jobId: string, data: RegenerateRequest) => 
    api.post<ReviewResponse>(`/review/${jobId}/regenerate`, data),
  regenerateText: (jobId: string, data: RegeneratePlatformTextRequest) =>
    api.post<ReviewResponse>(`/review/${jobId}/regenerate-text`, data),
  approve: (jobId: string, data: ApproveRequest) => 
    api.post<ContentResponse>(`/review/${jobId}/approve`, data),
}

// Publish
export const publishApi = {
  listChannels: (contentId?: string) =>
    api.get<ChannelConnection[]>('/publish/channels', {
      params: contentId ? { content_id: contentId } : undefined,
    }),
  getBufferAuthUrl: () => api.get<BufferConnectResponse>('/publish/buffer/connect'),
  connectBuffer: (data: BufferConnectRequest) => 
    api.post<ChannelConnection>('/publish/buffer/connect', data),
  disconnectChannel: (channelId: string) => api.delete(`/publish/buffer/channels/${channelId}`),
  publish: (data: PublishRequest) =>
    api.post<PublishAttemptResponse[]>('/publish', data),
  schedule: (data: PublishRequest) =>
    api.post<PublishAttemptResponse[]>('/publish/schedule', data),
  getAttempts: (contentId: string) => 
    api.get<PublishAttemptResponse[]>(`/publish/attempts/${contentId}`),
  retry: (attemptId: string) => 
    api.post<PublishAttemptResponse>(`/publish/attempts/${attemptId}/retry`),
}

// Library
export const libraryApi = {
  search: (params: LibrarySearchRequest) => 
    api.get<LibrarySearchResponse>('/library/search', { params }),
  get: (imageId: string) => api.get<LibraryImageResponse>(`/library/${imageId}`),
  save: (data: SaveToLibraryRequest) => 
    api.post<LibraryImageResponse>('/library', data),
  upload: (file: File, options?: { prompt?: string; tags?: string; aspectRatio?: string; isGlobal?: boolean }) => {
    const formData = new FormData()
    formData.append('file', file)
    if (options?.prompt) formData.append('prompt', options.prompt)
    if (options?.tags) formData.append('tags', options.tags)
    if (options?.aspectRatio) formData.append('aspect_ratio', options.aspectRatio)
    if (options?.isGlobal !== undefined) formData.append('is_global', String(options.isGlobal))
    return api.post<LibraryImageResponse>('/library/upload', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    })
  },
  updateTags: (imageId: string, tags: string[]) => 
    api.patch<LibraryImageResponse>(`/library/${imageId}/tags`, { tags }),
  delete: (imageId: string) => api.delete(`/library/${imageId}`),
  getPopularTags: (limit?: number) => 
    api.get<ImageTag[]>('/library/tags/popular', { params: { limit } }),
}

// Brand
export const brandApi = {
  get: () => api.get<BrandKitResponse>('/brand'),
  upsert: (data: BrandKitCreate) => api.put<BrandKitResponse>('/brand', data),
  update: (data: BrandKitUpdate) => api.patch<BrandKitResponse>('/brand', data),
  uploadLogo: (file: File) => {
    const formData = new FormData()
    formData.append('file', file)
    return api.post<BrandKitResponse>('/brand/logo', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    })
  },
  deleteLogo: () => api.delete<BrandKitResponse>('/brand/logo'),
}

// Health
export const healthApi = {
  check: () => api.get('/health'),
  db: () => api.get('/health/db'),
  redis: () => api.get('/health/redis'),
  all: () => api.get('/health/all'),
}

// Legal
export const legalApi = {
  getPrivacy: () => api.get('/legal/privacy', { responseType: 'text' }),
  getTerms: () => api.get('/legal/terms', { responseType: 'text' }),
  getPrivacyMarkdown: () => api.get<{ markdown: string }>('/legal/privacy/markdown'),
  getTermsMarkdown: () => api.get<{ markdown: string }>('/legal/terms/markdown'),
}

// Beta
export const betaApi = {
  // Users
  inviteUser: (data: { email: string; name?: string }) => api.post('/beta/invite', data),
  listUsers: (params?: { status?: string }) => api.get('/beta/users', { params }),
  getUser: (userId: string) => api.get(`/beta/users/${userId}`),
  activateUser: (userId: string) => api.post(`/beta/users/${userId}/activate`),
  
  // Onboarding
  getOnboardingProgress: (userId: string) => api.get(`/beta/users/${userId}/onboarding`),
  completeOnboardingStep: (userId: string, stepKey: string, timeSpentSeconds?: number) => 
    api.post(`/beta/users/${userId}/onboarding/${stepKey}/complete`, { time_spent_seconds: timeSpentSeconds }),
  
  // Feedback
  submitFeedback: (userId: string, data: { type: string; title: string; description: string; priority?: string; context?: Record<string, any> }) => 
    api.post(`/beta/users/${userId}/feedback`, data),
  getUserFeedback: (userId: string) => api.get(`/beta/users/${userId}/feedback`),
  
  // Metrics
  getMetrics: (days?: number) => api.get('/beta/metrics', { params: { days } }),
  getDashboard: () => api.get('/beta/dashboard'),
}

// Calendar
export const calendarApi = {
  getGoogleAuthUrl: () => api.get<GoogleAuthUrlResponse>('/calendar/google/auth-url'),
  listEvents: (params?: {
    source?: CalendarSource
    event_type?: CalendarEventType
    start_date?: string
    end_date?: string
    page?: number
    page_size?: number
  }) => api.get<CalendarEventListResponse>('/calendar/events', { params }),
  syncGoogle: (days_ahead?: number) =>
    api.post<CalendarSyncResponse>('/calendar/sync/google', {}, { params: { days_ahead } }),
  syncIndian: (months?: number, sources?: string[], startDate?: string) =>
    api.post<CalendarSyncResponse>('/calendar/sync/indian', {}, { params: { months, sources, start_date: startDate } }),
  listConnections: () => api.get<{ id: string; provider: string; calendar_id: string; is_active: boolean; synced_at?: string; created_at: string }[]>('/calendar/connections'),
}

// SEO
export const seoApi = {
  listContent: (params?: { page?: number; page_size?: number }) =>
    api.get<SEOContentListItem[]>('/seo', { params }),
  generateKeywords: (data: SEOKeywordGenerateRequest) =>
    api.post<SEOKeywordGenerateResponse>('/seo/generate', data),
  generateKeywordsFromText: (data: SEOKeywordGenerateRequest) =>
    api.post<SEOKeywordGenerateResponse>('/seo/generate-text', data),
  getContentKeywords: (contentId: string) =>
    api.get<SEOKeywordResponse[]>(`/seo/${contentId}/keywords`),
  addKeyword: (data: SEOKeywordCreate) =>
    api.post<SEOKeywordResponse>('/seo/keywords', data),
  updateKeyword: (keywordId: string, data: SEOKeywordUpdate) =>
    api.patch<SEOKeywordResponse>(`/seo/keywords/${keywordId}`, data),
  deleteKeyword: (keywordId: string) =>
    api.delete(`/seo/keywords/${keywordId}`),
  generateMetaElements: (data: SEOMetaGenerateRequest) =>
    api.post<SEOMetaGenerateResponse>('/seo/generate-meta', data),
}

