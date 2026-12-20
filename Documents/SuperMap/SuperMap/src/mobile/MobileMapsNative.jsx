/**
 * Hosts the native SwiftUI Maps page on the iPhone wrapper.
 *
 * Community pins come from Firestore, Flock cameras from /api/cameras, live
 * webcams from /api/webcams, hazards from /api/earthquakes and place lookups
 * from /api/geocode. The phone draws the MapKit map and the Print sheet.
 */
import { useCallback, useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { registerPlugin } from '@capacitor/core'
import axios from 'axios'
import { useSuperMapAccount } from '../features/accounts/SuperMapAccounts'
import { createCommunityPin, deleteCommunityPin, subscribeCommunityPins, updateCommunityPin } from '../features/accounts/communityPins'
import { getApiBase } from '../lib/homeBootstrap'
import { getAoiFeatures, setAoiFeatures } from '../constants'
import { fetchMilitaryAircraft } from '../services/newLayerFetchers'
import { isNativeApp } from '../lib/nativePlatform'
import { takeMapsMode } from '../lib/mapsModeRequest'
import { aircraftFamily, aircraftInfoRows, fetchAircraftPhoto, fetchAircraftRoute, fetchAircraftTrace } from '../lib/movementIcons'
import { cachedSnapshot, loadSnapshot } from '../lib/snapshotClient'
import { queryLocalFlock, rememberFlock } from '../lib/flockOffline'

const GoodPhone = registerPlugin('GoodPhone')
const API_BASE = getApiBase()

function plainPin(row, user) {
  const geometry = row?.geometry && typeof row.geometry === 'object' ? row.geometry : null
  const coords = Array.isArray(geometry?.coordinates) ? geometry.coordinates : []
  const lat = Number(row?.lat ?? coords[1])
  const lon = Number(row?.lon ?? coords[0])
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null
  return {
    id: String(row?.id || ''),
    title: String(row?.title || row?.label || 'Community pin'),
    summary: String(row?.summary || '').slice(0, 400),
    category: String(row?.category || ''),
    icon: String(row?.icon || '📍'),
    ownerName: String(row?.ownerName || ''),
    url: String(row?.url || ''),
    lat,
    lon,
    mine: Boolean(user?.uid && row?.ownerUid === user.uid) || user?.isAdmin === true,
  }
}

function plainFlockCamera(row, index) {
  const lat = Number(row?.lat)
  const lon = Number(row?.lon)
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null
  const brand = String(row?.brand || '')
  const operator = String(row?.operator || '')
  const direction = Number(row?.direction)
  return {
    id: String(row?.id || row?.osmId || `flock-${index}`),
    name: brand || operator || 'ALPR camera',
    brand,
    operator,
    direction: Number.isFinite(direction) ? direction : NaN,
    directionCardinal: String(row?.directionCardinal || ''),
    surveillanceZone: String(row?.surveillanceZone || ''),
    mountType: String(row?.mountType || ''),
    osmId: String(row?.osmId || ''),
    osmType: String(row?.osmType || ''),
    lat,
    lon,
  }
}

function plainFlockCluster(row, index) {
  const lat = Number(row?.lat)
  const lon = Number(row?.lon)
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null
  const count = Number(row?.count)
  return {
    id: String(row?.id || `cluster-${index}`),
    lat,
    lon,
    count: Number.isFinite(count) ? count : 0,
    brands: Array.isArray(row?.brands) ? row.brands.map(String).slice(0, 3) : [],
    operators: Array.isArray(row?.operators) ? row.operators.map(String).slice(0, 2) : [],
    camera: row?.camera ? plainFlockCamera(row.camera, 0) : null,
  }
}

function plainWebcam(feature, index) {
  const p = feature?.properties || {}
  const coords = Array.isArray(feature?.geometry?.coordinates) ? feature.geometry.coordinates : []
  const lat = Number(coords[1])
  const lon = Number(coords[0])
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null
  return {
    id: String(p.id || feature?.id || `webcam-${index}`),
    name: String(p.title || p.name || 'Webcam'),
    city: String(p.city || ''),
    region: String(p.region || ''),
    image: String(p.image || ''),
    url: String(p.url || p.playerEmbed || ''),
    stream: String(p.playerEmbed || ''),
    source: String(p.source || ''),
    lat,
    lon,
  }
}

function quakeParts(p) {
  const rawTitle = String(p.title || p.description || '').trim()
  const match = rawTitle.match(/^M\s*([0-9.]+)\s*-\s*(.+)$/i)
  const magValue = p.mag ?? p.magnitude ?? (match ? match[1] : null)
  const mag = Number(magValue)
  const cleanedTitle = rawTitle.replace(/^M\s*[0-9.]+\s*-\s*/i, '').trim()
  const place = String(p.place || cleanedTitle || p.description || '').trim()
  return { mag: Number.isFinite(mag) ? mag : 0, place: place || 'Earthquake', title: rawTitle }
}

function plainHazard(feature, index) {
  const p = feature?.properties || {}
  const coords = Array.isArray(feature?.geometry?.coordinates) ? feature.geometry.coordinates : []
  const lon = Number(coords[0])
  const lat = Number(coords[1])
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null
  const parts = quakeParts(p)
  const depth = coords.length >= 3 ? Number(coords[2]) : Number(p.depth)
  const timeMs = Number(p.time ?? p.timestamp ?? 0)
  const meta = []
  if (Number.isFinite(depth)) meta.push({ label: 'Depth', value: `${Math.round(depth)} km` })
  if (timeMs > 0) meta.push({ label: 'Time', value: new Date(timeMs).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' })
  if (p.tsunami === true || String(p.tsunami) === '1') meta.push({ label: 'Tsunami', value: 'Flagged by USGS' })
  if (Number.isFinite(Number(p.felt)) && Number(p.felt) > 0) meta.push({ label: 'Felt reports', value: String(p.felt) })
  if (p.status) meta.push({ label: 'Review status', value: String(p.status) })
  if (p.sig != null) meta.push({ label: 'Significance', value: String(p.sig) })
  const detail = [
    parts.place && parts.place !== 'Earthquake' ? `Earthquake centred ${parts.place}.` : '',
    Number.isFinite(depth) ? `Depth ${Math.round(depth)} km.` : '',
    timeMs > 0 ? `Recorded ${new Date(timeMs).toISOString().slice(0, 16).replace('T', ' ')} UTC.` : '',
    Number.isFinite(Number(p.felt)) && Number(p.felt) > 0 ? `${p.felt} felt reports.` : '',
    p.tsunami === true || String(p.tsunami) === '1' ? 'USGS has flagged a possible tsunami.' : '',
  ].filter(Boolean).join(' ')
  return {
    id: String(feature?.id || p.id || `hazard-${index}`),
    title: parts.place,
    magnitude: parts.mag,
    timeMs,
    lat,
    lon,
    detail: detail || parts.title,
    source: 'USGS',
    link: String(p.url || (feature?.id ? `https://earthquake.usgs.gov/earthquakes/eventpage/${feature.id}` : '')),
    meta,
  }
}

function plainAircraft(feature, index) {
  const p = feature?.properties || {}
  const coords = Array.isArray(feature?.geometry?.coordinates) ? feature.geometry.coordinates : []
  const lat = Number(coords[1])
  const lon = Number(coords[0])
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null
  const hex = String(p.hex || '').toLowerCase()
  const flight = String(p.flight || '').trim()
  const heading = p.heading == null || p.heading === '' ? NaN : Number(p.heading)
  const family = String(p.icon || '').replace(/^ac-/, '') || aircraftFamily(p.t, p.category)
  return {
    id: hex || `mil-${index}`,
    hex,
    flight,
    title: String(p.title || flight || p.r || hex || 'Military aircraft'),
    family,
    emergency: Boolean(p.alertMark),
    heading: Number.isFinite(heading) ? heading : null,
    lat,
    lon,
    // Every field the feed sent, in the same order the web popup lists it.
    fields: aircraftInfoRows(p),
    link: hex ? `https://adsb.lol/?icao=${hex}` : 'https://adsb.lol/',
  }
}

const LAYERS = ['aoi', 'hazards', 'conflicts', 'frontline', 'aircraft', 'x', 'news']

function decimate(points, max = 80) {
  const step = Math.max(1, Math.ceil(points.length / max))
  const out = []
  for (let i = 0; i < points.length; i += step) out.push(points[i])
  if (out.length) {
    const last = out[out.length - 1]
    const tail = points[points.length - 1]
    if (last[0] !== tail[0] || last[1] !== tail[1]) out.push(tail)
  }
  return out
}

function featureMeta(p) {
  const rows = []
  const add = (label, value) => {
    if (value == null || value === '') return
    const text = String(value).replace(/\s+/g, ' ').trim()
    if (!text) return
    rows.push({ label, value: text.slice(0, 180) })
  }
  if (p.mag != null) add('Magnitude', Number(p.mag).toFixed(1))
  if (p.depth != null) add('Depth', `${Math.round(Number(p.depth))} km`)
  if (p.fatalities != null) add('Fatalities', p.fatalities)
  if (p.actor) add('Actors', p.actor)
  if (p.eventType) add('Event type', p.eventType)
  if (p.subtype) add('Subtype', p.subtype)
  if (p.articles != null && Number(p.articles) > 0) add('Coverage', `${p.articles} articles`)
  if (p.account) add('Account', `@${String(p.account).replace(/^@/, '')}`)
  if (p.risk_score != null) add('Risk score', `${p.risk_score}/5`)
  if (p.tsunami === true || String(p.tsunami) === '1') add('Tsunami', 'Flagged by USGS')
  if (p.felt != null && Number(p.felt) > 0) add('Felt reports', p.felt)
  if (p.alertLevel) add('Alert level', p.alertLevel)
  if (p.date) add('Date', p.date)
  if (p.country) add('Country', p.country)
  if (p.place && !rows.some((row) => row.label === 'Place')) add('Place', p.place)
  return rows
}

function compactGeoJson(fc, key, fallbackTitle) {
  const out = []
  const features = Array.isArray(fc?.features) ? fc.features : []
  for (const [i, feature] of features.entries()) {
    const g = feature?.geometry
    const p = feature?.properties || {}
    if (!g) continue
    const title = String(p.label || p.title || p.name || p.place || p.event || fallbackTitle).slice(0, 180)
    const url = String(p.link || p.url || '')
    const detail = String(p.detail || p.description || p.summary || p.notes || p.snippet || p.content || '')
      .replace(/\s+/g, ' ').trim().slice(0, 600)
    const source = String(p.source || '').slice(0, 60)
    const place = String(p.place || p.location || '').slice(0, 140)
    const dateMs = p.timeMs != null ? Number(p.timeMs)
      : (p.time != null ? Number(p.time)
        : (p.timestamp != null ? Number(p.timestamp) : (p.date ? Date.parse(p.date) : 0)))
    const timeMs = Number.isFinite(dateMs) ? dateMs : 0
    const meta = featureMeta(p)
    const base = {
      layer: key,
      title,
      url,
      detail,
      source,
      place,
      timeMs,
      meta,
    }
    if (g.type === 'Point' && Array.isArray(g.coordinates)) {
      const lon = Number(g.coordinates[0])
      const lat = Number(g.coordinates[1])
      if (Number.isFinite(lat) && Number.isFinite(lon)) {
        out.push({ id: `${key}-${i}`, ...base, lat, lon, kind: 'point', rings: [] })
      }
    } else if (g.type === 'LineString' || g.type === 'MultiLineString') {
      const lines = g.type === 'LineString' ? [g.coordinates] : (g.coordinates || [])
      for (const [li, line] of lines.entries()) {
        const pts = (line || []).map((c) => [Number(c?.[0]), Number(c?.[1])]).filter((c) => Number.isFinite(c[0]) && Number.isFinite(c[1]))
        if (pts.length >= 2) out.push({ id: `${key}-${i}-${li}`, ...base, lat: 0, lon: 0, kind: 'line', rings: [decimate(pts)] })
      }
    } else if (g.type === 'Polygon' || g.type === 'MultiPolygon') {
      const polys = g.type === 'Polygon' ? [g.coordinates] : (g.coordinates || [])
      for (const [pi, poly] of polys.entries()) {
        const ring = (poly?.[0] || []).map((c) => [Number(c?.[0]), Number(c?.[1])]).filter((c) => Number.isFinite(c[0]) && Number.isFinite(c[1]))
        if (ring.length >= 3) out.push({ id: `${key}-${i}-${pi}`, ...base, lat: 0, lon: 0, kind: 'area', rings: [decimate(ring)] })
      }
    }
    if (out.length >= 500) break
  }
  return out
}

function usgsRows(payload) {
  const features = Array.isArray(payload?.features) ? payload.features : []
  return compactGeoJson({
    features: features.map((f) => {
      const p = f?.properties || {}
      if (!f?.geometry) return null
      const parts = quakeParts(p)
      return {
        geometry: f.geometry,
        properties: {
          title: parts.mag ? `M${parts.mag.toFixed(1)} · ${parts.place}` : parts.place,
          place: parts.place,
          mag: parts.mag,
          depth: Array.isArray(f.geometry?.coordinates) ? f.geometry.coordinates[2] : p.depth,
          time: p.time ?? p.timestamp,
          url: p.url || p.link || (f.id ? `https://earthquake.usgs.gov/earthquakes/eventpage/${f.id}` : ''),
          source: 'USGS',
          tsunami: p.tsunami,
          felt: p.felt,
          alertLevel: p.alert || p.alertLevel,
          status: p.status,
          sig: p.sig,
          detail: [
            parts.place && parts.place !== 'Earthquake' ? `Earthquake centred ${parts.place}.` : '',
            Array.isArray(f.geometry?.coordinates) && f.geometry.coordinates[2] != null ? `Depth ${Math.round(Number(f.geometry.coordinates[2]))} km.` : '',
            p.time ? `Recorded ${new Date(Number(p.time)).toISOString().slice(0, 16).replace('T', ' ')} UTC.` : '',
          ].filter(Boolean).join(' '),
        },
      }
    }).filter(Boolean),
  }, 'hazards', 'Earthquake').slice(0, 400)
}

function newsRows(payload, key, fallbackTitle) {
  const features = (Array.isArray(payload?.features) ? payload.features : []).map((f) => {
    const p = f?.properties || {}
    if (!Array.isArray(f?.geometry?.coordinates)) return null
    const title = String(p.title || '').trim() || fallbackTitle
    return {
      geometry: f.geometry,
      properties: {
        title,
        link: p.link || p.url || '',
        detail: p.detail || p.description || p.summary || p.contentSnippet || p.content || '',
        source: p.source || fallbackTitle,
        place: p.placeLabel || p.place || '',
        date: p.publishedAt || p.date || '',
        time: p.timeMs ?? p.timestamp ?? (p.date ? Date.parse(p.date) : null),
        country: p.country || '',
      },
    }
  }).filter(Boolean)
  return compactGeoJson({ features }, key, fallbackTitle).slice(0, 300)
}

function postRows(payload) {
  const rows = Array.isArray(payload) ? payload : (Array.isArray(payload?.posts) ? payload.posts : [])
  return compactGeoJson({
    features: rows.map((row) => {
      const coords = Array.isArray(row?.coordinates)
        ? row.coordinates
        : (Number.isFinite(Number(row?.lat)) && Number.isFinite(Number(row?.lon)) ? [Number(row.lon), Number(row.lat)] : null)
      if (!coords) return null
      const content = String(row?.content || row?.title || '').trim()
      return {
        geometry: { type: 'Point', coordinates: coords },
        properties: {
          title: content.slice(0, 180) || 'X post',
          link: row?.url || '',
          detail: content,
          source: row?.displayName || row?.account || 'X',
          account: row?.account || '',
          place: row?.placeLabel || '',
          time: row?.timestamp ?? (row?.pubDate ? Date.parse(row.pubDate) : null),
          risk_score: row?.risk_score,
        },
      }
    }).filter(Boolean),
  }, 'x', 'X post').slice(0, 300)
}

/** Snapshot first, then the live API; a published file beats a cold server. */
async function snapshotFirst(names, mapPayload, liveUrl, liveMap, { retries = 2 } = {}) {
  for (const name of names) {
    const cached = cachedSnapshot(name)
    if (cached) {
      const rows = mapPayload(cached)
      if (rows.length) return rows
    }
  }
  for (const name of names) {
    try {
      const data = await loadSnapshot(name)
      if (data) {
        const rows = mapPayload(data)
        if (rows.length) return rows
      }
    } catch { /* try the next source */ }
  }
  let lastError = null
  for (let attempt = 0; attempt < retries; attempt += 1) {
    if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, attempt === 1 ? 1200 : 3000))
    try {
      const res = await axios.get(`${API_BASE}${liveUrl}`, { timeout: 18000 })
      const rows = liveMap(res.data)
      if (rows.length) return rows
    } catch (err) {
      lastError = err
    }
  }
  if (lastError) throw lastError
  return []
}

let webcamCatalogCache = null
let webcamCatalogAt = 0

/** The whole free webcam catalog, from bundle first, then the published snapshot. */
async function loadWebcamCatalog() {
  if (webcamCatalogCache && Date.now() - webcamCatalogAt < 10 * 60 * 1000) return webcamCatalogCache
  try {
    const res = await fetch(`${import.meta.env?.BASE_URL || '/'}webcams.json`, { headers: { Accept: 'application/json' } })
    if (res.ok) {
      const data = await res.json()
      const rows = (Array.isArray(data?.features) ? data.features : []).map(plainWebcam).filter(Boolean)
      if (rows.length) {
        webcamCatalogCache = rows
        webcamCatalogAt = Date.now()
        return rows
      }
    }
  } catch { /* bundle missing */ }
  const snap = cachedSnapshot('webcams') || await loadSnapshot('webcams').catch(() => null)
  if (snap?.features?.length) {
    const rows = snap.features.map(plainWebcam).filter(Boolean)
    if (rows.length) {
      webcamCatalogCache = rows
      webcamCatalogAt = Date.now()
      return rows
    }
  }
  return null
}

function quantizeBox(box, decimals = 3) {
  const f = 10 ** decimals
  return {
    minLat: Math.floor(Number(box.minLat) * f) / f,
    maxLat: Math.ceil(Number(box.maxLat) * f) / f,
    minLon: Math.floor(Number(box.minLon) * f) / f,
    maxLon: Math.ceil(Number(box.maxLon) * f) / f,
  }
}

const EMPTY_FC = { type: 'FeatureCollection', features: [] }

export default function MobileMapsNative() {
  const navigate = useNavigate()
  const navigateRef = useRef(navigate)
  useEffect(() => {
    navigateRef.current = navigate
  }, [navigate])
  const account = useSuperMapAccount()
  const user = account.user
  const alive = useRef(true)
  const presented = useRef(false)
  const userRef = useRef(user)
  useEffect(() => {
    userRef.current = user
  }, [user])
  const state = useRef({
    pins: [],
    cameras: [],
    clusters: [],
    clustered: false,
    cameraTotal: 0,
    attribution: '',
    printRequest: 0,
    webcams: [],
    hazards: [],
    places: [],
    features: [],
    aircraft: [],
    aircraftPhoto: null,
    aircraftLines: [],
    aircraftBusy: false,
    aircraftPhotoBusy: false,
    aircraftTrackBusy: false,
    aircraftMessage: '',
    layersOn: [],
    hazardsOn: false,
    mode: 'community',
    message: '',
    signedIn: false,
    focus: null,
  })
  const bbox = useRef(null)
  const viewZoom = useRef(8)
  const bboxTimer = useRef(null)
  const ticket = useRef(0)
  const layerCache = useRef({})
  const aircraftTicket = useRef(0)
  const webcamViewCache = useRef(new Map())
  const lastWebcamKey = useRef('')

  const loadLayer = useCallback(async (key) => {
    if (layerCache.current[key]) return layerCache.current[key]
    if (key === 'aoi') {
      const rows = compactGeoJson(getAoiFeatures(), 'aoi', 'Saved area')
      layerCache.current.aoi = rows
      return rows
    }
    if (key === 'hazards') {
      const rows = await snapshotFirst(['earthquakes-feed'], usgsRows, '/api/earthquakes?limit=1000', usgsRows)
      if (rows.length) layerCache.current[key] = rows
      return rows
    }
    if (key === 'conflicts') {
      const rows = await snapshotFirst(
        ['conflicts', 'conflict-gdelt', 'conflict-acled'],
        (payload) => compactGeoJson(payload, key, 'Conflict').slice(0, 500),
        '/api/conflicts',
        (payload) => compactGeoJson(payload, key, 'Conflict').slice(0, 500),
      )
      if (rows.length) layerCache.current[key] = rows
      return rows
    }
    if (key === 'frontline') {
      const mapFront = (payload) => compactGeoJson(payload?.map || payload, key, 'Front line').slice(0, 160)
      const rows = await snapshotFirst(['frontline'], mapFront, '/api/frontline', mapFront)
      if (rows.length) layerCache.current[key] = rows
      return rows
    }
    if (key === 'news') {
      const rows = await snapshotFirst(
        ['news', 'osint'],
        (payload) => newsRows(payload, key, 'News'),
        '/api/news',
        (payload) => newsRows(payload, key, 'News'),
      )
      if (rows.length) layerCache.current[key] = rows
      return rows
    }
    if (key === 'x') {
      const rows = await snapshotFirst(
        ['osint-x'],
        postRows,
        '/api/osint-x?limit=100',
        postRows,
      )
      if (rows.length) layerCache.current[key] = rows
      return rows
    }
    return []
  }, [])

  const loadAircraftSnapshot = useCallback(async () => {
    const mapRows = (payload) => (Array.isArray(payload?.features) ? payload.features : [])
      .map(plainAircraft).filter(Boolean).slice(0, 400)
    const cached = cachedSnapshot('aircraft')
    if (cached) {
      const rows = mapRows(cached)
      if (rows.length) return rows
    }
    try {
      const data = await loadSnapshot('aircraft')
      if (data) {
        const rows = mapRows(data)
        if (rows.length) return rows
      }
    } catch { /* live fallback below */ }
    try {
      const fc = await fetchMilitaryAircraft()
      return (Array.isArray(fc?.features) ? fc.features : []).map(plainAircraft).filter(Boolean).slice(0, 400)
    } catch {
      return []
    }
  }, [])

  const loadAircraftLayer = useCallback(async () => loadAircraftSnapshot(), [loadAircraftSnapshot])

  const push = useCallback((patch, forcePresent = false) => {
    if (!alive.current) return
    state.current = { ...state.current, ...patch, signedIn: Boolean(userRef.current) }
    if (!presented.current || forcePresent) {
      presented.current = true
      GoodPhone.presentMaps({ data: state.current }).catch(() => {})
    } else {
      GoodPhone.updateMaps({ data: state.current }).catch(() => {})
    }
  }, [])

  // Small targeted pushes so panning the webcam layer or loading aircraft
  // details never re-sends the whole map snapshot over the bridge.
  const pushWebcams = useCallback((webcams, message = '') => {
    if (!alive.current) return
    state.current = { ...state.current, webcams, message, signedIn: Boolean(userRef.current) }
    GoodPhone.updateMapsWebcams({ data: { webcams, message } }).catch(() => {
      GoodPhone.updateMaps({ data: state.current }).catch(() => {})
    })
  }, [])

  const pushAircraft = useCallback((patch) => {
    if (!alive.current) return
    state.current = { ...state.current, ...patch, signedIn: Boolean(userRef.current) }
    GoodPhone.updateMapsAircraft({ data: patch }).catch(() => {
      GoodPhone.updateMaps({ data: state.current }).catch(() => {})
    })
  }, [])

  const loadViewport = useCallback(async (box, mode, zoom) => {
    if (!box) return
    const myTicket = ++ticket.current
    const params = { minLat: box.minLat, maxLat: box.maxLat, minLon: box.minLon, maxLon: box.maxLon }
    // Render's free tier and the camera list both wake slowly; a cold start
    // must not leave the layer empty without another attempt.
    const attempts = mode === 'flock' ? 3 : (mode === 'webcams' ? 2 : 1)
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      if (attempt > 0) {
        await new Promise((resolve) => setTimeout(resolve, attempt === 1 ? 4000 : 8000))
        if (!alive.current || myTicket !== ticket.current) return
      }
      try {
        if (mode === 'flock') {
          const z = Number.isFinite(Number(zoom)) ? Math.round(Number(zoom)) : viewZoom.current
          if (attempt === 0) push({ message: 'Loading Flock cameras…' })
          try {
            const res = await axios.get(`${API_BASE}/api/flock/cameras`, {
              params: { ...params, zoom: z, limit: 2000 },
              timeout: 45000,
            })
            if (!alive.current || myTicket !== ticket.current) return
            const data = res.data || {}
            rememberFlock(data)
            const cameras = (Array.isArray(data.cameras) ? data.cameras : []).map(plainFlockCamera).filter(Boolean)
            const clusters = (Array.isArray(data.clusters) ? data.clusters : []).map(plainFlockCluster).filter(Boolean)
            const matched = Number(data.matched ?? 0)
            const empty = !cameras.length && !clusters.length
            push({
              cameras,
              clusters,
              clustered: Boolean(data.clustered),
              cameraTotal: Number.isFinite(matched) ? matched : 0,
              attribution: String(data.attribution || 'DeFlock / FlockHopper (OpenStreetMap contributors)'),
              message: empty ? 'No Flock cameras in this view. Pan or zoom in.' : '',
            })
            return
          } catch (err) {
            // The API is asleep: draw the cameras already on this phone.
            if (!alive.current || myTicket !== ticket.current) return
            const local = await queryLocalFlock({ ...params, zoom: z, limit: 2000 }).catch(() => null)
            if (!alive.current || myTicket !== ticket.current) return
            if (local) {
              const cameras = (local.cameras || []).map(plainFlockCamera).filter(Boolean)
              const clusters = (local.clusters || []).map(plainFlockCluster).filter(Boolean)
              const empty = !cameras.length && !clusters.length
              push({
                cameras,
                clusters,
                clustered: Boolean(local.clustered),
                cameraTotal: Number(local.matched || 0),
                attribution: String(local.attribution || 'DeFlock / FlockHopper (OpenStreetMap contributors)'),
                message: empty ? 'No Flock cameras in this view. Pan or zoom in.' : '',
              })
              return
            }
            throw err
          }
        }
        if (mode === 'webcams') {
          const box = quantizeBox(box, 3)
          const viewKey = `${box.minLat},${box.maxLat},${box.minLon},${box.maxLon}`
          const existing = state.current.webcams || []
          if (lastWebcamKey.current === viewKey && existing.length) return
          if (attempt === 0 && !existing.length) pushWebcams([], 'Loading live webcams…')
          const inBox = (rows) => rows
            .filter((row) => row.lat >= box.minLat && row.lat <= box.maxLat && row.lon >= box.minLon && row.lon <= box.maxLon)
            .slice(0, 120)
          const cacheHit = webcamViewCache.current.get(viewKey)
          if (cacheHit) {
            lastWebcamKey.current = viewKey
            pushWebcams(cacheHit, cacheHit.length ? '' : (existing.length ? '' : 'No live webcams in this view. Zoom in or pan.'))
            return
          }
          const catalog = await loadWebcamCatalog()
          if (!alive.current || myTicket !== ticket.current) return
          let rows = catalog ? inBox(catalog) : []
          if (!rows.length && !catalog) {
            const res = await axios.get(`${API_BASE}/api/webcams`, {
              params: { ...box, limit: 80 },
              timeout: 12000,
            })
            if (!alive.current || myTicket !== ticket.current) return
            rows = (Array.isArray(res.data?.features) ? res.data.features : []).map(plainWebcam).filter(Boolean)
              .filter((row) => row.lat >= box.minLat && row.lat <= box.maxLat && row.lon >= box.minLon && row.lon <= box.maxLon)
              .slice(0, 120)
          }
          if (!alive.current || myTicket !== ticket.current) return
          webcamViewCache.current.set(viewKey, rows)
          if (webcamViewCache.current.size > 40) {
            const oldest = webcamViewCache.current.keys().next().value
            webcamViewCache.current.delete(oldest)
          }
          lastWebcamKey.current = viewKey
          // Keep whatever was already on the map while a new view loads.
          const show = rows.length ? rows : existing
          pushWebcams(show, rows.length || existing.length ? '' : 'No live webcams in this view. Zoom in or pan.')
          return
        }
        return
      } catch {
        if (!alive.current || myTicket !== ticket.current) return
        if (attempt === attempts - 1) {
          push({ message: 'That layer is not answering right now. Move the map to try again.' })
        } else {
          push({ message: 'Flock is waking up. Trying again…' })
        }
      }
    }
  }, [push])

  const scheduleViewport = useCallback((box, mode, zoom) => {
    bbox.current = box
    if (Number.isFinite(Number(zoom))) viewZoom.current = Math.min(20, Math.max(0, Number(zoom)))
    if (bboxTimer.current) clearTimeout(bboxTimer.current)
    bboxTimer.current = setTimeout(() => loadViewport(box, mode, viewZoom.current), 350)
  }, [loadViewport])

  useEffect(() => {
    if (!isNativeApp()) return undefined
    alive.current = true
    let listener = null

    try {
      const raw = sessionStorage.getItem('supermap.native-map-focus')
      if (raw) {
        const focus = JSON.parse(raw)
        if (Number.isFinite(Number(focus?.lat)) && Number.isFinite(Number(focus?.lon))) {
          state.current.focus = {
            lat: Number(focus.lat),
            lon: Number(focus.lon),
            title: String(focus.title || ''),
          }
        }
        sessionStorage.removeItem('supermap.native-map-focus')
      }
    } catch { /* private mode */ }

    const stopPins = subscribeCommunityPins((rows) => {
      const myUser = userRef.current
      const pins = (Array.isArray(rows) ? rows : []).map((row) => plainPin(row, myUser)).filter(Boolean).slice(0, 400)
      push({ pins })
    })

    const applyMapsMode = (wanted) => {
      if (wanted === 'flock') {
        push({ mode: 'flock', message: '' })
        if (bbox.current) loadViewport(bbox.current, 'flock', viewZoom.current)
      } else if (wanted === 'print') {
        push({ mode: 'community', printRequest: Date.now(), message: '' })
        // One request, one sheet: the native map reads a change, so the stamp
        // goes back to zero and a later visit to Maps is only the map.
        setTimeout(() => push({ printRequest: 0 }), 2000)
      }
    }
    const onMapsMode = (event) => {
      applyMapsMode(takeMapsMode() || String(event?.detail || event?.mode || ''))
    }
    window.addEventListener('supermap:maps-mode', onMapsMode)

    async function handleAction(event) {
      if (!alive.current || !event) return
      const type = event.type
      if (type === 'close') {
        navigateRef.current('/dashboard')
        return
      }
      if (type === 'go' && event.path) {
        navigateRef.current(String(event.path))
        return
      }
      if (type === 'segment') {
        const mode = ['community', 'flock', 'webcams', 'print'].includes(event.mode) ? event.mode : 'community'
        push(mode === 'community' ? { mode, message: '' } : { mode, message: '', aircraftLines: [], aircraftPhoto: null, aircraftBusy: false })
        if ((mode === 'flock' || mode === 'webcams') && bbox.current) {
          loadViewport(bbox.current, mode, viewZoom.current)
        }
        return
      }
      if (type === 'viewport') {
        const minLat = Number(event.minLat)
        const maxLat = Number(event.maxLat)
        const minLon = Number(event.minLon)
        const maxLon = Number(event.maxLon)
        if ([minLat, maxLat, minLon, maxLon].every(Number.isFinite)) {
          scheduleViewport({ minLat, maxLat, minLon, maxLon }, state.current.mode, event.zoom)
        }
        return
      }
      if (type === 'flockViewport') {
        const box = event.box && typeof event.box === 'object' ? event.box : event
        const minLat = Number(box.minLat)
        const maxLat = Number(box.maxLat)
        const minLon = Number(box.minLon)
        const maxLon = Number(box.maxLon)
        if ([minLat, maxLat, minLon, maxLon].every(Number.isFinite)) {
          scheduleViewport({ minLat, maxLat, minLon, maxLon }, 'flock', event.zoom ?? box.zoom)
        }
        return
      }
      if (type === 'search') {
        const q = String(event.q || '').trim()
        if (q.length < 2) {
          push({ places: [] })
          return
        }
        try {
          const res = await axios.get(`${API_BASE}/api/geocode`, { params: { q, limit: 6 }, timeout: 10000 })
          const places = (Array.isArray(res.data) ? res.data : []).map((p, index) => ({
            id: `place-${index}`,
            name: String(p.display_name || p.name || 'Place'),
            lat: Number(p.lat),
            lon: Number(p.lon),
          })).filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon))
          push({ places })
        } catch {
          push({ places: [], message: 'Place search is not answering right now.' })
        }
        return
      }
      if (type === 'layers') {
        const on = (Array.isArray(event.on) ? event.on : []).map(String).filter((key) => LAYERS.includes(key))
        const withAircraft = on.includes('aircraft')
        if (!on.length) {
          push({
            features: [],
            layersOn: [],
            aircraft: [],
            aircraftLines: [],
            aircraftPhoto: null,
            aircraftBusy: false,
            message: '',
          })
          return
        }
        push({ layersOn: on, message: withAircraft ? 'Loading layers and aircraft…' : 'Loading map layers…' })
        const generic = on.filter((key) => key !== 'aircraft')
        const results = await Promise.allSettled([
          ...generic.map((key) => loadLayer(key)),
          withAircraft ? loadAircraftLayer() : Promise.resolve([]),
        ])
        if (!alive.current) return
        const rows = []
        const failed = []
        results.forEach((result, index) => {
          if (result.status === 'fulfilled') rows.push(...result.value)
          else failed.push(index < generic.length ? generic[index] : 'aircraft')
        })
        const aircraft = withAircraft && results[results.length - 1].status === 'fulfilled'
          ? results[results.length - 1].value
          : []
        const message = failed.length
          ? `${failed.map((key) => key === 'x' ? 'X posts' : key === 'news' ? 'News' : key === 'hazards' ? 'Earthquakes' : key === 'conflicts' ? 'Conflicts' : key === 'frontline' ? 'Frontline' : key === 'aircraft' ? 'Aircraft' : key).join(', ')} did not answer. Move the map or turn the layer off and on to retry.`
          : (!withAircraft || aircraft.length ? '' : 'The military aircraft feed is not answering right now.')
        // Keep what did load, and remember only the layers that answered.
        if (results.length && rows.length) {
          push({
            features: rows.slice(0, 900),
            layersOn: on,
            aircraft,
            aircraftLines: withAircraft ? state.current.aircraftLines : [],
            aircraftPhoto: withAircraft ? state.current.aircraftPhoto : null,
            aircraftBusy: false,
            message,
          })
          return
        }
        push({
          layersOn: on,
          features: [],
          aircraft,
          aircraftLines: [],
          aircraftPhoto: null,
          aircraftBusy: false,
          message: message || 'Those layers have nothing to show right now.',
        })
        return
      }
      if (type === 'saveAoi') {
        const ring = Array.isArray(event.ring) ? event.ring : []
        const points = ring.map((pair) => [Number(pair?.[0]), Number(pair?.[1])]).filter((c) => Number.isFinite(c[0]) && Number.isFinite(c[1]))
        if (points.length < 3) {
          push({ message: 'Tap at least three points on the map.' })
          return
        }
        const old = getAoiFeatures() || { type: 'FeatureCollection', features: [] }
        const feature = {
          type: 'Feature',
          id: `aoi-${Date.now()}`,
          properties: { title: 'Saved area', label: 'Saved area' },
          geometry: { type: 'Polygon', coordinates: [[...points, points[0]]] },
        }
        setAoiFeatures({ type: 'FeatureCollection', features: [...(old.features || []), feature] })
        layerCache.current.aoi = compactGeoJson(getAoiFeatures(), 'aoi', 'Saved area')
        const on = (state.current.layersOn || []).includes('aoi') ? state.current.layersOn : [...(state.current.layersOn || []), 'aoi']
        const settled = await Promise.all(on.filter((key) => LAYERS.includes(key)).map((key) => loadLayer(key).catch(() => [])))
        push({ features: settled.flat().slice(0, 900), layersOn: on, message: 'Area saved.' })
        return
      }
      if (type === 'clearAoi') {
        setAoiFeatures({ type: 'FeatureCollection', features: [] })
        layerCache.current.aoi = []
        const on = (state.current.layersOn || []).filter((key) => key !== 'aoi')
        push({
          features: state.current.features.filter((f) => f.layer !== 'aoi'),
          layersOn: on,
          message: 'Saved areas cleared.',
        })
        return
      }
      if (type === 'hazards') {
        const on = Boolean(event.on)
        push({ hazardsOn: on, message: '' })
        if (!on) {
          push({ hazards: [] })
          return
        }
        push({ message: 'Loading earthquakes…' })
        try {
          let features = null
          const cached = cachedSnapshot('earthquakes-feed')
          if (cached) features = cached.features
          if (!features) {
            const snapshot = await loadSnapshot('earthquakes-feed').catch(() => null)
            if (snapshot) features = snapshot.features
          }
          if (!features) {
            const res = await axios.get(`${API_BASE}/api/earthquakes`, { timeout: 15000 })
            features = Array.isArray(res.data?.features) ? res.data.features : (Array.isArray(res.data?.data?.features) ? res.data.data.features : [])
          }
          const hazards = (Array.isArray(features) ? features : []).map(plainHazard).filter(Boolean).slice(0, 80)
          push({ hazards, message: hazards.length ? '' : 'No earthquakes came back just now.' })
        } catch {
          push({ hazards: [], message: 'The earthquake layer is not answering right now. Toggle it to retry.' })
        }
        return
      }
      if (type === 'addPin') {
        const me = userRef.current
        const lat = Number(event.lat)
        const lon = Number(event.lon)
        const title = String(event.title || '').trim()
        if (!me || !Number.isFinite(lat) || !Number.isFinite(lon) || !title) {
          push({ message: !me ? 'Sign in from Settings to add a pin.' : 'A pin needs a title and a place.' })
          return
        }
        const result = await createCommunityPin({
          ownerUid: me.uid,
          ownerName: me.displayName || 'Anonymous',
          ownerEmoji: me.emoji || '📍',
          title,
          summary: String(event.summary || '').trim().slice(0, 500),
          category: String(event.category || '').trim().slice(0, 24),
          kind: 'pin',
          icon: '📍',
          geometry: { type: 'Point', coordinates: [lon, lat] },
        })
        push({ message: result?.ok ? '' : (result?.error || 'Could not place that pin.') })
        return
      }
      if (type === 'updatePin') {
        const lat = Number(event.lat)
        const lon = Number(event.lon)
        const result = await updateCommunityPin(String(event.id || ''), {
          title: String(event.title || '').trim(),
          summary: String(event.summary || '').trim().slice(0, 500),
          category: String(event.category || '').trim().slice(0, 24),
          kind: 'pin',
          icon: '📍',
          geometry: { type: 'Point', coordinates: [lon, lat] },
        })
        push({ message: result?.ok ? '' : (result?.error || 'Could not save that pin.') })
        return
      }
      if (type === 'deletePin') {
        const result = await deleteCommunityPin(String(event.id || ''))
        push({ message: result?.ok ? '' : 'Could not remove that pin.' })
        return
      }
      if (type === 'aircraftSelect') {
        const hex = String(event.hex || '').trim().toLowerCase()
        const flight = String(event.flight || '').trim()
        const lat = Number(event.lat)
        const lon = Number(event.lon)
        const myTicket = ++aircraftTicket.current
        pushAircraft({
          aircraftBusy: true,
          aircraftPhotoBusy: Boolean(hex),
          aircraftTrackBusy: Boolean(hex),
          aircraftPhoto: null,
          aircraftLines: [],
          aircraftMessage: '',
        })
        const addLine = (feature, kind) => {
          const coords = Array.isArray(feature?.geometry?.coordinates) ? feature.geometry.coordinates : []
          const points = coords
            .map((c) => [Number(c[1]), Number(c[0])])
            .filter((c) => Number.isFinite(c[0]) && Number.isFinite(c[1]))
          return points.length >= 2 ? { id: `${kind}-${Date.now()}`, kind, points } : null
        }
        // Each request reports on its own, so the photo or track shows up the
        // moment it arrives and the sheet can be read and scrolled meanwhile.
        const photoJob = hex
          ? fetchAircraftPhoto(hex).catch(() => null).then((photo) => {
            if (!alive.current || myTicket !== aircraftTicket.current) return
            pushAircraft({
              aircraftPhotoBusy: false,
              aircraftPhoto: photo && photo.src
                ? { src: String(photo.src), link: String(photo.link || photo.src), credit: String(photo.credit || '') }
                : null,
            })
          })
          : Promise.resolve(pushAircraft({ aircraftPhotoBusy: false }))
        const trackJob = hex
          ? fetchAircraftTrace(hex).catch(() => null).then((trace) => {
            if (!alive.current || myTicket !== aircraftTicket.current) return
            const line = addLine(trace, 'traveled')
            if (line) {
              const next = [...(state.current.aircraftLines || []).filter((row) => row.kind !== 'traveled'), line]
              pushAircraft({ aircraftLines: next, aircraftTrackBusy: false })
            } else {
              pushAircraft({ aircraftTrackBusy: false })
            }
          })
          : Promise.resolve(pushAircraft({ aircraftTrackBusy: false }))
        const routeJob = flight && Number.isFinite(lon) && Number.isFinite(lat)
          ? fetchAircraftRoute(flight, lon, lat).catch(() => null).then((route) => {
            if (!alive.current || myTicket !== aircraftTicket.current) return
            const line = addLine(route, 'current')
            if (line) {
              const next = [...(state.current.aircraftLines || []).filter((row) => row.kind !== 'current'), line]
              pushAircraft({ aircraftLines: next })
            }
          })
          : Promise.resolve()
        await Promise.all([photoJob, trackJob, routeJob])
        if (!alive.current || myTicket !== aircraftTicket.current) return
        const lines = state.current.aircraftLines || []
        pushAircraft({
          aircraftBusy: false,
          aircraftPhotoBusy: false,
          aircraftTrackBusy: false,
          aircraftMessage: lines.length ? '' : 'No track or filed route came back for that aircraft.',
        })
        return
      }
      if (type === 'aircraftClear') {
        aircraftTicket.current += 1
        pushAircraft({
          aircraftBusy: false,
          aircraftPhotoBusy: false,
          aircraftTrackBusy: false,
          aircraftPhoto: null,
          aircraftLines: [],
          aircraftMessage: '',
        })
        return
      }
      if (type === 'refresh') {
        if (bbox.current && (state.current.mode === 'flock' || state.current.mode === 'webcams')) {
          loadViewport(bbox.current, state.current.mode, viewZoom.current)
        }
        push({ message: '' })
      }
    }

    GoodPhone.addListener('mapsAction', handleAction)
      .then((handle) => {
        if (!alive.current) handle.remove()
        else listener = handle
      })
      .catch(() => {})

    push({}, true)
    // A route from Siri or a shortcut asked before this map host was up. It
    // goes after the first push so the native map sees the change arrive.
    applyMapsMode(takeMapsMode())

    return () => {
      alive.current = false
      window.removeEventListener('supermap:maps-mode', onMapsMode)
      if (bboxTimer.current) clearTimeout(bboxTimer.current)
      if (listener) listener.remove()
      stopPins?.()
      GoodPhone.dismissMaps().catch(() => {})
    }
  }, [loadAircraftLayer, loadLayer, loadViewport, push, pushAircraft, pushWebcams, scheduleViewport])

  useEffect(() => {
    push({})
  }, [user, push])

  return null
}
