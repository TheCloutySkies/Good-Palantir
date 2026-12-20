/**
 * Handles routes sent from the native shell: Siri shortcuts, App Intents,
 * Spotlight results and Home Screen quick actions all arrive here as one
 * `routeAction` event, and this bridge moves the web app to the screen.
 */
import { useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { registerPlugin } from '@capacitor/core'
import { isIosNativeApp } from './nativePlatform'
import { requestMapsMode } from './mapsModeRequest'
import { safePushRoute } from './socialPure'
import { useSuperMapAccount } from '../features/accounts/SuperMapAccounts'

const GoodPhone = registerPlugin('GoodPhone')

export default function NativeRouteBridge() {
  const navigate = useNavigate()
  const navigateRef = useRef(navigate)
  const { openMessages, showToast } = useSuperMapAccount()
  const messagesRef = useRef(openMessages)
  const toastRef = useRef(showToast)
  useEffect(() => {
    toastRef.current = showToast
  }, [showToast])
  useEffect(() => {
    navigateRef.current = navigate
  }, [navigate])
  useEffect(() => {
    messagesRef.current = openMessages
  }, [openMessages])

  useEffect(() => {
    if (!isIosNativeApp()) return undefined
    let alive = true
    let handle = null
    const onRoute = (event) => {
      if (!alive || !event) return
      const path = String(event.path || '').trim()
      const action = String(event.action || '')
      const mode = String(event.mode || '')
      if (path) navigateRef.current(path)
      if (action === 'messages') {
        // The Messenger opens over the screen that is up; signed out, the
        // account context sends the visitor to the native Settings sign-in.
        setTimeout(() => messagesRef.current?.(), path ? 350 : 0)
      }
      if (mode === 'flock' || mode === 'print') {
        // The map host mounts with the route; the request waits for it.
        requestMapsMode(mode)
      }
    }
    GoodPhone.addListener('routeAction', onRoute)
      .then((listener) => {
        if (!alive) listener.remove()
        else handle = listener
        return GoodPhone.routeReady()
      })
      .catch(() => {})
    return () => {
      alive = false
      if (handle) handle.remove()
    }
  }, [])

  useEffect(() => {
    if (typeof window === 'undefined') return undefined
    let alive = true
    const onPushRoute = (event) => {
      if (!alive || !event) return
      const data = event.detail || {}
      navigateRef.current(safePushRoute(data.route, data.conversationId))
    }
    const onPush = (event) => {
      if (!alive) return
      const detail = event?.detail || {}
      toastRef.current?.({
        tone: 'info',
        message: [detail.title, detail.body].filter(Boolean).join(': ') || 'New notification',
      })
    }
    window.addEventListener('supermap:push-route', onPushRoute)
    window.addEventListener('supermap:push', onPush)
    let stop = () => {}
    import('./push').then((mod) => mod.initPushListener()).then((cleanup) => {
      if (alive) stop = cleanup || (() => {})
    }).catch(() => {})
    return () => {
      alive = false
      window.removeEventListener('supermap:push-route', onPushRoute)
      window.removeEventListener('supermap:push', onPush)
      stop()
    }
  }, [])

  return null
}
