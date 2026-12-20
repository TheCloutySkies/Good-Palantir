/**
 * The social side of Good Palantir: profiles, bulletins, profile comments,
 * photo albums, status updates and the activity feed.
 *
 * Every query reads from the public collections the profile rules allow, and
 * every write is signed-in only. Photos go to Storage under `profile_media`
 * with the owner stamped into the object metadata so the Storage rule can
 * check ownership without reading Firestore.
 */
import {
  collection,
  collectionGroup,
  deleteDoc,
  doc,
  getDocs,
  increment,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore'
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage'
import { getAccountsFirebase } from '../accounts/firebaseClient'
import { loadUserProfile, deleteProfilePost } from '../accounts/socialData'
import { prepareAlbumImage, prepareAvatarImage } from '../../lib/imageProcessing'
import { refundUpload, reserveUpload } from '../../lib/storageBudget'
import { deleteStoredPath } from '../accounts/mediaCleanup'
import { appCheckSettled } from '../../lib/appCheck'
import { subscribePalIds } from '../accounts/pals'
import { personHandle } from '../accounts/accountIdentity'

const LOCAL_KEY = 'supermap.social.platform.v1'
const listeners = new Set()
const MAX_RAW_IMAGE_BYTES = 30 * 1024 * 1024
const MAX_AVATAR_BYTES = 250 * 1024
const MAX_ALBUM_BYTES = 1200 * 1024
const MAX_CUSTOM_CSS = 4000
/** Album photos are kept for 90 days, like chat attachments. */
export const ALBUM_PHOTO_MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000
const albumPurgeTried = new Set()

export const SOCIAL_THEMES = Object.freeze([
  { id: 'midnight', label: 'Midnight', accent: '#60a5fa', bg: '#0b1020', card: '#131b31', ink: '#e6edf7' },
  { id: 'matrix', label: 'Matrix', accent: '#4ade80', bg: '#06130d', card: '#0d2118', ink: '#d7f5e2' },
  { id: 'sunset', label: 'Sunset', accent: '#fb923c', bg: '#1b0f12', card: '#2a171c', ink: '#ffe9dc' },
  { id: 'ocean', label: 'Ocean', accent: '#22d3ee', bg: '#071824', card: '#0d2838', ink: '#dcf3fa' },
  { id: 'vapor', label: 'Vapor', accent: '#f472b6', bg: '#160c24', card: '#241338', ink: '#f6e6ff' },
  { id: 'forest', label: 'Forest', accent: '#a3e635', bg: '#101509', card: '#1b2410', ink: '#eef7dd' },
  { id: 'classic', label: 'Classic', accent: '#0ea5e9', bg: '#f4f7fb', card: '#ffffff', ink: '#0f172a' },
  { id: 'mono', label: 'Mono', accent: '#e5e7eb', bg: '#0a0a0a', card: '#171717', ink: '#f5f5f5' },
  { id: 'custom', label: 'Custom colors', accent: '#a78bfa', bg: '#0c0b14', card: '#17152a', ink: '#ece9ff' },
])

export const DEFAULT_THEME = 'midnight'

function uid() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID()
  return `id-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

function db() {
  return getAccountsFirebase()?.db || null
}

function storage() {
  return getAccountsFirebase()?.storage || null
}

function emptyLocal() {
  return {
    profiles: {},
    bulletins: [],
    bulletinComments: [],
    albums: [],
    photos: [],
    profileComments: [],
    activity: [],
    statuses: [],
  }
}

function readLocal() {
  try {
    const raw = localStorage.getItem(LOCAL_KEY)
    if (!raw) return emptyLocal()
    const parsed = JSON.parse(raw)
    const base = emptyLocal()
    return {
      profiles: parsed.profiles && typeof parsed.profiles === 'object' ? parsed.profiles : {},
      bulletins: Array.isArray(parsed.bulletins) ? parsed.bulletins : base.bulletins,
      bulletinComments: Array.isArray(parsed.bulletinComments) ? parsed.bulletinComments : base.bulletinComments,
      albums: Array.isArray(parsed.albums) ? parsed.albums : base.albums,
      photos: Array.isArray(parsed.photos) ? parsed.photos : base.photos,
      profileComments: Array.isArray(parsed.profileComments) ? parsed.profileComments : base.profileComments,
      activity: Array.isArray(parsed.activity) ? parsed.activity : base.activity,
      statuses: Array.isArray(parsed.statuses) ? parsed.statuses : base.statuses,
    }
  } catch {
    return emptyLocal()
  }
}

function writeLocal(next) {
  try {
    localStorage.setItem(LOCAL_KEY, JSON.stringify(next))
  } catch { /* the in-memory value still serves this session */ }
  for (const run of listeners) run()
}

function subscribeLocal(select, cb) {
  const run = () => cb(select(readLocal()))
  listeners.add(run)
  queueMicrotask(run)
  return () => listeners.delete(run)
}

function guestRefusal(user) {
  if (!user?.uid) return 'Sign in first.'
  if (user.anonymous === true) return 'Guest accounts can read. Sign in with an email to post.'
  return null
}

function clampText(value, max) {
  return String(value || '').trim().slice(0, max)
}

function byNewest(a, b) {
  return (b.createdAtMs || 0) - (a.createdAtMs || 0)
}

function byOldest(a, b) {
  return (a.createdAtMs || 0) - (b.createdAtMs || 0)
}

/** Sanitize a custom CSS variable block: only `--sp-*` declarations survive. */
export function sanitizeCustomCss(raw) {
  const text = String(raw || '').slice(0, MAX_CUSTOM_CSS)
  const out = []
  for (const part of text.split(';')) {
    const match = part.match(/^\s*(--sp-[a-z0-9-]{1,32})\s*:\s*([#a-zA-Z0-9(),.%\s+-]{1,80})\s*$/)
    if (!match) continue
    const value = match[2].trim()
    if (/[<>{}@]/.test(value)) continue
    out.push(`${match[1]}: ${value}`)
  }
  return out.join('; ')
}

/** Read the sanitized custom variables into a React style object. */
export function customThemeStyle(raw) {
  const style = {}
  for (const part of sanitizeCustomCss(raw).split(';')) {
    const index = part.indexOf(':')
    if (index < 0) continue
    const key = part.slice(0, index).trim()
    const value = part.slice(index + 1).trim()
    if (!key || !value) continue
    style[key] = value
  }
  return style
}

export function socialTheme(profile) {
  const id = SOCIAL_THEMES.some((theme) => theme.id === profile?.profileTheme) ? profile.profileTheme : DEFAULT_THEME
  return SOCIAL_THEMES.find((theme) => theme.id === id) || SOCIAL_THEMES[0]
}

export function plainProfile(row, uidValue) {
  const source = row || {}
  const theme = socialTheme(source)
  return {
    uid: source.uid || uidValue || '',
    displayName: String(source.displayName || '').trim() || 'Member',
    handle: source.handle || personHandle(source),
    accountNumber: source.accountNumber || '',
    emoji: source.emoji || '◈',
    presence: source.presence || 'offline',
    photoURL: String(source.photoURL || ''),
    photoPath: String(source.photoPath || ''),
    photoBytes: Number(source.photoBytes || 0),
    mood: clampText(source.mood, 120),
    headline: clampText(source.headline || source.bulletinTagline, 120),
    bulletinTagline: clampText(source.bulletinTagline, 120),
    aboutMe: clampText(source.aboutMe, 2000),
    interests: clampText(source.interests, 1000),
    music: clampText(source.music, 500),
    bio: clampText(source.bio, 400),
    profileTheme: theme.id,
    profileViews: Number(source.profileViews || 0),
    lastActiveMs: Number(source.lastActiveMs || 0),
    topFriends: Array.isArray(source.topFriends) ? source.topFriends.filter((id) => typeof id === 'string').slice(0, 12) : [],
    customCss: clampText(source.customCss, MAX_CUSTOM_CSS),
    pals: Array.isArray(source.pals) ? source.pals : [],
    visibility: source.visibility === 'private' ? 'private' : 'public',
    showPals: ['everyone', 'pals', 'nobody'].includes(source.showPals) ? source.showPals : 'everyone',
    anonymous: source.anonymous === true,
  }
}

export function subscribeProfile(uidValue, cb) {
  if (!uidValue) return () => {}
  const store = db()
  if (!store) {
    const local = readLocal().profiles[uidValue] || {}
    cb(plainProfile(local, uidValue))
    const run = () => cb(plainProfile(readLocal().profiles[uidValue] || {}, uidValue))
    listeners.add(run)
    return () => listeners.delete(run)
  }
  // The pal list lives in a subcollection now, so a profile is two listeners:
  // the profile document itself and the pals under it. The rule on the pal
  // list answers empty when the list is hidden, which is also what a viewer
  // outside the list should see.
  let latest = {}
  const emit = () => cb(plainProfile(latest, uidValue))
  const stopPosts = onSnapshot(doc(store, 'users', uidValue), (snap) => {
    latest = snap.exists() ? { uid: snap.id, ...snap.data() } : {}
    emit()
  }, () => {
    latest = {}
    emit()
  })
  const stopPals = subscribePalIds(uidValue, (ids) => {
    latest = { ...latest, pals: ids }
    emit()
  })
  return () => {
    stopPosts()
    stopPals()
  }
}

export async function updateSocialProfile(user, patch) {
  const refusal = guestRefusal(user)
  if (refusal) return { ok: false, error: refusal }
  const current = (await loadUserProfile(user.uid)) || user
  const removingPhoto = patch.photoURL != null && !String(patch.photoURL).trim()
  const oldPhotoPath = String(current.photoPath || '')
  const oldPhotoBytes = Number(current.photoBytes || 0)
  const next = {
    displayName: patch.displayName != null ? clampText(patch.displayName, 60) : clampText(current.displayName, 60),
    emoji: patch.emoji != null ? clampText(patch.emoji, 8) || '◈' : (current.emoji || '◈'),
    mood: patch.mood != null ? clampText(patch.mood, 120) : clampText(current.mood, 120),
    headline: patch.headline != null ? clampText(patch.headline, 120) : clampText(current.headline || current.bulletinTagline, 120),
    bulletinTagline: patch.headline != null ? clampText(patch.headline, 120) : clampText(current.bulletinTagline, 120),
    aboutMe: patch.aboutMe != null ? clampText(patch.aboutMe, 2000) : clampText(current.aboutMe, 2000),
    interests: patch.interests != null ? clampText(patch.interests, 1000) : clampText(current.interests, 1000),
    music: patch.music != null ? clampText(patch.music, 500) : clampText(current.music, 500),
    photoURL: patch.photoURL != null ? clampText(patch.photoURL, 1000) : String(current.photoURL || ''),
    ...(removingPhoto ? { photoPath: null, photoBytes: null } : {}),
    profileTheme: patch.profileTheme != null && SOCIAL_THEMES.some((theme) => theme.id === patch.profileTheme)
      ? patch.profileTheme
      : (socialTheme(current).id),
    customCss: patch.customCss != null ? sanitizeCustomCss(patch.customCss) : clampText(current.customCss, MAX_CUSTOM_CSS),
    topFriends: patch.topFriends != null
      ? [...new Set((Array.isArray(patch.topFriends) ? patch.topFriends : []).map(String).filter(Boolean))].slice(0, 12)
      : (Array.isArray(current.topFriends) ? current.topFriends.slice(0, 12) : []),
    lastActiveMs: Date.now(),
  }
  if (!next.displayName) return { ok: false, error: 'Pick a display name.' }
  const store = db()
  if (!store) {
    const local = readLocal()
    local.profiles[user.uid] = { ...(local.profiles[user.uid] || {}), ...next, uid: user.uid }
    writeLocal(local)
    return { ok: true, profile: next }
  }
  try {
    await setDoc(doc(store, 'users', user.uid), next, { merge: true })
  } catch (error) {
    return { ok: false, error: error.message || 'Could not save the profile.' }
  }
  if (removingPhoto && oldPhotoPath) {
    await deleteStoredPath(oldPhotoPath, oldPhotoBytes, {
      uid: user.uid,
      email: user.email || getAccountsFirebase()?.auth?.currentUser?.email || '',
    }).catch(() => {})
  }
  return { ok: true, profile: next }
}

export async function touchProfilePresence(user) {
  if (!user?.uid || user.anonymous) return
  const store = db()
  if (!store) return
  await updateDoc(doc(store, 'users', user.uid), { lastActiveMs: Date.now() }).catch(() => {})
}

export async function recordProfileView(profileUid, viewerUid) {
  if (!profileUid || !viewerUid || profileUid === viewerUid) return
  const store = db()
  if (!store) {
    const local = readLocal()
    const row = local.profiles[profileUid] || {}
    local.profiles[profileUid] = { ...row, profileViews: Number(row.profileViews || 0) + 1 }
    writeLocal(local)
    return
  }
  await updateDoc(doc(store, 'users', profileUid), { profileViews: increment(1) }).catch(() => {})
}

function imageError(file) {
  if (!file) return 'Pick a photo first.'
  if (!/^image\//i.test(String(file.type || ''))) return 'Photos only.'
  if (file.size > MAX_RAW_IMAGE_BYTES) return 'Pick a photo under 30 MB; it will be compressed before upload.'
  return ''
}

export async function uploadSocialMedia({ uid: ownerUid, folder, file, user = null }) {
  const error = imageError(file)
  if (error) return { ok: false, error }
  const cloud = storage()
  if (!cloud) return { ok: false, error: 'Photos need the live account database.' }
  const safeFolder = String(folder || 'photos').replace(/[^a-z0-9_-]/gi, '').slice(0, 24) || 'photos'
  const isAvatar = safeFolder === 'avatar'
  let prepared
  try {
    prepared = isAvatar ? await prepareAvatarImage(file) : await prepareAlbumImage(file)
  } catch (processError) {
    return { ok: false, error: processError.message || 'That photo could not be prepared.' }
  }
  if (prepared.size > (isAvatar ? MAX_AVATAR_BYTES : MAX_ALBUM_BYTES)) {
    return { ok: false, error: `That photo is still over ${Math.round((isAvatar ? MAX_AVATAR_BYTES : MAX_ALBUM_BYTES) / 1024)} KB after compression.` }
  }
  const firebase = getAccountsFirebase()
  const ownerUser = user || {
    uid: ownerUid,
    email: firebase?.auth?.currentUser?.email || '',
  }
  await appCheckSettled()
  const reserved = await reserveUpload(ownerUser, prepared.size)
  if (!reserved.ok) return { ok: false, error: reserved.message || 'Uploads are paused.', budget: reserved.snapshot }
  const path = `profile_media/${ownerUid}/${safeFolder}/${uid()}`
  const objectRef = ref(cloud, path)
  try {
    await uploadBytes(objectRef, prepared, {
      contentType: 'image/jpeg',
      cacheControl: 'public, max-age=31536000, immutable',
      customMetadata: { uploaderUid: ownerUid },
    })
  } catch (uploadError) {
    await refundUpload(ownerUser, prepared.size)
    return { ok: false, error: uploadError.message || 'Could not upload that photo.' }
  }
  const url = await getDownloadURL(objectRef).catch(() => '')
  return { ok: true, path, url, size: prepared.size, budget: reserved.snapshot, ownerOverride: reserved.ownerOverride }
}

export async function setProfilePhoto(user, file) {
  const refusal = guestRefusal(user)
  if (refusal) return { ok: false, error: refusal }
  const store = db()
  const current = (await loadUserProfile(user.uid)) || user
  const oldPath = String(current.photoPath || '')
  const oldBytes = Number(current.photoBytes || 0)
  const uploaded = await uploadSocialMedia({ uid: user.uid, folder: 'avatar', file, user })
  if (!uploaded.ok) return uploaded
  if (store) {
    try {
      await updateDoc(doc(store, 'users', user.uid), {
        photoURL: uploaded.url.slice(0, 1000),
        photoPath: uploaded.path,
        photoBytes: uploaded.size,
      })
    } catch (error) {
      await deleteStoredPath(uploaded.path, uploaded.size, user).catch(() => {})
      return { ok: false, error: error.message || 'Could not save the profile photo.' }
    }
  } else {
    const local = readLocal()
    local.profiles[user.uid] = {
      ...(local.profiles[user.uid] || {}),
      photoURL: uploaded.url,
      photoPath: uploaded.path,
      photoBytes: uploaded.size,
    }
    writeLocal(local)
  }
  if (oldPath && oldPath !== uploaded.path) {
    await deleteStoredPath(oldPath, oldBytes, user).catch(() => {})
  }
  return { ok: true, photoURL: uploaded.url, photoPath: uploaded.path, photoBytes: uploaded.size }
}

// MARK: - Activity

export function subscribeActivity(cb) {
  const store = db()
  if (!store) return subscribeLocal((local) => [...local.activity].sort(byNewest).slice(0, 50), cb)
  const q = query(collection(store, 'activity'), orderBy('createdAtMs', 'desc'), limit(50))
  return onSnapshot(q, (snap) => {
    cb(snap.docs.map((row) => ({ id: row.id, ...row.data() })))
  }, () => cb([]))
}

export async function logActivity({ actor, type, text, targetId = '', targetType = '' }) {
  if (!actor?.uid || actor.anonymous) return
  const row = {
    id: uid(),
    actorUid: actor.uid,
    actorName: actor.displayName || 'Member',
    actorEmoji: actor.emoji || '◈',
    actorPhotoURL: actor.photoURL || '',
    type: ['bulletin', 'comment', 'photo', 'status', 'pal', 'group', 'profile'].includes(type) ? type : 'profile',
    text: clampText(text, 300),
    targetId: String(targetId || ''),
    targetType: String(targetType || ''),
    createdAtMs: Date.now(),
  }
  const store = db()
  if (!store) {
    const local = readLocal()
    local.activity = [row, ...local.activity].slice(0, 200)
    writeLocal(local)
    return
  }
  await setDoc(doc(store, 'activity', row.id), row).catch(() => {})
}

// MARK: - Bulletins

export function subscribeBulletins(cb) {
  const store = db()
  if (!store) return subscribeLocal((local) => [...local.bulletins].sort(byNewest).slice(0, 60), cb)
  const q = query(collection(store, 'bulletins'), orderBy('createdAtMs', 'desc'), limit(60))
  return onSnapshot(q, (snap) => {
    cb(snap.docs.map((row) => ({ id: row.id, ...row.data() })))
  }, () => cb([]))
}

export async function createBulletin({ author, title, body, mood = '' }) {
  const refusal = guestRefusal(author)
  if (refusal) return { ok: false, error: refusal }
  const text = clampText(body, 4000)
  if (!text) return { ok: false, error: 'Write something first.' }
  const row = {
    id: uid(),
    authorUid: author.uid,
    authorName: author.displayName || 'Member',
    authorEmoji: author.emoji || '◈',
    authorHandle: personHandle(author),
    authorPhotoURL: author.photoURL || '',
    title: clampText(title, 180),
    body: text,
    mood: clampText(mood, 120),
    createdAtMs: Date.now(),
  }
  const store = db()
  if (!store) {
    const local = readLocal()
    local.bulletins = [row, ...local.bulletins]
    writeLocal(local)
    logActivity({ actor: author, type: 'bulletin', text: `posted a bulletin: ${row.title || text.slice(0, 60)}`, targetId: row.id, targetType: 'bulletin' })
    return { ok: true, id: row.id }
  }
  try {
    await setDoc(doc(store, 'bulletins', row.id), { ...row, createdAt: serverTimestamp() })
  } catch (error) {
    return { ok: false, error: error.message || 'Could not post the bulletin.' }
  }
  logActivity({ actor: author, type: 'bulletin', text: `posted a bulletin: ${row.title || text.slice(0, 60)}`, targetId: row.id, targetType: 'bulletin' })
  return { ok: true, id: row.id }
}

export async function deleteBulletin(bulletin) {
  if (!bulletin?.id) return { ok: false }
  const store = db()
  if (!store) {
    const local = readLocal()
    local.bulletins = local.bulletins.filter((row) => row.id !== bulletin.id)
    local.bulletinComments = local.bulletinComments.filter((row) => row.bulletinId !== bulletin.id)
    writeLocal(local)
    return { ok: true }
  }
  await deleteDoc(doc(store, 'bulletins', bulletin.id)).catch(() => {})
  return { ok: true }
}

export function subscribeBulletinComments(bulletinId, cb) {
  if (!bulletinId) return () => {}
  const store = db()
  if (!store) {
    return subscribeLocal((local) => local.bulletinComments.filter((row) => row.bulletinId === bulletinId).sort(byOldest), cb)
  }
  const q = query(collection(store, 'bulletins', bulletinId, 'comments'), orderBy('createdAtMs', 'asc'), limit(100))
  return onSnapshot(q, (snap) => {
    cb(snap.docs.map((row) => ({ id: row.id, ...row.data() })))
  }, () => cb([]))
}

export async function addBulletinComment({ bulletinId, author, body }) {
  const refusal = guestRefusal(author)
  if (refusal) return { ok: false, error: refusal }
  const text = clampText(body, 2000)
  if (!text) return { ok: false, error: 'Write a comment first.' }
  const row = {
    id: uid(),
    bulletinId,
    authorUid: author.uid,
    authorName: author.displayName || 'Member',
    authorEmoji: author.emoji || '◈',
    authorHandle: personHandle(author),
    body: text,
    createdAtMs: Date.now(),
  }
  const store = db()
  if (!store) {
    const local = readLocal()
    local.bulletinComments = [...local.bulletinComments, row]
    writeLocal(local)
    logActivity({ actor: author, type: 'comment', text: 'commented on a bulletin', targetId: bulletinId, targetType: 'bulletin' })
    return { ok: true, id: row.id }
  }
  try {
    await setDoc(doc(store, 'bulletins', bulletinId, 'comments', row.id), { ...row, createdAt: serverTimestamp() })
  } catch (error) {
    return { ok: false, error: error.message || 'Could not post the comment.' }
  }
  logActivity({ actor: author, type: 'comment', text: 'commented on a bulletin', targetId: bulletinId, targetType: 'bulletin' })
  return { ok: true, id: row.id }
}

export async function deleteBulletinComment(bulletinId, comment) {
  if (!bulletinId || !comment?.id) return { ok: false }
  const store = db()
  if (!store) {
    const local = readLocal()
    local.bulletinComments = local.bulletinComments.filter((row) => row.id !== comment.id)
    writeLocal(local)
    return { ok: true }
  }
  await deleteDoc(doc(store, 'bulletins', bulletinId, 'comments', comment.id)).catch(() => {})
  return { ok: true }
}

// MARK: - Profile comments

export function subscribeProfileComments(profileUid, cb) {
  if (!profileUid) return () => {}
  const store = db()
  if (!store) {
    return subscribeLocal((local) => local.profileComments.filter((row) => row.profileUid === profileUid).sort(byOldest), cb)
  }
  const q = query(collection(store, 'users', profileUid, 'comments'), orderBy('createdAtMs', 'asc'), limit(100))
  return onSnapshot(q, (snap) => {
    cb(snap.docs.map((row) => ({ id: row.id, ...row.data() })))
  }, () => cb([]))
}

export async function addProfileComment({ profileUid, author, body }) {
  const refusal = guestRefusal(author)
  if (refusal) return { ok: false, error: refusal }
  const text = clampText(body, 1000)
  if (!text) return { ok: false, error: 'Write a comment first.' }
  const row = {
    id: uid(),
    profileUid,
    authorUid: author.uid,
    authorName: author.displayName || 'Member',
    authorEmoji: author.emoji || '◈',
    authorHandle: personHandle(author),
    body: text,
    createdAtMs: Date.now(),
  }
  const store = db()
  if (!store) {
    const local = readLocal()
    local.profileComments = [...local.profileComments, row]
    writeLocal(local)
    logActivity({ actor: author, type: 'comment', text: 'left a comment on a profile', targetId: profileUid, targetType: 'profile' })
    return { ok: true, id: row.id }
  }
  try {
    await setDoc(doc(store, 'users', profileUid, 'comments', row.id), { ...row, createdAt: serverTimestamp() })
  } catch (error) {
    return { ok: false, error: error.message || 'Could not post the comment.' }
  }
  logActivity({ actor: author, type: 'comment', text: 'left a comment on a profile', targetId: profileUid, targetType: 'profile' })
  return { ok: true, id: row.id }
}

export async function deleteProfileComment(profileUid, comment) {
  if (!profileUid || !comment?.id) return { ok: false }
  const store = db()
  if (!store) {
    const local = readLocal()
    local.profileComments = local.profileComments.filter((row) => row.id !== comment.id)
    writeLocal(local)
    return { ok: true }
  }
  await deleteDoc(doc(store, 'users', profileUid, 'comments', comment.id)).catch(() => {})
  return { ok: true }
}

// MARK: - Albums

export function subscribeAlbums(ownerUid, cb) {
  const store = db()
  if (!store) {
    return subscribeLocal((local) => local.albums
      .filter((row) => !ownerUid || row.ownerUid === ownerUid)
      .sort(byNewest), cb)
  }
  if (!ownerUid) return subscribePublicAlbums(cb)
  const q = query(collection(store, 'users', ownerUid, 'albums'), orderBy('createdAtMs', 'desc'), limit(40))
  return onSnapshot(q, (snap) => {
    cb(snap.docs.map((row) => ({ id: row.id, ...row.data() })))
  }, () => cb([]))
}

/** Every public album across accounts, for the Social tab's album shelf. */
export function subscribePublicAlbums(cb) {
  const store = db()
  if (!store) return subscribeLocal((local) => local.albums
    .filter((row) => row.visibility !== 'private')
    .sort(byNewest), cb)
  const q = query(
    collectionGroup(store, 'albums'),
    where('visibility', '==', 'public'),
    orderBy('createdAtMs', 'desc'),
    limit(60),
  )
  return onSnapshot(q, (snap) => {
    cb(snap.docs.map((row) => ({ id: row.id, ...row.data() })))
  }, () => cb([]))
}

export async function createAlbum({ author, title, description = '', visibility = 'public' }) {
  const refusal = guestRefusal(author)
  if (refusal) return { ok: false, error: refusal }
  const name = clampText(title, 100)
  if (!name) return { ok: false, error: 'Name the album.' }
  const row = {
    id: uid(),
    ownerUid: author.uid,
    ownerName: author.displayName || 'Member',
    title: name,
    description: clampText(description, 400),
    // Copied from the profile at creation so the collection-group rule can
    // let the album shelf read public albums without reading the owner.
    visibility: visibility === 'private' ? 'private' : 'public',
    createdAtMs: Date.now(),
  }
  const store = db()
  if (!store) {
    const local = readLocal()
    local.albums = [row, ...local.albums]
    writeLocal(local)
    logActivity({ actor: author, type: 'photo', text: `created a photo album: ${name}`, targetId: row.id, targetType: 'album' })
    return { ok: true, id: row.id }
  }
  try {
    await setDoc(doc(store, 'users', author.uid, 'albums', row.id), { ...row, createdAt: serverTimestamp() })
  } catch (error) {
    return { ok: false, error: error.message || 'Could not create the album.' }
  }
  logActivity({ actor: author, type: 'photo', text: `created a photo album: ${name}`, targetId: row.id, targetType: 'album' })
  return { ok: true, id: row.id }
}

export async function deleteAlbum(album) {
  if (!album?.id || !album?.ownerUid) return { ok: false }
  const store = db()
  if (!store) {
    const local = readLocal()
    local.albums = local.albums.filter((row) => row.id !== album.id)
    local.photos = local.photos.filter((row) => row.albumId !== album.id)
    writeLocal(local)
    return { ok: true }
  }
  try {
    const snaps = await getDocs(collection(store, 'users', album.ownerUid, 'albums', album.id, 'photos'))
    for (const row of snaps.docs) {
      const data = row.data() || {}
      if (data.path) await deleteStoredPath(data.path, data.size || 0).catch(() => {})
      await deleteDoc(row.ref).catch(() => {})
    }
    await deleteDoc(doc(store, 'users', album.ownerUid, 'albums', album.id)).catch(() => {})
  } catch { /* the album delete still stands */ }
  return { ok: true }
}

function albumPhotoIsLive(row, now = Date.now()) {
  return !row?.createdAtMs || Number(row.createdAtMs) > now - ALBUM_PHOTO_MAX_AGE_MS
}

function purgeExpiredAlbumPhotos(ownerUid, albumId, rows, cb) {
  const now = Date.now()
  const expired = []
  for (const row of rows) {
    if (albumPhotoIsLive(row, now) || !row?.id) continue
    const key = `${ownerUid}:${albumId}:${row.id}`
    if (albumPurgeTried.has(key)) continue
    albumPurgeTried.add(key)
    expired.push(row)
  }
  if (expired.length) {
    Promise.all(expired.map(async (row) => {
      if (row.path) await deleteStoredPath(row.path, row.size || 0).catch(() => {})
      const store = db()
      if (store && ownerUid) {
        await deleteDoc(doc(store, 'users', ownerUid, 'albums', albumId, 'photos', row.id)).catch(() => {})
      }
    })).catch(() => {})
  }
  cb(rows.filter((row) => albumPhotoIsLive(row, now)))
}

export function subscribeAlbumPhotos(ownerUid, albumId, cb) {
  if (!albumId) return () => {}
  const store = db()
  if (!store) {
    return subscribeLocal((local) => local.photos
      .filter((row) => row.albumId === albumId && albumPhotoIsLive(row))
      .sort(byOldest), cb)
  }
  if (!ownerUid) {
    cb([])
    return () => {}
  }
  const q = query(collection(store, 'users', ownerUid, 'albums', albumId, 'photos'), orderBy('createdAtMs', 'asc'), limit(100))
  return onSnapshot(q, (snap) => {
    const rows = snap.docs.map((row) => ({ id: row.id, ...row.data() }))
    purgeExpiredAlbumPhotos(ownerUid, albumId, rows, cb)
  }, () => cb([]))
}

export async function addAlbumPhoto({ album, author, file, caption = '' }) {
  const refusal = guestRefusal(author)
  if (refusal) return { ok: false, error: refusal }
  if (!album?.id) return { ok: false, error: 'Open an album first.' }
  const uploaded = await uploadSocialMedia({ uid: author.uid, folder: `albums-${album.id}`, file, user: author })
  if (!uploaded.ok) return uploaded
  const now = Date.now()
  const row = {
    id: uid(),
    albumId: album.id,
    ownerUid: author.uid,
    ownerName: author.displayName || 'Member',
    url: uploaded.url,
    path: uploaded.path,
    size: uploaded.size,
    caption: clampText(caption, 240),
    createdAtMs: now,
    expiresAtMs: now + ALBUM_PHOTO_MAX_AGE_MS,
  }
  const store = db()
  if (!store) {
    const local = readLocal()
    local.photos = [...local.photos, row]
    writeLocal(local)
    logActivity({ actor: author, type: 'photo', text: `added a photo to ${album.title || 'an album'}`, targetId: album.id, targetType: 'album' })
    return { ok: true, id: row.id }
  }
  try {
    await setDoc(doc(store, 'users', author.uid, 'albums', album.id, 'photos', row.id), { ...row, createdAt: serverTimestamp() })
  } catch (error) {
    return { ok: false, error: error.message || 'Could not save the photo.' }
  }
  logActivity({ actor: author, type: 'photo', text: `added a photo to ${album.title || 'an album'}`, targetId: album.id, targetType: 'album' })
  return { ok: true, id: row.id }
}

export async function deleteAlbumPhoto(photo) {
  if (!photo?.albumId || !photo?.id || !photo?.ownerUid) return { ok: false }
  const store = db()
  if (!store) {
    const local = readLocal()
    local.photos = local.photos.filter((row) => row.id !== photo.id)
    writeLocal(local)
    return { ok: true }
  }
  if (photo.path) await deleteStoredPath(photo.path, photo.size || 0).catch(() => {})
  await deleteDoc(doc(store, 'users', photo.ownerUid, 'albums', photo.albumId, 'photos', photo.id)).catch(() => {})
  return { ok: true }
}

/** Keep every album's copied visibility equal to the profile's own setting. */
export async function syncAlbumVisibility(ownerUid, visibility) {
  const store = db()
  if (!store || !ownerUid) return
  const next = visibility === 'private' ? 'private' : 'public'
  try {
    const snaps = await getDocs(collection(store, 'users', ownerUid, 'albums'))
    await Promise.all(snaps.docs.map((row) => updateDoc(row.ref, { visibility: next }).catch(() => {})))
  } catch { /* albums keep their old visibility until the next change */ }
}

// MARK: - Status updates

export function subscribeStatuses(ownerUid, cb) {
  if (!ownerUid) return () => {}
  const store = db()
  if (!store) {
    return subscribeLocal((local) => local.statuses.filter((row) => row.ownerUid === ownerUid).sort(byNewest), cb)
  }
  const q = query(collection(store, 'users', ownerUid, 'profile_posts'), orderBy('createdAtMs', 'desc'), limit(50))
  return onSnapshot(q, (snap) => {
    cb(snap.docs
      .map((row) => ({ id: row.id, ...row.data() }))
      .filter((row) => row.type === 'status' && !row.parentId))
  }, () => cb([]))
}

export async function createStatus({ author, body }) {
  const refusal = guestRefusal(author)
  if (refusal) return { ok: false, error: refusal }
  const text = clampText(body, 1000)
  if (!text) return { ok: false, error: 'Write a status first.' }
  const row = {
    id: uid(),
    ownerUid: author.uid,
    authorUid: author.uid,
    authorName: author.displayName || 'Member',
    authorEmoji: author.emoji || '◈',
    type: 'status',
    title: text.slice(0, 180),
    summary: text.length > 180 ? text.slice(0, 1000) : '',
    sourceUrl: null,
    parentId: null,
    createdAtMs: Date.now(),
  }
  // A private profile's status is for the owner and pals only, so its text
  // stays out of the public activity feed. The type alone says a status went up.
  const activityText = author.visibility === 'private' ? 'posted a status' : `posted a status: ${text.slice(0, 80)}`
  const store = db()
  if (!store) {
    const local = readLocal()
    local.statuses = [row, ...local.statuses]
    writeLocal(local)
    logActivity({ actor: author, type: 'status', text: activityText, targetId: row.id, targetType: 'status' })
    return { ok: true, id: row.id }
  }
  try {
    await setDoc(doc(store, 'users', author.uid, 'profile_posts', row.id), { ...row, createdAt: serverTimestamp() })
  } catch (error) {
    return { ok: false, error: error.message || 'Could not post the status.' }
  }
  logActivity({ actor: author, type: 'status', text: activityText, targetId: row.id, targetType: 'status' })
  return { ok: true, id: row.id }
}

export async function deleteStatus(post) {
  const result = await deleteProfilePost(post)
  return result
}

// MARK: - Discovery

export function profileActivityText(profile) {
  if (!profile?.lastActiveMs) return 'Offline'
  const diff = Date.now() - profile.lastActiveMs
  if (diff < 5 * 60 * 1000) return 'Active now'
  if (diff < 60 * 60 * 1000) return `Active ${Math.max(1, Math.round(diff / 60000))}m ago`
  if (diff < 24 * 60 * 60 * 1000) return `Active ${Math.round(diff / 3600000)}h ago`
  return `Active ${new Date(profile.lastActiveMs).toLocaleDateString()}`
}

export function activityWhen(ms) {
  if (!ms) return '—'
  const date = new Date(ms)
  return date.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
}

export async function loadProfilesByIds(ids) {
  const unique = [...new Set((ids || []).map(String).filter(Boolean))].slice(0, 24)
  const store = db()
  const rows = await Promise.all(unique.map(async (id) => {
    if (!store) {
      const local = readLocal().profiles[id] || {}
      return plainProfile(local, id)
    }
    const fallback = await loadUserProfile(id).catch(() => null)
    return plainProfile(fallback || {}, id)
  }))
  return rows
}

export async function findProfile(uidValue) {
  return loadProfilesByIds([uidValue]).then((rows) => rows[0] || null)
}
