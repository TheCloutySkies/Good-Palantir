/**
 * PPN extras: polls, events and the notification inbox.
 *
 * These live in their own top-level collections (`ppn_polls`, `ppn_events`)
 * and under each account (`users/{uid}/notifications`). Every write is bounded
 * and signed-in only, and each query matches its rule so nothing needs an
 * index beyond the single-field ordering Firestore keeps for free.
 */
import {
  arrayRemove,
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore'
import { getAccountsFirebase } from '../accounts/firebaseClient'
import { personHandle } from '../accounts/accountIdentity'
import { palsOf } from '../accounts/pals'
import { notifyPushInBackground } from '../../lib/push'
import { MAX_MENTIONS, cleanPollOptions, mentionsFromText, pollOptionsOk, pollTally } from '../../lib/socialPure'

const LOCAL_KEY = 'supermap.ppn.local.v1'
const listeners = new Set()

export const MAX_POLL_OPTIONS = 4
export const MIN_POLL_OPTIONS = 2

function uid() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID()
  return `id-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

function db() {
  return getAccountsFirebase()?.db || null
}

function emptyLocal() {
  return { polls: [], events: [], notifications: [] }
}

function readLocal() {
  try {
    const raw = localStorage.getItem(LOCAL_KEY)
    if (!raw) return emptyLocal()
    const parsed = JSON.parse(raw)
    const base = emptyLocal()
    return {
      polls: Array.isArray(parsed.polls) ? parsed.polls : base.polls,
      events: Array.isArray(parsed.events) ? parsed.events : base.events,
      notifications: Array.isArray(parsed.notifications) ? parsed.notifications : base.notifications,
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

function byNewest(a, b) {
  return (Number(b.createdAtMs) || 0) - (Number(a.createdAtMs) || 0)
}

// MARK: - Polls

export function subscribePolls(cb) {
  const firestore = db()
  if (!firestore) {
    return subscribeLocal((store) => [...store.polls].sort(byNewest).slice(0, 30), cb)
  }
  const q = query(collection(firestore, 'ppn_polls'), orderBy('createdAtMs', 'desc'), limit(30))
  return onSnapshot(q, (snap) => {
    cb(snap.docs.map((row) => ({ id: row.id, ...row.data() })).sort(byNewest))
  }, () => cb([]))
}

export async function createPoll({ author, question, options, expiresAtMs }) {
  const guest = guestRefusal(author)
  if (guest) return { ok: false, error: guest }
  const text = String(question || '').trim().slice(0, 180)
  if (!text) return { ok: false, error: 'Ask a question for the poll.' }
  const clean = cleanPollOptions(options)
  if (!pollOptionsOk(options)) {
    return { ok: false, error: clean.length < MIN_POLL_OPTIONS ? 'A poll needs at least two options.' : 'A poll can have at most four options.' }
  }
  const now = Date.now()
  const expiry = Number(expiresAtMs) > now ? Math.min(Number(expiresAtMs), now + 30 * 24 * 60 * 60 * 1000) : now + 7 * 24 * 60 * 60 * 1000
  const poll = {
    id: uid(),
    authorUid: author.uid,
    authorName: String(author.displayName || 'Member').slice(0, 80),
    authorEmoji: String(author.emoji || '◈').slice(0, 8),
    authorHandle: personHandle(author),
    question: text,
    options: clean,
    votes: {},
    createdAtMs: now,
    expiresAtMs: expiry,
  }
  const firestore = db()
  if (!firestore) {
    const store = readLocal()
    store.polls = [poll, ...store.polls].slice(0, 60)
    writeLocal(store)
    return { ok: true, id: poll.id }
  }
  try {
    await setDoc(doc(firestore, 'ppn_polls', poll.id), { ...poll, createdAt: serverTimestamp() })
    return { ok: true, id: poll.id }
  } catch (error) {
    return { ok: false, error: error.message || 'Could not post the poll.' }
  }
}

/** One vote per account: voting again moves the account's vote. */
export async function votePoll(poll, user, optionIndex) {
  if (!user?.uid) return { ok: false, error: 'Sign in to vote.' }
  const index = Number(optionIndex)
  if (!poll?.id || !Number.isInteger(index) || index < 0 || index >= (poll.options?.length || 0)) return { ok: false }
  if (Number(poll.expiresAtMs) && Number(poll.expiresAtMs) < Date.now()) return { ok: false, error: 'This poll has ended.' }
  const firestore = db()
  if (!firestore) {
    const store = readLocal()
    store.polls = store.polls.map((row) => (
      row.id === poll.id
        ? { ...row, votes: { ...(row.votes || {}), [user.uid]: index } }
        : row
    ))
    writeLocal(store)
    return { ok: true }
  }
  try {
    await updateDoc(doc(firestore, 'ppn_polls', poll.id), {
      [`votes.${user.uid}`]: index,
    })
    return { ok: true }
  } catch (error) {
    return { ok: false, error: error.message || 'Could not record the vote.' }
  }
}

export async function deletePoll(poll) {
  if (!poll?.id) return { ok: false }
  const firestore = db()
  if (!firestore) {
    const store = readLocal()
    store.polls = store.polls.filter((row) => row.id !== poll.id)
    writeLocal(store)
    return { ok: true }
  }
  try {
    await deleteDoc(doc(firestore, 'ppn_polls', poll.id))
    return { ok: true }
  } catch (error) {
    return { ok: false, error: error.message || 'Could not delete the poll.' }
  }
}

export { pollTally }

// MARK: - Events

export function subscribeEvents(cb) {
  const firestore = db()
  if (!firestore) {
    return subscribeLocal((store) => (
      [...store.events].sort((a, b) => (Number(a.startAtMs) || 0) - (Number(b.startAtMs) || 0)).slice(0, 50)
    ), cb)
  }
  const q = query(collection(firestore, 'ppn_events'), orderBy('startAtMs', 'asc'), limit(50))
  return onSnapshot(q, (snap) => {
    cb(snap.docs.map((row) => ({ id: row.id, ...row.data() })))
  }, () => cb([]))
}

export async function createEvent({ author, title, description = '', place = '', startAtMs, endAtMs }) {
  const guest = guestRefusal(author)
  if (guest) return { ok: false, error: guest }
  const name = String(title || '').trim().slice(0, 120)
  if (!name) return { ok: false, error: 'Give the event a title.' }
  const start = Number(startAtMs)
  if (!Number.isFinite(start) || start <= 0) return { ok: false, error: 'Pick a start time for the event.' }
  const end = Number(endAtMs) > start ? Number(endAtMs) : start + 60 * 60 * 1000
  const now = Date.now()
  const event = {
    id: uid(),
    authorUid: author.uid,
    authorName: String(author.displayName || 'Member').slice(0, 80),
    authorEmoji: String(author.emoji || '◈').slice(0, 8),
    title: name,
    description: String(description || '').trim().slice(0, 800),
    place: String(place || '').trim().slice(0, 160),
    startAtMs: start,
    endAtMs: end,
    attendeeUids: [author.uid],
    createdAtMs: now,
  }
  const firestore = db()
  if (!firestore) {
    const store = readLocal()
    store.events = [event, ...store.events].slice(0, 60)
    writeLocal(store)
    return { ok: true, id: event.id }
  }
  try {
    await setDoc(doc(firestore, 'ppn_events', event.id), { ...event, createdAt: serverTimestamp() })
    return { ok: true, id: event.id }
  } catch (error) {
    return { ok: false, error: error.message || 'Could not post the event.' }
  }
}

export async function rsvpEvent(event, user, going) {
  if (!user?.uid) return { ok: false, error: 'Sign in to RSVP.' }
  if (!event?.id) return { ok: false }
  const firestore = db()
  if (!firestore) {
    const store = readLocal()
    store.events = store.events.map((row) => {
      if (row.id !== event.id) return row
      const current = Array.isArray(row.attendeeUids) ? row.attendeeUids : []
      const next = going ? [...new Set([...current, user.uid])] : current.filter((id) => id !== user.uid)
      return { ...row, attendeeUids: next }
    })
    writeLocal(store)
    return { ok: true }
  }
  try {
    await updateDoc(doc(firestore, 'ppn_events', event.id), {
      attendeeUids: going ? arrayUnion(user.uid) : arrayRemove(user.uid),
    })
    return { ok: true }
  } catch (error) {
    return { ok: false, error: error.message || 'Could not update the RSVP.' }
  }
}

export async function deleteEvent(event) {
  if (!event?.id) return { ok: false }
  const firestore = db()
  if (!firestore) {
    const store = readLocal()
    store.events = store.events.filter((row) => row.id !== event.id)
    writeLocal(store)
    return { ok: true }
  }
  try {
    await deleteDoc(doc(firestore, 'ppn_events', event.id))
    return { ok: true }
  } catch (error) {
    return { ok: false, error: error.message || 'Could not delete the event.' }
  }
}

// MARK: - Notifications

export function subscribeNotifications(userUid, cb) {
  if (!userUid) return () => {}
  const firestore = db()
  if (!firestore) {
    return subscribeLocal((store) => (
      store.notifications
        .filter((row) => row.recipientUid === userUid)
        .sort(byNewest)
        .slice(0, 50)
    ), cb)
  }
  const q = query(
    collection(firestore, 'users', userUid, 'notifications'),
    orderBy('createdAtMs', 'desc'),
    limit(50),
  )
  return onSnapshot(q, (snap) => {
    cb(snap.docs.map((row) => ({ id: row.id, ...row.data() })))
  }, () => cb([]))
}

export async function pushNotification(recipientUid, { actor, type = 'mention', text, targetId = '', targetType = '' }) {
  const recipient = String(recipientUid || '')
  if (!recipient || !actor?.uid) return { ok: false }
  if (recipient === actor.uid) return { ok: false }
  const body = String(text || '').trim().slice(0, 140)
  if (!body) return { ok: false }
  const now = Date.now()
  const row = {
    id: uid(),
    recipientUid: recipient,
    actorUid: actor.uid,
    actorName: String(actor.displayName || 'Member').slice(0, 80),
    actorEmoji: String(actor.emoji || '◈').slice(0, 8),
    type: ['mention', 'pal', 'comment', 'reaction', 'event', 'poll', 'message'].includes(type) ? type : 'mention',
    text: body,
    targetId: String(targetId || '').slice(0, 120),
    targetType: String(targetType || '').slice(0, 40),
    read: false,
    createdAtMs: now,
  }
  const firestore = db()
  if (!firestore) {
    const store = readLocal()
    store.notifications = [row, ...store.notifications].slice(0, 200)
    writeLocal(store)
    return { ok: true, id: row.id }
  }
  try {
    await setDoc(doc(firestore, 'users', recipient, 'notifications', row.id), { ...row, createdAt: serverTimestamp() })
    return { ok: true, id: row.id }
  } catch {
    return { ok: false }
  }
}

export async function markNotificationRead(userUid, notificationId) {
  if (!userUid || !notificationId) return { ok: false }
  const firestore = db()
  if (!firestore) {
    const store = readLocal()
    store.notifications = store.notifications.map((row) => (
      row.id === notificationId ? { ...row, read: true } : row
    ))
    writeLocal(store)
    return { ok: true }
  }
  await updateDoc(doc(firestore, 'users', userUid, 'notifications', notificationId), { read: true }).catch(() => {})
  return { ok: true }
}

export async function deleteNotification(userUid, notificationId) {
  if (!userUid || !notificationId) return { ok: false }
  const firestore = db()
  if (!firestore) {
    const store = readLocal()
    store.notifications = store.notifications.filter((row) => row.id !== notificationId)
    writeLocal(store)
    return { ok: true }
  }
  await deleteDoc(doc(firestore, 'users', userUid, 'notifications', notificationId)).catch(() => {})
  return { ok: true }
}

/** `@handle` mentions in a post, matched to the writer's pals. */
export function mentionedUids(text, author, people = []) {
  return mentionsFromText(text, people, palsOf(author))
}

/** Mention notification fan-out, capped at 8 recipients per post. */
export async function notifyMentions({ text, author, targetId = '', targetType = 'bulletin', recipientUids = [], people = [] }) {
  const targets = [...new Set(recipientUids.concat(mentionedUids(text, author, people)))]
    .filter((id) => id && id !== author?.uid)
  const results = []
  for (const recipientUid of targets.slice(0, MAX_MENTIONS)) {
    const result = await pushNotification(recipientUid, {
      actor: author,
      type: 'mention',
      text: `${author?.displayName || 'Someone'} mentioned you`,
      targetId,
      targetType,
    })
    results.push(result)
  }
  if (targets.length) {
    notifyPushInBackground(author, {
      type: 'mention',
      title: 'PPN',
      body: `${author?.displayName || 'Someone'} mentioned you`,
      recipientUids: targets.slice(0, MAX_MENTIONS),
      route: '/alerts',
    })
  }
  return results
}

/** Look up display names for notification targets without listing users. */
export async function loadPpnProfiles(ids) {
  const firestore = db()
  const clean = [...new Set((Array.isArray(ids) ? ids : []).filter(Boolean))].slice(0, 12)
  if (!firestore || !clean.length) return []
  const rows = await Promise.all(clean.map((id) => getDoc(doc(firestore, 'users', id)).catch(() => null)))
  return rows.map((snap) => (snap?.exists() ? { uid: snap.id, ...snap.data() } : null)).filter(Boolean)
}

/** Fire-and-forget wrapper: a notification failure never blocks a post. */
export function notifyInBackground(promise) {
  Promise.resolve(promise).catch(() => {})
}
