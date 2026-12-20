/**
 * The phone wrapper is a Capacitor app: the same React build, hosted in a
 * WKWebView. `@capacitor/core` detects that from the native bridge the webview
 * injects; in a plain browser it reports `web`, so every native branch checks
 * this first.
 */
import { Capacitor } from '@capacitor/core'

export function isNativeApp() {
  try {
    return Capacitor.isNativePlatform()
  } catch {
    return false
  }
}

export function isIosNative() {
  try {
    return Capacitor.getPlatform() === 'ios'
  } catch {
    return false
  }
}

export function isAndroidNative() {
  try {
    return Capacitor.getPlatform() === 'android'
  } catch {
    return false
  }
}

/**
 * The iPhone wrapper ships SwiftUI screens and the GoodPhone plugin. Android
 * uses the same Capacitor wrapper with the web phone shell, so only the
 * SwiftUI/GoodPhone branches should be limited to iOS.
 */
export function isIosNativeApp() {
  return isNativeApp() && isIosNative()
}

export function isAndroidNativeApp() {
  return isNativeApp() && isAndroidNative()
}

/**
 * Which screens have a native implementation on this platform.
 *
 * The iPhone wrapper has native screens for every mobile route. Android ports
 * them in phases; a screen not in this set keeps the web phone shell until its
 * Compose version lands.
 */
const ANDROID_NATIVE_SCREENS = new Set([
  'home',
  'tools',
  'handover',
  'search',
])

export function usesNativeScreen(name) {
  if (isIosNativeApp()) return true
  if (isAndroidNativeApp()) return ANDROID_NATIVE_SCREENS.has(name)
  return false
}
