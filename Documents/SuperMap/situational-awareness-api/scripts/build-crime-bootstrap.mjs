#!/usr/bin/env node
/**
 * Build the compact crime bootstrap the API and the apps read first.
 *
 * One small JSON file instead of nine blocking endpoints: stats, trends, crime
 * types, states, homicide, arrests, hate crime, offender metro markers and
 * simplified US state polygons. Written to data/crime/bootstrap.json for the
 * API and copied to SuperMap/public/crime-bootstrap.json for the app bundle.
 *
 *   node scripts/build-crime-bootstrap.mjs
 */
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const here = path.dirname(fileURLToPath(import.meta.url))
const apiRoot = path.resolve(here, '..')
const repoRoot = path.resolve(apiRoot, '..')
const outServer = path.join(apiRoot, 'data', 'crime', 'bootstrap.json')
const outWeb = path.join(repoRoot, 'SuperMap', 'public', 'crime-bootstrap.json')
const TOPO_URL = 'https://cdn.jsdelivr.net/npm/us-atlas@3/states-10m.json'

function topoToStates(topo) {
  const transform = topo?.transform || null
  const arcs = []
  for (const arc of topo?.arcs || []) {
    let x = 0
    let y = 0
    const points = []
    for (const pair of arc) {
      x += Number(pair?.[0]) || 0
      y += Number(pair?.[1]) || 0
      points.push(transform
        ? [x * transform.scale[0] + transform.translate[0], y * transform.scale[1] + transform.translate[1]]
        : [x, y])
    }
    arcs.push(points)
  }
  const arcPoints = (index) => (index >= 0 ? arcs[index] : (arcs[~index] || []).slice().reverse())
  const ringPoints = (ringArcs) => {
    const points = []
    for (const index of ringArcs || []) {
      for (const point of arcPoints(index) || []) {
        const last = points[points.length - 1]
        if (last && last[0] === point[0] && last[1] === point[1]) continue
        points.push(point)
      }
    }
    return points
  }
  const byName = new Map()
  for (const geometry of topo?.objects?.states?.geometries || []) {
    const name = String(geometry?.properties?.name || '').trim()
    if (!name) continue
    const polygons = geometry.type === 'Polygon' ? [geometry.arcs] : (geometry.arcs || [])
    for (const polygon of polygons) {
      const rings = (polygon || []).map(ringPoints).filter((ring) => ring.length >= 4)
      if (!rings.length) continue
      if (!byName.has(name)) byName.set(name, [])
      byName.get(name).push(rings)
    }
  }
  return { byName }
}

function simplifyRing(ring, maxPoints = 120) {
  if (!Array.isArray(ring) || ring.length <= maxPoints) return ring
  const step = Math.ceil(ring.length / maxPoints)
  const out = []
  for (let i = 0; i < ring.length; i += step) out.push(ring[i])
  const last = ring[ring.length - 1]
  if (out.length && (out[out.length - 1][0] !== last[0] || out[out.length - 1][1] !== last[1])) out.push(last)
  return out
}

async function main() {
  const crimeData = require('../services/crimeData')
  const sexOffenders = require('../services/sexOffenders')
  const stats = crimeData.getStats()?.data || null
  const trends = crimeData.getNationalTrends()?.data || []
  const types = crimeData.getCrimeTypes()?.data || []
  const states = crimeData.getStateSummary()?.data || []
  const homicide = crimeData.getHomicide()?.data || null
  const arrests = crimeData.getArrests()?.data || null
  const hate = crimeData.getHateCrime()?.data || []

  let metroMarkers = []
  try {
    const pack = sexOffenders.readPack()
    metroMarkers = sexOffenders.listPackMetros(pack).map((metro) => ({
      id: metro.id,
      metro: metro.name || metro.id,
      name: metro.name || metro.id,
      count: metro.count,
      lat: metro.lat,
      lon: metro.lon,
    }))
  } catch (err) {
    console.warn('[crime-bootstrap] metros:', err.message)
  }

  let features = []
  try {
    const res = await fetch(TOPO_URL, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(25000) })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const topo = await res.json()
    const { byName } = topoToStates(topo)
    const byStateName = new Map(states.map((row) => [String(row.name || '').toLowerCase(), row]))
    features = [...byName.entries()].map(([name, polygons]) => {
      const row = byStateName.get(name.toLowerCase()) || {}
      const cleaned = polygons.map((rings) => rings.map((ring) => simplifyRing(ring))).map((rings) => {
        const outer = rings[0] || []
        const closed = outer.length >= 4 ? outer : [...outer, outer[0]]
        return [closed]
      })
      const geometry = cleaned.length === 1
        ? { type: 'Polygon', coordinates: cleaned[0] }
        : { type: 'MultiPolygon', coordinates: cleaned }
      return {
        type: 'Feature',
        properties: {
          name: row.name || name,
          abbr: row.abbr || '',
          violentRate: row.violentRate ?? null,
          homicideRate: row.homicideRate ?? null,
          propertyRate: row.propertyRate ?? null,
        },
        geometry,
      }
    })
  } catch (err) {
    console.warn('[crime-bootstrap] polygons:', err.message)
  }

  const payload = {
    generatedAt: new Date().toISOString(),
    stats,
    trends,
    types,
    states,
    homicide,
    arrests,
    hate,
    metroMarkers,
    polygons: { type: 'FeatureCollection', features },
  }
  fs.mkdirSync(path.dirname(outServer), { recursive: true })
  const json = JSON.stringify(payload)
  fs.writeFileSync(outServer, json)
  fs.mkdirSync(path.dirname(outWeb), { recursive: true })
  fs.writeFileSync(outWeb, json)
  const kb = (Buffer.byteLength(json) / 1024).toFixed(0)
  console.log(`[crime-bootstrap] wrote ${kb} KB · states=${states.length} metroMarkers=${metroMarkers.length} polygons=${features.length}`)
}

main().catch((err) => {
  console.error('[crime-bootstrap]', err.message)
  process.exit(1)
})
