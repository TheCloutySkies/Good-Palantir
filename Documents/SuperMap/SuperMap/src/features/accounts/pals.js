/**
 * Palantir Pals: a small friend graph on the account database.
 *
 * A request is one `friend_requests` document keyed by the pair of uids, with
 * the sender recorded, so a pair can never have two pending requests. A pal is
 * one `users/{uid}/pals/{palUid}` document: accepting writes both sides of the
 * pair, and the rules only let either account take the link off. The subcollection
 * path carries the uid, so the rules can prove a pal list read for `showPals`.
 */
import {
  collection, deleteDoc, doc, getDoc, getDocs, onSnapshot,
  query, setDoc, where,
} from 'firebase/firestore'
import { getAccountsFirebase } from './firebaseClient'

function db() {
  return getAccountsFirebase()?.db || null
}

/** One deterministic id per pair, so a second request overwrites the first. */
export function pairId(a, b) {
  return [a, b].filter(Boolean).sort().join('__')
}

export async function requestPal(fromUid, toUid) {
  const store = db()
  if (!store || !fromUid || !toUid || fromUid === toUid) return { ok: false, error: 'Pick another account.' }
  try {
    await setDoc(doc(store, 'friend_requests', pairId(fromUid, toUid)), {
      // The pair is written down so the rules can check it against the id, and
      // both uids sit in memberUids so each side's query is one array-contains
      // the rules can prove.
      pair: pairId(fromUid, toUid),
      fromUid,
      toUid,
      memberUids: [fromUid, toUid],
      status: 'pending',
      createdAtMs: Date.now(),
    })
    return { ok: true }
  } catch (error) {
    return { ok: false, error: error.message || 'Could not send the request.' }
  }
}

/** The recipient accepts or declines; the sender may only withdraw. */
export async function answerRequest(request, accept) {
  const store = db()
  if (!store || !request?.id) return { ok: false, error: 'No request.' }
  try {
    if (!accept) {
      await deleteDoc(doc(store, 'friend_requests', request.id))
      return { ok: true }
    }
    const now = Date.now()
    await setDoc(doc(store, 'users', request.fromUid, 'pals', request.toUid), { at: now })
    await setDoc(doc(store, 'users', request.toUid, 'pals', request.fromUid), { at: now })
    await deleteDoc(doc(store, 'friend_requests', request.id))
    return { ok: true }
  } catch (error) {
    return { ok: false, error: error.message || 'Could not answer the request.' }
  }
}

export async function removePal(uid, palUid) {
  const store = db()
  if (!store || !uid || !palUid) return { ok: false, error: 'No pal.' }
  try {
    await deleteDoc(doc(store, 'users', uid, 'pals', palUid))
    await deleteDoc(doc(store, 'users', palUid, 'pals', uid))
    return { ok: true }
  } catch (error) {
    return { ok: false, error: error.message || 'Could not remove that pal.' }
  }
}

/** Pending requests addressed to this account. */
export function subscribeRequests(uid, cb) {
  const store = db()
  if (!store || !uid) {
    cb([])
    return () => {}
  }
  const q = query(collection(store, 'friend_requests'), where('toUid', '==', uid), where('status', '==', 'pending'))
  return onSnapshot(q, (snap) => {
    cb(snap.docs.map((row) => ({ id: row.id, ...row.data() })))
  }, () => cb([]))
}

/** Requests this account has sent that are still pending. */
export function subscribeSentRequests(uid, cb) {
  const store = db()
  if (!store || !uid) {
    cb([])
    return () => {}
  }
  const q = query(collection(store, 'friend_requests'), where('fromUid', '==', uid), where('status', '==', 'pending'))
  return onSnapshot(q, (snap) => {
    cb(snap.docs.map((row) => ({ id: row.id, ...row.data() })))
  }, () => cb([]))
}

/** The uids on one account's pal list, live. Hidden lists answer empty. */
export function subscribePalIds(uid, cb) {
  const store = db()
  if (!store || !uid) {
    cb([])
    return () => {}
  }
  return onSnapshot(collection(store, 'users', uid, 'pals'), (snap) => {
    cb(snap.docs.map((row) => String(row.id)).filter(Boolean).sort())
  }, () => cb([]))
}

/** One read of a pal list, for the sign-in snapshot. */
export async function loadPalIds(uid) {
  const store = db()
  if (!store || !uid) return []
  try {
    const snap = await getDocs(collection(store, 'users', uid, 'pals'))
    return snap.docs.map((row) => String(row.id)).filter(Boolean).sort()
  } catch {
    return []
  }
}

/** The people on this account's pal list, newest profile data included. */
export function subscribePals(uids, cb) {
  const store = db()
  const list = Array.isArray(uids) ? uids.slice(0, 60) : []
  if (!store || !list.length) {
    cb([])
    return () => {}
  }
  let alive = true
  Promise.all(list.map((uid) => getDoc(doc(store, 'users', uid)).then((snap) => (
    snap.exists() ? { uid, ...snap.data() } : { uid }
  )).catch(() => ({ uid })))).then((rows) => { if (alive) cb(rows) })
  return () => { alive = false }
}

/** Read the fields that decide who may see a profile. */
export function privacyOf(profile) {
  return {
    visibility: profile?.visibility === 'private' ? 'private' : 'public',
    searchable: profile?.searchable !== false,
    showPals: ['everyone', 'pals', 'nobody'].includes(profile?.showPals) ? profile.showPals : 'everyone',
  }
}

export function palsOf(profile) {
  return Array.isArray(profile?.pals) ? profile.pals : []
}
