/**
 * Small pure helpers shared by PPN, push and the tests. Nothing here touches
 * Firebase or the DOM, so Node can test the rules the screens rely on.
 */

export const POLL_MIN_OPTIONS = 2
export const POLL_MAX_OPTIONS = 4
export const MAX_MENTIONS = 8

/** Tally a poll's votes; malformed rows are ignored, not counted. */
export function pollTally(poll) {
  const options = Array.isArray(poll?.options) ? poll.options : []
  const counts = options.map(() => 0)
  const votes = poll?.votes && typeof poll.votes === 'object' ? poll.votes : {}
  for (const value of Object.values(votes)) {
    const index = Number(value)
    if (Number.isInteger(index) && index >= 0 && index < counts.length) counts[index] += 1
  }
  const total = counts.reduce((sum, value) => sum + value, 0)
  return { counts, total }
}

/** Clean poll options into the 2–4 bounded strings the rules accept. */
export function cleanPollOptions(options) {
  return (Array.isArray(options) ? options : [])
    .map((row) => String(row ?? '').trim().slice(0, 80))
    .filter(Boolean)
    .slice(0, POLL_MAX_OPTIONS)
}

/** A poll is only valid with two to four options. */
export function pollOptionsOk(options) {
  const count = (Array.isArray(options) ? options : [])
    .map((row) => String(row ?? '').trim())
    .filter(Boolean)
    .length
  return count >= POLL_MIN_OPTIONS && count <= POLL_MAX_OPTIONS
}

/**
 * `@handle` or `@name` mentions in a post, matched to known people. Only pals
 * are notified (when `palUids` is given), capped at eight recipients.
 */
export function mentionsFromText(text, people = [], palUids = null) {
  const body = String(text || '')
  if (!body.includes('@')) return []
  const allowed = Array.isArray(palUids) ? new Set(palUids.map(String)) : null
  const out = []
  for (const match of body.matchAll(/@([A-Za-z0-9_.-]{2,40})/g)) {
    const needle = match[1].toLowerCase()
    for (const person of Array.isArray(people) ? people : []) {
      const uid = String(person?.uid || '')
      if (!uid || out.includes(uid)) continue
      if (allowed && allowed.size && !allowed.has(uid)) continue
      const handle = String(person.handle || '').replace(/^@/, '').toLowerCase()
      const name = String(person.displayName || '').toLowerCase().replace(/\s+/g, '')
      if (uid.toLowerCase() === needle || (handle && handle === needle) || (name && name === needle)) {
        out.push(uid)
        if (out.length >= MAX_MENTIONS) return out
      }
    }
  }
  return out.slice(0, MAX_MENTIONS)
}

/** Only an in-app path is a safe notification route (never an open redirect). */
export function safePushRoute(route, conversationId = '') {
  const raw = String(route || '').trim()
  if (raw.startsWith('/') && !raw.startsWith('//') && raw.length <= 160) return raw
  return conversationId ? '/ppn' : '/alerts'
}

/** Device rows keep only what the rules allow. */
export function deviceRow({ token, platform, now = Date.now() }) {
  return {
    token: String(token || '').slice(0, 4096),
    platform: ['ios', 'android', 'web'].includes(platform) ? platform : 'web',
    enabled: true,
    createdAtMs: Number(now),
    updatedAtMs: Number(now),
  }
}

/** The push payload the Render API accepts, bounded field by field. */
export function pushPayload(input) {
  const types = ['message', 'mention', 'pal', 'comment', 'reaction', 'poll', 'event', 'threat']
  return {
    type: types.includes(input?.type) ? input.type : 'message',
    title: String(input?.title || 'Good Palantir').slice(0, 120),
    body: String(input?.body || '').slice(0, 300),
    conversationId: String(input?.conversationId || '').slice(0, 120),
    recipientUids: Array.isArray(input?.recipientUids)
      ? [...new Set(input.recipientUids.map(String).filter(Boolean))].slice(0, 50)
      : [],
    route: String(input?.route || '').slice(0, 160),
  }
}
