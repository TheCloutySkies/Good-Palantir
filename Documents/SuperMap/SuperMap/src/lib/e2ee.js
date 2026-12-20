/**
 * End-to-end encryption for PPN direct messages and private groups.
 *
 * Identity: one ECDH P-256 key pair per account. The public JWK goes in the
 * account's profile (`e2eePublicKey`), the private JWK is kept on the device and
 * backed up encrypted with the vault passcode in the owner-only private profile.
 *
 * Message: a random AES-256-GCM message key encrypts the body (and any
 * attachment bytes) once. The key is wrapped separately for every member and
 * the sender with a per-recipient ephemeral ECDH key, HKDF-SHA256 and
 * AES-256-GCM. Only Web Crypto is used, so the same module runs in the browser,
 * the WebView and Node's test runner.
 */

export const E2EE_VERSION = 1
export const E2EE_ALG = 'P-256+HKDF-SHA256+A256GCM'
export const E2EE_PLACEHOLDER = 'Encrypted message'
const HKDF_INFO = 'good-palantir-ppn-e2ee-v1'
const BACKUP_ITERATIONS = 120000

function subtle() {
  const value = globalThis.crypto?.subtle
  if (!value) throw new Error('Web Crypto is not available on this device.')
  return value
}

function randomBytes(length) {
  const out = new Uint8Array(length)
  globalThis.crypto.getRandomValues(out)
  return out
}

export function bytesToBase64(bytes) {
  const array = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  let binary = ''
  for (let i = 0; i < array.length; i += 1) binary += String.fromCharCode(array[i])
  return btoa(binary)
}

export function base64ToBytes(text) {
  const binary = atob(String(text || ''))
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i)
  return out
}

function te() {
  return new TextEncoder()
}

function td() {
  return new TextDecoder()
}

/** A short, stable id for a public key (first 16 hex of SHA-256). */
export async function keyIdFor(publicKeyJwk) {
  const canonical = JSON.stringify({
    crv: publicKeyJwk?.crv,
    kty: publicKeyJwk?.kty,
    x: publicKeyJwk?.x,
    y: publicKeyJwk?.y,
  })
  const digest = await subtle().digest('SHA-256', te().encode(canonical))
  return [...new Uint8Array(digest).slice(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** Generate a new account identity: public JWK to publish, private JWK to keep. */
export async function generateIdentityKeyPair() {
  const pair = await subtle().generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits'],
  )
  const publicKeyJwk = await subtle().exportKey('jwk', pair.publicKey)
  const privateKeyJwk = await subtle().exportKey('jwk', pair.privateKey)
  return { publicKeyJwk, privateKeyJwk, keyId: await keyIdFor(publicKeyJwk) }
}

async function importPrivate(privateKeyJwk) {
  return subtle().importKey(
    'jwk',
    privateKeyJwk,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    ['deriveBits'],
  )
}

async function importPublic(publicKeyJwk) {
  return subtle().importKey(
    'jwk',
    { kty: 'EC', crv: 'P-256', x: publicKeyJwk.x, y: publicKeyJwk.y, ext: true },
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  )
}

async function deriveWrapKey(privateKey, publicKeyJwk, salt) {
  const publicKey = await importPublic(publicKeyJwk)
  const bits = await subtle().deriveBits({ name: 'ECDH', public: publicKey }, privateKey, 256)
  const hkdf = await subtle().importKey('raw', bits, 'HKDF', false, ['deriveKey'])
  return subtle().deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt, info: te().encode(HKDF_INFO) },
    hkdf,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

async function exportRawKey(key) {
  return new Uint8Array(await subtle().exportKey('raw', key))
}

async function importRawKey(raw) {
  return subtle().importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt'])
}

async function aesEncrypt(key, bytes, iv) {
  return new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv }, key, bytes))
}

async function aesDecrypt(key, bytes, iv) {
  return new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv }, key, bytes))
}

/** A fresh random AES-256 message key. */
export async function generateMessageKey() {
  const key = await subtle().generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt'])
  return bytesToBase64(await exportRawKey(key))
}

/**
 * Encrypt `{ text, media }` once and wrap its key for each recipient and the
 * sender. `recipients` is a list of `{ uid, publicKeyJwk }`.
 */
export async function encryptMessage({
  text = '',
  media = null,
  recipients = [],
  senderUid = '',
  senderPublicKeyJwk = null,
  messageKeyB64 = '',
}) {
  const textKey = messageKeyB64 || await generateMessageKey()
  const rawKey = base64ToBytes(textKey)
  const key = await importRawKey(rawKey)
  const payload = JSON.stringify({ text: String(text || ''), media: media || null })
  const iv = randomBytes(12)
  const ct = await aesEncrypt(key, te().encode(payload), iv)
  const wraps = []
  const seen = new Set()
  const all = [...recipients]
  if (senderUid && senderPublicKeyJwk) {
    all.push({ uid: senderUid, publicKeyJwk: senderPublicKeyJwk })
  }
  for (const member of all) {
    const uid = String(member?.uid || '')
    const publicKeyJwk = member?.publicKeyJwk
    if (!uid || !publicKeyJwk?.x || seen.has(uid)) continue
    seen.add(uid)
    const ephemeral = await subtle().generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])
    const ephemeralPublic = await subtle().exportKey('jwk', ephemeral.publicKey)
    const salt = randomBytes(16)
    const wrapKey = await deriveWrapKey(ephemeral.privateKey, publicKeyJwk, salt)
    const wrapIv = randomBytes(12)
    const wrapped = await aesEncrypt(wrapKey, rawKey, wrapIv)
    wraps.push({
      to: uid,
      epk: { kty: 'EC', crv: 'P-256', x: ephemeralPublic.x, y: ephemeralPublic.y },
      salt: bytesToBase64(salt),
      iv: bytesToBase64(wrapIv),
      ct: bytesToBase64(wrapped),
    })
  }
  return {
    envelope: {
      v: E2EE_VERSION,
      alg: E2EE_ALG,
      iv: bytesToBase64(iv),
      ct: bytesToBase64(ct),
      wraps,
    },
    keyB64: textKey,
  }
}

/**
 * Decrypt an envelope for one account. A message encrypted for a key this
 * device does not have (a new phone before the passcode restore) answers with
 * `missingKey: true` so the reader sees "encrypted for another key".
 */
export async function decryptMessage(envelope, { uid, privateKeyJwk }) {
  if (!envelope || envelope.v !== E2EE_VERSION || !envelope.iv || !envelope.ct) {
    return { ok: false, missingKey: false, error: 'This message has no readable envelope.' }
  }
  const wraps = Array.isArray(envelope.wraps) ? envelope.wraps : []
  const wrap = wraps.find((row) => row?.to === uid)
  if (!wrap || !privateKeyJwk) return { ok: false, missingKey: true }
  try {
    const privateKey = await importPrivate(privateKeyJwk)
    const wrapKey = await deriveWrapKey(privateKey, wrap.epk, base64ToBytes(wrap.salt))
    const rawKey = await aesDecrypt(wrapKey, base64ToBytes(wrap.ct), base64ToBytes(wrap.iv))
    const key = await importRawKey(rawKey)
    const plain = await aesDecrypt(key, base64ToBytes(envelope.ct), base64ToBytes(envelope.iv))
    const payload = JSON.parse(td().decode(plain))
    return {
      ok: true,
      text: String(payload?.text || ''),
      media: payload?.media || null,
      keyB64: bytesToBase64(rawKey),
    }
  } catch {
    return { ok: false, missingKey: true }
  }
}

/** Encrypt attachment bytes with the message's key (AES-GCM, 12-byte IV). */
export async function encryptAttachment(bytes, keyB64) {
  const key = await importRawKey(base64ToBytes(keyB64))
  const iv = randomBytes(12)
  const ct = await aesEncrypt(key, bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes), iv)
  return { iv: bytesToBase64(iv), ct }
}

export async function decryptAttachment({ iv, ct }, keyB64) {
  const key = await importRawKey(base64ToBytes(keyB64))
  const plain = await aesDecrypt(key, ct instanceof Uint8Array ? ct : base64ToBytes(ct), base64ToBytes(iv))
  return plain
}

/** Encrypt the private JWK with the vault passcode for the private profile. */
export async function encryptKeyBackup(privateKeyJwk, passcode, uid) {
  const salt = randomBytes(16)
  const iv = randomBytes(12)
  const base = await subtle().importKey('raw', te().encode(String(passcode || '')), 'PBKDF2', false, ['deriveBits'])
  const bits = await subtle().deriveBits(
    { name: 'PBKDF2', salt, iterations: BACKUP_ITERATIONS, hash: 'SHA-256' },
    base,
    256,
  )
  const key = await subtle().importKey('raw', bits, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt'])
  const body = JSON.stringify({ uid, privateKeyJwk })
  const ct = await aesEncrypt(key, te().encode(body), iv)
  return {
    v: 1,
    iterations: BACKUP_ITERATIONS,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ct: bytesToBase64(ct),
  }
}

export async function decryptKeyBackup(backup, passcode, uid) {
  if (!backup?.ct || !backup?.salt || !backup?.iv) throw new Error('There is no key backup to restore.')
  const base = await subtle().importKey('raw', te().encode(String(passcode || '')), 'PBKDF2', false, ['deriveBits'])
  const bits = await subtle().deriveBits(
    { name: 'PBKDF2', salt: base64ToBytes(backup.salt), iterations: Number(backup.iterations) || BACKUP_ITERATIONS, hash: 'SHA-256' },
    base,
    256,
  )
  const key = await subtle().importKey('raw', bits, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt'])
  const plain = await aesDecrypt(key, base64ToBytes(backup.ct), base64ToBytes(backup.iv))
  const parsed = JSON.parse(td().decode(plain))
  if (uid && parsed?.uid && parsed.uid !== uid) throw new Error('That key backup belongs to another account.')
  if (!parsed?.privateKeyJwk) throw new Error('That key backup is not readable.')
  return parsed.privateKeyJwk
}
