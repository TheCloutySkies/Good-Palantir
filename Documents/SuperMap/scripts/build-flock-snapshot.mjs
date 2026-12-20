#!/usr/bin/env node
/**
 * Build the bundled Flock camera snapshot the phone ships with.
 *
 * Writes a compact list — [id, lat, lon, brand, operator, direction] — to
 * SuperMap/public/flock-cameras.json so the Flock layer opens instantly and
 * keeps drawing when the API is asleep or the phone is offline.
 *
 *   node scripts/build-flock-snapshot.mjs
 */
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const apiRoot = path.join(root, 'situational-awareness-api')
const outFile = path.join(root, 'SuperMap', 'public', 'flock-cameras.json')

async function main() {
  const flock = require(path.join(apiRoot, 'services', 'flockCameras.js'))
  const payload = await flock.flockSnapshot()
  const cameras = (payload.cameras || []).map((row) => {
    const [id, lat, lon, brand, operator, direction] = row
    return [String(id), Number(lat), Number(lon), String(brand || ''), String(operator || ''), direction === '' ? '' : Number(direction)]
  })
  if (!cameras.length) throw new Error('Flock snapshot came back empty')
  const out = {
    source: payload.source || 'DeFlock / FlockHopper',
    attribution: payload.attribution || 'DeFlock / FlockHopper (OpenStreetMap contributors)',
    updatedAt: payload.updatedAt || new Date().toISOString(),
    total: cameras.length,
    cameras,
  }
  fs.mkdirSync(path.dirname(outFile), { recursive: true })
  fs.writeFileSync(outFile, JSON.stringify(out))
  const mb = (fs.statSync(outFile).size / (1024 * 1024)).toFixed(2)
  console.log(`[flock-snapshot] wrote ${cameras.length} cameras to ${path.relative(root, outFile)} (${mb} MB)`)
}

main().catch((err) => {
  console.error('[flock-snapshot]', err.message)
  process.exit(1)
})
