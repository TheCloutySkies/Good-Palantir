/**
 * Secure drops: encrypt a file in the browser with AES-GCM, upload only the
 * ciphertext, and put the key in the link fragment so it never reaches the
 * server. The unguessable drop id is the only server-side capability; the
 * sweeper deletes expired ciphertext and its Firestore row.
 */
import { doc, getDoc, setDoc } from 'firebase/firestore'
import { deleteObject, getBytes, ref, uploadBytes } from 'firebase/storage'
import { getAccountsFirebase } from '../features/accounts/firebaseClient'
import { releaseStoredBytes, reserveUpload, refundUpload } from './storageBudget'
import { appCheckSettled } from './appCheck'

export const DROP_MAX_BYTES = 5 * 1024 * 1024
export const DROP_EXPIRY_CHOICES = Object.freeze([
  { id: '1h', label: '1 hour', ms: 60 * 60 * 1000 },
  { id: '24h', label: '24 hours', ms: 24 * 60 * 60 * 1000 },
  { id: '7d', label: '7 days', ms: 7 * 24 * 60 * 60 * 1000 },
])
const IV_BYTES = 12
const TAG_BYTES = 16
const MAX_CIPHERTEXT_BYTES = DROP_MAX_BYTES + IV_BYTES + TAG_BYTES

function bytesToBase64Url(bytes) {
  let binary = ''
  const array = new Uint8Array(bytes)
  for (let i = 0; i < array.length; i += 1) binary += String.fromCharCode(array[i])
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

function base64UrlToBytes(text) {
  const clean = String(text || '').trim().replace(/-/g, '+').replace(/_/g, '/')
  const padded = clean + '='.repeat((4 - (clean.length % 4)) % 4)
  const binary = atob(padded)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i)
  return out
}

function randomId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

function webOrigin() {
  try {
    const override = String(import.meta.env?.VITE_PUBLIC_WEB_URL || '').trim()
    if (override) return override.replace(/\/+$/, '')
    const native = window.Capacitor?.isNativePlatform?.()
    if (native) return 'https://good-palantir.vercel.app'
    return window.location.origin
  } catch {
    return window.location.origin
  }
}

function dropUrl(dropId, keyBytes) {
  return `${webOrigin()}/dashboard?drop=${encodeURIComponent(dropId)}#k=${bytesToBase64Url(keyBytes)}`
}

function firestore() {
  return getAccountsFirebase()?.db || null
}

function cloudStorage() {
  return getAccountsFirebase()?.storage || null
}

export async function createSecureDrop({ user, file, expiresInMs }) {
  if (!user?.uid) return { ok: false, error: 'Sign in to create a secure drop.' }
  if (!file) return { ok: false, error: 'Pick a file to encrypt.' }
  if (file.size <= 0) return { ok: false, error: 'That file is empty.' }
  if (file.size > DROP_MAX_BYTES) return { ok: false, error: 'Keep secure drops at 5 MB or less.' }
  const expires = Number(expiresInMs)
  const choice = DROP_EXPIRY_CHOICES.find((row) => row.ms === expires) || DROP_EXPIRY_CHOICES[1]
  const db = firestore()
  const cloud = cloudStorage()
  if (!db || !cloud) return { ok: false, error: 'Secure drops need the live account database.' }
  if (!globalThis.crypto?.subtle) return { ok: false, error: 'This browser cannot encrypt a secure drop.' }
  let plain
  try {
    plain = new Uint8Array(await file.arrayBuffer())
  } catch {
    return { ok: false, error: 'That file could not be read.' }
  }
  const keyBytes = crypto.getRandomValues(new Uint8Array(32))
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES))
  let cipher
  try {
    const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'AES-GCM' }, false, ['encrypt'])
    const encrypted = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain))
    cipher = new Uint8Array(IV_BYTES + encrypted.length)
    cipher.set(iv, 0)
    cipher.set(encrypted, IV_BYTES)
  } catch {
    return { ok: false, error: 'That file could not be encrypted.' }
  }
  if (cipher.length > MAX_CIPHERTEXT_BYTES) return { ok: false, error: 'Keep secure drops at 5 MB or less.' }
  await appCheckSettled()
  const dropId = randomId()
  const path = `secure_drops/${dropId}`
  const reserved = await reserveUpload(user, cipher.length)
  if (!reserved.ok) return { ok: false, error: reserved.message || 'Uploads are paused.', budget: reserved.snapshot }
  const name = String(file.name || 'Secure drop.bin').trim().slice(0, 120) || 'Secure drop.bin'
  const mime = String(file.type || 'application/octet-stream').slice(0, 80)
  try {
    await uploadBytes(ref(cloud, path), cipher, {
      contentType: 'application/octet-stream',
      cacheControl: 'public, max-age=31536000, immutable',
      customMetadata: { ownerUid: user.uid, dropId },
    })
  } catch (error) {
    await refundUpload(user, cipher.length)
    return { ok: false, error: error.message || 'Could not upload the secure drop.' }
  }
  const now = Date.now()
  const expiresAtMs = now + choice.ms
  try {
    await setDoc(doc(db, 'secure_drops', dropId), {
      id: dropId,
      ownerUid: user.uid,
      name,
      mime,
      size: cipher.length,
      originalSize: plain.length,
      expiresAtMs,
      expiresAt: new Date(expiresAtMs),
      createdAtMs: now,
    })
  } catch (error) {
    await deleteObject(ref(cloud, path)).catch(() => {})
    await releaseStoredBytes(user, cipher.length)
    return { ok: false, error: error.message || 'Could not record the secure drop.' }
  }
  return {
    ok: true,
    id: dropId,
    url: dropUrl(dropId, keyBytes),
    expiresAtMs,
    size: cipher.length,
    name,
    budget: reserved.snapshot,
  }
}

export async function openSecureDrop({ dropId, keyText }) {
  const id = String(dropId || '').trim()
  const keyRaw = String(keyText || '').trim()
  if (!id || !keyRaw) return { ok: false, error: 'That secure drop link is incomplete.' }
  const db = firestore()
  const cloud = cloudStorage()
  if (!db || !cloud) return { ok: false, error: 'Secure drops need the live account database.' }
  let meta = null
  try {
    const snap = await getDoc(doc(db, 'secure_drops', id))
    meta = snap.exists() ? snap.data() : null
  } catch {
    meta = null
  }
  if (!meta) return { ok: false, error: 'That secure drop does not exist or has expired.' }
  if (Number(meta.expiresAtMs) <= Date.now()) return { ok: false, error: 'That secure drop has expired.' }
  await appCheckSettled()
  let cipher
  try {
    const bytes = await getBytes(ref(cloud, `secure_drops/${id}`))
    cipher = new Uint8Array(bytes)
  } catch {
    return { ok: false, error: 'The encrypted file could not be downloaded.' }
  }
  if (cipher.length <= IV_BYTES) return { ok: false, error: 'That secure drop is damaged.' }
  const iv = cipher.slice(0, IV_BYTES)
  const body = cipher.slice(IV_BYTES)
  try {
    const keyBytes = base64UrlToBytes(keyRaw)
    if (keyBytes.length !== 32) return { ok: false, error: 'That secure drop key is not valid.' }
    const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'AES-GCM' }, false, ['decrypt'])
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, body)
    const blob = new Blob([plain], { type: meta.mime || 'application/octet-stream' })
    return {
      ok: true,
      blob,
      name: meta.name || 'Secure drop.bin',
      mime: meta.mime || 'application/octet-stream',
      size: plain.byteLength,
      expiresAtMs: Number(meta.expiresAtMs),
      meta,
    }
  } catch {
    return { ok: false, error: 'The link key does not match this secure drop.' }
  }
}

export function dropLinkFromLocation() {
  try {
    const query = new URLSearchParams(window.location.search)
    const dropId = query.get('drop') || ''
    const hash = String(window.location.hash || '')
    const match = hash.match(/(?:^#|&)k=([^&]+)/)
    const keyText = match ? decodeURIComponent(match[1]) : ''
    if (!dropId || !keyText) return null
    return { dropId, keyText }
  } catch {
    return null
  }
}

export function clearDropFromLocation() {
  try {
    const url = new URL(window.location.href)
    url.searchParams.delete('drop')
    url.hash = ''
    window.history.replaceState({}, '', `${url.pathname}${url.search}`)
  } catch { /* ignore */ }
}
