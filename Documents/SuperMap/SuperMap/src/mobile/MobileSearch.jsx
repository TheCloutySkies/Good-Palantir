/**
 * Search on the web phone shell (Android and the browser).
 *
 * App sections are matched here; records and places come from the same
 * `/api/search/omnibar`, `/api/search` and `/api/geocode` routes the desktop
 * Omnibar and the iPhone Search page use. Android has no SwiftUI Search, so
 * this is the phone face for `/search`.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import axios from 'axios'
import { getApiBase } from '../lib/homeBootstrap'
import { openExternal } from '../lib/nativeActions'

const API_BASE = getApiBase()

const SECTIONS = [
  { id: 'home', title: 'Home', subtitle: 'Dashboard', path: '/dashboard', keywords: 'home dashboard' },
  { id: 'maps', title: 'Maps', subtitle: 'Community, Flock, webcams, print', path: '/maps', keywords: 'maps community flock webcams print' },
  { id: 'news', title: 'News', subtitle: 'GPN, videos, X, broadcasts', path: '/news', keywords: 'news gpn videos x broadcasts' },
  { id: 'crime', title: 'Crime Data', subtitle: 'National, states, cities, offenders', path: '/crime', keywords: 'crime data states cities offenders' },
  { id: 'batman', title: 'Batman Mode', subtitle: 'Cases, records, reports', path: '/batman/investigate', keywords: 'batman cases records reports' },
  { id: 'thielbot', title: 'ThielBot', subtitle: 'Ask about the records', path: '/thielbot', keywords: 'thielbot ai ask chat' },
  { id: 'ppn', title: 'PPN', subtitle: 'Palantir Pals Network', path: '/ppn', keywords: 'ppn bulletin bulletin board threads pals' },
  { id: 'tools', title: 'Tools/Resources', subtitle: 'Tools and links', path: '/tools', keywords: 'tools resources links' },
  { id: 'handover', title: 'Handover', subtitle: 'Where the build stands', path: '/handover', keywords: 'handover notes' },
  { id: 'settings', title: 'Settings', subtitle: 'Account, vault, profile', path: '/settings', keywords: 'settings account vault profile privacy' },
]

function sectionMatches(raw) {
  const terms = String(raw || '').toLowerCase().split(/\s+/).filter(Boolean)
  if (!terms.length) return SECTIONS.slice(0, 6)
  return SECTIONS.filter((row) => (
    terms.some((term) => `${row.title} ${row.subtitle} ${row.keywords}`.toLowerCase().includes(term))
  ))
}

function featureRows(fc) {
  const features = Array.isArray(fc?.features) ? fc.features : []
  return features.map((feature, index) => {
    const p = feature?.properties || {}
    return {
      id: String(p.id || p.url || feature.id || `record-${index}`),
      title: String(p.title || p.name || p.place || 'Record'),
      source: String(p.source || p.type || p.kind || 'GPN'),
      summary: String(p.summary || p.description || '').slice(0, 240),
      url: String(p.url || p.link || ''),
      kind: String(p.type || p.kind || 'record'),
    }
  }).filter((row) => row.title)
}

export default function MobileSearch() {
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const initial = params.get('q') || ''
  const [query, setQuery] = useState(initial)
  const [records, setRecords] = useState([])
  const [places, setPlaces] = useState([])
  const [state, setState] = useState('idle')
  const [error, setError] = useState('')
  const seq = useRef(0)
  const timer = useRef(null)
  const latestQuery = useRef(initial)

  const sections = useMemo(() => sectionMatches(query), [query])

  async function runQuery(raw, { pushUrl = false } = {}) {
    const q = String(raw || '').trim()
    latestQuery.current = q
    if (pushUrl) {
      const next = new URLSearchParams()
      if (q) next.set('q', q)
      setParams(next, { replace: true })
    }
    if (q.length < 2) {
      seq.current += 1
      setRecords([])
      setPlaces([])
      setState('idle')
      setError('')
      return
    }
    const ticket = ++seq.current
    setState('loading')
    setError('')
    try {
      const [omni, search, geo] = await Promise.all([
        axios.get(`${API_BASE}/api/search/omnibar`, { params: { q, limit: 12 }, timeout: 10000 }).catch(() => null),
        axios.get(`${API_BASE}/api/search`, { params: { q }, timeout: 10000 }).catch(() => null),
        axios.get(`${API_BASE}/api/geocode`, { params: { q, limit: 6 }, timeout: 10000 }).catch(() => null),
      ])
      if (ticket !== seq.current) return
      const nextRecords = []
      const seen = new Set()
      const omniRows = Array.isArray(omni?.data?.results) ? omni.data.results : []
      for (const row of omniRows) {
        const title = String(row?.label || row?.title || '').trim()
        if (!title) continue
        const key = title.toLowerCase()
        if (seen.has(key)) continue
        seen.add(key)
        nextRecords.push({
          id: String(row?.id || row?.url || `omni-${nextRecords.length}`),
          title,
          source: String(row?.source || row?.kind || 'Omnibar'),
          summary: String(row?.subtitle || row?.sub || row?.description || '').slice(0, 240),
          url: String(row?.url || ''),
          kind: String(row?.kind || row?.type || row?.action || ''),
        })
      }
      for (const row of featureRows(search?.data)) {
        const key = row.title.toLowerCase()
        if (seen.has(key)) continue
        seen.add(key)
        nextRecords.push(row)
      }
      const nextPlaces = (Array.isArray(geo?.data) ? geo.data : []).map((place, index) => ({
        id: `place-${index}`,
        name: String(place.display_name || place.name || 'Place'),
        lat: Number(place.lat),
        lon: Number(place.lon),
      })).filter((place) => Number.isFinite(place.lat) && Number.isFinite(place.lon))

      setRecords(nextRecords.slice(0, 40))
      setPlaces(nextPlaces)
      setState(nextRecords.length || nextPlaces.length ? 'ready' : 'empty')
    } catch {
      if (ticket !== seq.current) return
      setRecords([])
      setPlaces([])
      setState('failed')
      setError('Search is not answering right now.')
    }
  }

  // Read ?q= once on mount and keep the URL in step as the field changes.
  useEffect(() => {
    if (initial) runQuery(initial)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current)
  }, [])

  function onChange(event) {
    const next = event.target.value
    setQuery(next)
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => runQuery(next, { pushUrl: true }), 260)
  }

  function onSubmit(event) {
    event.preventDefault()
    if (timer.current) clearTimeout(timer.current)
    runQuery(query, { pushUrl: true })
  }

  function openPlace(place) {
    try {
      sessionStorage.setItem('supermap.community-focus', JSON.stringify({
        lng: place.lon,
        lat: place.lat,
        zoom: 11,
      }))
    } catch { /* private mode */ }
    navigate('/maps')
  }

  return (
    <div className="mob-stack mob-search">
      <form className="mob-batman-search" onSubmit={onSubmit} role="search">
        <input
          type="search"
          value={query}
          onChange={onChange}
          placeholder="Search records, places, sections"
          aria-label="Search Good Palantir"
        />
        <button type="submit" className="mob-batman-clear" disabled={!query.trim()}>
          {state === 'loading' ? 'Searching…' : 'Search'}
        </button>
      </form>

      {state === 'loading' ? <p className="mob-card-meta">Searching the records and the map…</p> : null}
      {error ? <p className="mob-card-meta">{error}</p> : null}
      {state === 'empty' ? <p className="mob-card-meta">Nothing came back for “{latestQuery.current}”.</p> : null}

      {sections.length ? (
        <section className="mob-card">
          <p className="mob-card-kicker">Sections</p>
          <ul className="mob-list">
            {sections.map((section) => (
              <li key={section.id}>
                <button
                  type="button"
                  className="mob-row"
                  onClick={() => navigate(section.path)}
                >
                  <span className="mob-row-title">{section.title}</span>
                  <span className="mob-row-meta">{section.subtitle}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {records.length ? (
        <section className="mob-card">
          <p className="mob-card-kicker">Records · {records.length}</p>
          <ul className="mob-list">
            {records.map((row) => (
              <li key={row.id}>
                {row.url ? (
                  <button
                    type="button"
                    className="mob-row"
                    onClick={() => openExternal(row.url)}
                  >
                    <span className="mob-row-title">{row.title}</span>
                    <span className="mob-row-meta">{[row.source, row.summary].filter(Boolean).join(' · ')}</span>
                  </button>
                ) : (
                  <>
                    <span className="mob-row-title">{row.title}</span>
                    <span className="mob-row-meta">{[row.source, row.summary].filter(Boolean).join(' · ')}</span>
                  </>
                )}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {places.length ? (
        <section className="mob-card">
          <p className="mob-card-kicker">Places</p>
          <ul className="mob-list">
            {places.map((place) => (
              <li key={place.id}>
                <button
                  type="button"
                  className="mob-row"
                  onClick={() => openPlace(place)}
                >
                  <span className="mob-row-title">{place.name}</span>
                  <span className="mob-row-meta">Show on the community map</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  )
}
