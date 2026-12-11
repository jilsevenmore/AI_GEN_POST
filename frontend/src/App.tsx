import { Routes, Route, Navigate, useLocation } from 'react-router-dom'
import { Layout } from './components/Layout'
import { LoginPage } from './pages/LoginPage'
import { RegisterPage } from './pages/RegisterPage'
import { ForgotPasswordPage } from './pages/ForgotPasswordPage'
import { ResetPasswordPage } from './pages/ResetPasswordPage'
import { DashboardPage } from './pages/DashboardPage'
import { JobFormPage } from './pages/JobFormPage'
import { ReviewPage } from './pages/ReviewPage'
import { LibraryPage } from './pages/LibraryPage'
import { BrandKitPage } from './pages/BrandKitPage'
import { PublishPage } from './pages/PublishPage'
import { SettingsPage } from './pages/SettingsPage'
import { CrmPage } from './pages/CrmPage'
import { LegalPage } from './pages/LegalPage'
import { OnboardingPage } from './pages/OnboardingPage'
import { CalendarPage } from './pages/CalendarPage'
import { BetaDashboardPage } from './pages/BetaDashboardPage'
import { BufferCallbackPage } from './pages/BufferCallbackPage'
import { GoogleCallbackPage } from './pages/GoogleCallbackPage'
import { SeoPage } from './pages/SeoPage'
import { SeoContentDetailPage } from './pages/SeoContentDetailPage'
import { useAuth } from './hooks/useAuth'
import { ThemeProvider } from './providers/ThemeProvider'

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, isLoading } = useAuth()
  
  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="animate-spin rounded-full h-12 w-12 border-4 border-primary-600 border-t-transparent"></div>
      </div>
    )
  }
  
  if (!isAuthenticated) {
    return <Navigate to="/login" replace />
  }
  
  return <>{children}</>
}

function PublicRoute({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, isLoading } = useAuth()
  
  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="animate-spin rounded-full h-12 w-12 border-4 border-primary-600 border-t-transparent"></div>
      </div>
    )
  }
  
  if (isAuthenticated) {
    return <Navigate to="/dashboard" replace />
  }
  
  return <>{children}</>
}

export default function App() {
  return (
    <ThemeProvider>
      <Routes>
        {/* Public auth routes */}
        <Route path="/login" element={
          <PublicRoute>
            <LoginPage />
          </PublicRoute>
        } />
        <Route path="/register" element={
          <PublicRoute>
            <RegisterPage />
          </PublicRoute>
        } />
        <Route path="/forgot-password" element={
          <PublicRoute>
            <ForgotPasswordPage />
          </PublicRoute>
        } />
        <Route path="/reset-password" element={
          <PublicRoute>
            <ResetPasswordPage />
          </PublicRoute>
        } />

        {/* OAuth callbacks */}
        <Route path="/auth/buffer/callback" element={<BufferCallbackPage />} />
        <Route path="/auth/google/callback" element={<GoogleCallbackPage />} />

        {/* Protected app routes */}
        <Route path="/" element={
          <ProtectedRoute>
            <Layout />
          </ProtectedRoute>
        }>
          <Route index element={<DashboardPage />} />
          <Route path="dashboard" element={<DashboardPage />} />
          <Route path="create/:type" element={<JobFormPage />} />
          <Route path="review/:jobId" element={<ReviewPage />} />
          <Route path="library" element={<LibraryPage />} />
          <Route path="brand" element={<BrandKitPage />} />
          <Route path="calendar" element={<CalendarPage />} />
          <Route path="crm" element={<CrmPage />} />
          <Route path="publish/:contentId" element={<PublishPage />} />
          <Route path="settings" element={<SettingsPage />} />
          <Route path="legal/:page" element={<LegalPage />} />
          <Route path="seo" element={<SeoPage />} />
          <Route path="seo/:contentId" element={<SeoContentDetailPage />} />
          <Route path="beta/onboarding/:userId" element={<OnboardingPage />} />
          <Route path="beta/dashboard" element={<BetaDashboardPage />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </ThemeProvider>
  )
}
