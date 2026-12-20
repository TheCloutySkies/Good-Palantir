/**
 * Flock / ALPR cameras from the DeFlock FlockHopper dataset.
 *
 * The dataset is one ~1.4 MB gzipped JSON file of about 62,000 US cameras.
 * It is fetched once, kept in memory for six hours, and filtered or clustered
 * here so a phone asks only for the box it is looking at.
 *
 * Attribution: DeFlock / FlockHopper (OpenStreetMap contributors).
 */
const https = require('https')
const zlib = require('zlib')

const FLOCK_CAMERA_URLS = [
  'https://raw.githubusercontent.com/FoggedLens/deflockhopper_maps/master/public/cameras-us.json.gz',
  'https://cdn.jsdelivr.net/gh/FoggedLens/deflockhopper_maps@master/public/cameras-us.json.gz',
]
const SOURCE = 'DeFlock / FlockHopper'
const ATTRIBUTION = 'DeFlock / FlockHopper (OpenStreetMap contributors)'
const TTL_MS = 6 * 60 * 60 * 1000
const FETCH_TIMEOUT_MS = 25000
const MAX_BYTES = 16 * 1024 * 1024
const MAX_CLUSTERS = 2500
const DEFAULT_LIMIT = 2000
const MAX_LIMIT = 6000
const INDEX_CELL = 0.05
const VIEW_CACHE_TTL_MS = 60 * 1000
const VIEW_CACHE_LIMIT = 80

let cache = { rows: [], fetchedAt: 0, source: '', indexedAt: 0 }
let inflight = null
/** 0.05 degree cells (~5 km) so a viewport reads only the cameras inside it. */
let grid = null
const viewCache = new Map()

function textOf(value, max = 120) {
  return String(value == null ? '' : value).replace(/\s+/g, ' ').trim().slice(0, max)
}

function numOf(value) {
  if (value == null || value === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

function round(value, places = 5) {
  const factor = 10 ** places
  return Math.round(value * factor) / factor
}

/** Follow redirects and read at most MAX_BYTES from the response. */
function fetchBuffer(url, redirectsLeft = 5) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, {
      headers: {
        'User-Agent': 'GoodPalantir/1.0 (Flock camera map)',
        Accept: 'application/gzip, application/octet-stream, */*',
      },
      timeout: FETCH_TIMEOUT_MS,
    }, (res) => {
      const status = Number(res.statusCode || 0)
      if (status >= 300 && status < 400 && res.headers.location && redirectsLeft > 0) {
        res.resume()
        const next = new URL(res.headers.location, url).toString()
        resolve(fetchBuffer(next, redirectsLeft - 1))
        return
      }
      if (status !== 200) {
        res.resume()
        reject(new Error(`Flock data answered ${status}`))
        return
      }
      const chunks = []
      let size = 0
      res.on('data', (chunk) => {
        size += chunk.length
        if (size > MAX_BYTES) {
          req.destroy(new Error('Flock data is too large'))
          return
        }
        chunks.push(chunk)
      })
      res.on('end', () => resolve(Buffer.concat(chunks)))
      res.on('error', reject)
    })
    req.on('timeout', () => req.destroy(new Error('Flock data timed out')))
    req.on('error', reject)
  })
}

function normalizeRow(row) {
  const lat = numOf(row?.lat)
  const lon = numOf(row?.lon)
  if (lat == null || lon == null) return null
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null
  const osmId = textOf(row?.osmId, 40)
  const osmType = textOf(row?.osmType, 16) || 'node'
  const direction = numOf(row?.direction)
  return {
    id: osmId ? `${osmType}/${osmId}` : `cam/${lat.toFixed(5)}/${lon.toFixed(5)}`,
    osmId,
    osmType,
    lat: round(lat, 7),
    lon: round(lon, 7),
    operator: textOf(row?.operator, 120),
    brand: textOf(row?.brand, 80),
    direction: direction == null ? null : Math.round(direction),
    directionCardinal: textOf(row?.directionCardinal, 12),
    surveillanceZone: textOf(row?.surveillanceZone, 24),
    mountType: textOf(row?.mountType, 24),
  }
}

function parseCameraData(buffer) {
  let parsed
  try {
    parsed = JSON.parse(zlib.gunzipSync(buffer).toString('utf8'))
  } catch {
    // A mirror may already have decompressed the file.
    parsed = JSON.parse(buffer.toString('utf8'))
  }
  const list = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.cameras)
      ? parsed.cameras
      : Array.isArray(parsed?.features)
        ? parsed.features.map((feature) => ({
          ...(feature?.properties || {}),
          lat: feature?.geometry?.coordinates?.[1],
          lon: feature?.geometry?.coordinates?.[0],
        }))
        : []
  return list.map(normalizeRow).filter(Boolean)
}

/** Load the dataset, keeping the last good rows when a refresh fails. */
async function loadFlockCameras({ force = false } = {}) {
  const fresh = cache.rows.length > 0 && Date.now() - cache.fetchedAt < TTL_MS
  if (fresh && !force) return cache
  if (inflight) return inflight
  inflight = (async () => {
    let lastError = null
    for (const url of FLOCK_CAMERA_URLS) {
      try {
        const buffer = await fetchBuffer(url)
        const rows = parseCameraData(buffer)
        if (!rows.length) throw new Error('Flock data had no cameras')
        cache = { rows, fetchedAt: Date.now(), source: url, indexedAt: 0 }
        buildIndex(rows)
        viewCache.clear()
        return cache
      } catch (err) {
        lastError = err
      }
    }
    if (cache.rows.length) return cache
    throw lastError || new Error('Flock data is not available.')
  })()
  try {
    return await inflight
  } finally {
    inflight = null
  }
}

function cellKey(lat, lon) {
  return `${Math.floor(lat / INDEX_CELL)}:${Math.floor(lon / INDEX_CELL)}`
}

/** Build the spatial grid once per loaded dataset. */
function buildIndex(rows) {
  const next = new Map()
  for (const row of rows) {
    const key = cellKey(row.lat, row.lon)
    let bucket = next.get(key)
    if (!bucket) {
      bucket = []
      next.set(key, bucket)
    }
    bucket.push(row)
  }
  grid = next
  cache.indexedAt = Date.now()
  return grid
}

/** Rows inside a box, read from the grid when the box is a viewport. */
function rowsInBox(rows, south, north, west, east) {
  const wide = (north - south) > 40 || (east - west) > 80
  if (wide || !grid) {
    return rows.filter((row) => (
      row.lat >= south && row.lat <= north && row.lon >= west && row.lon <= east
    ))
  }
  const x0 = Math.floor(west / INDEX_CELL)
  const x1 = Math.floor(east / INDEX_CELL)
  const y0 = Math.floor(south / INDEX_CELL)
  const y1 = Math.floor(north / INDEX_CELL)
  if ((x1 - x0 + 1) * (y1 - y0 + 1) > grid.size * 2) {
    return rows.filter((row) => (
      row.lat >= south && row.lat <= north && row.lon >= west && row.lon <= east
    ))
  }
  const out = []
  for (let y = y0; y <= y1; y += 1) {
    for (let x = x0; x <= x1; x += 1) {
      const bucket = grid.get(`${y}:${x}`)
      if (!bucket) continue
      for (const row of bucket) {
        if (row.lat >= south && row.lat <= north && row.lon >= west && row.lon <= east) {
          out.push(row)
        }
      }
    }
  }
  return out
}

function topValues(counts, count) {
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, count)
    .map(([value]) => value)
}

function spreadRows(rows, limit) {
  if (rows.length <= limit) return rows
  const sorted = rows.slice().sort((a, b) => a.lat - b.lat || a.lon - b.lon || String(a.id).localeCompare(String(b.id)))
  const step = sorted.length / limit
  const out = []
  for (let i = 0; i < limit; i += 1) out.push(sorted[Math.floor(i * step)])
  return out
}

function clustersFor(rows, zoom) {
  const lonCell = 78.75 / (2 ** zoom)
  const found = new Map()
  for (const row of rows) {
    const cosLat = Math.max(0.15, Math.cos((row.lat * Math.PI) / 180))
    const latCell = Math.max(0.0005, lonCell * cosLat)
    const x = Math.floor(row.lon / lonCell)
    const y = Math.floor(row.lat / latCell)
    const key = `${x}:${y}`
    let cluster = found.get(key)
    if (!cluster) {
      cluster = {
        id: `c:${zoom}:${key}`,
        lat: 0,
        lon: 0,
        count: 0,
        brands: new Map(),
        operators: new Map(),
        sample: row,
      }
      found.set(key, cluster)
    }
    cluster.lat += row.lat
    cluster.lon += row.lon
    cluster.count += 1
    if (row.brand) cluster.brands.set(row.brand, (cluster.brands.get(row.brand) || 0) + 1)
    if (row.operator) cluster.operators.set(row.operator, (cluster.operators.get(row.operator) || 0) + 1)
  }
  let clusters = [...found.values()].map((cluster) => {
    const out = {
      id: cluster.id,
      lat: round(cluster.lat / cluster.count, 5),
      lon: round(cluster.lon / cluster.count, 5),
      count: cluster.count,
      brands: topValues(cluster.brands, 3),
      operators: topValues(cluster.operators, 2),
    }
    // A cluster of one carries its camera, so tapping it opens the camera.
    if (cluster.count === 1 && cluster.sample) out.camera = cluster.sample
    return out
  })
  clusters.sort((a, b) => b.count - a.count || a.id.localeCompare(b.id))
  let truncated = false
  if (clusters.length > MAX_CLUSTERS) {
    clusters = clusters.slice(0, MAX_CLUSTERS)
    truncated = true
  }
  return { clusters, truncated }
}

function clampNumber(value, min, max, fallback) {
  const number = numOf(value)
  if (number == null) return fallback
  return Math.min(max, Math.max(min, number))
}

/**
 * Cameras or clusters inside a box.
 *
 * Under zoom 15 the box is grouped into screen-sized clusters; at zoom 15 and
 * above individual cameras come back, thinned across the box when over limit.
 */
/** Cameras or clusters inside a box, cached per view for a minute. */
async function flockCamerasInBox({ minLat, maxLat, minLon, maxLon, zoom, limit }) {
  const south = clampNumber(minLat, -90, 90, -90)
  const north = clampNumber(maxLat, -90, 90, 90)
  const west = clampNumber(minLon, -180, 180, -180)
  const east = clampNumber(maxLon, -180, 180, 180)
  const z = Math.round(clampNumber(zoom, 0, 20, 8))
  const lim = Math.round(clampNumber(limit, 1, MAX_LIMIT, DEFAULT_LIMIT))
  const viewKey = `${Math.min(south, north).toFixed(2)},${Math.max(south, north).toFixed(2)},${Math.min(west, east).toFixed(2)},${Math.max(west, east).toFixed(2)}:${z}:${lim}`
  const hit = viewCache.get(viewKey)
  if (hit && Date.now() - hit.at < VIEW_CACHE_TTL_MS && cache.rows.length) {
    return { ...hit.value, cacheHit: true, viewCached: true }
  }

  const cacheHit = cache.rows.length > 0 && Date.now() - cache.fetchedAt < TTL_MS
  const loaded = await loadFlockCameras()
  const rows = loaded.rows
  if (!grid || cache.indexedAt !== cache.fetchedAt) buildIndex(rows)
  const loLat = Math.min(south, north)
  const hiLat = Math.max(south, north)
  const loLon = Math.min(west, east)
  const hiLon = Math.max(west, east)
  const matched = rowsInBox(rows, loLat, hiLat, loLon, hiLon)

  // A sparse view shows individual cameras, never clusters (and never a
  // cluster bubble that says "1"). Dense views cluster below zoom 16; any
  // single-camera cluster is handed back as a camera row.
  const SPARSE_LIMIT = 12
  const sparse = matched.length <= SPARSE_LIMIT
  const clustered = !sparse && z < 16
  let cameras = []
  let clusters = []
  let truncated = false
  if (clustered) {
    const result = clustersFor(matched, z)
    clusters = result.clusters.filter((cluster) => cluster.count > 1)
    const singles = result.clusters
      .filter((cluster) => cluster.count === 1 && cluster.camera)
      .map((cluster) => cluster.camera)
    cameras = singles.length > lim ? spreadRows(singles, lim) : singles
    truncated = result.truncated || matched.length > MAX_CLUSTERS
  } else {
    cameras = matched.length > lim ? spreadRows(matched, lim) : matched
    truncated = matched.length > cameras.length
  }
  const value = {
    total: rows.length,
    matched: matched.length,
    returned: cameras.length + clusters.length,
    clustered,
    zoom: z,
    cameras,
    clusters,
    truncated,
    source: SOURCE,
    attribution: ATTRIBUTION,
    updatedAt: new Date(loaded.fetchedAt).toISOString(),
  }
  viewCache.set(viewKey, { at: Date.now(), value })
  if (viewCache.size > VIEW_CACHE_LIMIT) {
    const oldest = viewCache.keys().next().value
    viewCache.delete(oldest)
  }
  return { cacheHit, ...value }
}

/** Load and index the camera list on boot so the first view is instant. */
async function warmFlockCameras() {
  try {
    const loaded = await loadFlockCameras()
    if (!grid || cache.indexedAt !== cache.fetchedAt) buildIndex(loaded.rows)
    return { total: loaded.rows.length, cells: grid ? grid.size : 0 }
  } catch (err) {
    console.warn('[flock] warm:', err.message)
    return { total: 0, cells: 0 }
  }
}

/** The compact bundled snapshot for the phone: id, lat, lon, brand, operator, direction. */
async function flockSnapshot() {
  const loaded = await loadFlockCameras()
  return {
    source: SOURCE,
    attribution: ATTRIBUTION,
    updatedAt: new Date(loaded.fetchedAt).toISOString(),
    total: loaded.rows.length,
    cameras: loaded.rows.map((row) => [
      row.id,
      row.lat,
      row.lon,
      row.brand || '',
      row.operator || '',
      row.direction == null ? '' : row.direction,
    ]),
  }
}

async function getFlockStatus() {
  const cacheHit = cache.rows.length > 0 && Date.now() - cache.fetchedAt < TTL_MS
  if (!cache.rows.length) {
    try {
      await loadFlockCameras()
    } catch { /* the caller reports an empty status */ }
  } else if (!cacheHit) {
    // Refresh in the background; the response is still the last good count.
    loadFlockCameras().catch(() => {})
  }
  return {
    cacheHit,
    total: cache.rows.length,
    updatedAt: cache.fetchedAt ? new Date(cache.fetchedAt).toISOString() : null,
    source: SOURCE,
    attribution: ATTRIBUTION,
    cacheTtlMinutes: Math.round(TTL_MS / 60000),
  }
}

module.exports = {
  FLOCK_CAMERA_URLS,
  SOURCE,
  ATTRIBUTION,
  flockCamerasInBox,
  getFlockStatus,
  loadFlockCameras,
  warmFlockCameras,
  flockSnapshot,
}
