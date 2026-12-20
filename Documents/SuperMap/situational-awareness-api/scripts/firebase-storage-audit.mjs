#!/usr/bin/env node
/**
 * Weekly storage audit: one bucket listing per week, a bounded orphan cleanup,
 * and the 80% pause flag.
 *
 * Listing objects is a Class A operation and counts against the same 5,000
 * uploads/month as uploads, so this runs once a week (not every few minutes).
 * The app's own counter pauses uploads at 2,500; this audit pauses non-owner
 * uploads early at 80% of the budget if the bucket or counts have drifted.
 */
import { cert, initializeApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import { getAuth } from 'firebase-admin/auth'
import { getStorage } from 'firebase-admin/storage'

const raw = process.env.FIREBASE_SERVICE_ACCOUNT
const projectId = process.env.FIREBASE_PROJECT_ID || 'good-palantir'
if (!raw) {
  console.error('[storage-audit] FIREBASE_SERVICE_ACCOUNT is missing')
  process.exit(1)
}

const MONTH_LIMIT = 2500
const DAY_LIMIT = 80
const STORED_BYTES_LIMIT = 3.5 * 1024 * 1024 * 1024
const AUDIT_RATIO = 0.8
const SCAN_LIMIT = 5000

const app = initializeApp({ credential: cert(JSON.parse(raw)), projectId })
const db = getFirestore(app)
const bucketName = process.env.FIREBASE_STORAGE_BUCKET || `${projectId}.firebasestorage.app`
const bucket = getStorage(app).bucket(bucketName)

function currentMonth(now = Date.now()) {
  const date = new Date(now)
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`
}

function currentDay(now = Date.now()) {
  const date = new Date(now)
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`
}

async function listBucket() {
  const [files] = await bucket.getFiles()
  let bytes = 0
  let objects = 0
  const rows = []
  for (const file of files) {
    const size = Number(file.metadata?.size) || 0
    bytes += size
    objects += 1
    rows.push({ name: file.name, size, updatedAtMs: Date.parse(file.metadata?.updated || '') || 0 })
  }
  return { bytes, objects, rows }
}

async function countAuthUsers() {
  const auth = getAuth(app)
  let total = 0
  let pageToken = undefined
  let pages = 0
  try {
    do {
      const page = await auth.listUsers(1000, pageToken)
      total += page.users.length
      pageToken = page.pageToken
      pages += 1
      if (pages >= 25) break
    } while (pageToken)
  } catch (err) {
    console.warn('[storage-audit] auth skipped:', err.message)
  }
  return total
}

async function countFirestore() {
  const collections = [
    'users', 'conversations', 'messages', 'bulletins', 'activity', 'boards',
    'threads', 'posts', 'bulletins_comments', 'saved_items', 'profile_posts',
    'secure_drops', 'friend_requests', 'cases', 'bans', 'community_pins',
    'ppn_polls', 'ppn_events', 'devices', 'notifications',
  ]
  const result = {}
  let total = 0
  for (const name of collections) {
    try {
      let snap
      if (name === 'messages' || name === 'photos' || name === 'devices' || name === 'notifications') {
        snap = await db.collectionGroup(name).count().get()
      } else if (name === 'bulletins_comments') {
        snap = await db.collectionGroup('comments').count().get()
      } else {
        snap = await db.collection(name).count().get()
      }
      const count = Number(snap.data()?.count) || 0
      result[name] = count
      total += count
    } catch (err) {
      result[name] = null
    }
  }
  for (const group of ['messages', 'photos']) {
    if (group === 'messages') continue
    try {
      const snap = await db.collectionGroup(group).count().get()
      const count = Number(snap.data()?.count) || 0
      result[group] = count
      total += count
    } catch { /* optional */ }
  }
  return { total, collections: result }
}

async function scanRefs() {
  const read = async (query, max = SCAN_LIMIT) => {
    const snap = await query.limit(max).get()
    return { docs: snap.docs, complete: snap.size < max }
  }
  let users
  let photos
  let messages
  let drops
  try {
    users = await read(db.collection('users'))
    photos = await read(db.collectionGroup('photos'))
    messages = await read(db.collectionGroup('messages'))
    drops = await read(db.collection('secure_drops'))
  } catch (err) {
    console.warn('[storage-audit] reference scan skipped:', err.message)
    return null
  }
  return { users, photos, messages, drops }
}

async function removeOrphans(rows, refs) {
  if (!refs) return 0
  const complete = Object.values(refs).every((entry) => entry.complete)
  if (!complete) return 0
  const keep = new Set()
  const userIds = new Set()
  for (const row of refs.users.docs) {
    const data = row.data() || {}
    userIds.add(row.id)
    if (data.photoPath) keep.add(data.photoPath)
  }
  for (const row of refs.photos.docs) {
    const data = row.data() || {}
    if (data.path) keep.add(data.path)
  }
  for (const row of refs.messages.docs) {
    const data = row.data() || {}
    const path = data.media?.path
    if (path) keep.add(path)
  }
  const dropIds = new Set(refs.drops.docs.map((row) => row.id))
  let removed = 0
  let removedBytes = 0
  for (const row of rows) {
    let orphan = false
    if (row.name.startsWith('profile_media/')) orphan = !keep.has(row.name)
    else if (row.name.startsWith('chat_media/')) orphan = !keep.has(row.name)
    else if (row.name.startsWith('secure_drops/')) orphan = !dropIds.has(row.name.split('/')[1])
    else if (row.name.startsWith('vault_backup/')) orphan = !userIds.has(row.name.split('/')[1])
    if (!orphan) continue
    try {
      await bucket.file(row.name).delete({ ignoreNotFound: true })
      removed += 1
      removedBytes += row.size
    } catch (err) {
      console.warn('[storage-audit] orphan delete skipped:', row.name, err.message)
    }
  }
  return { removed, removedBytes }
}

async function main() {
  const now = Date.now()
  const listed = await listBucket()
  const refs = await scanRefs()
  const orphanResult = await removeOrphans(listed.rows, refs)
  const removed = typeof orphanResult === 'number' ? { removed: orphanResult, removedBytes: 0 } : orphanResult
  const bytesStored = Math.max(0, listed.bytes - (removed.removedBytes || 0))
  const objectCount = Math.max(0, listed.objects - (removed.removed || 0))
  const authUsers = await countAuthUsers()
  const firestore = await countFirestore()
  const usageRef = db.doc('config/storageUsage')
  const budgetRef = db.doc('config/storageBudget')
  let usage = {}
  try {
    const snap = await usageRef.get()
    usage = snap.exists ? (snap.data() || {}) : {}
    await usageRef.set({
      month: usage.month || currentMonth(now),
      uploads: Number(usage.uploads) || 0,
      day: usage.day || currentDay(now),
      dayUploads: Number(usage.dayUploads) || 0,
      storedBytes: bytesStored,
      updatedAtMs: now,
    }, { merge: true })
  } catch (err) {
    console.warn('[storage-audit] usage write skipped:', err.message)
  }
  let config = {}
  try {
    const snap = await budgetRef.get()
    config = snap.exists ? (snap.data() || {}) : {}
  } catch { config = {} }
  const monthLimit = Number(config.monthLimit) || MONTH_LIMIT
  const dayLimit = Number(config.dayLimit) || DAY_LIMIT
  const bytesLimit = Number(config.storedBytesLimit) || STORED_BYTES_LIMIT
  const uploads = Number(usage.uploads) || 0
  const dayUploads = Number(usage.dayUploads) || 0
  const pause = bytesStored >= bytesLimit * AUDIT_RATIO
    || uploads >= monthLimit * AUDIT_RATIO
    || dayUploads >= dayLimit * AUDIT_RATIO
  const audit = {
    checkedAtMs: now,
    checkedAt: new Date(now).toISOString(),
    bytesStored,
    objectCount,
    authUsers,
    firestoreDocs: firestore.total,
    collections: firestore.collections,
    uploadsThisMonth: uploads,
    uploadsToday: dayUploads,
    orphanRemoved: removed.removed || 0,
    orphanBytes: removed.removedBytes || 0,
    pause,
    thresholds: {
      monthLimit,
      dayLimit,
      storedBytesLimit: bytesLimit,
      ratio: AUDIT_RATIO,
    },
  }
  try {
    await budgetRef.set({
      monthLimit,
      dayLimit,
      storedBytesLimit: bytesLimit,
      manualPause: config.manualPause === true,
      auditPause: pause,
      audit,
      updatedAtMs: now,
    }, { merge: true })
  } catch (err) {
    console.warn('[storage-audit] budget write skipped:', err.message)
  }
  console.log(JSON.stringify({
    at: audit.checkedAt,
    bytesStored,
    objectCount,
    authUsers,
    firestoreDocs: firestore.total,
    uploads,
    dayUploads,
    orphanRemoved: removed.removed || 0,
    pause,
  }))
  process.exit(0)
}

main().catch((err) => {
  console.error('[storage-audit] failed:', err.message)
  process.exit(1)
})
