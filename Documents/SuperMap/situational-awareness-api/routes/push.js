/**
 * Push notifications over FCM HTTP v1 without a Firebase SDK dependency.
 *
 * POST /api/push/notify
 *   Authorization: Bearer <Firebase ID token>
 *   { type, title, body, conversationId?, recipientUids?, topic?, route?, data? }
 *
 * The caller is verified with Google's ID-token certificates, the recipient
 * list is checked against the conversation document (members only, muted rows
 * skipped), each account's device rows are read from Firestore REST with the
 * service account in FIREBASE_SERVICE_ACCOUNT, and invalid tokens are deleted.
 * Everything uses Node's crypto and fetch: no Cloud Functions, no paid tier.
 */
const express = require('express')
const crypto = require('crypto')

const router = express.Router()

const CERT_URL = 'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com'
const FIRESTORE = 'https://firestore.googleapis.com/v1'
const FCM = 'https://fcm.googleapis.com/v1'
const FCM_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging https://www.googleapis.com/auth/datastore'
const THREAT_TOPIC = 'threat-alerts'
const TYPES = new Set(['message', 'mention', 'pal', 'comment', 'reaction', 'poll', 'event', 'threat'])
const MAX_RECIPIENTS = 50
const MAX_DEVICES = 5
const RATE_MAX = 60
const RATE_WINDOW_MS = 60 * 1000

let certCache = { at: 0, maxAge: 0, certs: {} }
let tokenCache = { at: 0, token: '', expiresAt: 0 }
const rateHits = new Map()

function projectIdOf() {
  try {
    const raw = serviceAccountRaw()
    if (raw?.project_id) return raw.project_id
  } catch (_) {
    /* fall through to env */
  }
  return String(process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID || '').trim()
}

function serviceAccountRaw() {
  const text = String(process.env.FIREBASE_SERVICE_ACCOUNT || '').trim()
  if (!text) return null
  try {
    if (text.startsWith('{')) return JSON.parse(text)
    const decoded = Buffer.from(text, 'base64').toString('utf8')
    if (decoded.trim().startsWith('{')) return JSON.parse(decoded)
    return JSON.parse(text)
  } catch (_) {
    return null
  }
}

function serviceAccount() {
  const raw = serviceAccountRaw()
  if (!raw || !raw.client_email || !raw.private_key) return null
  return {
    clientEmail: String(raw.client_email),
    privateKey: String(raw.private_key).replace(/\\n/g, '\n'),
    projectId: String(raw.project_id || projectIdOf()),
    tokenUri: String(raw.token_uri || 'https://oauth2.googleapis.com/token'),
  }
}

function b64url(input) {
  return Buffer.from(input).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_')
}

function parseJsonPart(part) {
  const padded = String(part).replace(/-/g, '+').replace(/_/g, '/')
  return JSON.parse(Buffer.from(padded, 'base64').toString('utf8'))
}

async function firebaseCerts() {
  const now = Date.now()
  if (certCache.at && now - certCache.at < certCache.maxAge) return certCache.certs
  const response = await fetch(CERT_URL, { signal: AbortSignal.timeout(8000) })
  if (!response.ok) throw new Error(`Cert fetch failed (${response.status})`)
  const cacheControl = String(response.headers.get('cache-control') || '')
  const maxAge = Number((/max-age=(\d+)/.exec(cacheControl) || [])[1] || 3600) * 1000
  const certs = await response.json()
  certCache = { at: now, maxAge, certs }
  return certs
}

async function verifyIdToken(token, projectId) {
  const parts = String(token || '').split('.')
  if (parts.length !== 3) throw new Error('Invalid token')
  const header = parseJsonPart(parts[0])
  const payload = parseJsonPart(parts[1])
  if (header.alg !== 'RS256' || !header.kid) throw new Error('Unsupported token')
  const certs = await firebaseCerts()
  const cert = certs[header.kid]
  if (!cert) throw new Error('Unknown signing key')
  const verifier = crypto.createVerify('RSA-SHA256')
  verifier.update(`${parts[0]}.${parts[1]}`)
  if (!verifier.verify(cert, Buffer.from(parts[2].replace(/-/g, '+').replace(/_/g, '/'), 'base64'))) {
    throw new Error('Bad signature')
  }
  const now = Math.floor(Date.now() / 1000)
  if (payload.aud !== projectId) throw new Error('Wrong audience')
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) throw new Error('Wrong issuer')
  if (!payload.exp || payload.exp < now - 5) throw new Error('Token expired')
  if (!payload.sub) throw new Error('No subject')
  return payload
}

async function accessToken() {
  const account = serviceAccount()
  if (!account) throw new Error('FIREBASE_SERVICE_ACCOUNT is not configured')
  const now = Math.floor(Date.now() / 1000)
  if (tokenCache.token && tokenCache.expiresAt > now + 60) return tokenCache.token
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))
  const claim = b64url(JSON.stringify({
    iss: account.clientEmail,
    scope: FCM_SCOPE,
    aud: account.tokenUri,
    iat: now,
    exp: now + 3600,
  }))
  const signer = crypto.createSign('RSA-SHA256')
  signer.update(`${header}.${claim}`)
  const signature = signer.sign(account.privateKey)
  const assertion = `${header}.${claim}.${b64url(signature)}`
  const response = await fetch(account.tokenUri, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
    signal: AbortSignal.timeout(8000),
  })
  if (!response.ok) throw new Error(`Token exchange failed (${response.status})`)
  const data = await response.json()
  tokenCache = {
    at: now,
    token: String(data.access_token || ''),
    expiresAt: now + Number(data.expires_in || 3600),
  }
  return tokenCache.token
}

function fromFs(value) {
  if (!value || typeof value !== 'object') return null
  if ('stringValue' in value) return value.stringValue
  if ('booleanValue' in value) return Boolean(value.booleanValue)
  if ('integerValue' in value) return Number(value.integerValue)
  if ('doubleValue' in value) return Number(value.doubleValue)
  if ('nullValue' in value) return null
  if ('arrayValue' in value) return (value.arrayValue?.values || []).map(fromFs)
  if ('mapValue' in value) {
    const fields = value.mapValue?.fields || {}
    return Object.fromEntries(Object.keys(fields).map((key) => [key, fromFs(fields[key])]))
  }
  return null
}

function docData(document) {
  const fields = document?.fields || {}
  const out = Object.fromEntries(Object.keys(fields).map((key) => [key, fromFs(fields[key])]))
  out.id = String(document?.name || '').split('/').pop() || ''
  return out
}

async function fsGet(path, token) {
  const response = await fetch(`${FIRESTORE}/${path}`, {
    headers: { authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(8000),
  })
  if (response.status === 404) return null
  if (!response.ok) throw new Error(`Firestore read failed (${response.status})`)
  return response.json()
}

async function fsList(path, token) {
  const response = await fetch(`${FIRESTORE}/${path}?pageSize=10`, {
    headers: { authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(8000),
  })
  if (!response.ok) return []
  const data = await response.json().catch(() => ({}))
  return Array.isArray(data.documents) ? data.documents.map(docData) : []
}

async function fsDelete(path, token) {
  await fetch(`${FIRESTORE}/${path}`, {
    method: 'DELETE',
    headers: { authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(8000),
  }).catch(() => {})
}

function rateLimited(uid) {
  const now = Date.now()
  const list = (rateHits.get(uid) || []).filter((at) => now - at < RATE_WINDOW_MS)
  if (list.length >= RATE_MAX) {
    rateHits.set(uid, list)
    return true
  }
  list.push(now)
  rateHits.set(uid, list)
  if (rateHits.size > 2000) {
    for (const [key, hits] of rateHits) {
      if (!hits.some((at) => now - at < RATE_WINDOW_MS)) rateHits.delete(key)
    }
  }
  return false
}

function textOf(value, max) {
  return String(value ?? '').trim().slice(0, max)
}

function stringData(input) {
  const out = {}
  if (!input || typeof input !== 'object') return out
  for (const key of Object.keys(input).slice(0, 12)) {
    const cleanKey = String(key).replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 40)
    if (!cleanKey) continue
    out[cleanKey] = String(input[key] ?? '').slice(0, 240)
  }
  return out
}

async function sendMessage(projectId, token, message) {
  const response = await fetch(`${FCM}/projects/${projectId}/messages:send`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ message }),
    signal: AbortSignal.timeout(10000),
  })
  let body = null
  try {
    body = await response.json()
  } catch (_) {
    body = null
  }
  return { ok: response.ok, status: response.status, error: body?.error || null }
}

function unregistered(result) {
  if (result.ok) return false
  const status = String(result.error?.status || '')
  const code = String(result.error?.details?.[0]?.errorCode || '')
  return status === 'NOT_FOUND' || code === 'UNREGISTERED' || result.status === 404
}

router.post('/notify', async (req, res) => {
  res.set('Cache-Control', 'no-store')
  const projectId = projectIdOf()
  const account = serviceAccount()
  if (!account || !projectId) {
    return res.status(503).json({ error: 'Push is not configured on the server.' })
  }
  const header = String(req.headers.authorization || '')
  const idToken = header.startsWith('Bearer ') ? header.slice(7).trim() : ''
  if (!idToken) return res.status(401).json({ error: 'Sign in first.' })
  let caller
  try {
    caller = await verifyIdToken(idToken, projectId)
  } catch (error) {
    return res.status(401).json({ error: error.message || 'Invalid sign-in.' })
  }
  if (rateLimited(caller.sub)) return res.status(429).json({ error: 'Too many notifications. Try again in a minute.' })

  const type = TYPES.has(String(req.body?.type || '')) ? String(req.body.type) : 'message'
  const title = textOf(req.body?.title, 120) || 'Good Palantir'
  const body = textOf(req.body?.body, 300)
  if (!body) return res.status(400).json({ error: 'Write the notification first.' })
  const data = {
    type,
    route: textOf(req.body?.route, 160),
    conversationId: textOf(req.body?.conversationId, 120),
    ...stringData(req.body?.data),
  }

  try {
    const token = await accessToken()

    if (type === 'threat') {
      const topic = textOf(req.body?.topic, 80) || THREAT_TOPIC
      const result = await sendMessage(projectId, token, {
        topic,
        notification: { title, body },
        data,
      })
      if (!result.ok) return res.status(502).json({ error: 'FCM refused the alert.' })
      return res.json({ ok: true, sent: 1, topic })
    }

    const conversationId = data.conversationId
    let recipients = Array.isArray(req.body?.recipientUids)
      ? [...new Set(req.body.recipientUids.map((row) => String(row || '')).filter(Boolean))].slice(0, MAX_RECIPIENTS)
      : []
    if (conversationId) {
      const convoDoc = await fsGet(
        `projects/${projectId}/databases/(default)/documents/conversations/${encodeURIComponent(conversationId)}`,
        token,
      )
      if (!convoDoc) return res.status(404).json({ error: 'Conversation not found.' })
      const convo = docData(convoDoc)
      const members = Array.isArray(convo.memberUids) ? convo.memberUids.map(String) : []
      if (!members.includes(caller.sub)) return res.status(403).json({ error: 'Not a member of this chat.' })
      const muted = convo.muted && typeof convo.muted === 'object' ? convo.muted : {}
      recipients = (recipients.length ? recipients : members)
        .filter((uid) => uid && uid !== caller.sub && members.includes(uid) && !muted[uid])
      data.conversationId = conversationId
    } else {
      recipients = recipients.filter((uid) => uid && uid !== caller.sub)
    }
    recipients = [...new Set(recipients)].slice(0, MAX_RECIPIENTS)
    if (!recipients.length) return res.json({ ok: true, sent: 0, devices: 0 })

    let sent = 0
    let devices = 0
    for (const uid of recipients) {
      // eslint-disable-next-line no-await-in-loop
      const rows = await fsList(
        `projects/${projectId}/databases/(default)/documents/users/${encodeURIComponent(uid)}/devices`,
        token,
      )
      const deviceRows = rows.slice(0, MAX_DEVICES)
      for (const row of deviceRows) {
        const pushToken = textOf(row.token, 4096)
        if (!pushToken) continue
        devices += 1
        // eslint-disable-next-line no-await-in-loop
        const result = await sendMessage(projectId, token, {
          token: pushToken,
          notification: { title, body },
          data: { ...data, recipientUid: uid },
          android: { priority: 'high' },
          apns: { payload: { aps: { sound: 'default' } } },
        })
        if (result.ok) sent += 1
        else if (unregistered(result)) {
          // eslint-disable-next-line no-await-in-loop
          await fsDelete(
            `projects/${projectId}/databases/(default)/documents/users/${encodeURIComponent(uid)}/devices/${encodeURIComponent(row.id)}`,
            token,
          )
        }
      }
    }
    return res.json({ ok: true, sent, devices })
  } catch (error) {
    return res.status(502).json({ error: error.message || 'Push could not be sent.' })
  }
})

module.exports = router
