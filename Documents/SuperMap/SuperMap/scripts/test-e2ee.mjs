/**
 * E2EE roundtrip checks with Node's Web Crypto: two accounts, the sender's
 * self-copy, a group wrap, an attachment, the passcode backup and the
 * missing-key fallback.
 */
import assert from 'node:assert/strict'
import {
  base64ToBytes,
  bytesToBase64,
  decryptAttachment,
  decryptKeyBackup,
  decryptMessage,
  encryptAttachment,
  encryptKeyBackup,
  encryptMessage,
  generateIdentityKeyPair,
  generateMessageKey,
  keyIdFor,
} from '../src/lib/e2ee.js'

const alice = await generateIdentityKeyPair()
const bob = await generateIdentityKeyPair()
const carol = await generateIdentityKeyPair()

assert.notEqual(alice.keyId, bob.keyId)
assert.equal(alice.keyId, await keyIdFor(alice.publicKeyJwk))

// Two-account direct message: both can read it, a stranger cannot.
const { envelope } = await encryptMessage({
  text: 'Meet at the usual place',
  recipients: [{ uid: 'bob', publicKeyJwk: bob.publicKeyJwk }],
  senderUid: 'alice',
  senderPublicKeyJwk: alice.publicKeyJwk,
})
assert.equal(envelope.v, 1)
assert.equal(envelope.alg, 'P-256+HKDF-SHA256+A256GCM')
assert.ok(envelope.wraps.some((row) => row.to === 'bob'))
assert.ok(envelope.wraps.some((row) => row.to === 'alice'))
assert.ok(!JSON.stringify(envelope).includes('usual place'))

const bobRead = await decryptMessage(envelope, { uid: 'bob', privateKeyJwk: bob.privateKeyJwk })
assert.equal(bobRead.ok, true)
assert.equal(bobRead.text, 'Meet at the usual place')

const aliceRead = await decryptMessage(envelope, { uid: 'alice', privateKeyJwk: alice.privateKeyJwk })
assert.equal(aliceRead.text, 'Meet at the usual place')
assert.equal(aliceRead.keyB64, bobRead.keyB64)

const carolRead = await decryptMessage(envelope, { uid: 'carol', privateKeyJwk: carol.privateKeyJwk })
assert.equal(carolRead.ok, false)
assert.equal(carolRead.missingKey, true)

// Group message: each member gets its own wrap, with a different ephemeral key.
const group = await encryptMessage({
  text: 'Group briefing',
  recipients: [
    { uid: 'bob', publicKeyJwk: bob.publicKeyJwk },
    { uid: 'carol', publicKeyJwk: carol.publicKeyJwk },
  ],
  senderUid: 'alice',
  senderPublicKeyJwk: alice.publicKeyJwk,
})
assert.equal(group.envelope.wraps.length, 3)
const epks = new Set(group.envelope.wraps.map((row) => `${row.epk.x}.${row.epk.y}`))
assert.equal(epks.size, 3)
for (const [uid, identity] of [['bob', bob], ['carol', carol], ['alice', alice]]) {
  // eslint-disable-next-line no-await-in-loop
  const read = await decryptMessage(group.envelope, { uid, privateKeyJwk: identity.privateKeyJwk })
  assert.equal(read.text, 'Group briefing')
}

// Attachment bytes are encrypted with the same message key and decrypt back.
const rawKey = await generateMessageKey()
const source = new TextEncoder().encode('photo bytes for the group')
const sealed = await encryptAttachment(source, rawKey)
assert.notDeepEqual(sealed.ct, source)
const opened = await decryptAttachment(sealed, rawKey)
assert.deepEqual(opened, source)

// The private key backup opens with the passcode, and only with it.
const backup = await encryptKeyBackup(alice.privateKeyJwk, '1234', 'alice')
assert.ok(!JSON.stringify(backup).includes(alice.privateKeyJwk.d))
const restored = await decryptKeyBackup(backup, '1234', 'alice')
assert.equal(restored.d, alice.privateKeyJwk.d)
await assert.rejects(() => decryptKeyBackup(backup, '9999', 'alice'))
await assert.rejects(() => decryptKeyBackup(backup, '1234', 'bob'))

// Base64 helpers round-trip binary data.
const bytes = new Uint8Array([0, 1, 2, 127, 128, 254, 255])
assert.deepEqual(base64ToBytes(bytesToBase64(bytes)), bytes)

console.log('E2EE tests passed')
