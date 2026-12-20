/**
 * Firebase App Check for Storage: reCAPTCHA v3 on the web (free tier) and the
 * native App Attest / DeviceCheck provider on the iPhone through the Capacitor
 * plugin. The JS Storage SDK gets its token through a small custom provider
 * that calls the native plugin, so uploads from the webview carry App Check
 * tokens too.
 */
import { CustomProvider, ReCaptchaV3Provider, initializeAppCheck } from 'firebase/app-check'
import { isNativeApp } from './nativePlatform'

let status = { ready: false, provider: '', mode: 'off', error: '' }
let nativePlugin = null
let initPromise = null

export function getAppCheckStatus() {
  return { ...status }
}

async function nativePluginInstance() {
  if (nativePlugin) return nativePlugin
  const mod = await import('@capacitor-firebase/app-check')
  nativePlugin = mod.FirebaseAppCheck || mod.default || mod
  return nativePlugin
}

export function appCheckSettled() {
  return initPromise ? initPromise.catch(() => status) : Promise.resolve(status)
}

export function initAppCheck(app) {
  if (!app) return Promise.resolve(status)
  if (status.ready) return Promise.resolve(status)
  if (initPromise) return initPromise
  initPromise = initNow(app).finally(() => { initPromise = null })
  return initPromise
}

async function initNow(app) {
  try {
    if (isNativeApp()) {
      const plugin = await nativePluginInstance()
      if (!plugin?.initialize || !plugin?.getToken) {
        status = { ready: false, provider: 'native', mode: 'off', error: 'App Check plugin unavailable' }
        return status
      }
      const debugRaw = String(import.meta.env?.VITE_FIREBASE_APP_CHECK_DEBUG_TOKEN || '').trim()
      const debug = debugRaw ? (['true', '1', 'yes'].includes(debugRaw.toLowerCase()) ? true : debugRaw) : false
      await plugin.initialize({
        isTokenAutoRefreshEnabled: true,
        ...(debug ? { debugToken: debug } : {}),
      })
      const provider = new CustomProvider({
        getToken: async () => {
          const result = await plugin.getToken({ forceRefresh: false })
          return {
            token: String(result?.token || ''),
            expireTimeMillis: Number(result?.expireTimeMillis) || (Date.now() + 30 * 60 * 1000),
          }
        },
      })
      initializeAppCheck(app, {
        provider,
        isTokenAutoRefreshEnabled: true,
      })
      status = { ready: true, provider: 'app_attest', mode: 'monitor', error: '' }
      return status
    }
    const siteKey = String(import.meta.env?.VITE_FIREBASE_APP_CHECK_RECAPTCHA_SITE_KEY || '').trim()
    if (!siteKey) {
      status = { ready: false, provider: 'recaptcha-v3', mode: 'off', error: 'No App Check site key configured' }
      return status
    }
    const debugRaw = String(import.meta.env?.VITE_FIREBASE_APP_CHECK_DEBUG_TOKEN || '').trim()
    if (debugRaw && typeof self !== 'undefined') {
      self.FIREBASE_APPCHECK_DEBUG_TOKEN = ['true', '1', 'yes'].includes(debugRaw.toLowerCase()) ? true : debugRaw
    }
    initializeAppCheck(app, {
      provider: new ReCaptchaV3Provider(siteKey),
      isTokenAutoRefreshEnabled: true,
    })
    status = { ready: true, provider: 'recaptcha-v3', mode: 'monitor', error: '' }
    return status
  } catch (error) {
    status = { ready: false, provider: isNativeApp() ? 'app_attest' : 'recaptcha-v3', mode: 'off', error: error.message || 'App Check unavailable' }
    return status
  }
}
