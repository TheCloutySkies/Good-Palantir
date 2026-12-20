#!/usr/bin/env node
/**
 * Delete what has expired, every hour.
 *
 * Disappearing photos, 90-day album photos and secure drops are removed by
 * the client that is open, but nothing is open at 4am: this worker is the
 * guarantee. It uses the Admin SDK, so Firestore rules never have to allow a
 * stranger to delete anything.
 *
 * Important for the storage budget: this run never lists the bucket. Listing
 * is a Class A operation and counted as an upload; deletes are free. Expired
 * objects are removed by their exact path from the Firestore row. The weekly
 * storage audit lists once and cleans orphans.
 */
import { cert, initializeApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import { getStorage } from 'firebase-admin/storage'

const raw = process.env.FIREBASE_SERVICE_ACCOUNT
const projectId = process.env.FIREBASE_PROJECT_ID || 'good-palantir'
if (!raw) {
  console.error('[sweeper] FIREBASE_SERVICE_ACCOUNT is missing')
  process.exit(1)
}

const app = initializeApp({ credential: cert(JSON.parse(raw)), projectId })
const db = getFirestore(app)
const bucketName = process.env.FIREBASE_STORAGE_BUCKET || `${projectId}.firebasestorage.app`
const bucket = getStorage(app).bucket(bucketName)
const now = Date.now()
const ALBUM_PHOTO_MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000
let deletedDocs = 0
let deletedFiles = 0
let releasedBytes = 0

async function removeFile(path) {
  if (!path) return false
  try {
    await bucket.file(path).delete({ ignoreNotFound: true })
    deletedFiles += 1
    return true
  } catch (err) {
    // A missing bucket is reported once per file but does not stop the sweep.
    if (!/No such object|Not Found|does not exist/i.test(String(err?.message || ''))) {
      console.warn('[sweeper] file', path, err.message)
    }
    return false
  }
}

async function sweepMessages() {
  const snap = await db.collectionGroup('messages')
    .where('expiresAtMs', '<=', now)
    .limit(300)
    .get()
  for (const row of snap.docs) {
    const data = row.data() || {}
    if (data.media?.path) {
      const deleted = await removeFile(data.media.path)
      if (deleted) releasedBytes += Math.max(0, Number(data.media.size) || 0)
    }
    await row.ref.delete().catch((err) => console.warn('[sweeper] message', err.message))
    deletedDocs += 1
  }
  return snap.size
}

async function sweepAlbumPhotos() {
  const cutoff = now - ALBUM_PHOTO_MAX_AGE_MS
  let snap
  try {
    snap = await db.collectionGroup('photos')
      .where('createdAtMs', '<=', cutoff)
      .limit(200)
      .get()
  } catch (err) {
    console.warn('[sweeper] album photos skipped:', err.message)
    return 0
  }
  for (const row of snap.docs) {
    const data = row.data() || {}
    if (data.path) {
      const deleted = await removeFile(data.path)
      if (deleted) releasedBytes += Math.max(0, Number(data.size) || 0)
    }
    await row.ref.delete().catch((err) => console.warn('[sweeper] album photo', err.message))
    deletedDocs += 1
  }
  return snap.size
}

async function sweepDrops() {
  const snap = await db.collection('secure_drops').where('expiresAtMs', '<=', now).limit(200).get()
  for (const row of snap.docs) {
    const data = row.data() || {}
    const deleted = await removeFile(`secure_drops/${row.id}`)
    if (deleted) releasedBytes += Math.max(0, Number(data.size) || 0)
    await row.ref.delete().catch((err) => console.warn('[sweeper] drop', err.message))
    deletedDocs += 1
  }
  return snap.size
}

async function releaseUsage(bytes) {
  if (!bytes || bytes <= 0) return
  const ref = db.doc('config/storageUsage')
  try {
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref)
      if (!snap.exists) return
      const current = snap.data() || {}
      tx.set(ref, {
        ...current,
        storedBytes: Math.max(0, (Number(current.storedBytes) || 0) - bytes),
        updatedAtMs: Date.now(),
      })
    })
  } catch (err) {
    console.warn('[sweeper] usage update skipped:', err.message)
  }
}

try {
  const [messages, photos, drops] = await Promise.all([
    sweepMessages(),
    sweepAlbumPhotos(),
    sweepDrops(),
  ])
  await releaseUsage(releasedBytes)
  console.log(JSON.stringify({
    at: new Date(now).toISOString(),
    messages,
    photos,
    drops,
    deletedDocs,
    deletedFiles,
    releasedBytes,
  }))
  process.exit(0)
} catch (err) {
  console.error('[sweeper] failed:', err.message)
  process.exit(1)
}
