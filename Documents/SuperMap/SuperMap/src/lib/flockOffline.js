/**
 * Flock cameras on the device: the bundled compact snapshot and the last copy
 * the phone fetched, filtered and clustered locally so the layer opens instantly
 * and still draws when the API is asleep or the phone is offline.
 */
import { getApiBase } from './homeBootstrap'

const BUNDLE_URL = `${import.meta.env?.BASE_URL || '/'}flock-cameras.json`
const CACHE_KEY = 'supermap.flock.cache.v1'
const MEMORY_MAX_AGE_MS = 6 * 60 * 60 * 1000

let bundled = null
let bundledLoading = null
let live = readCache()

function fromCompact(entry, index) {
  if (!Array.isArray(entry)) return null
  const [id, lat, lon, brand, operator, direction] = entry
  const la = Number(lat)
  const lo = Number(lon)
  if (!Number.isFinite(la) || !Number.isFinite(lo)) return null
  const dir = direction === '' || direction == null ? NaN : Number(direction)
  return {
    id: String(id || `flock-${index}`),
    lat: la,
    lon: lo,
    brand: String(brand || ''),
    operator: String(operator || ''),
    direction: Number.isFinite(dir) ? dir : NaN,
    directionCardinal: '',
    surveillanceZone: '',
    mountType: '',
    osmId: '',
    osmType: '',
  }
}

function parsePayload(payload) {
  const rows = Array.isArray(payload?.cameras) ? payload.cameras : []
  if (rows.length && Array.isArray(rows[0])) {
    return rows.map(fromCompact).filter(Boolean)
  }
  return rows.map((row, index) => {
    const la = Number(row?.lat)
    const lo = Number(row?.lon)
    if (!Number.isFinite(la) || !Number.isFinite(lo)) return null
    const dir = row?.direction == null || row?.direction === '' ? NaN : Number(row.direction)
    return {
      id: String(row?.id || `flock-${index}`),
      lat: la,
      lon: lo,
      brand: String(row?.brand || ''),
      operator: String(row?.operator || ''),
      direction: Number.isFinite(dir) ? dir : NaN,
      directionCardinal: String(row?.directionCardinal || ''),
      surveillanceZone: String(row?.surveillanceZone || ''),
      mountType: String(row?.mountType || ''),
      osmId: String(row?.osmId || ''),
      osmType: String(row?.osmType || ''),
    }
  }).filter(Boolean)
}

function readCache() {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(CACHE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (!parsed || Date.now() - Number(parsed.at || 0) > MEMORY_MAX_AGE_MS) return null
    const rows = parsePayload(parsed)
    return rows.length ? { at: Number(parsed.at) || 0, rows } : null
  } catch {
    return null
  }
}

function writeCache(rows, at = Date.now()) {
  if (typeof window === 'undefined' || !rows?.length) return
  live = { at, rows }
  try {
    const payload = JSON.stringify({
      at,
      cameras: rows.map((row) => [
        row.id, row.lat, row.lon, row.brand || '', row.operator || '',
        Number.isFinite(row.direction) ? row.direction : '',
      ]),
    })
    // A very large list can overflow some browsers' 5 MB quota; memory still has it.
    if (payload.length < 4_500_000) window.localStorage.setItem(CACHE_KEY, payload)
  } catch { /* memory copy stays */ }
}

async function loadBundled() {
  if (bundled) return bundled
  if (bundledLoading) return bundledLoading
  bundledLoading = fetch(BUNDLE_URL, { headers: { Accept: 'application/json' } })
    .then((res) => (res.ok ? res.json() : null))
    .then((payload) => {
      const rows = parsePayload(payload)
      if (rows.length) bundled = rows
      return configuredRows()
    })
    .catch(() => configuredRows())
    .finally(() => { bundledLoading = null })
  return bundledLoading
}

function configuredRows() {
  const rows = []
  const seen = new Set()
  for (const list of [live?.rows || [], bundled || []]) {
    for (const row of list) {
      if (seen.has(row.id)) continue
      seen.add(row.id)
      rows.push(row)
    }
  }
  return rows
}

/** Keep a fresh API answer as the device's last copy. */
export function rememberFlock(payload) {
  const rows = parsePayload(payload)
  if (rows.length) writeCache(rows)
  return rows
}

function cellOf(lat, lon, zoom) {
  const lonCell = 78.75 / (2 ** zoom)
  const cosLat = Math.max(0.15, Math.cos((lat * Math.PI) / 180))
  const latCell = Math.max(0.0005, lonCell * cosLat)
  return { x: Math.floor(lon / lonCell), y: Math.floor(lat / latCell) }
}

function topValues(counts, count) {
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, count).map(([value]) => value)
}

function spread(rows, limit) {
  if (rows.length <= limit) return rows
  const sorted = rows.slice().sort((a, b) => a.lat - b.lat || a.lon - b.lon || String(a.id).localeCompare(String(b.id)))
  const step = sorted.length / limit
  const out = []
  for (let i = 0; i < limit; i += 1) out.push(sorted[Math.floor(i * step)])
  return out
}

/**
 * Cameras or clusters inside a box, built on the device.
 * Returns null when the device has no camera list yet.
 */
export async function queryLocalFlock({ minLat, maxLat, minLon, maxLon, zoom = 8, limit = 2000 } = {}) {
  const rows = configuredRows().length ? configuredRows() : await loadBundled()
  if (!rows.length) return null
  const z = Math.max(0, Math.min(20, Math.round(Number(zoom) || 8)))
  const south = Math.min(Number(minLat), Number(maxLat))
  const north = Math.max(Number(minLat), Number(maxLat))
  const west = Math.min(Number(minLon), Number(maxLon))
  const east = Math.max(Number(minLon), Number(maxLon))
  const matched = rows.filter((row) => row.lat >= south && row.lat <= north && row.lon >= west && row.lon <= east)
  const clustered = z < 16
  if (clustered) {
    const found = new Map()
    for (const row of matched) {
      const { x, y } = cellOf(row.lat, row.lon, z)
      const key = `${x}:${y}`
      let cluster = found.get(key)
      if (!cluster) {
        cluster = { id: `c:${z}:${key}`, lat: 0, lon: 0, count: 0, brands: new Map(), operators: new Map(), sample: row }
        found.set(key, cluster)
      }
      cluster.lat += row.lat
      cluster.lon += row.lon
      cluster.count += 1
      if (row.brand) cluster.brands.set(row.brand, (cluster.brands.get(row.brand) || 0) + 1)
      if (row.operator) cluster.operators.set(row.operator, (cluster.operators.get(row.operator) || 0) + 1)
    }
    const clusters = [...found.values()].map((cluster) => {
      const out = {
        id: cluster.id,
        lat: Number((cluster.lat / cluster.count).toFixed(5)),
        lon: Number((cluster.lon / cluster.count).toFixed(5)),
        count: cluster.count,
        brands: topValues(cluster.brands, 3),
        operators: topValues(cluster.operators, 2),
      }
      if (cluster.count === 1) out.camera = cluster.sample
      return out
    }).sort((a, b) => b.count - a.count || a.id.localeCompare(b.id)).slice(0, 2500)
    return {
      cameras: [],
      clusters,
      clustered: true,
      total: rows.length,
      matched: matched.length,
      returned: clusters.length,
      truncated: matched.length > 2500,
      offline: true,
      source: 'DeFlock / FlockHopper',
      attribution: 'DeFlock / FlockHopper (OpenStreetMap contributors)',
    }
  }
  const cameras = spread(matched, Math.min(Math.max(Number(limit) || 2000, 1), 6000))
  const clusters = spread(matched, 2500).map((row, index) => ({
    id: `c16:${row.id || index}`,
    lat: row.lat,
    lon: row.lon,
    count: 1,
    brands: row.brand ? [row.brand] : [],
    operators: row.operator ? [row.operator] : [],
    camera: row,
  }))
  return {
    cameras,
    clusters,
    clustered: false,
    total: rows.length,
    matched: matched.length,
    returned: cameras.length,
    truncated: matched.length > cameras.length,
    offline: true,
    source: 'DeFlock / FlockHopper',
    attribution: 'DeFlock / FlockHopper (OpenStreetMap contributors)',
  }
}

/** The compact list for the bundled asset generator and offline checks. */
export async function bundledFlockCount() {
  const rows = await loadBundled()
  return rows.length
}

export { getApiBase }
