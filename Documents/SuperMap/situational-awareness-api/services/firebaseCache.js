/**
 * Firebase Storage + Firestore for the cloud cache and the daily backlog.
 *
 * The 15 minute cache bundle and the daily backlog files live in the project's
 * Storage bucket; Firestore holds only the small backlog index (one document
 * per day: day, count, savedAt). Nothing here is on a request path: every call
 * fails soft and the caller keeps its local data.
 *
 * Settings (Render environment):
 *   FIREBASE_SERVICE_ACCOUNT  the service-account JSON (raw or base64)
 *   FIREBASE_PROJECT_ID       good-palantir (default)
 *   FIREBASE_STORAGE_BUCKET   good-palantir.firebasestorage.app (default)
 *   CLOUD_CACHE=0             switches the whole thing off
 */
const path = require('path')

const CACHE_FILE = 'cache/bundle.json'
const BACKLOG_PREFIX = 'backlog/'
const BACKLOG_COLLECTION = 'backlog'

let state = { ready: false, error: null, app: null, bucket: null, db: null, projectId: '', bucketName: '' }

function envOn() {
  return String(process.env.CLOUD_CACHE || '1') !== '0'
}

function rawServiceAccount() {
  return String(process.env.FIREBASE_SERVICE_ACCOUNT || '').trim()
}

/** True when a service account is configured and the cloud cache is not off. */
function enabled() {
  return envOn() && rawServiceAccount().length > 0
}

function serviceAccount() {
  const raw = rawServiceAccount()
  if (!raw) return null
  try {
    if (raw.startsWith('{')) return JSON.parse(raw)
    return JSON.parse(Buffer.from(raw, 'base64').toString('utf8'))
  } catch (err) {
    return { __error: `FIREBASE_SERVICE_ACCOUNT does not parse: ${err.message}` }
  }
}

/** Opened once; returns { ready, error, bucket, db }. */
function connect() {
  if (state.ready) return state
  if (!envOn()) {
    state = { ...state, error: 'disabled (CLOUD_CACHE=0)' }
    return state
  }
  if (!rawServiceAccount()) {
    state = { ...state, error: 'FIREBASE_SERVICE_ACCOUNT is not set' }
    return state
  }
  const cred = serviceAccount()
  if (!cred || cred.__error) {
    state = { ...state, error: cred?.__error || 'FIREBASE_SERVICE_ACCOUNT is not usable' }
    return state
  }
  try {
    const { cert, getApps, initializeApp } = require('firebase-admin/app')
    const { getStorage } = require('firebase-admin/storage')
    const { getFirestore } = require('firebase-admin/firestore')
    const projectId = String(process.env.FIREBASE_PROJECT_ID || cred.project_id || 'good-palantir').trim()
    const bucketName = String(process.env.FIREBASE_STORAGE_BUCKET || `${projectId}.firebasestorage.app`).trim()
    let app = getApps().find((row) => row.name === 'good-cloud-cache')
    if (!app) {
      app = initializeApp({ credential: cert(cred), projectId, storageBucket: bucketName }, 'good-cloud-cache')
    }
    const bucket = getStorage(app).bucket(bucketName)
    const db = getFirestore(app)
    state = { ready: true, error: null, app, bucket, db, projectId, bucketName }
  } catch (err) {
    state = { ...state, error: err.message }
  }
  return state
}

/** What the API says about the cloud cache (no secrets). */
function status() {
  const conn = connect()
  return {
    enabled: enabled(),
    ready: conn.ready,
    error: conn.error,
    projectId: conn.projectId || null,
    bucket: conn.bucketName || null,
  }
}

async function saveFile(name, text, contentType = 'application/json') {
  const conn = connect()
  if (!conn.ready) throw new Error(conn.error || 'Firebase is not ready')
  await conn.bucket.file(name).save(text, {
    resumable: false,
    contentType,
    metadata: { cacheControl: 'public, max-age=60' },
  })
}

async function readFile(name, maxBytes = 24 * 1024 * 1024) {
  const conn = connect()
  if (!conn.ready) return null
  const file = conn.bucket.file(name)
  try {
    const [exists] = await file.exists()
    if (!exists) return null
    const [buf] = await file.download({ validation: false })
    if (!buf?.length || buf.length > maxBytes) return null
    return buf.toString('utf8')
  } catch (err) {
    if (Number(err?.code) === 404 || /no such|not found/i.test(String(err?.message || ''))) return null
    throw err
  }
}

async function deleteFile(name) {
  const conn = connect()
  if (!conn.ready) return false
  try {
    await conn.bucket.file(name).delete({ ignoreNotFound: true })
    return true
  } catch (err) {
    return false
  }
}

/** Replace the 15 minute cache bundle (one file, so the old cache is gone). */
async function saveCache(bundle) {
  await saveFile(CACHE_FILE, JSON.stringify(bundle))
}

async function readCache() {
  const text = await readFile(CACHE_FILE)
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

function backlogFileName(day) {
  return `${BACKLOG_PREFIX}${day}.json`
}

function safeDay(day) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(day || '')) ? String(day) : null
}

/**
 * Save one day's backlog: the records file in Storage, the day row in
 * Firestore (day, count, savedAt, bytes).
 */
async function saveBacklogDay(day, payload, text) {
  const clean = safeDay(day)
  if (!clean) throw new Error('backlog day must be YYYY-MM-DD')
  const conn = connect()
  if (!conn.ready) throw new Error(conn.error || 'Firebase is not ready')
  const body = text != null ? text : JSON.stringify(payload)
  await saveFile(backlogFileName(clean), body)
  await conn.db.collection(BACKLOG_COLLECTION).doc(clean).set({
    day: clean,
    count: Array.isArray(payload?.records) ? payload.records.length : Number(payload?.count || 0),
    savedAt: payload?.savedAt || new Date().toISOString(),
    bytes: body.length,
    path: backlogFileName(clean),
  })
  return { day: clean, count: Array.isArray(payload?.records) ? payload.records.length : 0, bytes: body.length }
}

/** Every saved backlog day, newest first. */
async function listBacklog() {
  const conn = connect()
  if (!conn.ready) return []
  try {
    const snap = await conn.db.collection(BACKLOG_COLLECTION).orderBy('day', 'desc').get()
    return snap.docs.map((doc) => doc.data()).filter((row) => safeDay(row?.day))
  } catch {
    return []
  }
}

async function readBacklogDay(day) {
  const clean = safeDay(day)
  if (!clean) return null
  const text = await readFile(backlogFileName(clean))
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

async function deleteBacklogDay(day) {
  const clean = safeDay(day)
  if (!clean) return false
  await deleteFile(backlogFileName(clean))
  const conn = connect()
  if (conn.ready) {
    try {
      await conn.db.collection(BACKLOG_COLLECTION).doc(clean).delete()
    } catch { /* the file is gone already */ }
  }
  return true
}

/**
 * Drop backlog days older than keepDays (default 90) before today's day.
 * Returns the days it removed.
 */
async function pruneBacklog(keepDays = 90, today = '') {
  const list = await listBacklog()
  if (!list.length) return []
  const now = today || new Date().toISOString().slice(0, 10)
  const cutoff = new Date(`${now}T00:00:00Z`).getTime() - Math.max(1, keepDays) * 24 * 60 * 60 * 1000
  const removed = []
  for (const row of list) {
    const at = Date.parse(`${row.day}T00:00:00Z`)
    if (!Number.isFinite(at) || at >= cutoff) continue
    await deleteBacklogDay(row.day)
    removed.push(row.day)
  }
  return removed
}

/** For the collector: write the whole snapshot tree as one bundle? no, plain helpers. */
function baseName(file) {
  return path.basename(String(file || ''))
}

module.exports = {
  enabled,
  connect,
  status,
  saveCache,
  readCache,
  saveBacklogDay,
  listBacklog,
  readBacklogDay,
  deleteBacklogDay,
  pruneBacklog,
  CACHE_FILE,
  BACKLOG_PREFIX,
  BACKLOG_COLLECTION,
  baseName,
}
