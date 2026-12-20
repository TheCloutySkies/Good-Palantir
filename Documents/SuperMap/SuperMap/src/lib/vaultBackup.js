/**
 * Encrypted vault backups in Storage. One small encrypted JSON file per
 * account at vault_backup/{uid}/backup.json, overwritten on each manual
 * backup and readable only by its owner. The passcode-derived key never
 * leaves the device.
 */
import { doc, getDoc, setDoc } from 'firebase/firestore'
import { getBytes, ref, uploadBytes } from 'firebase/storage'
import { getAccountsFirebase } from '../features/accounts/firebaseClient'
import { reserveUpload, refundUpload } from './storageBudget'
import { appCheckSettled } from './appCheck'

const ITERATIONS = 120000
const MAX_BACKUP_BYTES = 256 * 1024

function bytesToBase64(bytes) {
  let binary = ''
  const array = new Uint8Array(bytes)
  for (let i = 0; i < array.length; i += 1) binary += String.fromCharCode(array[i])
  return btoa(binary)
}

function base64ToBytes(text) {
  const binary = atob(String(text || ''))
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i)
  return out
}

function backupPath(uid) {
  return `vault_backup/${uid}/backup.json`
}

async function deriveKey(passcode, uid, salt) {
  const enc = new TextEncoder()
  const base = await crypto.subtle.importKey('raw', enc.encode(String(passcode)), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits({
    name: 'PBKDF2',
    salt: salt || enc.encode(`supermap.vault.backup.v1.${uid}`),
    iterations: ITERATIONS,
    hash: 'SHA-256',
  }, base, 256)
  return crypto.subtle.importKey('raw', bits, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt'])
}

function firestore() {
  return getAccountsFirebase()?.db || null
}

function cloudStorage() {
  return getAccountsFirebase()?.storage || null
}

export async function readVaultBackupAt(uid) {
  const db = firestore()
  if (!db || !uid) return 0
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'private', 'profile'))
    return snap.exists() ? Number(snap.data()?.vaultBackupAtMs || 0) : 0
  } catch {
    return 0
  }
}

export async function backupVault({ user, passcode, items }) {
  if (!user?.uid) return { ok: false, error: 'Sign in to back up the vault.' }
  if (String(passcode || '').length < 4) return { ok: false, error: 'Enter your vault passcode first.' }
  const list = Array.isArray(items) ? items : []
  const db = firestore()
  const cloud = cloudStorage()
  if (!db || !cloud) return { ok: false, error: 'Vault backups need the live account database.' }
  if (!globalThis.crypto?.subtle) return { ok: false, error: 'This browser cannot encrypt the vault.' }
  const enc = new TextEncoder()
  const payload = enc.encode(JSON.stringify({
    version: 1,
    exportedAt: Date.now(),
    items: list,
  }))
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const iv = crypto.getRandomValues(new Uint8Array(12))
  let cipher
  try {
    const key = await deriveKey(passcode, user.uid, salt)
    const encrypted = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, payload))
    cipher = enc.encode(JSON.stringify({
      version: 1,
      alg: 'AES-GCM',
      kdf: 'PBKDF2-SHA256',
      iterations: ITERATIONS,
      salt: bytesToBase64(salt),
      iv: bytesToBase64(iv),
      data: bytesToBase64(encrypted),
    }))
  } catch {
    return { ok: false, error: 'The vault could not be encrypted.' }
  }
  if (cipher.length > MAX_BACKUP_BYTES) {
    return { ok: false, error: 'The vault is too large to back up (256 KB limit).' }
  }
  await appCheckSettled()
  const reserved = await reserveUpload(user, cipher.length)
  if (!reserved.ok) return { ok: false, error: reserved.message || 'Uploads are paused.', budget: reserved.snapshot }
  const path = backupPath(user.uid)
  try {
    await uploadBytes(ref(cloud, path), cipher, {
      contentType: 'application/json',
      cacheControl: 'no-store',
      customMetadata: { uploaderUid: user.uid },
    })
  } catch (error) {
    await refundUpload(user, cipher.length)
    return { ok: false, error: error.message || 'Could not upload the vault backup.' }
  }
  const atMs = Date.now()
  try {
    await setDoc(doc(db, 'users', user.uid, 'private', 'profile'), {
      vaultBackupAtMs: atMs,
      vaultBackupPath: path,
      vaultBackupBytes: cipher.length,
    }, { merge: true })
  } catch { /* the file is safe; the timestamp can be retried */ }
  return { ok: true, atMs, size: cipher.length, budget: reserved.snapshot }
}

export async function restoreVault({ user, passcode }) {
  if (!user?.uid) return { ok: false, error: 'Sign in to restore the vault.' }
  if (String(passcode || '').length < 4) return { ok: false, error: 'Enter your vault passcode first.' }
  const db = firestore()
  const cloud = cloudStorage()
  if (!db || !cloud) return { ok: false, error: 'Vault backups need the live account database.' }
  if (!globalThis.crypto?.subtle) return { ok: false, error: 'This browser cannot decrypt the vault.' }
  await appCheckSettled()
  let envelope
  try {
    const bytes = await getBytes(ref(cloud, backupPath(user.uid)))
    envelope = JSON.parse(new TextDecoder().decode(bytes))
  } catch {
    return { ok: false, error: 'No vault backup was found for this account.' }
  }
  if (!envelope || envelope.version !== 1 || !envelope.data || !envelope.iv || !envelope.salt) {
    return { ok: false, error: 'That vault backup is not readable.' }
  }
  try {
    const key = await deriveKey(passcode, user.uid, base64ToBytes(envelope.salt))
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: base64ToBytes(envelope.iv) },
      key,
      base64ToBytes(envelope.data),
    )
    const parsed = JSON.parse(new TextDecoder().decode(plain))
    if (!parsed || !Array.isArray(parsed.items)) return { ok: false, error: 'That vault backup has no items.' }
    const items = parsed.items.filter((row) => row && typeof row === 'object' && row.id && row.ownerUid)
    return { ok: true, items, exportedAt: Number(parsed.exportedAt) || 0 }
  } catch {
    return { ok: false, error: 'That passcode did not unlock this backup.' }
  }
}
