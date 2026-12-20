/**
 * Local alerts and free local news for "my area".
 *
 * Everything here is keyed on the saved centre and radius and answered
 * cache-first: the phone asks for the same box repeatedly and a walk around
 * the block should not hit NWS, USGS, GDACS or Google News again.
 *
 *   alerts:  NWS weather alerts (US), USGS earthquakes (M2.5+), GDACS
 *            disasters (global), FEMA declarations, and conflict or news
 *            headlines whose place falls inside the radius.
 *   news:    Google News RSS for the city and state, plus nearby global
 *            headlines that already carry a place.
 */
const axios = require('axios')
const Parser = require('rss-parser')
const apiResultCache = require('./apiResultCache')
const { singleFlight } = require('./singleFlight')
const placeGeocoder = require('./placeGeocoder')
const hazards = require('./hazards')

const parser = new Parser({
  timeout: 12000,
  headers: { 'User-Agent': 'GoodPalantir/1.0 (+https://github.com/TheCloutySkies/SuperMap)' },
})

const EARTH_RADIUS_MILES = 3958.8
const ALERTS_TTL_SEC = 10 * 60
const NEWS_TTL_SEC = 15 * 60
const MAX_RADIUS_MILES = 100

function clampRadius(value) {
  const number = Number(value)
  if (!Number.isFinite(number)) return 25
  return Math.min(MAX_RADIUS_MILES, Math.max(1, number))
}

function pointOf(value) {
  const lat = Number(value?.lat)
  const lon = Number(value?.lon)
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null
  return { lat, lon }
}

function milesBetween(a, b) {
  if (!a || !b) return Infinity
  const toRad = (deg) => (deg * Math.PI) / 180
  const dLat = toRad(b.lat - a.lat)
  const dLon = toRad(b.lon - a.lon)
  const h = Math.sin(dLat / 2) ** 2
    + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2
  return 2 * EARTH_RADIUS_MILES * Math.asin(Math.min(1, Math.sqrt(h)))
}

function areaKey(center, radius) {
  return `${center.lat.toFixed(2)},${center.lon.toFixed(2)}:${Math.round(radius)}`
}

function timeStamp(value) {
  if (value == null) return null
  if (typeof value === 'number' && Number.isFinite(value)) return value
  const parsed = Date.parse(String(value))
  return Number.isFinite(parsed) ? parsed : null
}

function featurePoint(feature) {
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

function trim(value, max = 400) {
  return String(value == null ? '' : value).replace(/\s+/g, ' ').trim().slice(0, max)
}

function stripHtml(value) {
  return trim(String(value || '').replace(/<[^>]+>/g, ' '), 400)
}

async function fetchJson(url, { timeout = 9000, params = null } = {}) {
  const res = await axios.get(url, {
    timeout,
    params: params || undefined,
    headers: {
      'User-Agent': 'GoodPalantir/1.0 (+https://github.com/TheCloutySkies/SuperMap)',
      Accept: 'application/geo+json, application/json, application/rss+xml, */*',
    },
    validateStatus: () => true,
  })
  if (res.status < 200 || res.status >= 300) throw new Error(`HTTP ${res.status}`)
  return res.data
}

/** NWS active alerts, filtered to the radius (US only; empty elsewhere). */
async function nwsAlerts(center, radius) {
  try {
    const data = await fetchJson('https://api.weather.gov/alerts/active', {
      params: { point: `${center.lat.toFixed(3)},${center.lon.toFixed(3)}` },
    })
    const features = Array.isArray(data?.features) ? data.features : []
    const out = []
    for (const feature of features) {
      const props = feature.properties || {}
      const point = featurePoint(feature) || center
      const distance = milesBetween(center, point)
      if (distance > radius && featurePoint(feature)) continue
      const areaName = Array.isArray(props.areaDesc) ? props.areaDesc.join(', ') : props.areaDesc
      out.push({
        id: `nws:${props.id || feature.id || out.length}`,
        kind: 'weather',
        source: 'NWS',
        title: trim(props.event || props.headline || 'Weather alert', 120),
        detail: trim([props.headline, areaName, props.severity].filter(Boolean).join(' · '), 300),
        link: trim(props['@id'] || props.id || '', 300),
        timeMs: timeStamp(props.sent || props.effective || props.onset),
        lat: point.lat,
        lon: point.lon,
        distanceMiles: Math.round(distance * 10) / 10,
      })
    }
    return out
  } catch (err) {
    console.warn('[localFeed] NWS:', err.message)
    return []
  }
}

/** USGS earthquakes for the same centre and radius (M2.5+ last 7 days). */
async function usgsQuakes(center, radius) {
  try {
    const radiusKm = Math.max(10, Math.round(radius * 1.60934))
    const data = await fetchJson('https://earthquake.usgs.gov/fdsnws/event/1/query', {
      params: {
        format: 'geojson',
        latitude: center.lat.toFixed(3),
        longitude: center.lon.toFixed(3),
        maxradiuskm: radiusKm,
        minmagnitude: 2.5,
        starttime: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
        orderby: 'time',
        limit: 40,
      },
    })
    const features = Array.isArray(data?.features) ? data.features : []
    return features.map((feature, index) => {
      const props = feature.properties || {}
      const point = featurePoint(feature) || center
      const mag = Number(props.mag)
      return {
        id: `usgs:${feature.id || index}`,
        kind: 'earthquake',
        source: 'USGS',
        title: `M${Number.isFinite(mag) ? mag.toFixed(1) : '?'} earthquake · ${trim(props.place || 'nearby', 90)}`,
        detail: `Depth ${Math.round(Number(feature.geometry?.coordinates?.[2]) || 0)} km · ${new Date(Number(props.time) || Date.now()).toISOString().slice(0, 16).replace('T', ' ')} UTC`,
        link: trim(props.url || '', 300),
        timeMs: Number(props.time) || null,
        lat: point.lat,
        lon: point.lon,
        distanceMiles: Math.round(milesBetween(center, point) * 10) / 10,
      }
    })
  } catch (err) {
    console.warn('[localFeed] USGS:', err.message)
    return []
  }
}

/** GDACS global disasters, geotagged from the title when it names a place. */
async function gdacsAlerts(center, radius) {
  try {
    const res = await axios.get('https://www.gdacs.org/xml/rss.xml', {
      timeout: 12000,
      responseType: 'text',
      headers: { 'User-Agent': 'GoodPalantir/1.0 (+https://github.com/TheCloutySkies/SuperMap)' },
      validateStatus: () => true,
    })
    if (res.status !== 200 || !res.data) return []
    const feed = await parser.parseString(String(res.data))
    const out = []
    for (const item of feed.items || []) {
      const title = trim(item.title, 140)
      if (!title) continue
      const text = `${title} ${item.contentSnippet || item.content || ''}`
      const place = placeGeocoder.locateNow(text)
      if (!place) continue
      const distance = milesBetween(center, place)
      if (distance > radius) continue
      const coordinates = String(item.content || item.contentSnippet || '').match(/(-?\d{1,2}\.\d+)\s*[, ]\s*(-?\d{1,3}\.\d+)/)
      const lat = coordinates ? Number(coordinates[1]) : place.lat
      const lon = coordinates ? Number(coordinates[2]) : place.lon
      out.push({
        id: `gdacs:${trim(item.guid || item.link || title, 120)}`,
        kind: 'disaster',
        source: 'GDACS',
        title,
        detail: trim(stripHtml(item.contentSnippet || item.content || ''), 300),
        link: trim(item.link || '', 300),
        timeMs: timeStamp(item.isoDate || item.pubDate),
        lat,
        lon,
        distanceMiles: Math.round(milesBetween(center, { lat, lon }) * 10) / 10,
      })
    }
    return out
  } catch (err) {
    console.warn('[localFeed] GDACS:', err.message)
    return []
  }
}

/** Nearby conflict events and geotagged headlines from what the API holds. */
async function nearbyHeadlines(center, radius) {
  const out = []
  try {
    const { conflictGeoJson } = require('./conflictData')
    const conflicts = await conflictGeoJson()
    for (const feature of conflicts?.features || []) {
      const point = featurePoint(feature)
      if (!point) continue
      const distance = milesBetween(center, point)
      if (distance > radius) continue
      const props = feature.properties || {}
      out.push({
        id: `conflict:${trim(feature.id || props.title || out.length, 120)}`,
        kind: 'conflict',
        source: props.source || 'Conflict',
        title: trim(props.title || props.type || 'Conflict event', 140),
        detail: trim([props.type, props.place, props.date].filter(Boolean).join(' · '), 300),
        link: trim(props.link || '', 300),
        timeMs: timeStamp(props.date),
        lat: point.lat,
        lon: point.lon,
        distanceMiles: Math.round(distance * 10) / 10,
      })
    }
  } catch (err) {
    console.warn('[localFeed] conflicts:', err.message)
  }
  try {
    const newsService = require('./news')
    const cached = newsService.getNewsCached?.()
    const features = Array.isArray(cached?.features) ? cached.features : []
    for (const feature of features) {
      const point = featurePoint(feature)
      if (!point) continue
      const distance = milesBetween(center, point)
      if (distance > radius) continue
      const props = feature.properties || {}
      out.push({
        id: `news:${trim(feature.id || props.link || props.title || out.length, 140)}`,
        kind: 'news',
        source: trim(props.source || 'News', 60),
        title: trim(props.title || 'Headline', 140),
        detail: trim(props.description || props.summary || '', 240),
        link: trim(props.link || props.url || '', 300),
        timeMs: timeStamp(props.publishedAt || props.time || props.date),
        lat: point.lat,
        lon: point.lon,
        distanceMiles: Math.round(distance * 10) / 10,
      })
    }
  } catch (err) {
    console.warn('[localFeed] news:', err.message)
  }
  return out
}

function dedupeAlerts(rows) {
  const seen = new Set()
  const out = []
  for (const row of rows) {
    const key = row.id || `${row.kind}:${row.title}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(row)
  }
  return out.sort((a, b) => (b.timeMs || 0) - (a.timeMs || 0))
}

/** Alerts in the radius: NWS, USGS, GDACS and nearby conflict/news headlines. */
async function localAlerts(input = {}) {
  const center = pointOf(input)
  if (!center) return { ok: false, error: 'Give a center as lat and lon.' }
  const radius = clampRadius(input.radius)
  const key = areaKey(center, radius)
  const namespace = 'local-alerts'

  const cached = apiResultCache.getFresh(namespace, key)
  if (cached?.value) return { ...cached.value, cached: true }

  try {
    const result = await singleFlight(`local-alerts:${key}`, async () => {
      const [weather, quakes, disasters, headlines] = await Promise.allSettled([
        nwsAlerts(center, radius),
        usgsQuakes(center, radius),
        gdacsAlerts(center, radius),
        nearbyHeadlines(center, radius),
      ])
      const rows = [
        ...(weather.status === 'fulfilled' ? weather.value : []),
        ...(quakes.status === 'fulfilled' ? quakes.value : []),
        ...(disasters.status === 'fulfilled' ? disasters.value : []),
        ...(headlines.status === 'fulfilled' ? headlines.value : []),
      ]
      const payload = {
        ok: true,
        center,
        radiusMiles: radius,
        alerts: dedupeAlerts(rows).slice(0, 60),
        updatedAt: new Date().toISOString(),
      }
      // An empty answer is still real (a quiet area), but only hold it briefly.
      const ttl = payload.alerts.length ? ALERTS_TTL_SEC : 120
      apiResultCache.set(namespace, key, payload, ttl)
      return payload
    })
    return { ...result, cached: false }
  } catch (err) {
    const stale = apiResultCache.getStale(namespace, key, apiResultCache.TTL.DAILY)
    if (stale?.value) return { ...stale.value, cached: true, stale: true }
    return { ok: false, error: err.message, center, radiusMiles: radius, alerts: [] }
  }
}

function feedItems(feed) {
  return (feed?.items || []).slice(0, 20).map((item, index) => ({
    id: `rss:${trim(item.guid || item.link || item.title || index, 140)}`,
    source: trim(feed?.title || item.creator || 'Local news', 60),
    title: trim(item.title || 'Local headline', 140),
    url: trim(item.link || '', 300),
    publishedAt: trim(item.isoDate || item.pubDate || '', 40),
    snippet: trim(stripHtml(item.contentSnippet || item.content || ''), 220),
  }))
}

async function rssFeed(url) {
  const res = await axios.get(url, {
    timeout: 11000,
    responseType: 'text',
    headers: {
      'User-Agent': 'GoodPalantir/1.0 (+https://github.com/TheCloutySkies/SuperMap)',
      Accept: 'application/rss+xml, application/xml, */*',
    },
    validateStatus: () => true,
  })
  if (res.status < 200 || res.status >= 300 || !res.data) throw new Error(`HTTP ${res.status}`)
  return parser.parseString(String(res.data))
}

function googleNewsUrl(query) {
  return `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=en-US&gl=US&ceid=US:en`
}

/** Free local news: Google News RSS by city and state, plus nearby global headlines. */
async function localNews(input = {}) {
  const center = pointOf(input)
  if (!center) return { ok: false, error: 'Give a center as lat and lon.' }
  const radius = clampRadius(input.radius)
  const key = areaKey(center, radius)
  const namespace = 'local-news'

  const cached = apiResultCache.getFresh(namespace, key)
  if (cached?.value) return { ...cached.value, cached: true }

  try {
    const result = await singleFlight(`local-news:${key}`, async () => {
      const place = await placeGeocoder.reverse(center.lat, center.lon)
      const city = place?.city || ''
      const region = place?.region || ''
      const whereText = [city, region, place?.country].filter(Boolean).join(', ')
      const queries = []
      if (city) {
        queries.push(`"${city}" local news when:2d`)
        queries.push(`"${city}" (police OR fire OR weather OR city council) when:2d`)
        if (region) queries.push(`"${city}" "${region}" news when:2d`)
      } else if (whereText) {
        queries.push(`"${whereText}" local news when:2d`)
      }
      if (region && !city) queries.push(`"${region}" local news when:2d`)

      const feeds = await Promise.allSettled(
        queries.slice(0, 3).map((query) => rssFeed(googleNewsUrl(query))),
      )
      const rows = feeds.flatMap((settled) => (
        settled.status === 'fulfilled' ? feedItems(settled.value) : []
      ))

      // Nearby global headlines that carry a place, so a small town still gets
      // the regional and national stories that matter to it.
      try {
        const newsService = require('./news')
        const cachedNews = newsService.getNewsCached?.()
        for (const feature of cachedNews?.features || []) {
          const point = featurePoint(feature)
          if (!point) continue
          const distance = milesBetween(center, point)
          if (distance > Math.max(radius, 40)) continue
          const props = feature.properties || {}
          rows.push({
            id: `news:${trim(feature.id || props.link || props.title || rows.length, 140)}`,
            source: trim(props.source || 'News', 60),
            title: trim(props.title || 'Headline', 140),
            url: trim(props.link || props.url || '', 300),
            publishedAt: trim(props.publishedAt || props.date || '', 40),
            snippet: trim(props.description || props.summary || '', 220),
            distanceMiles: Math.round(distance * 10) / 10,
          })
        }
      } catch (_) { /* nearby headlines are optional */ }

      const seen = new Set()
      const items = []
      for (const row of rows) {
        const dedupeKey = row.url || row.title
        if (!row.title || seen.has(dedupeKey)) continue
        seen.add(dedupeKey)
        items.push(row)
      }
      items.sort((a, b) => (timeStamp(b.publishedAt) || 0) - (timeStamp(a.publishedAt) || 0))

      const payload = {
        ok: true,
        center,
        radiusMiles: radius,
        place: place || null,
        city,
        region,
        items: items.slice(0, 50),
        updatedAt: new Date().toISOString(),
      }
      apiResultCache.set(namespace, key, payload, NEWS_TTL_SEC)
      return payload
    })
    return { ...result, cached: false }
  } catch (err) {
    const stale = apiResultCache.getStale(namespace, key, apiResultCache.TTL.DAILY)
    if (stale?.value) return { ...stale.value, cached: true, stale: true }
    return {
      ok: false,
      error: err.message,
      center,
      radiusMiles: radius,
      city: '',
      region: '',
      place: null,
      items: [],
    }
  }
}

module.exports = {
  localAlerts,
  localNews,
  milesBetween,
  clampRadius,
  pointOf,
  areaKey,
}
