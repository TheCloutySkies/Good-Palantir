/**
 * Offline areas and local alerts on the web.
 *
 * Pick a centre on the small map (or use this device's location), choose a
 * radius from 1 to 100 miles, pick what to keep, see the estimate, then save.
 * Saved areas live on this device only and refresh themselves when online.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import maplibregl from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import { BASEMAPS } from '../constants'
import LoadingBar from './LoadingBar'
import {
  OFFLINE_KINDS,
  clampRadius,
  estimateArea,
  getMyArea,
  listOfflineAreas,
  refreshOfflineArea,
  removeOfflineArea,
  saveOfflineArea,
  setMyArea,
  subscribeOfflineAreas,
} from '../lib/offlineAreas'
import { getApiBase } from '../lib/homeBootstrap'
import { isIosNativeApp, isNativeApp } from '../lib/nativePlatform'
import './OfflineAreasPanel.css'

const ALERTS_CACHE_KEY = 'supermap.local.alerts.v1'
const MY_AREA_KEY = 'supermap.myarea.v1'

function circlePolygon(lat, lon, radiusMiles, points = 56) {
  const dLat = radiusMiles / 69
  const dLon = radiusMiles / (69 * Math.max(0.2, Math.cos((lat * Math.PI) / 180)))
  const ring = []
  for (let i = 0; i <= points; i += 1) {
    const angle = (i / points) * Math.PI * 2
    ring.push([lon + Math.cos(angle) * dLon, lat + Math.sin(angle) * dLat])
  }
  return { type: 'Polygon', coordinates: [ring] }
}

function sizeLabel(bytes) {
  const value = Number(bytes) || 0
  if (value >= 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1)} MB`
  if (value >= 1024) return `${Math.round(value / 1024)} KB`
  return `${value} B`
}

function agoLabel(ms) {
  if (!ms) return 'not saved yet'
  const minutes = Math.round((Date.now() - ms) / 60000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes}m ago`
  if (minutes < 1440) return `${Math.round(minutes / 60)}h ago`
  return `${Math.round(minutes / 1440)}d ago`
}

function readAlertsCache() {
  try {
    const raw = JSON.parse(window.localStorage.getItem(ALERTS_CACHE_KEY) || 'null')
    if (!raw || typeof raw !== 'object') return null
    return raw
  } catch {
    return null
  }
}

/** Nearby alerts and free local news for the saved area. */
export function LocalAlertsPanel({ compact = false } = {}) {
  const [area, setArea] = useState(() => getMyArea() || null)
  const [cache, setCache] = useState(() => readAlertsCache())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [tab, setTab] = useState('alerts')
  const [radiusDraft, setRadiusDraft] = useState(() => getMyArea()?.radiusMiles || 25)

  useEffect(() => subscribeOfflineAreas(() => setArea(getMyArea())), [])

  const refresh = useCallback(async () => {
    const current = area || getMyArea()
    if (!current) {
      setError('Save “My area” first, in your setup or below.')
      return
    }
    setBusy(true)
    setError('')
    try {
      const api = getApiBase()
      const query = `lat=${current.lat.toFixed(4)}&lon=${current.lon.toFixed(4)}&radius=${clampRadius(current.radiusMiles)}`
      const [alertsRes, newsRes] = await Promise.all([
        fetch(`${api}/api/local/alerts?${query}`, { signal: AbortSignal.timeout(20000) }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
        fetch(`${api}/api/local/news?${query}`, { signal: AbortSignal.timeout(20000) }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
      ])
      const alerts = Array.isArray(alertsRes?.alerts) ? alertsRes.alerts : (cache?.alerts || [])
      const items = Array.isArray(newsRes?.items) ? newsRes.items : (cache?.items || [])
      const next = {
        at: Date.now(),
        area: current,
        alerts,
        items,
        place: newsRes?.place || cache?.place || null,
        error: !alertsRes && !newsRes ? 'The local desk is not answering right now.' : '',
      }
      setCache(next)
      try {
        window.localStorage.setItem(ALERTS_CACHE_KEY, JSON.stringify(next))
      } catch { /* private mode */ }
      if (!alertsRes && !newsRes) setError(next.error)
    } catch (err) {
      setError(err?.message || 'The local desk is not answering right now.')
    } finally {
      setBusy(false)
    }
  }, [area, cache])

  useEffect(() => {
    if (!cache?.at || !area) return
    if (Date.now() - cache.at > 15 * 60 * 1000) refresh()
    // Refresh when an old cache is shown; the button is the manual refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const saveMyRadius = () => {
    if (!area) return
    const next = setMyArea({ ...area, radiusMiles: clampRadius(radiusDraft) })
    setArea(next)
    refresh()
  }

  const alerts = Array.isArray(cache?.alerts) ? cache.alerts : []
  const news = Array.isArray(cache?.items) ? cache.items : []
  const list = tab === 'alerts' ? alerts : news

  return (
    <section className={`offline-alerts${compact ? ' offline-alerts--compact' : ''}`}>
      <div className="offline-row">
        <div>
          <h3>Local alerts and news</h3>
          <p className="offline-hint">
            {area
              ? `${area.name} · ${clampRadius(area.radiusMiles)} miles${cache?.at ? ` · updated ${agoLabel(cache.at)}` : ''}`
              : 'No area saved yet.'}
          </p>
        </div>
        <button type="button" className="offline-btn" onClick={refresh} disabled={busy || !area}>
          {busy ? 'Refreshing…' : 'Refresh'}
        </button>
      </div>
      {area ? (
        <div className="offline-row">
          <label className="offline-radius">
            <span>Area radius: {clampRadius(radiusDraft)} miles</span>
            <input
              type="range"
              min="1"
              max="100"
              step="1"
              value={clampRadius(radiusDraft)}
              onChange={(event) => setRadiusDraft(Number(event.target.value))}
              onMouseUp={saveMyRadius}
              onTouchEnd={saveMyRadius}
            />
          </label>
        </div>
      ) : null}
      {busy ? <div className="offline-load"><LoadingBar label="Reading local alerts and news…" /></div> : null}
      {error ? <p className="offline-error">{error}</p> : null}
      {cache?.place ? (
        <p className="offline-hint">
          Area: {[cache.place.city, cache.place.region, cache.place.country].filter(Boolean).join(', ') || '—'}
        </p>
      ) : null}
      <div className="offline-seg" role="tablist" aria-label="Local alerts or news">
        <button type="button" role="tab" aria-selected={tab === 'alerts'} className={tab === 'alerts' ? 'is-on' : ''} onClick={() => setTab('alerts')}>
          Alerts ({alerts.length})
        </button>
        <button type="button" role="tab" aria-selected={tab === 'news'} className={tab === 'news' ? 'is-on' : ''} onClick={() => setTab('news')}>
          Local news ({news.length})
        </button>
      </div>
      {list.length ? (
        <ul className="offline-list">
          {list.slice(0, 40).map((row, index) => (
            <li key={row.id || `${tab}-${index}`}>
              <span className="offline-list-tag">{row.source || row.kind || 'Local'}</span>
              {row.link || row.url ? (
                <a href={row.link || row.url} target="_blank" rel="noopener noreferrer">{row.title}</a>
              ) : (
                <strong>{row.title}</strong>
              )}
              {row.detail || row.snippet ? <p>{String(row.detail || row.snippet).slice(0, 220)}</p> : null}
              {row.distanceMiles != null ? <span className="offline-list-meta">{row.distanceMiles} mi away</span> : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="offline-hint">{tab === 'alerts' ? 'No alerts were found in this area.' : 'No local news came back for this area.'}</p>
      )}
      <p className="offline-hint">
        Prefer your own town? The phone shows a notification when a new alert arrives in the saved area.
      </p>
      <input type="hidden" value={MY_AREA_KEY} readOnly />
    </section>
  )
}

/** A small MapLibre map that sets the centre of an area with a click. */
function AreaPicker({ lat, lon, radiusMiles, onChange }) {
  const containerRef = useRef(null)
  const mapRef = useRef(null)
  const [ready, setReady] = useState(false)

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return undefined
    const base = BASEMAPS.find((row) => row.id === 'arcgis-topo') || BASEMAPS[0]
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: {
        version: 8,
        sources: {
          basemap: { type: 'raster', tiles: base.tiles, tileSize: base.tileSize || 256, attribution: base.attribution || '' },
        },
        layers: [{ id: 'basemap', type: 'raster', source: 'basemap' }],
      },
      center: [lon, lat],
      zoom: 6,
      attributionControl: false,
    })
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right')
    map.on('click', (event) => {
      onChange({ lat: event.lngLat.lat, lon: event.lngLat.lng })
    })
    map.on('load', () => setReady(true))
    mapRef.current = map
    return () => {
      map.remove()
      mapRef.current = null
      setReady(false)
    }
    // The map is built once; later centre changes move the drawn circle.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready) return
    const geo = {
      type: 'FeatureCollection',
      features: [
        { type: 'Feature', properties: { kind: 'fill' }, geometry: circlePolygon(lat, lon, radiusMiles) },
        { type: 'Feature', id: 'area-centre', properties: { kind: 'centre' }, geometry: { type: 'Point', coordinates: [lon, lat] } },
      ],
    }
    if (map.getSource('area-circle')) {
      map.getSource('area-circle').setData(geo)
    } else {
      map.addSource('area-circle', { type: 'geojson', data: geo })
      map.addLayer({ id: 'area-fill', type: 'fill', source: 'area-circle', filter: ['==', ['get', 'kind'], 'fill'], paint: { 'fill-color': '#0a84ff', 'fill-opacity': 0.16 } })
      map.addLayer({ id: 'area-line', type: 'line', source: 'area-circle', filter: ['==', ['get', 'kind'], 'fill'], paint: { 'line-color': '#0a84ff', 'line-width': 2 } })
      map.addLayer({ id: 'area-pin', type: 'circle', source: 'area-circle', filter: ['==', ['get', 'kind'], 'centre'], paint: { 'circle-radius': 6, 'circle-color': '#0a84ff', 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2 } })
    }
  }, [lat, lon, radiusMiles, ready])

  return <div className="offline-map" ref={containerRef} aria-label="Pick the centre of the area on the map" />
}

export default function OfflineAreasPanel({ initialCenter = null, onClose = null } = {}) {
  const my = useMemo(() => getMyArea(), [])
  const [areas, setAreas] = useState([])
  const [name, setName] = useState('My area')
  const [lat, setLat] = useState(() => Number(initialCenter?.lat ?? my?.lat ?? 39.8283))
  const [lon, setLon] = useState(() => Number(initialCenter?.lon ?? my?.lon ?? -98.5795))
  const [radius, setRadius] = useState(() => clampRadius(initialCenter?.radiusMiles ?? my?.radiusMiles ?? 25))
  const [kinds, setKinds] = useState(() => ['conflicts', 'earthquakes', 'news', 'alerts'])
  const [estimate, setEstimate] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [note, setNote] = useState('')
  const [locating, setLocating] = useState(false)

  const reload = useCallback(async () => {
    setAreas(await listOfflineAreas())
  }, [])

  useEffect(() => subscribeOfflineAreas(() => { reload().catch(() => {}) }), [reload])
  useEffect(() => { reload().catch(() => {}) }, [reload])

  useEffect(() => {
    let alive = true
    const timer = setTimeout(() => {
      estimateArea({ lat, lon, radiusMiles: radius, kinds })
        .then((next) => { if (alive) setEstimate(next) })
        .catch(() => { if (alive) setEstimate(null) })
    }, 180)
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [lat, lon, radius, kinds])

  const toggleKind = (key) => {
    setKinds((prev) => (prev.includes(key) ? prev.filter((row) => row !== key) : [...prev, key]))
  }

  const useMyLocation = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setError('This browser has no location. Click the map instead.')
      return
    }
    setLocating(true)
    setError('')
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLat(pos.coords.latitude)
        setLon(pos.coords.longitude)
        setLocating(false)
      },
      () => {
        setLocating(false)
        setError('Location was not allowed. Click the map to pick the centre.')
      },
      { enableHighAccuracy: false, timeout: 12000, maximumAge: 300000 },
    )
  }

  const save = async () => {
    if (!kinds.length) {
      setError('Pick at least one thing to save.')
      return
    }
    setBusy(true)
    setError('')
    setNote('')
    try {
      const area = await saveOfflineArea({
        name: name.trim() || 'My area',
        lat,
        lon,
        radiusMiles: radius,
        kinds,
      })
      if (!my && areas.length === 0) setMyArea({ name: area.name, lat: area.lat, lon: area.lon, radiusMiles: area.radiusMiles })
      const saved = Object.values(area.counts || {}).reduce((sum, value) => sum + Number(value || 0), 0)
      setNote(`Saved ${area.name}: ${saved} records, ${sizeLabel(area.sizeBytes)}${area.failed?.length ? ` (${area.failed.join(', ')} did not answer)` : ''}.`)
      await reload()
    } catch (err) {
      setError(err?.message || 'The area could not be saved.')
    } finally {
      setBusy(false)
    }
  }

  const refresh = async (id) => {
    setBusy(true)
    setError('')
    try {
      const area = await refreshOfflineArea(id)
      setNote(area ? `Refreshed ${area.name} · ${sizeLabel(area.sizeBytes)}` : 'That area is gone.')
      await reload()
    } catch {
      setError('That area could not be refreshed right now. The saved copy is still here.')
    } finally {
      setBusy(false)
    }
  }

  const remove = async (id) => {
    await removeOfflineArea(id)
    await reload()
  }

  const saveMyArea = () => {
    const next = setMyArea({ name: name.trim() || 'My area', lat, lon, radiusMiles: radius })
    setNote(`My area saved: ${next.radiusMiles} miles around ${next.lat.toFixed(2)}, ${next.lon.toFixed(2)}.`)
  }

  return (
    <section className="offline-panel" aria-label="Offline areas">
      <div className="offline-row">
        <div>
          <h3>Offline areas</h3>
          <p className="offline-hint">
            Saved on this device only, included in device backup. Pick a centre, size and what to keep.
          </p>
        </div>
        {onClose ? <button type="button" className="offline-btn" onClick={onClose}>Close</button> : null}
      </div>

      <AreaPicker lat={lat} lon={lon} radiusMiles={radius} onChange={(next) => { setLat(next.lat); setLon(next.lon) }} />

      <div className="offline-form">
        <label>
          Area name
          <input value={name} maxLength={60} onChange={(event) => setName(event.target.value)} />
        </label>
        <div className="offline-row">
          <span className="offline-hint">
            Centre {lat.toFixed(4)}, {lon.toFixed(4)}
          </span>
          <button type="button" className="offline-btn" onClick={useMyLocation} disabled={locating}>
            {locating ? 'Finding you…' : 'Use my location'}
          </button>
        </div>
        <label className="offline-radius">
          <span>Size: {radius} miles</span>
          <input
            type="range"
            min="1"
            max="100"
            step="1"
            value={radius}
            onChange={(event) => setRadius(Number(event.target.value))}
          />
        </label>
        <fieldset className="offline-kinds">
          <legend>Save in this area</legend>
          {OFFLINE_KINDS.map((row) => (
            <label key={row.key} className="offline-kind">
              <input type="checkbox" checked={kinds.includes(row.key)} onChange={() => toggleKind(row.key)} />
              <span>
                <strong>{row.label}</strong>
                <small>{row.detail}</small>
              </span>
            </label>
          ))}
        </fieldset>
        <p className="offline-estimate">
          {estimate?.label || 'Estimating what this area will hold…'}
        </p>
        {busy ? <div className="offline-load"><LoadingBar label="Saving this area…" /></div> : null}
        {error ? <p className="offline-error">{error}</p> : null}
        {note ? <p className="offline-note">{note}</p> : null}
        <div className="offline-actions">
          <button type="button" className="offline-btn offline-btn--primary" onClick={save} disabled={busy}>
            {busy ? 'Saving…' : 'Save this area offline'}
          </button>
          <button type="button" className="offline-btn" onClick={saveMyArea} disabled={busy}>
            Use as my area
          </button>
        </div>
        {isIosNativeApp() ? (
          <p className="offline-hint">On this iPhone the offline areas live in the app and refresh with background refresh.</p>
        ) : isNativeApp() ? (
          <p className="offline-hint">On this phone the offline areas stay in the app and refresh when it is online.</p>
        ) : null}
      </div>

      <h3>Saved on this device</h3>
      {areas.length === 0 ? (
        <p className="offline-hint">No offline areas yet. Pick a centre above and save one.</p>
      ) : (
        <ul className="offline-areas">
          {areas.map((area) => (
            <li key={area.id}>
              <div className="offline-area-head">
                <strong>{area.name}</strong>
                <span>{area.radiusMiles} mi · {sizeLabel(area.sizeBytes)}</span>
              </div>
              <p className="offline-hint">
                {Object.entries(area.counts || {}).filter(([, value]) => Number(value) > 0).map(([key, value]) => `${key}: ${value}`).join(' · ') || 'Nothing saved yet'}
              </p>
              <p className="offline-hint">Updated {agoLabel(area.updatedAt)}</p>
              <div className="offline-actions">
                <button type="button" className="offline-btn" onClick={() => refresh(area.id)} disabled={busy}>Refresh</button>
                <button type="button" className="offline-btn" onClick={() => remove(area.id)} disabled={busy}>Remove</button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <LocalAlertsPanel compact />
    </section>
  )
}

