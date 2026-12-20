#!/usr/bin/env node
/**
 * Move profile privacy data under each account's own document tree.
 *
 * Profile posts, albums (with their photos) and the pal list used to sit in
 * top-level collections or in a `pals` array on `users/{uid}`, so a list rule
 * could not prove a private profile's content was readable by its pals. This
 * copies every old document to its new `users/{uid}/…` path, gives each album
 * the owner's profile visibility, turns each `pals` array entry into a pal
 * document and removes the array, and backfills the privacy fields older
 * profiles never stored. It uses the Admin SDK, which bypasses rules, so it
 * works before or after the rules deploy and is safe to repeat.
 *
 * Run it once before deploying the client, then again with `--cleanup` after
 * the client is deployed to delete the old top-level documents.
 *
 *   FIREBASE_SERVICE_ACCOUNT='{"..."}' node scripts/migrate-profile-privacy.mjs
 *   FIREBASE_SERVICE_ACCOUNT='{"..."}' node scripts/migrate-profile-privacy.mjs --cleanup
 *   FIREBASE_SERVICE_ACCOUNT='{"..."}' node scripts/migrate-profile-privacy.mjs --dry-run
 */
import { createRequire } from 'node:module'

// The Admin SDK is installed with the situational-awareness API, so resolve it
// from there rather than asking for a second copy beside this script.
const require = createRequire(new URL('../situational-awareness-api/package.json', import.meta.url))
const { cert, initializeApp } = require('firebase-admin/app')
const { getFirestore, FieldValue } = require('firebase-admin/firestore')

const raw = process.env.FIREBASE_SERVICE_ACCOUNT
const projectId = process.env.FIREBASE_PROJECT_ID || 'good-palantir'
const dryRun = process.argv.includes('--dry-run')
const cleanup = process.argv.includes('--cleanup')
if (!raw) {
  console.error('[migrate-profile] FIREBASE_SERVICE_ACCOUNT is missing')
  process.exit(1)
}

const app = initializeApp({ credential: cert(JSON.parse(raw)), projectId })
const db = getFirestore(app)

const counts = {
  users: 0,
  backfilled: 0,
  palsMigrated: 0,
  palsFieldsCleared: 0,
  postsCopied: 0,
  postsRemoved: 0,
  albumsCopied: 0,
  albumsRemoved: 0,
  photosCopied: 0,
  photosRemoved: 0,
  skipped: 0,
}

try {
  const users = await db.collection('users').get()
  counts.users = users.size
  const visibilityByUid = new Map()

  for (const userDoc of users.docs) {
    const data = userDoc.data() || {}
    const visibility = data.visibility === 'private' ? 'private' : 'public'
    visibilityByUid.set(userDoc.id, visibility)

    const backfill = {}
    if (data.visibility !== 'public' && data.visibility !== 'private') backfill.visibility = 'public'
    if (!['everyone', 'pals', 'nobody'].includes(data.showPals)) backfill.showPals = 'everyone'
    if (typeof data.searchable !== 'boolean') backfill.searchable = true
    if (Object.keys(backfill).length > 0) {
      if (!dryRun) await userDoc.ref.set(backfill, { merge: true })
      counts.backfilled += 1
    }

    if (!Array.isArray(data.pals)) continue
    for (const palUid of data.pals) {
      if (typeof palUid !== 'string' || !palUid || palUid === userDoc.id) continue
      const palRef = userDoc.ref.collection('pals').doc(palUid)
      if (!dryRun) {
        const existing = await palRef.get()
        if (!existing.exists) {
          await palRef.set({ at: Date.now(), migratedAt: FieldValue.serverTimestamp() })
        }
      }
      counts.palsMigrated += 1
    }
    // The pal list now lives only in the subcollection. Removing the array is
    // safe to repeat and lets the profile rule forbid `pals` from now on.
    if (!dryRun) await userDoc.ref.set({ pals: FieldValue.delete() }, { merge: true })
    counts.palsFieldsCleared += 1
  }

  const posts = await db.collection('profile_posts').get()
  for (const postDoc of posts.docs) {
    const data = postDoc.data() || {}
    const ownerUid = data.ownerUid
    if (!ownerUid) {
      counts.skipped += 1
      continue
    }
    const dest = db.collection('users').doc(ownerUid).collection('profile_posts').doc(postDoc.id)
    if (!dryRun) {
      await dest.set(data, { merge: true })
      if (cleanup) await postDoc.ref.delete()
    }
    counts.postsCopied += 1
    if (cleanup) counts.postsRemoved += 1
  }

  const albums = await db.collection('albums').get()
  for (const albumDoc of albums.docs) {
    const data = albumDoc.data() || {}
    const ownerUid = data.ownerUid
    if (!ownerUid) {
      counts.skipped += 1
      continue
    }
    // An album carries the owner's profile visibility so the public album shelf
    // can list every public album in one collection-group query.
    const visibility = visibilityByUid.get(ownerUid) || 'public'
    const destAlbum = db.collection('users').doc(ownerUid).collection('albums').doc(albumDoc.id)
    if (!dryRun) await destAlbum.set({ ...data, visibility }, { merge: true })
    counts.albumsCopied += 1

    const photos = await albumDoc.ref.collection('photos').get()
    for (const photoDoc of photos.docs) {
      const photoData = photoDoc.data() || {}
      const destPhoto = destAlbum.collection('photos').doc(photoDoc.id)
      if (!dryRun) await destPhoto.set(photoData, { merge: true })
      counts.photosCopied += 1
      if (cleanup) {
        if (!dryRun) await photoDoc.ref.delete()
        counts.photosRemoved += 1
      }
    }
    if (cleanup) {
      if (!dryRun) await albumDoc.ref.delete()
      counts.albumsRemoved += 1
    }
  }

  console.log(JSON.stringify({ dryRun, cleanup, ...counts }))
  process.exit(0)
} catch (err) {
  console.error('[migrate-profile] failed:', err.message)
  process.exit(1)
}
