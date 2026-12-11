import { Outlet, NavLink, useNavigate, useLocation } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth'
import { 
  LayoutDashboard, 
  PlusCircle, 
  Image, 
  Palette, 
  Settings, 
  LogOut,
  Menu,
  X,
  ChevronDown,
  Info,
  Users,
  BarChart3,
  Calendar,
  Sun,
  Moon,
  Monitor,
  type LucideIcon,
} from 'lucide-react'
import { useTheme, type Theme } from '../providers/ThemeProvider'
import { useState } from 'react'
import clsx from 'clsx'
import { ToastProvider } from './Toast'

const navigation: { name: string; href: string; icon: LucideIcon; matchPrefix?: string }[] = [
  { name: 'Dashboard', href: '/dashboard', icon: LayoutDashboard },
  { name: 'Calendar', href: '/calendar', icon: Calendar },
  { name: 'Create Content', href: '/create/post', icon: PlusCircle, matchPrefix: '/create' },
  { name: 'Image Library', href: '/library', icon: Image },
  { name: 'Brand Kit', href: '/brand', icon: Palette },
  { name: 'CRM', href: '/crm', icon: Users },
  { name: 'SEO Keywords', href: '/seo', icon: BarChart3 },
  { name: 'Settings', href: '/settings', icon: Settings },
]

export function Layout() {
  const { user, logout } = useAuth()
  const { theme, setTheme } = useTheme()
  const navigate = useNavigate()
  const location = useLocation()
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [userMenuOpen, setUserMenuOpen] = useState(false)
  const [noticeDismissed, setNoticeDismissed] = useState(() =>
    sessionStorage.getItem('freeModelNoticeDismissed') === 'true'
  )

  const handleLogout = async () => {
    await logout()
    navigate('/login')
  }

  const dismissNotice = () => {
    sessionStorage.setItem('freeModelNoticeDismissed', 'true')
    setNoticeDismissed(true)
  }

  return (
    <ToastProvider>
      <div className="min-h-screen bg-gray-50 dark:bg-gray-950">
        {/* Mobile sidebar backdrop */}
        {sidebarOpen && (
          <div 
            className="fixed inset-0 z-40 bg-black/50 lg:hidden"
            onClick={() => setSidebarOpen(false)}
            aria-hidden="true"
          />
        )}

        {/* Sidebar */}
        <aside
          className={clsx(
            'fixed inset-y-0 left-0 z-50 w-64 flex flex-col bg-gradient-to-b from-gray-900 via-gray-900 to-gray-800 transform transition-transform duration-200 lg:translate-x-0',
            sidebarOpen ? 'translate-x-0' : '-translate-x-full'
          )}
          aria-label="Main navigation"
        >
          {/* Brand header */}
          <div className="flex h-16 items-center justify-between px-5 border-b border-white/10 flex-shrink-0">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-primary-500 to-purple-600 flex items-center justify-center shadow-lg">
                <span className="text-white text-xs font-bold">AG</span>
              </div>
              <h1 className="text-base font-bold text-white tracking-tight">AI Gen Post</h1>
            </div>
            <button
              className="lg:hidden p-1.5 rounded-lg text-gray-400 hover:text-white hover:bg-white/10"
              onClick={() => setSidebarOpen(false)}
              aria-label="Close sidebar"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          {/* Nav links */}
          <nav className="flex-1 px-3 py-4 space-y-0.5 overflow-y-auto scrollbar-thin" aria-label="Navigation">
            {navigation.map((item) => {
              const isPrefixActive = item.matchPrefix ? location.pathname.startsWith(item.matchPrefix) : false
              return (
              <NavLink
                key={item.name}
                to={item.href}
                className={({ isActive }) => {
                  const active = isActive || isPrefixActive
                  return clsx(
                    'flex items-center gap-3 py-2.5 rounded-lg text-sm font-medium transition-all duration-150 group',
                    active
                      ? 'bg-white/15 text-white pl-[10px] border-l-2 border-primary-400'
                      : 'text-gray-400 hover:bg-white/8 hover:text-white px-3'
                  )
                }}
                onClick={() => setSidebarOpen(false)}
              >
                {({ isActive }) => {
                  const active = isActive || isPrefixActive
                  return (
                  <>
                    <div className={clsx(
                      'w-7 h-7 rounded-md flex items-center justify-center flex-shrink-0 transition-colors',
                      active ? 'bg-primary-500/30 text-primary-300' : 'text-gray-400 group-hover:text-white'
                    )}>
                      <item.icon className="h-4 w-4" aria-hidden={true} />
                    </div>
                    <span>{item.name}</span>
                    {active && <div className="ml-auto w-1.5 h-1.5 rounded-full bg-primary-400 mr-1" />}
                  </>
                  )
                }}
              </NavLink>
              )
            })}
          </nav>

          {/* User card */}
          <div className="p-3 border-t border-white/10 flex-shrink-0">
            <div className="flex items-center gap-3 px-3 py-2.5 bg-white/8 rounded-xl">
              <div className="w-8 h-8 rounded-full bg-gradient-to-br from-primary-400 to-purple-500 flex items-center justify-center flex-shrink-0 shadow">
                <span className="text-xs font-bold text-white">
                  {user?.email?.charAt(0).toUpperCase()}
                </span>
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-white truncate" title={user?.email}>{user?.email}</p>
                <p className="text-xs text-gray-500 truncate">
                  {user?.company_id ? `${user.company_id.slice(0, 10)}…` : 'Default workspace'}
                </p>
              </div>
            </div>
          </div>
        </aside>

        {/* Main content */}
        <div
          className={clsx(
            'lg:pl-64 flex flex-col',
            location.pathname === '/calendar' ? 'h-screen overflow-hidden' : 'min-h-screen'
          )}
        >
          {/* Top bar */}
          <header className="sticky top-0 z-30 bg-white/95 dark:bg-gray-900/95 backdrop-blur-sm border-b border-gray-200 dark:border-gray-800 shadow-sm">
            <div className="flex h-16 items-center justify-between px-4 sm:px-6 lg:px-10">
              <button
                className="lg:hidden p-2 rounded-lg text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800"
                onClick={() => setSidebarOpen(true)}
                aria-label="Open sidebar"
              >
                <Menu className="h-6 w-6" />
              </button>

              <div className="flex-1 lg:flex-none" />

              <div className="flex items-center gap-4">
                {/* Theme toggle: Light / Dark / System */}
                <div
                  className="inline-flex items-center rounded-full bg-gray-100 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 p-1"
                  role="group"
                  aria-label="Theme"
                >
                  {([
                    { value: 'light', icon: Sun, label: 'Light theme' },
                    { value: 'dark', icon: Moon, label: 'Dark theme' },
                    { value: 'system', icon: Monitor, label: 'System theme' },
                  ] as const).map(({ value, icon: Icon, label }) => (
                    <button
                      key={value}
                      type="button"
                      onClick={() => setTheme(value as Theme)}
                      aria-label={label}
                      aria-pressed={theme === value}
                      title={label}
                      className={clsx(
                        'p-2 rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-primary-500',
                        theme === value
                          ? 'bg-white dark:bg-gray-600 text-gray-900 dark:text-white shadow-sm'
                          : 'text-gray-500 dark:text-gray-300 hover:text-gray-800 dark:hover:text-white'
                      )}
                    >
                      <Icon className="h-[18px] w-[18px]" />
                    </button>
                  ))}
                </div>

                {/* User menu */}
                <div className="relative">
                  <button
                    className="flex items-center gap-2 p-2 rounded-lg text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800 focus:outline-none focus:ring-2 focus:ring-primary-500"
                    onClick={() => setUserMenuOpen(!userMenuOpen)}
                    aria-expanded={userMenuOpen}
                    aria-haspopup="true"
                  >
                    <div className="w-8 h-8 rounded-full bg-gradient-to-br from-primary-400 to-purple-500 flex items-center justify-center">
                      <span className="text-sm font-medium text-white">
                        {user?.email?.charAt(0).toUpperCase()}
                      </span>
                    </div>
                    <span className="hidden sm:block text-sm font-medium text-gray-700 dark:text-gray-200">
                      {user?.email}
                    </span>
                    <ChevronDown className="h-4 w-4 text-gray-400 dark:text-gray-500" />
                  </button>

                  {userMenuOpen && (
                    <>
                      <div className="fixed inset-0 z-40" onClick={() => setUserMenuOpen(false)} />
                      <div className="absolute right-0 mt-2 w-52 bg-white dark:bg-gray-900 rounded-xl shadow-lg border border-gray-100 dark:border-gray-800 py-1.5 z-50">
                        <div className="px-4 py-2.5 border-b border-gray-100 dark:border-gray-800">
                          <p className="text-xs text-gray-400 dark:text-gray-500">Signed in as</p>
                          <p className="text-sm font-medium text-gray-900 dark:text-gray-100 truncate">{user?.email}</p>
                        </div>
                        <NavLink
                          to="/settings"
                          onClick={() => setUserMenuOpen(false)}
                          className="w-full flex items-center gap-2 px-4 py-2 text-sm text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-800"
                        >
                          <Settings className="h-4 w-4 text-gray-400 dark:text-gray-500" />
                          Settings
                        </NavLink>
                        <button
                          onClick={handleLogout}
                          className="w-full flex items-center gap-2 px-4 py-2 text-sm text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/30"
                        >
                          <LogOut className="h-4 w-4" />
                          Sign out
                        </button>
                      </div>
                    </>
                  )}
                </div>
              </div>
            </div>

            {/* Free model notice — sticky sub-banner */}
            {!noticeDismissed && (
              <div className="bg-amber-50 dark:bg-amber-950/50 border-t border-amber-100 dark:border-amber-900 px-4 sm:px-6 lg:px-10 py-2 flex items-center gap-2">
                <Info className="h-4 w-4 text-amber-500 flex-shrink-0" />
                <p className="text-xs text-amber-700 dark:text-amber-300 flex-1">
                  <span className="font-semibold">Free AI models active.</span> Quality may vary.{' '}
                  <a href="/settings" className="underline font-medium hover:text-amber-900 dark:hover:text-amber-200">Upgrade to OpenAI</a> for consistent results.
                </p>
                <button onClick={dismissNotice} className="text-amber-400 hover:text-amber-600 ml-2 flex-shrink-0" aria-label="Dismiss">
                  <X className="h-4 w-4" />
                </button>
              </div>
            )}
          </header>

          {/* Page content — fade in on route change */}
          <main
            key={location.pathname}
            className={clsx(
              'animate-fade-in-up',
              location.pathname === '/calendar'
                ? 'flex-1 min-h-0 p-3 sm:p-4 flex flex-col overflow-hidden'
                : 'px-4 py-6 sm:px-6 sm:py-8 lg:px-10 lg:py-8'
            )}
          >
            <Outlet />
          </main>
        </div>
      </div>
    </ToastProvider>
  )
}
