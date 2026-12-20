/**
 * Server-side geotagging for headlines and X posts.
 *
 * Three layers, cheapest first:
 *   1. the local gazetteer in headlinePlaces.js (no network, instant),
 *   2. place results already learned, kept in the snapshot API cache,
 *   3. OpenStreetMap's Nominatim geocoder, one request per second, queued
 *      in the background so a request never waits on it.
 *
 * The cache lives in the `places` namespace of apiResultCache so the snapshot
 * collector publishes it to the data branch and a fresh instance starts warm.
 */
const NodeGeocoder = require('node-geocoder')
const nlp = require('compromise')
const apiResultCache = require('./apiResultCache')
const { pickHeadlinePlace } = require('./headlinePlaces')

const NAMESPACE = 'places'
const TTL_SEC = apiResultCache.TTL.WEEKLY
const MIN_INTERVAL_MS = 1000
const MAX_QUEUE = 400
const MAX_KEY = 120

const geocoder = NodeGeocoder({
  provider: 'openstreetmap',
  httpAdapter: 'https',
  timeout: 5000,
  headers: { 'User-Agent': 'GoodPalantir/1.0 (place geocoder)' },
})

const memory = new Map()
const queued = new Set()
let queue = []
let running = false
let lastRequestAt = 0

function keyOf(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s,'-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_KEY)
}

function remember(key, value) {
  memory.set(key, value)
  try {
    apiResultCache.set(NAMESPACE, key, value, TTL_SEC)
  } catch (_) { /* optional */ }
}

function cached(key) {
  if (memory.has(key)) return memory.get(key)
  try {
    const hit = apiResultCache.getStale(NAMESPACE, key, TTL_SEC * 4)
    if (hit?.value) {
      memory.set(key, hit.value)
      return hit.value
    }
  } catch (_) { /* optional */ }
  return null
}

function resultOf(place) {
  if (!place) return null
  const lat = Number(place.lat)
  const lon = Number(place.lon)
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null
  return {
    lat,
    lon,
    label: String(place.label || place.query || '').slice(0, 80),
    country: place.country || null,
    kind: place.kind || 'place',
    source: place.source || 'gazetteer',
  }
}

/**
 * Find a place for a piece of text without ever waiting on the network.
 * Returns a result when the gazetteer or the cache already knows it, and
 * queues the text for OpenStreetMap otherwise.
 */
function locateNow(text) {
  const original = String(text || '').replace(/\s+/g, ' ').trim()
  if (!original) return null
  const key = keyOf(original)
  if (!key) return null
  const hit = cached(key)
  if (hit) return hit.none ? null : hit
  let local = null
  try {
    local = resultOf(pickHeadlinePlace(original))
  } catch (_) { local = null }
  if (local) {
    const value = { ...local, source: 'gazetteer' }
    remember(key, value)
    return value
  }
  enqueue(key, candidateQuery(original) || key)
  return null
}

/** A short place name for the geocoder queue, taken from the headline. */
function candidateQuery(text) {
  try {
    const found = nlp(text).places().out('array')
    const list = Array.isArray(found) ? found : (typeof found === 'string' ? [found] : [])
    const first = list.find((name) => name && String(name).trim().length > 1)
    return first ? String(first).trim().slice(0, MAX_KEY) : null
  } catch (_) {
    return null
  }
}

function enqueue(key, query) {
  if (queued.has(key) || queue.length >= MAX_QUEUE) return
  queued.add(key)
  queue.push({ key, query })
  pump()
}

async function geocodeRemote(query) {
  try {
    const rows = await geocoder.geocode(query, { limit: 1 })
    const first = Array.isArray(rows) ? rows[0] : null
    if (!first) return null
    const lat = Number(first.latitude)
    const lon = Number(first.longitude)
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null
    return {
      lat,
      lon,
      label: String(first.city || first.county || first.country || query).slice(0, 80),
      country: first.countryCode || first.country || null,
      kind: 'place',
      source: 'osm',
    }
  } catch (_) {
    return null
  }
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function pump() {
  if (running) return
  running = true
  try {
    while (queue.length) {
      const next = queue.shift()
      const gap = lastRequestAt + MIN_INTERVAL_MS - Date.now()
      if (gap > 0) await wait(gap)
      lastRequestAt = Date.now()
      const found = await geocodeRemote(next.query)
      // A miss is remembered too, so a headline with no place is not asked again.
      remember(next.key, found || { none: true, at: Date.now() })
      queued.delete(next.key)
    }
  } finally {
    running = false
  }
}

/**
 * Locate a place, waiting at most `waitMs` for the geocoder queue.
 * Used by the snapshot collector where a few seconds are acceptable.
 */
async function locate(text, { waitMs = 0 } = {}) {
  const immediate = locateNow(text)
  if (immediate) return immediate
  if (!waitMs) return null
  const key = keyOf(text)
  const deadline = Date.now() + waitMs
  while (Date.now() < deadline) {
    await wait(180)
    const hit = cached(key)
    if (hit) return hit.none ? null : hit
    if (!queued.has(key) && !queue.length) break
  }
  return null
}

/**
 * Fill coordinates on rows that have none yet.
 * `textOf(row)` returns the headline and `apply(row, place)` writes the answer.
 * Never throws and never blocks past what the cache knows unless `waitMs` is set.
 */
async function geotagRows(rows, { textOf, apply, waitMs = 0, limit = 80 } = {}) {
  if (!Array.isArray(rows)) return rows
  let touched = 0
  for (const row of rows) {
    if (touched >= limit) break
    const text = String(textOf ? textOf(row) : '').trim()
    if (!text) continue
    const place = waitMs
      ? await locate(text, { waitMs })
      : locateNow(text)
    if (!place) continue
    try {
      apply(row, place)
      touched += 1
    } catch (_) { /* the row keeps its shape */ }
  }
  return rows
}

function pendingCount() {
  return queue.length
}

const reverseMemory = new Map()
const REVERSE_NAMESPACE = 'places-reverse'

/**
 * Turn a point into a human place name for "my area" and local news.
 * Cached for a week under a rounded coordinate; returns null when the
 * geocoder is slow or unreachable.
 */
async function reverse(lat, lon) {
  const la = Number(lat)
  const lo = Number(lon)
  if (!Number.isFinite(la) || !Number.isFinite(lo)) return null
  const key = `${la.toFixed(2)},${lo.toFixed(2)}`
  if (reverseMemory.has(key)) return reverseMemory.get(key)
  try {
    const hit = apiResultCache.getStale(REVERSE_NAMESPACE, key, TTL_SEC * 4)
    if (hit?.value) {
      reverseMemory.set(key, hit.value)
      return hit.value
    }
  } catch (_) { /* optional */ }
  try {
    const rows = await geocoder.reverse({ lat: la, lon: lo })
    const first = Array.isArray(rows) ? rows[0] : null
    if (!first) return null
    const value = {
      city: String(first.city || first.town || first.village || first.county || '').slice(0, 80),
      region: String(first.state || first.administrativeLevels?.level1long || '').slice(0, 80),
      regionCode: String(first.stateCode || first.administrativeLevels?.level1short || '').slice(0, 12),
      country: String(first.country || '').slice(0, 80),
      countryCode: String(first.countryCode || '').slice(0, 4),
    }
    reverseMemory.set(key, value)
    try { apiResultCache.set(REVERSE_NAMESPACE, key, value, TTL_SEC) } catch (_) { /* optional */ }
    return value
  } catch (_) {
    return null
  }
}

module.exports = {
  NAMESPACE,
  keyOf,
  locate,
  locateNow,
  geotagRows,
  pendingCount,
  reverse,
}
