/**
 * FCM background service worker (web push, free tier).
 *
 * The public Firebase config arrives in the query string because a static
 * worker cannot read Vite's build-time env. Only public values (apiKey,
 * projectId…) are in it; nothing secret ever is.
 */
/* eslint-disable no-undef */
importScripts('https://www.gstatic.com/firebasejs/10.12.2/firebase-app-compat.js')
importScripts('https://www.gstatic.com/firebasejs/10.12.2/firebase-messaging-compat.js')

const params = new URLSearchParams(self.location.search)
const config = {
  apiKey: params.get('apiKey') || '',
  authDomain: params.get('authDomain') || '',
  projectId: params.get('projectId') || '',
  messagingSenderId: params.get('messagingSenderId') || '',
  appId: params.get('appId') || '',
}

function routeFor(data) {
  const raw = String(data?.route || '')
  if (raw.startsWith('/') && !raw.startsWith('//')) return raw
  if (data?.conversationId) return '/ppn'
  return '/alerts'
}

if (config.apiKey && config.projectId && config.messagingSenderId && config.appId) {
  firebase.initializeApp(config)
  const messaging = firebase.messaging()
  messaging.onBackgroundMessage((payload) => {
    const data = payload?.data || {}
    const title = payload?.notification?.title || 'Good Palantir'
    const body = payload?.notification?.body || data.body || ''
    if (!body) return
    self.registration.showNotification(title, {
      body,
      icon: '/favicon.png',
      badge: '/favicon.png',
      tag: data.conversationId ? `chat-${data.conversationId}` : (data.type || 'ppn'),
      data: { route: routeFor(data) },
    })
  })
}

self.addEventListener('install', () => {
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim())
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const route = routeFor(event.notification?.data || {})
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    for (const client of windows) {
      if ('focus' in client) {
        client.postMessage({ type: 'push-route', route })
        return client.focus()
      }
    }
    return self.clients.openWindow(route)
  })())
})
