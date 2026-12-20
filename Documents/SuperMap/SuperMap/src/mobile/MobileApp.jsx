/**
 * The phone app: a social-style Home Page, PPN, Alerts and Profile the visitor
 * puts on the bottom bar, and the fixed center All Screens button. All screens
 * flow out of that button into a frosted grid; its layout is the visitor's and
 * survives a reload.
 */
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { viewFromPath } from '../lib/appRoutes'
import { doorTitle } from '../lib/appRegistry'
import { visibleModes } from '../features/accounts/menuCatalog'
import { isAndroidNativeApp, isNativeApp, usesNativeScreen } from '../lib/nativePlatform'
import { applyMobileLayout, useMobileTheme } from '../lib/mobileTheme'
import { useKeyboardInset } from '../lib/viewportInset'
import { useSheetBack } from '../lib/sheetBack'
import { useSuperMapAccount } from '../features/accounts/SuperMapAccounts'
import { SIDE_TAB_CHOICES } from '../lib/mobileShellPrefs'
import LoadingBar from '../components/LoadingBar'
import { BRAND_LOGO_ALT, BRAND_LOGO_SRC } from '../constants'
import MobileBottomBar from './MobileBottomBar'
import AllScreensGrid from './AllScreensGrid'
import MobileHome from './MobileHome'
import MobileHomeNative from './MobileHomeNative'
import MobileNews from './MobileNews'
import MobileCrime from './MobileCrime'
import MobileBulletin from './MobileBulletin'
import MobileAlerts from './MobileAlerts'
import MobileProfile from './MobileProfile'
import MobileTools from './MobileTools'
import MobileToolsNative from './MobileToolsNative'
import MobileBatman from './MobileBatman'
import MobileBatmanNative from './MobileBatmanNative'
import MobileThielBotNative from './MobileThielBotNative'
import MobileHandoverNative from './MobileHandoverNative'
import MobileNewsNative from './MobileNewsNative'
import MobileMapsNative from './MobileMapsNative'
import MobileCrimeNative from './MobileCrimeNative'
import MobileBulletinNative from './MobileBulletinNative'
import MobileSearchNative from './MobileSearchNative'
import MobileForensicsNative from './MobileForensicsNative'
import MobileAccount from './MobileAccount'
import MobileAccountNative from './MobileAccountNative'
import MobileSearch from './MobileSearch'
import SharedCaseView from '../features/batman/SharedCaseView'
import './mobile.css'
import './mobile-dark.css'

const ForensicsBench = lazy(() => import('../components/ForensicsView'))
const HandoverBench = lazy(() => import('../components/HandoverView'))
const FeedsBench = lazy(() => import('../components/FeedsView'))
const OsintXBench = lazy(() => import('../components/OsintXView'))
const BroadcastsBench = lazy(() => import('../components/BroadcastsView'))
const MobileMaps = lazy(() => import('./MobileMaps'))

const NEWS_VIEWS = [
  { view: 'news-feeds', label: 'GPN', path: '/news' },
  { view: 'recent-videos', label: 'Videos', path: '/news/videos' },
  { view: 'osint-x', label: 'X / OSINT', path: '/news/x' },
  { view: 'broadcasts', label: 'Broadcasts', path: '/news/broadcasts' },
]

const BATMAN_VIEW_IDS = ['batman-overview', 'batman-cases', 'batman-reports', 'thielbot']

const ROUTE_TAB_IDS = {
  home: 'home',
  desktop: 'home',
  ppn: 'ppn',
  alerts: 'alerts',
  profile: 'profile',
}

function choiceIdForView(viewId) {
  if (ROUTE_TAB_IDS[viewId]) return ROUTE_TAB_IDS[viewId]
  const match = SIDE_TAB_CHOICES.find((row) => row.views.includes(viewId))
  return match ? match.id : null
}

function sideTabForView(viewId) {
  const id = choiceIdForView(viewId)
  return id ? SIDE_TAB_CHOICES.find((row) => row.id === id) || null : null
}

export default function MobileApp() {
  const location = useLocation()
  const navigate = useNavigate()
  const route = useMemo(() => viewFromPath(location.pathname), [location.pathname])
  const sharedCaseId = useMemo(() => {
    const match = /^\/batman\/shared\/([A-Za-z0-9_-]{4,})$/.exec(location.pathname || '')
    return match ? match[1] : null
  }, [location.pathname])
  const viewId = route.viewId === 'desktop' ? 'home' : route.viewId
  const sideTab = sideTabForView(viewId)
  const isRootTab = Boolean(
    ['home', 'ppn', 'alerts', 'profile'].includes(viewId)
    || (sideTab && sideTab.views.includes(viewId)),
  )
  const [allOpen, setAllOpen] = useState(false)
  const { close: closeAll } = useSheetBack(allOpen, () => setAllOpen(false))
  const theme = useMobileTheme()
  const {
    user, setWorkspaceTab, unread, nativeSignIn,
    overlay, setOverlay, publicProfile, closePublicProfile, messengerOpen, closeMessages,
  } = useSuperMapAccount()
  useKeyboardInset()
  const handledSignIn = useRef(0)

  // A signed-out Messages tap on the iPhone asks for the native Settings
  // sign-in. The pending Messenger opens when Settings closes.
  useEffect(() => {
    if (!usesNativeScreen('settings') || !nativeSignIn || user) return
    if (handledSignIn.current === nativeSignIn) return
    handledSignIn.current = nativeSignIn
    navigate('/settings')
  }, [nativeSignIn, user, navigate])

  useEffect(() => {
    if (viewId === 'settings') setWorkspaceTab('settings')
  }, [viewId, setWorkspaceTab])

  useEffect(() => {
    if (!isNativeApp()) return undefined
    let alive = true
    let handle = null
    const apply = (layout) => {
      if (!alive || !layout) return
      applyMobileLayout(layout)
    }
    import('@capacitor/core')
      .then(({ registerPlugin }) => registerPlugin('GoodPhone').getPrefs())
      .then(apply)
      .catch(() => {})
    import('@capacitor/core')
      .then(({ registerPlugin }) => registerPlugin('GoodPhone').addListener('layoutAction', (event) => apply(event?.layout)))
      .then((listener) => {
        if (!alive) listener.remove()
        else handle = listener
      })
      .catch(() => {})
    return () => {
      alive = false
      if (handle) handle.remove()
    }
  }, [])

  // The sign-in card and the public profile render outside this shell, so the
  // theme goes on <html>, and it leaves with the shell on the way out.
  useEffect(() => {
    const root = document.documentElement
    root.dataset.mobTheme = theme
    const meta = document.querySelector('meta[name="theme-color"]')
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#141618' : '#f7f7f5')
    if (isNativeApp()) {
      import('@capacitor/status-bar')
        .then(({ StatusBar, Style }) => StatusBar.setStyle({
          style: theme === 'dark' ? Style.Dark : Style.Light,
        }))
        .catch(() => {})
    }
    return () => {
      root.removeAttribute('data-mob-theme')
      if (meta) meta.setAttribute('content', '#f7f7f5')
    }
  }, [theme])

  // Android's system Back button closes the top layer first, then walks the
  // phone stack, and only minimizes the app from the Home root.
  useEffect(() => {
    if (!isAndroidNativeApp()) return undefined
    let alive = true
    let listener = null
    const onBack = () => {
      if (!alive) return
      if (allOpen) {
        closeAll()
        return
      }
      if (publicProfile) {
        closePublicProfile()
        return
      }
      if (overlay) {
        setOverlay(null)
        return
      }
      if (messengerOpen) {
        closeMessages()
        return
      }
      if (!isRootTab) {
        navigate(-1)
        return
      }
      if (viewId !== 'home') {
        navigate('/dashboard')
        return
      }
      import('@capacitor/app')
        .then(({ App }) => App.minimizeApp())
        .catch(() => {})
    }
    import('@capacitor/app')
      .then(({ App }) => App.addListener('backButton', onBack))
      .then((handle) => {
        if (!alive) handle.remove()
        else listener = handle
      })
      .catch(() => {})
    return () => {
      alive = false
      if (listener) listener.remove()
    }
  }, [allOpen, closeAll, closeMessages, closePublicProfile, isRootTab, messengerOpen, navigate, overlay, publicProfile, setOverlay, viewId])

  const title = useMemo(() => {
    if (viewId === 'home') return 'Good Palantir'
    if (BATMAN_VIEW_IDS.includes(viewId)) return doorTitle(viewId)
    const mode = visibleModes().find((row) => row.id.toLowerCase() === viewId)
    return mode?.label || {
      ppn: 'PPN',
      alerts: 'Alerts',
      profile: 'Profile',
      'community-map': 'Maps',
      'osint-map': 'OSINT map',
      'conflict-map': 'Conflict map',
      'explore-map': 'Explore map',
      'geolocate-map': 'Geolocate map',
      'flock-map': 'Flock cameras',
      'live-webcams': 'Live webcams',
      'print-map': 'Print map',
      'news-feeds': 'GPN',
      'recent-videos': 'Recent videos',
      'osint-x': 'X / OSINT',
      broadcasts: 'Broadcasts',
      'search-results': 'Search',
      handover: 'Handover',
      accounts: 'Settings',
      settings: 'Settings',
      forensics: 'Media Forensics',
    }[viewId] || 'Good Palantir'
  }, [viewId])

  function screen() {
    if (usesNativeScreen('thielbot') && viewId === 'thielbot') return <MobileThielBotNative />
    if (usesNativeScreen('handover') && viewId === 'handover') return <MobileHandoverNative />
    if (usesNativeScreen('search') && viewId === 'search-results') return <MobileSearchNative />
    if (usesNativeScreen('news') && NEWS_VIEWS.some((row) => row.view === viewId)) return <MobileNewsNative />
    if (usesNativeScreen('maps') && route.mapTool !== undefined) return <MobileMapsNative />
    if (usesNativeScreen('crime') && viewId === 'crime') return <MobileCrimeNative />
    if (usesNativeScreen('ppn') && viewId === 'ppn') return <MobileBulletinNative />
    if (usesNativeScreen('forensics') && viewId === 'forensics') return <MobileForensicsNative />

    if (viewId === 'ppn') return <MobileBulletin />
    if (viewId === 'alerts') return <MobileAlerts />
    if (viewId === 'profile') return <MobileProfile />
    if (viewId === 'search-results') return <MobileSearch />
    if (viewId === 'handover') {
      return (
        <div className="mob-embed mob-embed--handover">
          <HandoverBench />
        </div>
      )
    }
    if (viewId === 'crime') return <MobileCrime />
    if (viewId === 'tools') return usesNativeScreen('tools') ? <MobileToolsNative /> : <MobileTools />
    if (viewId === 'forensics') return <div className="mob-bench mob-bench--dark"><ForensicsBench /></div>
    if (viewId === 'news-feeds') return <MobileNews />
    if (viewId === 'recent-videos') {
      return (
        <div className="mob-embed">
          <FeedsBench title="Recent Videos" activeView="recent-videos" />
        </div>
      )
    }
    if (viewId === 'osint-x') {
      return (
        <div className="mob-embed">
          <OsintXBench />
        </div>
      )
    }
    if (viewId === 'broadcasts') {
      return (
        <div className="mob-embed mob-embed--scroll">
          <BroadcastsBench />
        </div>
      )
    }
    if (route.mapTool !== undefined) return <MobileMaps viewId={viewId} />
    if (viewId.startsWith('batman') || viewId === 'thielbot') {
      return usesNativeScreen('batman') ? <MobileBatmanNative view={viewId} /> : <MobileBatman view={viewId} />
    }
    if (viewId === 'settings' || viewId === 'accounts') return usesNativeScreen('settings') ? <MobileAccountNative /> : <MobileAccount />
    if (usesNativeScreen('home')) return <MobileHomeNative />
    return <MobileHome onOpen={(path) => navigate(path)} />
  }

  if (sharedCaseId) {
    return (
      <div className="mob-app">
        <header className="mob-head">
          <button type="button" className="mob-back" aria-label="Back" onClick={() => navigate(-1)}>‹</button>
          <h1 className="mob-title">Shared case</h1>
        </header>
        <main className="mob-body">
          <SharedCaseView caseId={sharedCaseId} />
        </main>
      </div>
    )
  }

  const atHomeRoot = viewId === 'home'
  const showRootHeader = atHomeRoot || ['ppn', 'alerts', 'profile'].includes(viewId)

  return (
    <div className="mob-app">
      <header className={`mob-head${showRootHeader ? ' mob-head--minimal' : ''}`}>
        {isRootTab && !atHomeRoot ? (
          <button type="button" className="mob-back" aria-label="Back" onClick={() => navigate('/dashboard')}>‹</button>
        ) : null}
        {atHomeRoot ? (
          <span className="mob-head-mark">
            <img className="mob-head-logo" src={BRAND_LOGO_SRC} alt={BRAND_LOGO_ALT} />
          </span>
        ) : null}
        <h1 className="mob-title">{title}</h1>
        {showRootHeader ? (
          <span className="mob-head-social">
            <button
              type="button"
              className={`mob-social-btn${viewId === 'ppn' ? ' is-on' : ''}`}
              aria-label={unread > 0 ? `PPN, ${unread} unread` : 'PPN'}
              aria-current={viewId === 'ppn' ? 'page' : undefined}
              title="PPN"
              onClick={() => navigate('/ppn')}
            >
              <svg viewBox="0 0 16 16" width="20" height="20" aria-hidden="true" focusable="false">
                <path d="M1.5 2.5h13v9h-6.2L4.6 14v-2.5H1.5z" fill="currentColor" />
              </svg>
              {unread > 0 ? <span className="mob-msg-badge" aria-hidden="true">{unread > 9 ? '9+' : unread}</span> : null}
            </button>
            <button
              type="button"
              className={`mob-avatar-btn${viewId === 'profile' ? ' is-on' : ''}`}
              aria-label={user ? `Profile, ${user.displayName || 'your account'}` : 'Profile'}
              aria-current={viewId === 'profile' ? 'page' : undefined}
              onClick={() => navigate('/profile')}
            >
              <span aria-hidden="true">{user?.emoji || '◈'}</span>
            </button>
          </span>
        ) : null}
      </header>

      {NEWS_VIEWS.some((row) => row.view === viewId) ? (
        <nav className="mob-chips mob-subnav" aria-label="News views">
          {NEWS_VIEWS.map((row) => (
            <button
              key={row.view}
              type="button"
              className={`mob-chip${row.view === viewId ? ' is-on' : ''}`}
              aria-current={row.view === viewId ? 'page' : undefined}
              onClick={() => navigate(row.path)}
            >
              {row.label}
            </button>
          ))}
        </nav>
      ) : null}

      <main className="mob-body" key={viewId}>
        <Suspense fallback={<div className="mob-stack mob-load-card"><LoadingBar label="Opening…" /></div>}>
          {screen()}
        </Suspense>
      </main>

      <MobileBottomBar
        activeId={choiceIdForView(viewId)}
        allOpen={allOpen}
        onSelect={(row) => navigate(row.path)}
        onAllScreens={() => (allOpen ? closeAll() : setAllOpen(true))}
      />

      {allOpen ? (
        <AllScreensGrid
          open
          onClose={closeAll}
          onNavigate={(path) => navigate(path)}
        />
      ) : null}
    </div>
  )
}
