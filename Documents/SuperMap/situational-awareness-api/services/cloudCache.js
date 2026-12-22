/**
 * The 15 minute Firebase cache and the daily backlog.
 *
 * Cache: every 15 minutes the API bundles what the app loads (the api-cache
 * namespaces, the threat summary, MediaStack, keyword tags) into one file in
 * Firebase Storage, replacing the old one. On boot the API reads that file
 * first, so a restarted or woken instance answers before the hourly GitHub
 * snapshot is even asked for. The hourly collector stays the backup.
 *
 * Backlog: the 15:00 ET store of the desk index is kept in full inside
 * Storage (backlog/<day>.json) with a small Firestore row per day. Days older
 * than 90 are pruned. The desk index merges the backlog with today's build,
 * so Search records and the record count reach earlier days.
 */
const fs = require('fs')
const os = require('os')
const path = require('path')
const dataPaths = require('./dataPaths')
const firebaseCache = require('./firebaseCache')

const CACHE_EVERY_MS = 15 * 60 * 1000
const MAX_CACHE_BYTES = 12 * 1024 * 1024
const MAX_BACKLOG_ROWS = 60000
const BACKLOG_KEEP_DAYS = Math.max(1, parseInt(process.env.BACKLOG_KEEP_DAYS, 10) || 90)
const BACKLOG_HOUR_ET = Number.isFinite(Number(process.env.BACKLOG_HOUR_ET)) ? Number(process.env.BACKLOG_HOUR_ET) : 15

let timer = null
let publishing = false
let lastPublish = { at: null, ok: false, error: null, parts: 0, bytes: 0 }
let lastSeed = { at: null, ok: false, parts: 0, error: null }
let lastBacklogDay = ''

const backlog = { days: null, at: 0, loaded: new Map() }

function readJsonFile(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

/** What the app loads, as the files the boot seed already knows how to restore. */
function buildBundle() {
  const files = {}
  try {
    const dir = dataPaths.apiCacheDir()
    for (const name of fs.readdirSync(dir)) {
      if (!name.endsWith('.json')) continue
      const value = readJsonFile(path.join(dir, name))
      if (value != null) files[`api-cache/${name}`] = value
    }
  } catch { /* an empty cache dir is fine */ }
  const singles = [
    ['last-threat-summary.json', dataPaths.threatSummaryPath()],
    ['mediastack-cache.json', dataPaths.mediastackCachePath()],
    ['keyword-tags.json', dataPaths.keywordTagsPath()],
  ]
  for (const [name, file] of singles) {
    const value = readJsonFile(file)
    if (value != null) files[name] = value
  }
  return {
    kind: 'good-palantir-cache',
    version: 1,
    generatedAt: new Date().toISOString(),
    files,
  }
}

/** Replace the 15 minute cache file with the current data root. */
async function publishCache() {
  if (!firebaseCache.enabled()) return lastPublish
  if (publishing) return lastPublish
  publishing = true
  try {
    const bundle = buildBundle()
    const parts = Object.keys(bundle.files).length
    const text = JSON.stringify(bundle)
    if (!parts) {
      lastPublish = { at: new Date().toISOString(), ok: false, error: 'nothing cached yet', parts: 0, bytes: 0 }
      return lastPublish
    }
    if (text.length > MAX_CACHE_BYTES) {
      lastPublish = { at: new Date().toISOString(), ok: false, error: `bundle too large (${text.length} bytes)`, parts, bytes: text.length }
      return lastPublish
    }
    await firebaseCache.saveCache(bundle)
    lastPublish = { at: new Date().toISOString(), ok: true, error: null, parts, bytes: text.length }
    console.log('[cloud-cache] bundle saved parts=', parts, 'bytes=', text.length)
  } catch (err) {
    lastPublish = { at: new Date().toISOString(), ok: false, error: err.message, parts: 0, bytes: 0 }
    console.warn('[cloud-cache] publish:', err.message)
  } finally {
    publishing = false
  }
  return lastPublish
}

/** Start the 15 minute loop. Called once from server.js after boot. */
function startCloudCache() {
  if (!firebaseCache.enabled()) {
    console.log('[cloud-cache] off: FIREBASE_SERVICE_ACCOUNT is not set or CLOUD_CACHE=0')
    return false
  }
  if (timer) return true
  const conn = firebaseCache.connect()
  if (!conn.ready) {
    console.warn('[cloud-cache] off:', conn.error)
    return false
  }
  console.log('[cloud-cache] every', Math.round(CACHE_EVERY_MS / 60000), 'min · bucket', conn.bucketName)
  setTimeout(() => { publishCache() }, 25000)
  timer = setInterval(() => { publishCache() }, CACHE_EVERY_MS)
  return true
}

/**
 * Boot seed from the 15 minute cache. Returns the snapshotSeed status when it
 * restored something, null when there is nothing to restore.
 */
async function seedFromCloud() {
  if (!firebaseCache.enabled()) return null
  try {
    const bundle = await firebaseCache.readCache()
    if (!bundle || !bundle.files || typeof bundle.files !== 'object') return null
    const names = Object.keys(bundle.files).filter((name) => name && !name.includes('..') && !path.isAbsolute(name))
    if (!names.length) return null
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'good-cloud-seed-'))
    try {
      for (const name of names) {
        const target = path.join(tmp, 'cache', name)
        fs.mkdirSync(path.dirname(target), { recursive: true })
        fs.writeFileSync(target, JSON.stringify(bundle.files[name]))
      }
      fs.writeFileSync(path.join(tmp, 'manifest.json'), JSON.stringify({
        version: `cloud-${bundle.generatedAt || ''}`,
        generatedAt: bundle.generatedAt || null,
      }))
      const snapshotSeed = require('./snapshotSeed')
      const status = snapshotSeed.restoreFromDir(tmp)
      if (status?.seeded) {
        lastSeed = { at: new Date().toISOString(), ok: true, parts: names.length, error: null }
        console.log('[cloud-cache] boot seed from Firebase parts=', names.length, 'generatedAt=', bundle.generatedAt || '?')
      }
      return status?.seeded ? status : null
    } finally {
      try { fs.rmSync(tmp, { recursive: true, force: true }) } catch { /* best effort */ }
    }
  } catch (err) {
    lastSeed = { at: new Date().toISOString(), ok: false, parts: 0, error: err.message }
    console.warn('[cloud-cache] seed:', err.message)
    return null
  }
}

/** The backlog rows kept for the desk index, read from Firebase once per 10 minutes. */
async function loadBacklogRows() {
  if (!firebaseCache.enabled()) return { rows: [], days: [] }
  try {
    if (backlog.days == null || Date.now() - backlog.at > 10 * 60 * 1000) {
      const list = await firebaseCache.listBacklog()
      backlog.days = list.map((row) => row.day)
      backlog.at = Date.now()
      for (const day of [...backlog.loaded.keys()]) {
        if (!backlog.days.includes(day)) backlog.loaded.delete(day)
      }
    }
    const missing = backlog.days.filter((day) => !backlog.loaded.has(day))
    for (let i = 0; i < missing.length; i += 6) {
      const chunk = missing.slice(i, i + 6)
      await Promise.all(chunk.map(async (day) => {
        try {
          const payload = await firebaseCache.readBacklogDay(day)
          const rows = Array.isArray(payload?.records) ? payload.records : []
          backlog.loaded.set(day, rows)
        } catch {
          backlog.loaded.set(day, [])
        }
      }))
    }
    const rows = []
    let days = 0
    for (const day of backlog.days) {
      const list = backlog.loaded.get(day) || []
      if (list.length) days += 1
      for (const row of list) {
        if (rows.length >= MAX_BACKLOG_ROWS) break
        rows.push(row)
      }
      if (rows.length >= MAX_BACKLOG_ROWS) break
    }
    return { rows, days }
  } catch (err) {
    console.warn('[backlog] read:', err.message)
    return { rows: [], days: [] }
  }
}

/** Just the compact fields the backlog keeps for each record. */
function compactRow(row) {
  if (!row || !row.id || !row.title) return null
  return {
    id: String(row.id),
    kind: row.kind || 'document',
    title: String(row.title),
    summary: String(row.summary || '').slice(0, 400),
    source: String(row.source || ''),
    url: row.url || null,
    t: Number(row.t) || 0,
    lat: row.lat != null ? Number(row.lat) : null,
    lon: row.lon != null ? Number(row.lon) : null,
    risk: row.risk != null ? Number(row.risk) : null,
    tags: (Array.isArray(row.tags) ? row.tags : []).slice(0, 8).map(String),
    canonicalKey: String(row.canonicalKey || row.id),
  }
}

/**
 * Save the 15:00 ET store of the desk index as today's backlog day and prune
 * days older than 90. Skips unless the ET hour is 15 (force skips that gate).
 */
async function saveDailyBacklog(force = false) {
  if (!firebaseCache.enabled()) return null
  try {
    const feedSchedule = require('./feedSchedule')
    if (!force && feedSchedule.etHourNumber() !== BACKLOG_HOUR_ET) return null
    const day = feedSchedule.etHourKey().slice(0, 10)
    if (!force && lastBacklogDay === day) return null
    const deskIndex = require('./deskIndex')
    // Today's own build: the backlog is merged on read, never saved into itself.
    const index = await deskIndex.getIndex({ force: true, includeBacklog: false })
    const rows = []
    const seen = new Set()
    for (const row of index.records || []) {
      const compact = compactRow(row)
      if (!compact || seen.has(compact.id)) continue
      seen.add(compact.id)
      rows.push(compact)
    }
    if (!rows.length) {
      console.warn('[backlog] nothing to save for', day)
      return null
    }
    const payload = {
      kind: 'good-palantir-backlog',
      version: 1,
      day,
      savedAt: new Date().toISOString(),
      count: rows.length,
      records: rows,
    }
    const saved = await firebaseCache.saveBacklogDay(day, payload)
    const pruned = await firebaseCache.pruneBacklog(BACKLOG_KEEP_DAYS, day)
    lastBacklogDay = day
    console.log('[backlog] saved day=', day, 'records=', saved.count, 'bytes=', saved.bytes, 'pruned=', pruned.length)
    return { ...saved, pruned }
  } catch (err) {
    console.warn('[backlog] save:', err.message)
    return null
  }
}

function status() {
  return {
    firebase: firebaseCache.status(),
    cache: { everyMinutes: Math.round(CACHE_EVERY_MS / 60000), ...lastPublish, running: Boolean(timer) },
    seed: lastSeed,
    backlog: { keepDays: BACKLOG_KEEP_DAYS, hourET: BACKLOG_HOUR_ET, lastDay: lastBacklogDay || null, days: backlog.days?.length || 0 },
  }
}

module.exports = {
  CACHE_EVERY_MS,
  BACKLOG_KEEP_DAYS,
  buildBundle,
  publishCache,
  startCloudCache,
  seedFromCloud,
  loadBacklogRows,
  saveDailyBacklog,
  status,
}
