/**
 * Free push notifications with FCM: web uses `firebase/messaging`, the iPhone
 * uses `@capacitor-firebase/messaging`. Permission is asked only from
 * Settings → Notifications, never at first launch, and the device token lives
 * in `users/{uid}/devices/{deviceId}` (owner-only, at most five devices).
 *
 * Sending goes through the existing Render API (`POST /api/push/notify`), so
 * there are no Cloud Functions. A failed send never blocks the write that
 * asked for it.
 */
import { getToken, onMessage } from 'firebase/messaging'
import { collection, deleteDoc, doc, getDocs, setDoc } from 'firebase/firestore'
import { getAccountsFirebase, firebaseConfig } from '../features/accounts/firebaseClient'
import { isIosNative, isNativeApp } from './nativePlatform'
import { getApiBase } from './homeBootstrap'
import { deviceRow, pushPayload, safePushRoute } from './socialPure'

const DEVICE_KEY = 'supermap.push.deviceId'
const ENABLED_KEY = 'supermap.push.enabled'
const MAX_DEVICES = 5
export const THREAT_TOPIC = 'threat-alerts'

const listeners = new Set()
let pref = readEnabled()

function readEnabled() {
  if (typeof window === 'undefined') return false
  try {
    return window.localStorage.getItem(ENABLED_KEY) === '1'
  } catch {
    return false
  }
}

export function pushEnabled() {
  return pref
}

export function subscribePush(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function emit() {
  pref = readEnabled()
  for (const listener of listeners) listener(pref)
}

export function pushSupported() {
  if (typeof window === 'undefined') return false
  if (isNativeApp()) return true
  return 'serviceWorker' in navigator && 'Notification' in window && Boolean(import.meta.env.VITE_FIREBASE_VAPID_KEY)
}

export function deviceId() {
  try {
    const existing = window.localStorage.getItem(DEVICE_KEY)
    if (existing) return existing
    const next = (crypto?.randomUUID?.() || `dev-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`).slice(0, 80)
    window.localStorage.setItem(DEVICE_KEY, next)
    return next
  } catch {
    return 'device'
  }
}

function firebaseApp() {
  return getAccountsFirebase()?.app || null
}

function serviceWorkerUrl() {
  const params = new URLSearchParams()
  for (const key of ['apiKey', 'authDomain', 'projectId', 'messagingSenderId', 'appId']) {
    if (firebaseConfig[key]) params.set(key, firebaseConfig[key])
  }
  return `/firebase-messaging-sw.js?${params.toString()}`
}

async function webToken() {
  if (!('serviceWorker' in navigator)) throw new Error('This browser has no push support.')
  if (typeof Notification !== 'undefined' && Notification.permission !== 'granted') {
    const permission = await Notification.requestPermission()
    if (permission !== 'granted') throw new Error('Notifications are off in the browser settings.')
  }
  const registration = await navigator.serviceWorker.register(serviceWorkerUrl(), { scope: '/' })
  const messaging = await import('firebase/messaging').then((mod) => mod.getMessaging(firebaseApp()))
  const token = await getToken(messaging, {
    vapidKey: import.meta.env.VITE_FIREBASE_VAPID_KEY,
    serviceWorkerRegistration: registration,
  })
  if (!token) throw new Error('The browser did not issue a push token.')
  return { token, platform: 'web' }
}

async function nativeToken() {
  const mod = await import('@capacitor-firebase/messaging')
  const Messaging = mod.FirebaseMessaging
  const check = await Messaging.checkPermissions?.().catch(() => null)
  let granted = check?.receive === 'granted'
  if (!granted) {
    const asked = await Messaging.requestPermissions?.().catch(() => null)
    granted = asked?.receive === 'granted' || asked?.receive === 'limited'
  }
  if (!granted) throw new Error('Notifications are off in the phone settings.')
  const result = await Messaging.getToken()
  if (!result?.token) throw new Error('The phone did not issue a push token.')
  return { token: result.token, platform: isIosNative() ? 'ios' : 'android' }
}

async function saveDevice(user, { token, platform }) {
  const db = getAccountsFirebase()?.db
  if (!db || !user?.uid) return { ok: false, error: 'Push needs the live account database.' }
  const id = deviceId()
  const devices = collection(db, 'users', user.uid, 'devices')
  try {
    await setDoc(doc(devices, id), deviceRow({ token, platform }), { merge: true })
    // Keep the newest five devices, dropping the oldest rows after that.
    const snap = await getDocs(devices).catch(() => null)
    if (snap && snap.size > MAX_DEVICES) {
      const rows = snap.docs
        .map((row) => ({ id: row.id, updatedAtMs: Number(row.data()?.updatedAtMs || 0) }))
        .sort((a, b) => b.updatedAtMs - a.updatedAtMs)
      for (const stale of rows.slice(MAX_DEVICES)) {
        await deleteDoc(doc(devices, stale.id)).catch(() => {})
      }
    }
    return { ok: true }
  } catch (error) {
    return { ok: false, error: error.message || 'Could not register this device.' }
  }
}

/** Ask permission and register this device. Call from Settings, not at launch. */
export async function enablePush(user) {
  if (!user?.uid) return { ok: false, error: 'Sign in first.' }
  try {
    const result = isNativeApp() ? await nativeToken() : await webToken()
    const saved = await saveDevice(user, result)
    if (!saved.ok) return saved
    if (isNativeApp()) {
      import('@capacitor-firebase/messaging')
        .then((mod) => mod.FirebaseMessaging.subscribeToTopic({ topic: THREAT_TOPIC }))
        .catch(() => {})
    }
    try { window.localStorage.setItem(ENABLED_KEY, '1') } catch { /* private mode */ }
    emit()
    return { ok: true }
  } catch (error) {
    return { ok: false, error: error?.message || 'Could not turn notifications on.' }
  }
}

export async function disablePush(user) {
  if (isNativeApp()) {
    import('@capacitor-firebase/messaging')
      .then(async (mod) => {
        await mod.FirebaseMessaging.unsubscribeFromTopic({ topic: THREAT_TOPIC }).catch(() => {})
        await mod.FirebaseMessaging.deleteToken?.().catch(() => {})
      })
      .catch(() => {})
  }
  const db = getAccountsFirebase()?.db
  if (db && user?.uid) {
    await deleteDoc(doc(db, 'users', user.uid, 'devices', deviceId())).catch(() => {})
  }
  try { window.localStorage.setItem(ENABLED_KEY, '0') } catch { /* private mode */ }
  emit()
  return { ok: true }
}

/**
 * Ask the Render API to notify recipients about a write. The caller's Firebase
 * ID token proves who is asking; the server checks membership and mute.
 */
export async function notifyPush(user, payload) {
  if (!user?.uid || !payload?.body) return { ok: false }
  try {
    const auth = getAccountsFirebase()?.auth
    const token = await auth?.currentUser?.getIdToken?.()
    if (!token) return { ok: false }
    const response = await fetch(`${getApiBase()}/api/push/notify`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        ...pushPayload(payload),
        route: safePushRoute(payload.route, payload.conversationId),
        data: payload.data || {},
      }),
      signal: AbortSignal.timeout(8000),
    })
    return response.ok ? { ok: true } : { ok: false }
  } catch {
    return { ok: false }
  }
}

/** Fire-and-forget: push never blocks the write that asked for it. */
export function notifyPushInBackground(user, payload) {
  notifyPush(user, payload).catch(() => {})
}

/** Foreground messages become a window event the shell can toast or route. */
export async function initPushListener() {
  if (typeof window === 'undefined') return () => {}
  if (isNativeApp()) {
    let handle = null
    let actionHandle = null
    let alive = true
    import('@capacitor-firebase/messaging')
      .then((mod) => mod.FirebaseMessaging.addListener('pushNotificationReceived', (event) => {
        window.dispatchEvent(new CustomEvent('supermap:push', { detail: event }))
      }))
      .then((listener) => {
        if (!alive) listener.remove()
        else handle = listener
      })
      .catch(() => {})
    import('@capacitor-firebase/messaging')
      .then((mod) => mod.FirebaseMessaging.addListener('pushNotificationActionPerformed', (event) => {
        const data = event?.notification?.data || {}
        window.dispatchEvent(new CustomEvent('supermap:push-route', { detail: data }))
        window.dispatchEvent(new CustomEvent('supermap:push', { detail: event?.notification }))
      }))
      .then((listener) => {
        if (!alive) listener.remove()
        else actionHandle = listener
      })
      .catch(() => {})
    return () => {
      alive = false
      handle?.remove?.()
      actionHandle?.remove?.()
    }
  }
  try {
    const app = firebaseApp()
    if (!app) return () => {}
    const messaging = await import('firebase/messaging').then((mod) => mod.getMessaging(app))
    return onMessage(messaging, (payload) => {
      const data = payload?.data || {}
      window.dispatchEvent(new CustomEvent('supermap:push', {
        detail: {
          title: payload?.notification?.title || 'Good Palantir',
          body: payload?.notification?.body || data.body || '',
          data,
        },
      }))
      if (data.route) window.dispatchEvent(new CustomEvent('supermap:push-route', { detail: data }))
    })
  } catch {
    return () => {}
  }
}

