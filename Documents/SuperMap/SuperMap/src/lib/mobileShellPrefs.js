/**
 * The phone's bottom bar and All Screens layout.
 *
 * The raised center button is always All Screens. The side slots are the
 * visitor's own: up to four side tabs (two either side of the button), chosen
 * and ordered in the All Screens grid or in Settings. The order and hidden
 * state of the grid's apps are kept here too.
 *
 * Everything is stored on this device first. The Swift shell keeps the same
 * three lists in `GoodLayoutPrefs` (`sideTabs`, `appOrder`, `hiddenApps`).
 */
import { useSyncExternalStore } from 'react'
import { DOORS } from './appRegistry'

const KEY = 'supermap.mobile.shell.v1'

export const SIDE_SLOT_COUNT = 4

/** Every app a side slot may hold, in the order the picker shows them. */
export const SIDE_TAB_CHOICES = Object.freeze([
  { id: 'home', label: 'Home', icon: 'dashboard', path: '/dashboard', views: ['home', 'desktop'] },
  { id: 'ppn', label: 'PPN', icon: 'bulletin', path: '/ppn', views: ['ppn'] },
  { id: 'alerts', label: 'Alerts', icon: 'alerts', path: '/alerts', views: ['alerts'] },
  { id: 'profile', label: 'Profile', icon: 'account', path: '/profile', views: ['profile'] },
  ...DOORS
    .filter((door) => !['home', 'ppn', 'alerts', 'profile', 'accounts'].includes(door.id))
    .map((door) => ({
      id: door.id,
      label: door.title,
      icon: '',
      path: door.path,
      views: [door.id],
    })),
])

export const DEFAULT_SIDE_TABS = Object.freeze(['home', 'ppn', 'alerts', 'profile'])
export const DEFAULT_APP_ORDER = Object.freeze(SIDE_TAB_CHOICES.map((row) => row.id))

const CHOICE_BY_ID = new Map(SIDE_TAB_CHOICES.map((row) => [row.id, row]))

export function sideTabChoice(id) {
  return CHOICE_BY_ID.get(String(id || '')) || null
}

function sanitizeSideTabs(raw) {
  if (!Array.isArray(raw)) return [...DEFAULT_SIDE_TABS]
  const out = []
  for (const id of raw) {
    if (!CHOICE_BY_ID.has(id) || out.includes(id)) continue
    out.push(id)
    if (out.length >= SIDE_SLOT_COUNT) break
  }
  return out.length ? out : [...DEFAULT_SIDE_TABS]
}

function sanitizeOrder(raw) {
  const all = DEFAULT_APP_ORDER
  if (!Array.isArray(raw)) return [...all]
  const out = []
  for (const id of raw) {
    if (CHOICE_BY_ID.has(id) && !out.includes(id)) out.push(id)
  }
  for (const id of all) {
    if (!out.includes(id)) out.push(id)
  }
  return out
}

function sanitizeHidden(raw) {
  if (!Array.isArray(raw)) return []
  return [...new Set(raw.filter((id) => CHOICE_BY_ID.has(id)))]
}

function read() {
  const fallback = {
    sideTabs: [...DEFAULT_SIDE_TABS],
    appOrder: [...DEFAULT_APP_ORDER],
    hiddenApps: [],
  }
  if (typeof window === 'undefined') return fallback
  try {
    const parsed = JSON.parse(window.localStorage.getItem(KEY) || 'null')
    if (!parsed || typeof parsed !== 'object') return fallback
    return {
      sideTabs: sanitizeSideTabs(parsed.sideTabs),
      appOrder: sanitizeOrder(parsed.appOrder),
      hiddenApps: sanitizeHidden(parsed.hiddenApps),
    }
  } catch {
    return fallback
  }
}

let state = read()
const listeners = new Set()

export function getShellPrefs() {
  return state
}

export function subscribeShellPrefs(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function commit(next) {
  state = {
    sideTabs: sanitizeSideTabs(next.sideTabs),
    appOrder: sanitizeOrder(next.appOrder),
    hiddenApps: sanitizeHidden(next.hiddenApps),
  }
  try {
    window.localStorage.setItem(KEY, JSON.stringify(state))
  } catch { /* private mode */ }
  for (const listener of listeners) listener()
}

export function setSideTabs(ids) {
  commit({ ...state, sideTabs: ids })
}

export function setAppOrder(ids) {
  commit({ ...state, appOrder: ids })
}

/** Move an app inside the All Screens grid. */
export function moveApp(from, to) {
  const order = [...state.appOrder]
  if (from === to || from < 0 || to < 0 || from >= order.length || to >= order.length) return
  const [moved] = order.splice(from, 1)
  order.splice(to, 0, moved)
  commit({ ...state, appOrder: order })
}

/** Put one side slot on the bar, or take it off when it is already there. */
export function toggleSideTab(id) {
  if (!CHOICE_BY_ID.has(id)) return
  const current = state.sideTabs
  if (current.includes(id)) {
    // Keep at least one side tab on the bar so the bar never loses its shape.
    if (current.length <= 1) return
    commit({ ...state, sideTabs: current.filter((row) => row !== id) })
    return
  }
  if (current.length >= SIDE_SLOT_COUNT) return
  commit({ ...state, sideTabs: [...current, id] })
}

/** Show or hide an app in the All Screens grid. */
export function toggleHiddenApp(id) {
  if (!CHOICE_BY_ID.has(id)) return
  const hidden = state.hiddenApps.includes(id)
  if (!hidden && state.appOrder.filter((row) => !state.hiddenApps.includes(row)).length <= 1) return
  commit({
    ...state,
    hiddenApps: hidden ? state.hiddenApps.filter((row) => row !== id) : [...state.hiddenApps, id],
  })
}

export function resetShellPrefs() {
  commit({
    sideTabs: [...DEFAULT_SIDE_TABS],
    appOrder: [...DEFAULT_APP_ORDER],
    hiddenApps: [],
  })
}

/** Subscribe a component to the shell layout. */
export function useShellPrefs() {
  return useSyncExternalStore(subscribeShellPrefs, getShellPrefs, getShellPrefs)
}
