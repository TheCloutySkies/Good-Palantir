/**
 * Crime bootstrap cache.
 *
 * One compact JSON payload (stats, trends, types, states, homicide, arrests,
 * hate crime, state shapes and offender metro markers) is bundled with the app
 * and preloaded during setup, then refreshed in the background. The Crime
 * screen paints from this cache immediately instead of waiting on nine API
 * requests and the 9 MB offender pack.
 */
import { getApiBase } from './homeBootstrap'

const KEY = 'supermap.crime.bootstrap.v1'
const MAX_AGE_MS = 6 * 60 * 60 * 1000
const API_BASE = getApiBase()

let memory = null
let memoryAt = 0

function valid(data) {
  return Boolean(data && (Array.isArray(data.states) || data.stats))
}

function readStored() {
  if (memory) return memory
  try {
    const raw = window.localStorage.getItem(KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (!valid(parsed?.data)) return null
    memory = parsed.data
    memoryAt = Number(parsed.at) || 0
    return memory
  } catch {
    return null
  }
}

function writeStored(data) {
  if (!valid(data)) return
  memory = data
  memoryAt = Date.now()
  try {
    window.localStorage.setItem(KEY, JSON.stringify({ at: memoryAt, data }))
  } catch {
    // Too large for localStorage: the in-memory copy still serves this session.
  }
}

async function getJson(url, timeoutMs = 15000) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { Accept: 'application/json' } })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return await res.json()
  } finally {
    clearTimeout(timer)
  }
}

async function fetchPrewarmedCrime() {
  try {
    if (typeof window === 'undefined' || !window.Capacitor?.isNativePlatform?.()) return null
    const { registerPlugin } = await import('@capacitor/core')
    const phone = registerPlugin('GoodPhone')
    if (typeof phone.getPrewarmedCrime !== 'function') return null
    const result = await phone.getPrewarmedCrime()
    return valid(result?.data) ? result.data : null
  } catch {
    return null
  }
}

export async function fetchBundledCrimeBootstrap() {
  try {
    const data = await getJson(`${import.meta.env?.BASE_URL || '/'}crime-bootstrap.json`, 10000)
    if (valid(data)) return data
  } catch { /* bundle missing */ }
  return null
}

/** The freshest copy available: cache, bundle, then the live API. */
export async function loadCrimeBootstrap({ refresh = false } = {}) {
  const stored = readStored()
  if (stored && !refresh) {
    if (Date.now() - memoryAt < MAX_AGE_MS) return stored
    refreshCrimeBootstrap().catch(() => {})
    return stored
  }
  if (!stored) {
    const prewarmed = await fetchPrewarmedCrime()
    if (prewarmed) {
      writeStored(prewarmed)
      refreshCrimeBootstrap().catch(() => {})
      return prewarmed
    }
    const bundled = await fetchBundledCrimeBootstrap()
    if (bundled) {
      writeStored(bundled)
      refreshCrimeBootstrap().catch(() => {})
      return bundled
    }
  }
  const live = await refreshCrimeBootstrap().catch(() => null)
  return live || stored
}

export async function refreshCrimeBootstrap() {
  try {
    const data = await getJson(`${API_BASE}/api/crime/bootstrap`, 15000)
    if (valid(data)) {
      writeStored(data)
      return data
    }
  } catch { /* API asleep */ }
  // The published snapshot is the next best live source.
  try {
    const { loadSnapshot } = await import('./snapshotClient')
    const data = await loadSnapshot('crime')
    if (valid(data)) {
      writeStored(data)
      return data
    }
  } catch { /* snapshot not published yet */ }
  return null
}

export function readCachedCrimeBootstrap() {
  return readStored()
}

export function preloadCrimeCache() {
  // Paint-ready copy first, then quietly refresh while the app settles.
  return loadCrimeBootstrap()
    .then((data) => {
      if (data) return data
      return refreshCrimeBootstrap()
    })
    .catch(() => null)
}
