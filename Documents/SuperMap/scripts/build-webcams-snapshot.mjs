#!/usr/bin/env node
/**
 * Build the bundled free public webcam snapshot the apps ship with.
 * Written to SuperMap/public/webcams.json so Live Webcams paints instantly
 * and keeps drawing when the API is cold or the phone is offline.
 */
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const apiRoot = path.join(root, 'situational-awareness-api')
const outFile = path.join(root, 'SuperMap', 'public', 'webcams.json')

async function main() {
  const cameras = require(path.join(apiRoot, 'services', 'cameras.js'))
  const catalog = await cameras.getFreeWebcamCatalog()
  const features = (catalog.features || []).map((feature) => {
    const p = feature?.properties || {}
    const coords = feature?.geometry?.coordinates
    if (!Array.isArray(coords) || coords.length < 2) return null
    return {
      type: 'Feature',
      id: feature.id,
      geometry: { type: 'Point', coordinates: [Number(coords[0]), Number(coords[1])] },
      properties: {
        id: p.id || feature.id,
        title: p.title || 'Webcam',
        city: p.city || '',
        region: p.region || '',
        country: p.country || '',
        image: p.image || '',
        playerEmbed: p.playerEmbed || '',
        url: p.url || p.playerEmbed || '',
        source: p.source || 'Webcam',
      },
    }
  }).filter(Boolean)
  if (!features.length) throw new Error('No free webcams answered')
  const out = {
    type: 'FeatureCollection',
    generatedAt: new Date().toISOString(),
    total: features.length,
    features,
  }
  fs.writeFileSync(outFile, JSON.stringify(out))
  const kb = (fs.statSync(outFile).size / 1024).toFixed(0)
  console.log(`[webcams-snapshot] wrote ${features.length} cameras to ${path.relative(root, outFile)} (${kb} KB)`)
}

main().catch((err) => {
  console.error('[webcams-snapshot]', err.message)
  process.exit(1)
})
