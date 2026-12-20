/**
 * Offline areas for the web app.
 *
 * An area is a centre, a radius from 1 to 100 miles, and the kinds of records
 * to keep for it. Saving reads the published snapshot first, keeps only the
 * records inside the circle, and stores them in IndexedDB on this device so
 * the map and the alert list still work with no network.
 */
import { getManifest, loadManifest, loadSnapshot } from './snapshotClient'
import { getApiBase } from './homeBootstrap'

const DB_NAME = 'supermap-offline'
const DB_VERSION = 1
const STORE = 'areas'
const MY_AREA_KEY = 'supermap.myarea.v1'
const MAX_RADIUS_MILES = 100
const EARTH_RADIUS_MILES = 3958.8

export const OFFLINE_KINDS = Object.freeze([
  { key: 'conflicts', label: 'Conflicts', detail: 'GDELT, Liveuamap and ACLED events', sources: ['conflicts', 'conflict-gdelt', 'conflict-acled'], point: true, baseBytes: 900_000 },
  { key: 'earthquakes', label: 'Earthquakes', detail: 'USGS M2.5+ last 7 days', sources: ['earthquakes-feed', 'earthquakes'], point: true, baseBytes: 220_000 },
  { key: 'frontlines', label: 'Frontlines', detail: 'Ukraine frontline geometry', sources: ['frontline'], point: false, baseBytes: 350_000 },
  { key: 'aircraft', label: 'Military aircraft', detail: 'Latest aircraft snapshot', sources: ['aircraft'], point: true, baseBytes: 120_000 },
  { key: 'news', label: 'News', detail: 'Geotagged headlines', sources: ['news', 'osint'], point: true, baseBytes: 600_000 },
  { key: 'x', label: 'X posts', detail: 'Posts that carry a place', sources: ['osint-x'], point: true, baseBytes: 450_000 },
  { key: 'webcams', label: 'Live webcams', detail: 'Public traffic cameras', sources: ['webcams'], point: true, baseBytes: 2_400_000 },
  { key: 'flock', label: 'Flock cameras', detail: 'ALPR cameras in the area', sources: ['flock', 'flock-bundled'], point: true, baseBytes: 5_600_000 },
  { key: 'alerts', label: 'Local alerts and news', detail: 'NWS, USGS, GDACS and local headlines', sources: [], point: true, baseBytes: 180_000 },
])

export function kindByKey(key) {
  return OFFLINE_KINDS.find((row) => row.key === key) || null
}

export function clampRadius(value) {
  const number = Number(value)
  if (!Number.isFinite(number)) return 25
  return Math.min(MAX_RADIUS_MILES, Math.max(1, number))
}

export function milesBetween(a, b) {
  if (!a || !b) return Infinity
  const toRad = (deg) => (deg * Math.PI) / 180
  const dLat = toRad(Number(b.lat) - Number(a.lat))
  const dLon = toRad(Number(b.lon) - Number(a.lon))
  const h = Math.sin(dLat / 2) ** 2
    + Math.cos(toRad(Number(a.lat))) * Math.cos(toRad(Number(b.lat))) * Math.sin(dLon / 2) ** 2
  return 2 * EARTH_RADIUS_MILES * Math.asin(Math.min(1, Math.sqrt(h)))
}

function validBox(area) {
  const lat = Number(area?.lat)
  const lon = Number(area?.lon)
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return false
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180
}

function normalizeKinds(kinds) {
  const wanted = Array.isArray(kinds) ? kinds.map(String) : []
  const out = OFFLINE_KINDS.map((row) => row.key).filter((key) => wanted.includes(key))
  return out.length ? out : ['earthquakes', 'news', 'alerts']
}

function normalizeArea(raw) {
  if (!raw || !validBox(raw)) return null
  return {
    id: String(raw.id || `area-${Date.now()}`),
    name: String(raw.name || 'My area').slice(0, 60),
    lat: Number(raw.lat),
    lon: Number(raw.lon),
    radiusMiles: clampRadius(raw.radiusMiles),
    kinds: normalizeKinds(raw.kinds),
    createdAt: Number(raw.createdAt) || Date.now(),
    updatedAt: Number(raw.updatedAt) || 0,
    counts: raw.counts && typeof raw.counts === 'object' ? raw.counts : {},
    sizeBytes: Number(raw.sizeBytes) || 0,
    data: raw.data && typeof raw.data === 'object' ? raw.data : {},
  }
}

// MARK: IndexedDB

let dbPromise = null
function openDb() {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null)
  if (dbPromise) return dbPromise
  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' })
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
  return dbPromise
}

async function idbAll() {
  const db = await openDb()
  if (!db) {
    try {
      const raw = JSON.parse(window.localStorage.getItem('supermap.offline.areas.v1') || '[]')
      return Array.isArray(raw) ? raw.map(normalizeArea).filter(Boolean) : []
    } catch {
      return []
    }
  }
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readonly')
      const req = tx.objectStore(STORE).getAll()
      req.onsuccess = () => resolve((req.result || []).map(normalizeArea).filter(Boolean))
      req.onerror = () => resolve([])
    } catch {
      resolve([])
    }
  })
}

async function idbPut(area) {
  const db = await openDb()
  if (!db) {
    try {
      const list = await idbAll()
      const next = [...list.filter((row) => row.id !== area.id), area]
      window.localStorage.setItem('supermap.offline.areas.v1', JSON.stringify(next))
    } catch { /* private mode */ }
    return area
  }
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readwrite')
      tx.objectStore(STORE).put(area)
      tx.oncomplete = () => resolve(area)
      tx.onerror = () => resolve(area)
    } catch {
      resolve(area)
    }
  })
}

async function idbDelete(id) {
  const db = await openDb()
  if (!db) {
    try {
      const list = await idbAll()
      window.localStorage.setItem('supermap.offline.areas.v1', JSON.stringify(list.filter((row) => row.id !== id)))
    } catch { /* private mode */ }
    return
  }
  await new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readwrite')
      tx.objectStore(STORE).delete(id)
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
    } catch {
      resolve()
    }
  })
}

// MARK: Listening

const listeners = new Set()
export function subscribeOfflineAreas(fn) {
  listeners.add(fn)
  fn()
  return () => listeners.delete(fn)
}
function emit() {
  for (const fn of listeners) {
    try { fn() } catch { /* listener only */ }
  }
}

// MARK: My area

export function getMyArea() {
  if (typeof window === 'undefined') return null
  try {
    const raw = JSON.parse(window.localStorage.getItem(MY_AREA_KEY) || 'null')
    if (!raw || !validBox(raw)) return null
    return {
      name: String(raw.name || 'My area'),
      lat: Number(raw.lat),
      lon: Number(raw.lon),
      radiusMiles: clampRadius(raw.radiusMiles),
      updatedAt: Number(raw.updatedAt) || Date.now(),
    }
  } catch {
    return null
  }
}

export function setMyArea(area) {
  if (!validBox(area)) return null
  const next = {
    name: String(area.name || 'My area').slice(0, 60),
    lat: Number(area.lat),
    lon: Number(area.lon),
    radiusMiles: clampRadius(area.radiusMiles),
    updatedAt: Date.now(),
  }
  try {
    window.localStorage.setItem(MY_AREA_KEY, JSON.stringify(next))
  } catch { /* private mode */ }
  emit()
  return next
}

// MARK: Filtering

function inRadius(center, radius, lat, lon) {
  if (!Number.isFinite(Number(lat)) || !Number.isFinite(Number(lon))) return false
  return milesBetween(center, { lat: Number(lat), lon: Number(lon) }) <= radius
}

function pointOfFeature(feature) {
  const coords = feature?.geometry?.coordinates
  if (Array.isArray(coords) && coords.length >= 2) {
    const lon = Number(coords[0])
    const lat = Number(coords[1])
    if (Number.isFinite(lat) && Number.isFinite(lon)) return { lat, lon }
  }
  const props = feature?.properties || {}
  const lat = Number(props.lat ?? props.latitude)
  const lon = Number(props.lon ?? props.longitude)
  if (Number.isFinite(lat) && Number.isFinite(lon)) return { lat, lon }
  return null
}

function filterFeatures(payload, center, radius) {
  const features = Array.isArray(payload?.features) ? payload.features : []
  const kept = []
  for (const feature of features) {
    const geometry = feature?.geometry
    if (!geometry) continue
    if (geometry.type === 'Point') {
      const point = pointOfFeature(feature)
      if (point && inRadius(center, radius, point.lat, point.lon)) kept.push(feature)
      continue
    }
    // Lines and polygons (the frontline) are kept when any vertex is in reach.
    const rings = geometry.type === 'LineString'
      ? [geometry.coordinates]
      : geometry.type === 'MultiLineString'
        ? geometry.coordinates
        : geometry.type === 'Polygon'
          ? geometry.coordinates
          : geometry.type === 'MultiPolygon'
            ? geometry.coordinates.flat()
            : []
    const near = rings.some((ring) => Array.isArray(ring) && ring.some((pair) => (
      Array.isArray(pair) && inRadius(center, radius, pair[1], pair[0])
    )))
    if (near) kept.push(feature)
  }
  return kept
}

function filterPosts(posts, center, radius) {
  const rows = Array.isArray(posts) ? posts : (Array.isArray(posts?.posts) ? posts.posts : [])
  return rows.filter((row) => {
    const coords = Array.isArray(row?.coordinates) ? row.coordinates : null
    const lat = coords ? Number(coords[1]) : Number(row?.lat)
    const lon = coords ? Number(coords[0]) : Number(row?.lon)
    return inRadius(center, radius, lat, lon)
  })
}

function filterFlock(rows, center, radius) {
  const list = Array.isArray(rows) ? rows : (Array.isArray(rows?.cameras) ? rows.cameras : [])
  return list.filter((row) => {
    if (Array.isArray(row)) return inRadius(center, radius, row[1], row[2])
    return inRadius(center, radius, row?.lat, row?.lon)
  })
}

function bytesOf(value) {
  try {
    return new Blob([JSON.stringify(value)]).size
  } catch {
    return JSON.stringify(value || '').length
  }
}

const SOURCE_FOR_KIND = (kind, manifest) => {
  const row = kindByKey(kind)
  if (!row) return []
  // Save one source per kind: the combined conflicts file when published.
  if (kind === 'conflicts') {
    if (manifest?.sources?.conflicts?.file) return ['conflicts']
    return ['conflict-gdelt', 'conflict-acled'].filter((name) => manifest?.sources?.[name]?.file)
  }
  if (kind === 'earthquakes') return ['earthquakes-feed']
  if (kind === 'news') return ['news', 'osint'].filter((name) => manifest?.sources?.[name]?.file)
  if (kind === 'frontlines') return ['frontline']
  return row.sources.filter((name) => manifest?.sources?.[name]?.file || name === 'flock-bundled')
}

async function fetchWebcamsIfNeeded() {
  const api = getApiBase()
  try {
    const res = await fetch(`${api}/api/webcams/all`, { signal: AbortSignal.timeout(12000) })
    if (!res.ok) return null
    return await res.json()
  } catch {
    return null
  }
}

function filterWebcams(payload, center, radius) {
  return filterFeatures(payload, center, radius)
}

async function loadKindData(kind, center, radius, manifest) {
  const sources = SOURCE_FOR_KIND(kind, manifest)
  if (kind === 'flock' && sources.includes('flock-bundled')) {
    try {
      const res = await fetch(`${import.meta.env?.BASE_URL || '/'}flock-cameras.json`)
      if (res.ok) {
        const payload = await res.json()
        const kept = filterFlock(payload, center, radius)
        return { kind, data: { cameras: kept }, count: kept.length }
      }
    } catch { /* fall through to the published snapshot */ }
    sources.splice(sources.indexOf('flock-bundled'), 1)
  }
  if (kind === 'webcams') {
    const live = await loadSnapshot('webcams').catch(() => null)
    if (live) {
      const kept = filterWebcams(live, center, radius)
      return { kind, data: { type: 'FeatureCollection', features: kept }, count: kept.length }
    }
    const direct = await fetchWebcamsIfNeeded()
    if (direct?.features?.length) {
      const kept = filterWebcams(direct, center, radius)
      return { kind, data: { type: 'FeatureCollection', features: kept }, count: kept.length }
    }
    return { kind, data: { type: 'FeatureCollection', features: [] }, count: 0 }
  }
  if (kind === 'x') {
    const snap = await loadSnapshot('osint-x').catch(() => null)
    if (snap) {
      const kept = filterPosts(snap, center, radius)
      return { kind, data: { posts: kept }, count: kept.length }
    }
    return { kind, data: { posts: [] }, count: 0 }
  }
  if (kind === 'alerts') {
    const api = getApiBase()
    const query = `lat=${center.lat.toFixed(4)}&lon=${center.lon.toFixed(4)}&radius=${radius}`
    const [alertsRes, newsRes] = await Promise.all([
      fetch(`${api}/api/local/alerts?${query}`, { signal: AbortSignal.timeout(12000) }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetch(`${api}/api/local/news?${query}`, { signal: AbortSignal.timeout(12000) }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ])
    const alerts = Array.isArray(alertsRes?.alerts) ? alertsRes.alerts : []
    const items = Array.isArray(newsRes?.items) ? newsRes.items : []
    return { kind, data: { alerts, items, place: newsRes?.place || null }, count: alerts.length + items.length }
  }
  const merged = []
  let count = 0
  for (const name of sources) {
    const payload = await loadSnapshot(name).catch(() => null)
    if (!payload) continue
    const features = filterFeatures(payload, center, radius)
    if (features.length) merged.push({ type: 'FeatureCollection', features })
    count += features.length
  }
  if (!merged.length) return { kind, data: { type: 'FeatureCollection', features: [] }, count: 0 }
  if (merged.length === 1) return { kind, data: merged[0], count }
  return {
    kind,
    data: { type: 'FeatureCollection', features: merged.flatMap((fc) => fc.features) },
    count,
  }
}

// MARK: Public API

export async function listOfflineAreas() {
  const rows = await idbAll()
  return rows.sort((a, b) => b.createdAt - a.createdAt)
}

export async function getOfflineArea(id) {
  const rows = await listOfflineAreas()
  return rows.find((row) => row.id === id) || null
}

/** An estimate before saving: the sources' published totals and sizes. */
export async function estimateArea({ lat, lon, radiusMiles, kinds }) {
  const center = { lat: Number(lat), lon: Number(lon) }
  const radius = clampRadius(radiusMiles)
  const wanted = normalizeKinds(kinds)
  let manifest = getManifest()
  if (!manifest) manifest = await loadManifest().catch(() => null)
  let elements = 0
  let bytes = 0
  for (const kind of wanted) {
    const row = kindByKey(kind)
    if (!row) continue
    if (kind === 'alerts') {
      bytes += row.baseBytes
      elements += 40
      continue
    }
    if (kind === 'flock') {
      elements += 61768
      bytes += row.baseBytes
      continue
    }
    const sources = SOURCE_FOR_KIND(kind, manifest)
    for (const name of sources) {
      const count = Number(manifest?.sources?.[name]?.count || 0)
      elements += count
    }
    bytes += row.baseBytes
  }
  return {
    center,
    radiusMiles: radius,
    kinds: wanted,
    elements,
    bytes,
    label: elements
      ? `About ${Math.max(1, Math.round(bytes / 1024))} KB at most; only records inside the circle are kept.`
      : 'The next refresh fills this area from the published snapshot.',
  }
}

export async function saveOfflineArea(input) {
  if (!validBox(input)) throw new Error('Pick a centre on the map first.')
  const center = { lat: Number(input.lat), lon: Number(input.lon) }
  const radius = clampRadius(input.radiusMiles)
  const kinds = normalizeKinds(input.kinds)
  const manifest = getManifest() || await loadManifest().catch(() => null)
  const existing = input.id ? await getOfflineArea(input.id) : null
  const data = { ...(existing?.data || {}) }
  const counts = { ...(existing?.counts || {}) }
  let failed = []
  for (const kind of kinds) {
    try {
      const result = await loadKindData(kind, center, radius, manifest)
      data[kind] = result.data
      counts[kind] = result.count
    } catch {
      failed.push(kind)
    }
  }
  const area = normalizeArea({
    ...(existing || {}),
    ...input,
    id: existing?.id || input.id || `area-${Date.now()}`,
    lat: center.lat,
    lon: center.lon,
    radiusMiles: radius,
    kinds,
    createdAt: existing?.createdAt || Date.now(),
    updatedAt: Date.now(),
    counts,
    data,
    sizeBytes: bytesOf(data),
    failed,
  })
  await idbPut(area)
  emit()
  return area
}

export async function refreshOfflineArea(id) {
  const existing = await getOfflineArea(id)
  if (!existing) return null
  return saveOfflineArea(existing)
}

export async function removeOfflineArea(id) {
  await idbDelete(id)
  emit()
}

/** Refresh every stored area when the browser is online again. */
export async function refreshDueOfflineAreas() {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return []
  const rows = await listOfflineAreas()
  const now = Date.now()
  const refreshed = []
  for (const area of rows) {
    // An hour between automatic refreshes keeps the snapshot traffic small.
    if (now - area.updatedAt < 60 * 60 * 1000) continue
    try {
      refreshed.push(await saveOfflineArea(area))
    } catch { /* keep the old copy */ }
  }
  return refreshed
}

/** Everything stored for an area, for the map to draw while offline. */
export async function readOfflineAreaData(id) {
  const area = await getOfflineArea(id)
  return area?.data || null
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    refreshDueOfflineAreas().catch(() => {})
  })
}

/** A map-ready FeatureCollection for one kind in an area. */
export function areaFeatureCollection(area, kind) {
  const data = area?.data?.[kind]
  if (!data) return null
  if (data.type === 'FeatureCollection') return data
  if (Array.isArray(data.cameras)) {
    return {
      type: 'FeatureCollection',
      features: data.cameras.map((row, index) => {
        const [id, lat, lon, brand, operator] = Array.isArray(row) ? row : [row.id, row.lat, row.lon, row.brand, row.operator]
        return {
          type: 'Feature',
          id: String(id || index),
          properties: { name: brand || operator || 'ALPR camera', brand, operator, source: 'DeFlock / FlockHopper' },
          geometry: { type: 'Point', coordinates: [Number(lon), Number(lat)] },
        }
      }).filter((feature) => feature.geometry.coordinates.every(Number.isFinite)),
    }
  }
  if (Array.isArray(data.posts)) {
    return {
      type: 'FeatureCollection',
      features: data.posts.map((row, index) => {
        const coords = Array.isArray(row.coordinates) ? row.coordinates : [row.lon, row.lat]
        return {
          type: 'Feature',
          id: String(row.id || index),
          properties: { title: row.content || row.title || 'X post', link: row.url || '', source: 'X' },
          geometry: { type: 'Point', coordinates: coords.map(Number) },
        }
      }).filter((feature) => feature.geometry.coordinates.every(Number.isFinite)),
    }
  }
  return null
}
