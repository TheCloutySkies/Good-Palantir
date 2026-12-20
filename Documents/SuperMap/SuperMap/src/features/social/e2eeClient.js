/**
 * The account side of E2EE: identity keys on this device, the public key on the
 * profile, the passcode-encrypted private key backup in the owner-only private
 * profile, and encrypting a chat message for every member.
 */
import { doc, getDoc, setDoc } from 'firebase/firestore'
import { getAccountsFirebase } from '../accounts/firebaseClient'
import {
  decryptKeyBackup,
  decryptMessage,
  encryptKeyBackup,
  encryptMessage,
  generateIdentityKeyPair,
  keyIdFor,
} from '../../lib/e2ee'

const KEY_PREFIX = 'supermap.e2ee.identity.'

function firestore() {
  return getAccountsFirebase()?.db || null
}

function storageKey(uid) {
  return `${KEY_PREFIX}${uid}`
}

export function loadLocalIdentity(uid) {
  if (!uid || typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(storageKey(uid))
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (!parsed?.privateKeyJwk || !parsed?.publicKeyJwk) return null
    return parsed
  } catch {
    return null
  }
}

export function saveLocalIdentity(uid, identity) {
  if (!uid || typeof window === 'undefined') return
  try {
    window.localStorage.setItem(storageKey(uid), JSON.stringify(identity))
  } catch { /* private mode: the identity lives for this session */ }
}

/** Publish only the public half on the account's profile. */
export async function publishPublicKey(user, identity) {
  const db = firestore()
  if (!db || !user?.uid || !identity?.publicKeyJwk) return { ok: false }
  const keyId = identity.keyId || await keyIdFor(identity.publicKeyJwk)
  try {
    await setDoc(doc(db, 'users', user.uid), {
      e2eePublicKey: {
        kty: 'EC',
        crv: 'P-256',
        x: identity.publicKeyJwk.x,
        y: identity.publicKeyJwk.y,
      },
      e2eeKeyId: keyId,
    }, { merge: true })
    return { ok: true, keyId }
  } catch (error) {
    return { ok: false, error: error.message || 'Could not publish the encryption key.' }
  }
}

/**
 * The identity for this account: the one on this device, or a new one published
 * to the profile. A new phone restores the old key with `restoreIdentity`
 * before this runs, so its older messages stay readable.
 */
export async function ensureIdentity(user, { publish = true } = {}) {
  if (!user?.uid) return null
  const local = loadLocalIdentity(user.uid)
  if (local) {
    if (publish) await publishPublicKey(user, local).catch(() => {})
    return local
  }
  const generated = await generateIdentityKeyPair()
  const identity = {
    publicKeyJwk: generated.publicKeyJwk,
    privateKeyJwk: generated.privateKeyJwk,
    keyId: generated.keyId,
  }
  saveLocalIdentity(user.uid, identity)
  if (publish) await publishPublicKey(user, identity).catch(() => {})
  return identity
}

/** Encrypt the private key with the vault passcode and keep it owner-only. */
export async function backupIdentity(user, passcode) {
  if (!user?.uid) return { ok: false, error: 'Sign in first.' }
  if (!String(passcode || '').trim()) return { ok: false, error: 'Enter the vault passcode first.' }
  const identity = await ensureIdentity(user)
  if (!identity) return { ok: false, error: 'No encryption key on this device.' }
  const backup = await encryptKeyBackup(identity.privateKeyJwk, passcode, user.uid)
  const db = firestore()
  if (!db) return { ok: true, backup }
  try {
    await setDoc(doc(db, 'users', user.uid, 'private', 'profile'), {
      e2eeKeyBackup: backup,
      e2eeKeyBackupAtMs: Date.now(),
    }, { merge: true })
    return { ok: true }
  } catch (error) {
    return { ok: false, error: error.message || 'Could not save the key backup.' }
  }
}

/** Restore the private key on a new phone with the vault passcode. */
export async function restoreIdentity(user, passcode) {
  if (!user?.uid) return { ok: false, error: 'Sign in first.' }
  const db = firestore()
  if (!db) return { ok: false, error: 'The key backup needs the live account database.' }
  try {
    const snap = await getDoc(doc(db, 'users', user.uid, 'private', 'profile'))
    const backup = snap.exists() ? snap.data()?.e2eeKeyBackup : null
    if (!backup) return { ok: false, error: 'No encryption key backup is saved for this account.' }
    const privateKeyJwk = await decryptKeyBackup(backup, passcode, user.uid)
    const publicKeyJwk = { kty: 'EC', crv: 'P-256', x: privateKeyJwk.x, y: privateKeyJwk.y }
    const identity = { publicKeyJwk, privateKeyJwk, keyId: await keyIdFor(publicKeyJwk) }
    saveLocalIdentity(user.uid, identity)
    await publishPublicKey(user, identity).catch(() => {})
    return { ok: true }
  } catch (error) {
    return { ok: false, error: error?.message || 'That passcode did not open the key backup.' }
  }
}

/** Public key of one member, read from their profile document. */
export async function memberPublicKey(uid) {
  const db = firestore()
  if (!db || !uid) return null
  try {
    const snap = await getDoc(doc(db, 'users', uid))
    const key = snap.exists() ? snap.data()?.e2eePublicKey : null
    if (!key?.x || !key?.y) return null
    return { uid, publicKeyJwk: { kty: 'EC', crv: 'P-256', x: key.x, y: key.y } }
  } catch {
    return null
  }
}

/**
 * Encrypt a message for a DM or private group. Every member (and the sender)
 * must have a public key; when one does not, the caller sends plaintext, so no
 * one is handed a message they cannot read.
 */
export async function encryptForMembers({ text, media = null, members, sender }) {
  if (!sender?.uid || !firestore()) return null
  const list = [...new Set((members || []).filter(Boolean))]
  if (!list.length) return null
  const identity = await ensureIdentity(sender).catch(() => null)
  if (!identity) return null
  const keys = await Promise.all(list.map((uid) => memberPublicKey(uid)))
  if (keys.some((row) => !row)) return null
  try {
    const result = await encryptMessage({
      text,
      media,
      recipients: keys,
      senderUid: sender.uid,
      senderPublicKeyJwk: identity.publicKeyJwk,
    })
    return result.envelope
  } catch {
    return null
  }
}

/** Decrypt a message envelope for this account. */
export async function decryptForUser(user, envelope) {
  if (!user?.uid || !envelope) return { ok: false, missingKey: true }
  const identity = loadLocalIdentity(user.uid)
  if (!identity) return { ok: false, missingKey: true }
  return decryptMessage(envelope, { uid: user.uid, privateKeyJwk: identity.privateKeyJwk })
}
