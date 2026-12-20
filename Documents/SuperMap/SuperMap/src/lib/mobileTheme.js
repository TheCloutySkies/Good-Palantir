/**
 * Which face the shell draws: the light Windows one or XP charcoal, the accent
 * colour and the text size. The choice is per device, like the layout, and the
 * native layoutAction event keeps the web view in step with the phone.
 */
import { useEffect, useState } from 'react'

const KEY = 'supermap.mobile.theme.v2'
const ACCENT_KEY = 'supermap.mobile.accent.v1'
const TEXT_KEY = 'supermap.mobile.text.v1'
const DEFAULT_THEME = 'dark'
export const DEFAULT_ACCENT = '#0A84FF'
export const ACCENT_PRESETS = Object.freeze([
  { name: 'Blue', hex: '#0A84FF' },
  { name: 'Violet', hex: '#A78BFA' },
  { name: 'Green', hex: '#32D74B' },
  { name: 'Orange', hex: '#FF9F0A' },
  { name: 'Pink', hex: '#FF375F' },
  { name: 'Graphite', hex: '#8E8E93' },
])
export const TEXT_SIZES = Object.freeze(['small', 'normal', 'large'])

const listeners = new Set()
let pref = readTheme()
let accent = readAccent()
let textSize = readTextSize()
let applied = false

function readTheme() {
  if (typeof window === 'undefined') return DEFAULT_THEME
  try {
    const raw = window.localStorage.getItem(KEY)
    if (raw === 'light' || raw === 'dark') return raw
    window.localStorage.setItem(KEY, DEFAULT_THEME)
  } catch { /* private mode */ }
  return DEFAULT_THEME
}

export function normalizeAccent(value) {
  const text = String(value || '').trim().toUpperCase()
  return /^#[0-9A-F]{6}$/.test(text) ? text : DEFAULT_ACCENT
}

function readAccent() {
  if (typeof window === 'undefined') return DEFAULT_ACCENT
  try {
    const raw = window.localStorage.getItem(ACCENT_KEY)
    const next = normalizeAccent(raw || DEFAULT_ACCENT)
    if (raw !== next) window.localStorage.setItem(ACCENT_KEY, next)
    return next
  } catch { /* private mode */ }
  return DEFAULT_ACCENT
}

function readTextSize() {
  if (typeof window === 'undefined') return 'normal'
  try {
    const raw = window.localStorage.getItem(TEXT_KEY)
    if (TEXT_SIZES.includes(raw)) return raw
    window.localStorage.setItem(TEXT_KEY, 'normal')
  } catch { /* private mode */ }
  return 'normal'
}

function emit() {
  for (const listener of listeners) listener(pref)
}

/** Put the accent and text size on <html> so every sheet and page follows. */
export function applyMobileLook() {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  if (!root) return
  applied = true
  root.style.setProperty('--mob-accent', accent)
  root.style.setProperty('--mob-accent-ink', '#ffffff')
  root.style.setProperty('--mob-chip-on', `color-mix(in srgb, ${accent} 16%, transparent)`)
  root.style.setProperty('--y2k-accent', accent)
  root.style.setProperty('--y2k-accent-soft', `color-mix(in srgb, ${accent} 18%, transparent)`)
  root.dataset.mobText = textSize
  root.dataset.mobAccent = accent
}

if (typeof window !== 'undefined') {
  applyMobileLook()
  window.addEventListener('storage', (event) => {
    if (event.key === KEY) {
      pref = event.newValue === 'light' ? 'light' : 'dark'
      emit()
    } else if (event.key === ACCENT_KEY) {
      accent = normalizeAccent(event.newValue)
      applyMobileLook()
      emit()
    } else if (event.key === TEXT_KEY) {
      textSize = TEXT_SIZES.includes(event.newValue) ? event.newValue : 'normal'
      applyMobileLook()
      emit()
    }
  })
}

export function getMobileTheme() {
  return pref
}

export function setMobileTheme(next) {
  pref = next === 'dark' ? 'dark' : 'light'
  try {
    window.localStorage.setItem(KEY, pref)
  } catch { /* private mode */ }
  if (!applied) applyMobileLook()
  emit()
}

export function getMobileAccent() {
  return accent
}

export function setMobileAccent(next) {
  const value = normalizeAccent(next)
  if (value === accent) return
  accent = value
  try {
    window.localStorage.setItem(ACCENT_KEY, accent)
  } catch { /* private mode */ }
  applyMobileLook()
  emit()
}

export function getMobileTextSize() {
  return textSize
}

export function setMobileTextSize(next) {
  const value = TEXT_SIZES.includes(next) ? next : 'normal'
  if (value === textSize) return
  textSize = value
  try {
    window.localStorage.setItem(TEXT_KEY, textSize)
  } catch { /* private mode */ }
  applyMobileLook()
  emit()
}

/** Apply a native layout snapshot (theme, accent, textSize) in one go. */
export function applyMobileLayout(layout) {
  if (!layout || typeof layout !== 'object') return
  if (layout.theme === 'light' || layout.theme === 'dark') setMobileTheme(layout.theme)
  if (layout.accent) setMobileAccent(layout.accent)
  if (TEXT_SIZES.includes(layout.textSize)) setMobileTextSize(layout.textSize)
}

export function subscribeMobileTheme(listener) {
  // The reader starts from getMobileTheme(); this only hears about changes.
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useMobileTheme() {
  const [value, setValue] = useState(pref)
  useEffect(() => subscribeMobileTheme(setValue), [])
  return value
}

/** Theme, accent and text size together, for pages that draw all three. */
export function useMobileLook() {
  const [value, setValue] = useState({ theme: pref, accent, textSize })
  useEffect(() => subscribeMobileTheme(() => {
    setValue({ theme: pref, accent, textSize })
  }), [])
  return value
}
