import {
  arrayRemove,
  arrayUnion,
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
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
import { getAccountsFirebase } from './firebaseClient'
import { uploadChatMedia, deleteChatMedia } from './chatMedia'
import { personHandle, personNumber } from './accountIdentity'
import { STARTER_BOARDS } from './menuCatalog'
import { E2EE_PLACEHOLDER } from '../../lib/e2ee'
import { encryptForMembers } from '../social/e2eeClient'

const LOCAL_KEY = 'supermap.social.local.v1'
const listeners = new Set()

function uid() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID()
  return `id-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

function emptyStore() {
  return {
    boards: STARTER_BOARDS.map((board) => ({ ...board, threadCount: 0, memberUids: [], memberCount: 0, createdAtMs: 0, createdBy: 'starter' })),
    threads: [],
    posts: [],
    profilePosts: [],
    conversations: [],
    messages: [],
    reports: [],
  }
}

function readStore() {
  try {
    const raw = localStorage.getItem(LOCAL_KEY)
    if (!raw) return emptyStore()
    const parsed = JSON.parse(raw)
    const base = emptyStore()
    return {
      boards: Array.isArray(parsed.boards) && parsed.boards.length ? parsed.boards : base.boards,
      threads: Array.isArray(parsed.threads) ? parsed.threads : [],
      posts: Array.isArray(parsed.posts) ? parsed.posts : [],
      profilePosts: Array.isArray(parsed.profilePosts) ? parsed.profilePosts : [],
      conversations: Array.isArray(parsed.conversations) ? parsed.conversations : [],
      messages: Array.isArray(parsed.messages) ? parsed.messages : [],
      reports: Array.isArray(parsed.reports) ? parsed.reports : [],
    }
  } catch {
    return emptyStore()
  }
}

function writeStore(next) {
  localStorage.setItem(LOCAL_KEY, JSON.stringify(next))
  for (const listener of listeners) listener()
}

function subscribeLocal(select, cb) {
  const run = () => cb(select(readStore()))
  listeners.add(run)
  queueMicrotask(run)
  return () => listeners.delete(run)
}

function db() {
  return getAccountsFirebase()?.db || null
}

/**
 * A guest account is an anonymous sign-in: it reads the public surfaces but has
 * no account behind it, so posting needs a real one. The rules refuse the write
 * either way; this turns the refusal into a sentence the reader can act on.
 */
function guestRefusal(user) {
  if (!user?.uid) return 'Sign in first.'
  if (user.anonymous === true) return 'Guest accounts can read. Sign in with an email to post.'
  return null
}

async function banMessage(userUid) {
  const firestore = db()
  if (!firestore || !userUid) return null
  try {
    const snap = await getDoc(doc(firestore, 'bans', userUid))
    if (snap.exists() && snap.data()?.active !== false) return 'This account is banned from posting.'
  } catch {
    return null
  }
  return null
}

export function conversationId(a, b) {
  return [String(a), String(b)].sort().join('__')
}

export const DISAPPEAR_CHOICES = Object.freeze([
  { id: '30s', label: '30 seconds', ms: 30 * 1000, short: true },
  { id: '45s', label: '45 seconds', ms: 45 * 1000, short: true },
  { id: '1m', label: '1 minute', ms: 60 * 1000, short: true },
  { id: '10m', label: '10 minutes', ms: 10 * 60 * 1000, short: true },
  { id: '30m', label: '30 minutes', ms: 30 * 60 * 1000, short: true },
  { id: '1h', label: '1 hour', ms: 60 * 60 * 1000, short: false },
  { id: '12h', label: '12 hours', ms: 12 * 60 * 60 * 1000, short: false },
  { id: '24h', label: '24 hours', ms: 24 * 60 * 60 * 1000, short: false },
  { id: '3d', label: '3 days', ms: 3 * 24 * 60 * 60 * 1000, short: false },
  { id: '7d', label: '7 days', ms: 7 * 24 * 60 * 60 * 1000, short: false },
  { id: '30d', label: '30 days', ms: 30 * 24 * 60 * 60 * 1000, short: false },
])

const MAX_DISAPPEAR_MS = DISAPPEAR_CHOICES[DISAPPEAR_CHOICES.length - 1].ms
const MIN_DISAPPEAR_MS = 30 * 1000
/** An attachment never stays longer than 90 days, whatever the chat timer says. */
export const MEDIA_MAX_MS = 90 * 24 * 60 * 60 * 1000
export const MEDIA_DEFAULT_MS = MEDIA_MAX_MS
/** One typing write per user per conversation, at most this often. */
const TYPING_WRITE_MS = 5000
/** A typing row counts as live for this long, so it hides on its own. */
export const TYPING_LIVE_MS = 6000
const purgeTried = new Set()
const typingWrites = new Map()

export function normalizeDisappearMs(value) {
  const ms = Number(value)
  if (!Number.isFinite(ms) || ms < MIN_DISAPPEAR_MS || ms > MAX_DISAPPEAR_MS) return 0
  return ms
}

/** A photo's own time-to-live: shorter if chosen, never above 90 days. */
export function normalizeMediaMs(value, fallback = MEDIA_DEFAULT_MS) {
  const ms = normalizeDisappearMs(value) || Number(fallback) || MEDIA_DEFAULT_MS
  return Math.min(ms, MEDIA_MAX_MS)
}

export function disappearLabel(ms) {
  const match = DISAPPEAR_CHOICES.find((choice) => choice.ms === Number(ms))
  return match?.label || ''
}

function messageIsLive(row, now = Date.now()) {
  return !row?.expiresAtMs || Number(row.expiresAtMs) > now
}

function purgeExpiredMessages(conversationIdValue, rows) {
  const now = Date.now()
  let expired = 0
  for (const row of rows) {
    if (messageIsLive(row, now) || !row?.id) continue
    const key = `${conversationIdValue}:${row.id}`
    if (purgeTried.has(key)) continue
    purgeTried.add(key)
    expired += 1
    if (row.media?.path) deleteChatMedia(row.media.path, row.media.size || 0)
    const firestore = db()
    if (!firestore) {
      const store = readStore()
      store.messages = store.messages.filter((item) => item.id !== row.id)
      writeStore(store)
      continue
    }
    deleteDoc(doc(firestore, 'conversations', conversationIdValue, 'messages', row.id)).catch(() => {})
  }
  // The badge used to be a counter that only ever went up: recount it whenever
  // a message disappears, so an expiry takes the unread count with it.
  if (expired) recountUnread(conversationIdValue).catch(() => {})
}

/**
 * Recompute both members' unread counts from the live messages. The conversation
 * id is the sorted uid pair, so this needs no read of the conversation itself.
 */
export async function recountUnread(conversationIdValue) {
  const members = String(conversationIdValue || '').split('__').filter(Boolean)
  if (members.length !== 2) return { ok: false }
  const now = Date.now()
  const firestore = db()
  if (!firestore) {
    const store = readStore()
    const convo = store.conversations.find((row) => row.id === conversationIdValue)
    const live = store.messages.filter((row) => row.conversationId === conversationIdValue && messageIsLive(row, now))
    const unread = {}
    for (const reader of members) {
      const since = Number(convo?.readAtMs?.[reader]) || 0
      unread[reader] = live.filter((row) => row.fromUid !== reader && Number(row.createdAtMs) > since).length
    }
    store.conversations = store.conversations.map((row) => (
      row.id === conversationIdValue ? { ...row, unread } : row
    ))
    writeStore(store)
    return { ok: true, unread }
  }
  const [convoSnap, messageSnap] = await Promise.all([
    getDoc(doc(firestore, 'conversations', conversationIdValue)).catch(() => null),
    getDocs(query(collection(firestore, 'conversations', conversationIdValue, 'messages'), limit(200))).catch(() => null),
  ])
  const convo = convoSnap?.exists?.() ? convoSnap.data() : {}
  const rows = messageSnap ? messageSnap.docs.map((row) => ({ id: row.id, ...row.data() })) : []
  const unread = {}
  for (const reader of members) {
    const since = Number(convo?.readAtMs?.[reader]) || 0
    unread[reader] = rows.filter((row) => (
      row.fromUid !== reader && messageIsLive(row, now) && Number(row.createdAtMs) > since
    )).length
  }
  await updateDoc(doc(firestore, 'conversations', conversationIdValue), { unread }).catch(() => {})
  return { ok: true, unread }
}

/** Create or refresh a two-person thread in Firebase before the first message. */
export async function openDirectConversation({ from, to }) {
  if (!from?.uid || !to?.uid || from.uid === to.uid) return { ok: false, error: 'Pick someone else.' }
  const id = conversationId(from.uid, to.uid)
  const now = Date.now()
  const members = {
    [from.uid]: { displayName: from.displayName || 'Anonymous', emoji: from.emoji || '◈', handle: personHandle(from) },
    [to.uid]: { displayName: to.displayName || 'Anonymous', emoji: to.emoji || '◈', handle: personHandle(to) },
  }
  const memberUids = [from.uid, to.uid].sort()
  const firestore = db()
  if (!firestore) {
    const store = readStore()
    let convo = store.conversations.find((row) => row.id === id)
    if (!convo) {
      convo = { id, memberUids, members, unread: { [from.uid]: 0, [to.uid]: 0 }, lastBody: '' }
      store.conversations.push(convo)
    } else {
      convo.members = { ...(convo.members || {}), ...members }
      convo.memberUids = memberUids
    }
    convo.updatedAtMs = now
    writeStore(store)
    return { ok: true, id }
  }
  await setDoc(doc(firestore, 'conversations', id), {
    kind: 'dm',
    memberUids,
    members,
    updatedAtMs: now,
    updatedAt: serverTimestamp(),
  }, { merge: true })
  return { ok: true, id }
}

export async function ensureStarterBoards() {
  // The starter boards are seeded by scripts/seed-starter-boards.mjs with the
  // Admin SDK. A browser used to write them, which meant any signed-in account
  // could create a board claiming createdBy 'starter'; this keeps the local copy
  // in step for a browser with no account database.
  const store = readStore()
  const ids = new Set(store.boards.map((board) => board.id))
  let changed = false
  for (const board of STARTER_BOARDS) {
    if (!ids.has(board.id)) {
      store.boards.push({ ...board, threadCount: 0, memberUids: [], memberCount: 0, createdAtMs: 0, createdBy: 'starter' })
      changed = true
    }
  }
  if (changed) writeStore(store)
}

export function subscribeBoards(cb) {
  const firestore = db()
  if (!firestore) return subscribeLocal((store) => store.boards, cb)
  return onSnapshot(collection(firestore, 'boards'), (snap) => {
    cb(snap.docs.map((row) => ({ id: row.id, ...row.data() })))
  }, () => cb([]))
}

export function subscribeThreads(boardId, cb) {
  const firestore = db()
  if (!firestore) {
    return subscribeLocal(
      (store) => store.threads
        .filter((thread) => thread.boardId === boardId)
        .sort((a, b) => (b.lastPostAtMs || 0) - (a.lastPostAtMs || 0)),
      cb,
    )
  }
  const q = query(
    collection(firestore, 'threads'),
    where('boardId', '==', boardId),
    orderBy('lastPostAtMs', 'desc'),
    limit(100),
  )
  return onSnapshot(q, (snap) => {
    cb(snap.docs.map((row) => ({ id: row.id, ...row.data() })))
  }, () => cb([]))
}

export function subscribeLatestThreads(cb) {
  const firestore = db()
  if (!firestore) {
    return subscribeLocal(
      (store) => [...store.threads].sort((a, b) => (b.lastPostAtMs || 0) - (a.lastPostAtMs || 0)).slice(0, 5),
      cb,
    )
  }
  const q = query(collection(firestore, 'threads'), orderBy('lastPostAtMs', 'desc'), limit(5))
  return onSnapshot(q, (snap) => {
    cb(snap.docs.map((row) => ({ id: row.id, ...row.data() })))
  }, () => cb([]))
}

export function subscribePosts(threadId, cb) {
  const firestore = db()
  if (!firestore) {
    return subscribeLocal(
      (store) => store.posts
        .filter((post) => post.threadId === threadId)
        .sort((a, b) => (a.createdAtMs || 0) - (b.createdAtMs || 0)),
      cb,
    )
  }
  const q = query(
    collection(firestore, 'posts'),
    where('threadId', '==', threadId),
    orderBy('createdAtMs', 'asc'),
    limit(200),
  )
  return onSnapshot(q, (snap) => {
    cb(snap.docs.map((row) => ({ id: row.id, ...row.data() })))
  }, () => cb([]))
}

function touchBoardLocal(store, boardId, patch) {
  store.boards = store.boards.map((board) => (board.id === boardId ? { ...board, ...patch } : board))
}

function authorTagline(author) {
  return String(author?.bulletinTagline || '').trim().slice(0, 80)
}

export async function loadUserProfile(uid) {
  if (!uid) return null
  const firestore = db()
  if (!firestore) return null
  try {
    const snap = await getDoc(doc(firestore, 'users', uid))
    return snap.exists() ? { uid: snap.id, ...snap.data() } : null
  } catch {
    return null
  }
}

export async function createBoard({ name, description, emoji, author }) {
  const guest = guestRefusal(author)
  if (guest) return { ok: false, error: guest }
  const blocked = await banMessage(author?.uid)
  if (blocked) return { ok: false, error: blocked }
  const board = {
    id: uid(),
    name: String(name || '').trim().slice(0, 80),
    description: String(description || '').trim().slice(0, 240),
    emoji: emoji || '▤',
    createdBy: author.uid,
    threadCount: 0,
    memberUids: [author.uid],
    memberCount: 1,
    createdAtMs: Date.now(),
  }
  if (!board.name) return { ok: false, error: 'Name the group.' }
  const firestore = db()
  if (!firestore) {
    const store = readStore()
    store.boards = [...store.boards, board]
    writeStore(store)
    return { ok: true, id: board.id }
  }
  await setDoc(doc(firestore, 'boards', board.id), { ...board, createdAt: serverTimestamp() })
  return { ok: true, id: board.id }
}

export async function createThread({ boardId, title, body, author }) {
  const guest = guestRefusal(author)
  if (guest) return { ok: false, error: guest }
  const blocked = await banMessage(author?.uid)
  if (blocked) return { ok: false, error: blocked }
  const now = Date.now()
  const thread = {
    id: uid(),
    boardId,
    title: String(title || '').trim().slice(0, 180),
    body: String(body || '').trim().slice(0, 12000),
    authorUid: author.uid,
    authorName: author.displayName || 'Anonymous',
    authorEmoji: author.emoji || '◈',
    authorTagline: authorTagline(author),
    sticky: false,
    replyCount: 0,
    createdAtMs: now,
    lastPostAtMs: now,
    lastAuthorName: author.displayName || 'Anonymous',
    lastAuthorUid: author.uid,
    lastEmoji: author.emoji || '◈',
  }
  if (!thread.title || !thread.body) return { ok: false, error: 'A thread needs a subject and a first post.' }
  const post = {
    id: `${thread.id}-op`,
    threadId: thread.id,
    boardId,
    body: thread.body,
    authorUid: author.uid,
    authorName: thread.authorName,
    authorEmoji: thread.authorEmoji,
    authorTagline: thread.authorTagline,
    createdAtMs: now,
    original: true,
  }
  const firestore = db()
  if (!firestore) {
    const store = readStore()
    store.threads = [thread, ...store.threads]
    store.posts = [...store.posts, post]
    const board = store.boards.find((item) => item.id === boardId)
    touchBoardLocal(store, boardId, {
      threadCount: (board?.threadCount || 0) + 1,
      lastPostAtMs: now,
      lastAuthorName: thread.authorName,
      lastAuthorUid: author.uid,
      lastEmoji: thread.authorEmoji,
      lastTitle: thread.title,
    })
    writeStore(store)
    return { ok: true, id: thread.id }
  }
  await setDoc(doc(firestore, 'threads', thread.id), { ...thread, createdAt: serverTimestamp() })
  await setDoc(doc(firestore, 'posts', post.id), { ...post, createdAt: serverTimestamp() })
  await updateDoc(doc(firestore, 'boards', boardId), {
    threadCount: increment(1),
    lastPostAtMs: now,
    lastAuthorName: thread.authorName,
    lastAuthorUid: author.uid,
    lastEmoji: thread.authorEmoji,
    lastTitle: thread.title,
  }).catch(() => {})
  return { ok: true, id: thread.id }
}

export async function addThreadPost({ thread, body, author }) {
  const guest = guestRefusal(author)
  if (guest) return { ok: false, error: guest }
  const blocked = await banMessage(author?.uid)
  if (blocked) return { ok: false, error: blocked }
  const text = String(body || '').trim().slice(0, 6000)
  if (!text) return { ok: false, error: 'Write a reply first.' }
  const now = Date.now()
  const post = {
    id: uid(),
    threadId: thread.id,
    boardId: thread.boardId,
    body: text,
    authorUid: author.uid,
    authorName: author.displayName || 'Anonymous',
    authorEmoji: author.emoji || '◈',
    authorTagline: authorTagline(author),
    createdAtMs: now,
    original: false,
  }
  const firestore = db()
  if (!firestore) {
    const store = readStore()
    store.posts = [...store.posts, post]
    store.threads = store.threads.map((item) => (
      item.id === thread.id
        ? { ...item, replyCount: (item.replyCount || 0) + 1, lastPostAtMs: now, lastAuthorName: post.authorName, lastAuthorUid: author.uid, lastEmoji: post.authorEmoji }
        : item
    ))
    touchBoardLocal(store, thread.boardId, {
      lastPostAtMs: now,
      lastAuthorName: post.authorName,
      lastAuthorUid: author.uid,
      lastEmoji: post.authorEmoji,
      lastTitle: thread.title,
    })
    writeStore(store)
    return { ok: true }
  }
  await setDoc(doc(firestore, 'posts', post.id), { ...post, createdAt: serverTimestamp() })
  await updateDoc(doc(firestore, 'threads', thread.id), {
    replyCount: increment(1),
    lastPostAtMs: now,
    lastAuthorName: post.authorName,
    lastAuthorUid: author.uid,
    lastEmoji: post.authorEmoji,
  }).catch(() => {})
  await updateDoc(doc(firestore, 'boards', thread.boardId), {
    lastPostAtMs: now,
    lastAuthorName: post.authorName,
    lastAuthorUid: author.uid,
    lastEmoji: post.authorEmoji,
    lastTitle: thread.title,
  }).catch(() => {})
  return { ok: true }
}

export async function setThreadSticky(thread, sticky) {
  const firestore = db()
  if (!firestore) {
    const store = readStore()
    store.threads = store.threads.map((item) => (item.id === thread.id ? { ...item, sticky } : item))
    writeStore(store)
    return
  }
  await updateDoc(doc(firestore, 'threads', thread.id), { sticky: Boolean(sticky) })
}

export async function joinBoard(boardId, user) {
  const guest = guestRefusal(user)
  if (guest) return { ok: false, error: guest }
  if (!boardId) return { ok: false, error: 'Pick a group first.' }
  const firestore = db()
  if (!firestore) {
    const store = readStore()
    store.boards = store.boards.map((board) => {
      if (board.id !== boardId) return board
      const members = Array.isArray(board.memberUids) ? board.memberUids : []
      if (members.includes(user.uid)) return board
      return { ...board, memberUids: [...members, user.uid], memberCount: members.length + 1 }
    })
    writeStore(store)
    return { ok: true }
  }
  try {
    const snap = await getDoc(doc(firestore, 'boards', boardId))
    const current = snap.exists() ? snap.data() : {}
    const members = Array.isArray(current.memberUids) ? current.memberUids : []
    if (members.includes(user.uid)) return { ok: true }
    await updateDoc(doc(firestore, 'boards', boardId), {
      memberUids: arrayUnion(user.uid),
      memberCount: increment(1),
    })
    return { ok: true }
  } catch (error) {
    return { ok: false, error: error.message || 'Could not join the group.' }
  }
}

export async function leaveBoard(boardId, user) {
  const guest = guestRefusal(user)
  if (guest) return { ok: false, error: guest }
  if (!boardId || !user?.uid) return { ok: false, error: 'Pick a group first.' }
  const firestore = db()
  if (!firestore) {
    const store = readStore()
    store.boards = store.boards.map((board) => {
      if (board.id !== boardId) return board
      const members = Array.isArray(board.memberUids) ? board.memberUids : []
      const next = members.filter((id) => id !== user.uid)
      return { ...board, memberUids: next, memberCount: Math.max(0, next.length) }
    })
    writeStore(store)
    return { ok: true }
  }
  try {
    const snap = await getDoc(doc(firestore, 'boards', boardId))
    const current = snap.exists() ? snap.data() : {}
    const members = Array.isArray(current.memberUids) ? current.memberUids : []
    if (!members.includes(user.uid)) return { ok: true }
    await updateDoc(doc(firestore, 'boards', boardId), {
      memberUids: arrayRemove(user.uid),
      memberCount: increment(-1),
    })
    return { ok: true }
  } catch (error) {
    return { ok: false, error: error.message || 'Could not leave the group.' }
  }
}

export function subscribeProfilePosts(ownerUid, cb) {
  if (!ownerUid) return () => {}
  const firestore = db()
  if (!firestore) {
    return subscribeLocal(
      (store) => store.profilePosts
        .filter((post) => post.ownerUid === ownerUid)
        .sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0)),
      cb,
    )
  }
  const q = query(
    collection(firestore, 'users', ownerUid, 'profile_posts'),
    where('ownerUid', '==', ownerUid),
    orderBy('createdAtMs', 'desc'),
    limit(50),
  )
  return onSnapshot(q, (snap) => {
    cb(snap.docs.map((row) => ({ id: row.id, ...row.data() })))
  }, () => cb([]))
}

export async function createProfilePost(author, item) {
  const guest = guestRefusal(author)
  if (guest) return { ok: false, error: guest }
  const blocked = await banMessage(author?.uid)
  if (blocked) return { ok: false, error: blocked }
  const thought = item.type === 'thought'
  const thoughtText = String(item.summary || item.title || '').trim().slice(0, 600)
  const post = {
    id: uid(),
    ownerUid: author.uid,
    authorName: author.displayName || 'Anonymous',
    authorEmoji: author.emoji || '◈',
    type: thought ? 'thought' : (item.type || 'article'),
    title: thought ? (thoughtText.slice(0, 180) || 'Thought') : String(item.title || 'Untitled').trim().slice(0, 180),
    summary: thought ? (thoughtText.length > 180 ? thoughtText : '') : String(item.summary || '').trim().slice(0, 600),
    sourceUrl: thought ? null : (item.url || null),
    parentId: item.parentId || null,
    lat: Number.isFinite(Number(item.lat)) ? Number(item.lat) : null,
    lon: Number.isFinite(Number(item.lon)) ? Number(item.lon) : null,
    createdAtMs: Date.now(),
  }
  const firestore = db()
  if (!firestore) {
    const store = readStore()
    store.profilePosts = [post, ...store.profilePosts]
    writeStore(store)
    return { ok: true, id: post.id }
  }
  await setDoc(doc(firestore, 'users', author.uid, 'profile_posts', post.id), { ...post, createdAt: serverTimestamp() })
  return { ok: true, id: post.id }
}

export async function deleteProfilePost(post) {
  const id = post?.id
  const ownerUid = String(post?.ownerUid || '')
  if (!id || !ownerUid) return { ok: false }
  const firestore = db()
  if (!firestore) {
    const store = readStore()
    store.profilePosts = store.profilePosts.filter((row) => row.id !== id && row.parentId !== id)
    writeStore(store)
    return { ok: true }
  }
  const posts = collection(firestore, 'users', ownerUid, 'profile_posts')
  const children = await getDocs(query(posts, where('parentId', '==', id)))
  await Promise.all(children.docs.map((row) => deleteDoc(row.ref)))
  await deleteDoc(doc(firestore, 'users', ownerUid, 'profile_posts', id))
  return { ok: true }
}

function canBeFound(user) {
  if (user?.anonymous === true) return user.discoverable === true
  return user?.discoverable !== false
}

function profileMatches(user, needle) {
  if (!needle) return true
  const handle = personHandle(user).toLowerCase()
  const number = personNumber(user)
  const hay = `${user.displayName || ''} ${handle} ${number} ${user.bulletinTagline || ''} ${user.bio || ''}`.toLowerCase()
  const q = needle.replace(/^@/, '').replace(/^#/, '')
  return hay.includes(needle) || hay.includes(q)
}

export async function searchDiscoverableUsers(text) {
  const raw = String(text || '').trim()
  const needle = raw.toLowerCase()
  const firestore = db()
  if (!firestore || !needle) return []
  const readDocs = (request) => request.catch(() => ({ docs: [] }))
  // The users list rule only lists accounts with `searchable == true`, so each
  // query carries that filter; the directory is not readable (or listable) without it.
  const listed = readDocs(getDocs(query(
    collection(firestore, 'users'),
    where('searchable', '==', true),
    where('discoverable', '==', true),
    limit(60),
  )))
  const exactName = readDocs(getDocs(query(
    collection(firestore, 'users'),
    where('searchable', '==', true),
    where('displayName', '==', raw),
    limit(8),
  )))
  const exactHandle = raw.startsWith('@')
    ? readDocs(getDocs(query(
      collection(firestore, 'users'),
      where('searchable', '==', true),
      where('handle', '==', raw),
      limit(8),
    )))
    : Promise.resolve({ docs: [] })
  const [listedSnap, nameSnap, handleSnap] = await Promise.all([listed, exactName, exactHandle])
  const byId = new Map()
  for (const snap of [listedSnap, nameSnap, handleSnap]) {
    snap.docs.forEach((row) => byId.set(row.id, { uid: row.id, ...row.data() }))
  }
  return [...byId.values()]
    .filter((user) => canBeFound(user) && profileMatches(user, needle))
    .slice(0, 12)
}

export function subscribeConversations(userUid, cb) {
  if (!userUid) return () => {}
  const firestore = db()
  if (!firestore) {
    return subscribeLocal(
      (store) => store.conversations
        .filter((row) => Array.isArray(row.memberUids) && row.memberUids.includes(userUid))
        .sort((a, b) => (b.updatedAtMs || 0) - (a.updatedAtMs || 0)),
      cb,
    )
  }
  const q = query(
    collection(firestore, 'conversations'),
    where('memberUids', 'array-contains', userUid),
    orderBy('updatedAtMs', 'desc'),
    limit(40),
  )
  return onSnapshot(q, (snap) => {
    cb(snap.docs.map((row) => ({ id: row.id, ...row.data() })))
  }, () => cb([]))
}

export function subscribeMessages(conversationIdValue, cb) {
  if (!conversationIdValue) return () => {}
  const firestore = db()
  if (!firestore) {
    return subscribeLocal(
      (store) => store.messages
        .filter((row) => row.conversationId === conversationIdValue)
        .sort((a, b) => (a.createdAtMs || 0) - (b.createdAtMs || 0)),
      (rows) => {
        queueMicrotask(() => purgeExpiredMessages(conversationIdValue, rows))
        cb(rows.filter((row) => messageIsLive(row)))
      },
    )
  }
  const q = query(
    collection(firestore, 'conversations', conversationIdValue, 'messages'),
    orderBy('createdAtMs', 'asc'),
    limit(200),
  )
  return onSnapshot(q, (snap) => {
    const rows = snap.docs.map((row) => ({ id: row.id, ...row.data() }))
    purgeExpiredMessages(conversationIdValue, rows)
    cb(rows.filter((row) => messageIsLive(row)))
  }, () => cb([]))
}

export async function sendDirectMessage({ from, to, body, item, photo, expiresInMs }) {
  if (!to?.uid || to.uid === from.uid) return { ok: false, error: 'Pick someone else.' }
  const text = String(body || '').trim().slice(0, 4000)
  const card = item?.title ? {
    title: String(item.title).slice(0, 180),
    summary: String(item.summary || '').slice(0, 300),
    url: item.url || null,
    type: item.type || 'article',
  } : null
  if (!text && !card && !photo) return { ok: false, error: 'Write a message.' }
  const id = conversationId(from.uid, to.uid)
  const now = Date.now()
  // An attachment keeps the 90-day ceiling; text keeps the chat's own timer.
  const ttl = photo ? normalizeMediaMs(expiresInMs) : normalizeDisappearMs(expiresInMs)
  const messageId = uid()
  const firestore = db()
  if (photo && !firestore) return { ok: false, error: 'Photos need the live account database.' }
  let media = null
  if (photo) {
    const uploaded = await uploadChatMedia({
      conversationId: id,
      messageId,
      file: photo,
      memberUids: [from.uid, to.uid],
      user: from,
      uploaderUid: from.uid,
      kind: 'image',
    })
    if (!uploaded.ok) return uploaded
    media = uploaded.media
  }
  const message = {
    id: messageId,
    conversationId: id,
    fromUid: from.uid,
    body: text || (card ? `Sent “${card.title}”` : '') || 'Photo',
    item: card,
    ...(media ? { media } : {}),
    createdAtMs: now,
    ...(ttl ? { expiresAtMs: now + ttl } : {}),
  }
  if (!firestore) {
    const store = readStore()
    let convo = store.conversations.find((row) => row.id === id)
    if (!convo) {
      convo = {
        id,
        memberUids: [from.uid, to.uid].sort(),
        members: {
          [from.uid]: { displayName: from.displayName, emoji: from.emoji || '◈', handle: personHandle(from) },
          [to.uid]: { displayName: to.displayName, emoji: to.emoji || '◈', handle: personHandle(to) },
        },
        unread: { [from.uid]: 0, [to.uid]: 0 },
      }
      store.conversations.push(convo)
    }
    convo.updatedAtMs = now
    convo.lastBody = message.body.slice(0, 140)
    convo.unread = { ...(convo.unread || {}), [to.uid]: (convo.unread?.[to.uid] || 0) + 1 }
    convo.box = { ...(convo.box || {}), [from.uid]: 'inbox', [to.uid]: 'inbox' }
    store.messages = [...store.messages, message]
    writeStore(store)
    return { ok: true, id }
  }
  const convoRef = doc(firestore, 'conversations', id)
  await setDoc(convoRef, {
    memberUids: [from.uid, to.uid].sort(),
    members: {
      [from.uid]: { displayName: from.displayName || 'Anonymous', emoji: from.emoji || '◈', handle: personHandle(from) },
      [to.uid]: { displayName: to.displayName || 'Anonymous', emoji: to.emoji || '◈', handle: personHandle(to) },
    },
    updatedAtMs: now,
    lastBody: message.body.slice(0, 140),
    updatedAt: serverTimestamp(),
  }, { merge: true })
  await updateDoc(convoRef, {
    [`unread.${to.uid}`]: increment(1),
    [`box.${from.uid}`]: 'inbox',
    [`box.${to.uid}`]: 'inbox',
  })
  await setDoc(doc(firestore, 'conversations', id, 'messages', message.id), {
    ...message,
    createdAt: serverTimestamp(),
  })
  return { ok: true, id }
}

export async function setConversationBox(conversationIdValue, userUid, box) {
  if (!conversationIdValue || !userUid) return { ok: false }
  const value = box === 'archived' || box === 'deleted' ? box : 'inbox'
  const firestore = db()
  if (!firestore) {
    const store = readStore()
    store.conversations = store.conversations.map((row) => (
      row.id === conversationIdValue
        ? { ...row, box: { ...(row.box || {}), [userUid]: value } }
        : row
    ))
    writeStore(store)
    return { ok: true }
  }
  await updateDoc(doc(firestore, 'conversations', conversationIdValue), {
    [`box.${userUid}`]: value,
  })
  return { ok: true }
}

/** Pin or unpin a chat in this account's own list. */
export async function pinConversation(conversationIdValue, userUid, pinned) {
  if (!conversationIdValue || !userUid) return { ok: false }
  const value = Boolean(pinned)
  const firestore = db()
  if (!firestore) {
    const store = readStore()
    store.conversations = store.conversations.map((row) => (
      row.id === conversationIdValue
        ? { ...row, pinned: { ...(row.pinned || {}), [userUid]: value } }
        : row
    ))
    writeStore(store)
    return { ok: true }
  }
  try {
    await updateDoc(doc(firestore, 'conversations', conversationIdValue), {
      [`pinned.${userUid}`]: value,
    })
    return { ok: true }
  } catch (error) {
    return { ok: false, error: error.message || 'Could not update the pin.' }
  }
}

/** Mute or unmute a chat: badges and push go quiet, the chat stays. */
export async function muteConversation(conversationIdValue, userUid, muted) {
  if (!conversationIdValue || !userUid) return { ok: false }
  const value = Boolean(muted)
  const firestore = db()
  if (!firestore) {
    const store = readStore()
    store.conversations = store.conversations.map((row) => (
      row.id === conversationIdValue
        ? { ...row, muted: { ...(row.muted || {}), [userUid]: value } }
        : row
    ))
    writeStore(store)
    return { ok: true }
  }
  try {
    await updateDoc(doc(firestore, 'conversations', conversationIdValue), {
      [`muted.${userUid}`]: value,
    })
    return { ok: true }
  } catch (error) {
    return { ok: false, error: error.message || 'Could not update the mute.' }
  }
}

export async function setConversationTimer(conversationIdValue, ms) {
  if (!conversationIdValue) return { ok: false }
  const ttl = normalizeDisappearMs(ms)
  const firestore = db()
  if (!firestore) {
    const store = readStore()
    store.conversations = store.conversations.map((row) => (
      row.id === conversationIdValue
        ? { ...row, disappearMs: ttl || null }
        : row
    ))
    writeStore(store)
    return { ok: true }
  }
  await updateDoc(doc(firestore, 'conversations', conversationIdValue), {
    disappearMs: ttl || deleteField(),
  })
  return { ok: true }
}

export async function markConversationRead(conversationIdValue, userUid) {
  const firestore = db()
  if (!firestore) {
    const store = readStore()
    store.conversations = store.conversations.map((row) => (
      row.id === conversationIdValue
        ? { ...row, unread: { ...(row.unread || {}), [userUid]: 0 } }
        : row
    ))
    writeStore(store)
    return
  }
  const now = Date.now()
  await updateDoc(doc(firestore, 'conversations', conversationIdValue), {
    [`unread.${userUid}`]: 0,
    [`readAtMs.${userUid}`]: now,
  }).catch(() => {})
}

/** One write per 5s while the composer changes; nothing while it is idle. */
export async function setTyping(conversationIdValue, userUid) {
  if (!conversationIdValue || !userUid) return
  const firestore = db()
  if (!firestore) return
  const key = `${conversationIdValue}:${userUid}`
  const last = typingWrites.get(key) || 0
  if (Date.now() - last < TYPING_WRITE_MS) return
  typingWrites.set(key, Date.now())
  await setDoc(doc(firestore, 'conversations', conversationIdValue, 'typing', userUid), {
    atMs: Date.now(),
    at: serverTimestamp(),
  }, { merge: true }).catch(() => {})
}

export async function clearTyping(conversationIdValue, userUid) {
  if (!conversationIdValue || !userUid) return
  typingWrites.delete(`${conversationIdValue}:${userUid}`)
  const firestore = db()
  if (!firestore) return
  await deleteDoc(doc(firestore, 'conversations', conversationIdValue, 'typing', userUid)).catch(() => {})
}

/** Live typing rows of the other member; stale ones hide on their own. */
export function subscribeTyping(conversationIdValue, cb) {
  if (!conversationIdValue) return () => {}
  const firestore = db()
  if (!firestore) return () => {}
  return onSnapshot(
    collection(firestore, 'conversations', conversationIdValue, 'typing'),
    (snap) => {
      const now = Date.now()
      cb(snap.docs
        .map((row) => ({ uid: row.id, ...row.data() }))
        .filter((row) => row.uid && now - (Number(row.atMs) || 0) < TYPING_LIVE_MS))
    },
    () => cb([]),
  )
}

/** A group, a public room or a request: one conversation model for all three. */
const GROUP_EMOJI = '👥'
const ROOM_EMOJI = '🌐'

function profileOf(user) {
  return {
    displayName: String(user?.displayName || 'Anonymous').slice(0, 80),
    emoji: String(user?.emoji || '◈').slice(0, 8),
    handle: personHandle(user),
    presence: String(user?.presence || 'offline'),
    bulletinTagline: String(user?.bulletinTagline || '').slice(0, 120),
  }
}

function membersOf(list) {
  const out = {}
  for (const user of list || []) {
    if (!user?.uid) continue
    out[user.uid] = profileOf(user)
  }
  return out
}

/** Make a group chat with two or more people, including yourself. */
export async function createGroupConversation({ from, members = [], name, emoji = GROUP_EMOJI }) {
  const title = String(name || '').trim().slice(0, 80)
  if (!from?.uid) return { ok: false, error: 'Sign in to make a group.' }
  const others = (Array.isArray(members) ? members : []).filter((row) => row?.uid && row.uid !== from.uid)
  if (!title) return { ok: false, error: 'Give the group a name.' }
  if (!others.length) return { ok: false, error: 'Pick at least one person for the group.' }
  const unique = []
  const seen = new Set([from.uid])
  for (const row of others) {
    if (seen.has(row.uid)) continue
    seen.add(row.uid)
    unique.push(row)
  }
  const id = `group_${uid()}`
  const memberUids = [from.uid, ...unique.map((row) => row.uid)].sort()
  const membersMap = membersOf([from, ...unique])
  const now = Date.now()
  const unread = Object.fromEntries(memberUids.map((row) => [row, 0]))
  const box = Object.fromEntries(memberUids.map((row) => [row, 'inbox']))
  const docData = {
    kind: 'group',
    name: title,
    emoji: String(emoji || GROUP_EMOJI).slice(0, 8),
    memberUids,
    members: membersMap,
    createdBy: from.uid,
    unread,
    box,
    lastBody: '',
    updatedAtMs: now,
  }
  const firestore = db()
  if (!firestore) {
    const store = readStore()
    store.conversations.push({ id, ...docData })
    writeStore(store)
    return { ok: true, id }
  }
  try {
    await setDoc(doc(firestore, 'conversations', id), { ...docData, createdAt: serverTimestamp(), updatedAt: serverTimestamp() })
    await setDoc(doc(firestore, 'conversations', id), { memberUids, members: membersMap }, { merge: true })
    return { ok: true, id }
  } catch (error) {
    return { ok: false, error: error.message || 'Could not make that group.' }
  }
}

/** A public room anyone can read and any signed-in account can post in. */
export async function createPublicRoom({ from, name, description = '', emoji = ROOM_EMOJI }) {
  const title = String(name || '').trim().slice(0, 80)
  if (!from?.uid) return { ok: false, error: 'Sign in to make a room.' }
  if (!title) return { ok: false, error: 'Give the room a name.' }
  const id = `room_${uid()}`
  const now = Date.now()
  const docData = {
    kind: 'room',
    visibility: 'public',
    name: title,
    description: String(description || '').trim().slice(0, 300),
    emoji: String(emoji || ROOM_EMOJI).slice(0, 8),
    memberUids: [from.uid],
    members: membersOf([from]),
    createdBy: from.uid,
    unread: { [from.uid]: 0 },
    box: { [from.uid]: 'inbox' },
    lastBody: '',
    updatedAtMs: now,
  }
  const firestore = db()
  if (!firestore) {
    const store = readStore()
    store.conversations.push({ id, ...docData })
    writeStore(store)
    return { ok: true, id }
  }
  try {
    await setDoc(doc(firestore, 'conversations', id), { ...docData, createdAt: serverTimestamp(), updatedAt: serverTimestamp() })
    return { ok: true, id }
  } catch (error) {
    return { ok: false, error: error.message || 'Could not make that room.' }
  }
}

/** Every public room, newest activity first. */
export function subscribePublicRooms(cb) {
  const firestore = db()
  if (!firestore) {
    return subscribeLocal(
      (store) => store.conversations
        .filter((row) => row.kind === 'room' && row.visibility === 'public')
        .sort((a, b) => (b.updatedAtMs || 0) - (a.updatedAtMs || 0)),
      cb,
    )
  }
  const q = query(
    collection(firestore, 'conversations'),
    where('kind', '==', 'room'),
    where('visibility', '==', 'public'),
    orderBy('updatedAtMs', 'desc'),
    limit(50),
  )
  return onSnapshot(q, (snap) => {
    cb(snap.docs.map((row) => ({ id: row.id, ...row.data() })))
  }, () => cb([]))
}

export async function joinPublicRoom(conversationIdValue, user) {
  if (!conversationIdValue || !user?.uid) return { ok: false, error: 'Sign in to join a room.' }
  const firestore = db()
  if (!firestore) {
    const store = readStore()
    store.conversations = store.conversations.map((row) => {
      if (row.id !== conversationIdValue) return row
      const memberUids = [...new Set([...(row.memberUids || []), user.uid])]
      return {
        ...row,
        memberUids,
        members: { ...(row.members || {}), [user.uid]: profileOf(user) },
        box: { ...(row.box || {}), [user.uid]: 'inbox' },
        unread: { ...(row.unread || {}), [user.uid]: 0 },
      }
    })
    writeStore(store)
    return { ok: true }
  }
  try {
    await updateDoc(doc(firestore, 'conversations', conversationIdValue), {
      memberUids: arrayUnion(user.uid),
      [`members.${user.uid}`]: profileOf(user),
      [`box.${user.uid}`]: 'inbox',
      [`unread.${user.uid}`]: 0,
    })
    return { ok: true }
  } catch (error) {
    return { ok: false, error: error.message || 'Could not join that room.' }
  }
}

export async function acceptConversationRequest(conversationIdValue, userUid) {
  if (!conversationIdValue || !userUid) return { ok: false }
  const firestore = db()
  if (!firestore) {
    const store = readStore()
    store.conversations = store.conversations.map((row) => (
      row.id === conversationIdValue
        ? { ...row, requests: { ...(row.requests || {}), [userUid]: false }, box: { ...(row.box || {}), [userUid]: 'inbox' } }
        : row
    ))
    writeStore(store)
    return { ok: true }
  }
  await updateDoc(doc(firestore, 'conversations', conversationIdValue), {
    [`requests.${userUid}`]: false,
    [`box.${userUid}`]: 'inbox',
  }).catch(() => {})
  return { ok: true }
}

export async function declineConversationRequest(conversationIdValue, userUid) {
  if (!conversationIdValue || !userUid) return { ok: false }
  const firestore = db()
  if (!firestore) {
    const store = readStore()
    store.conversations = store.conversations.map((row) => (
      row.id === conversationIdValue
        ? { ...row, requests: { ...(row.requests || {}), [userUid]: false }, box: { ...(row.box || {}), [userUid]: 'archived' } }
        : row
    ))
    writeStore(store)
    return { ok: true }
  }
  await updateDoc(doc(firestore, 'conversations', conversationIdValue), {
    [`requests.${userUid}`]: false,
    [`box.${userUid}`]: 'archived',
  }).catch(() => {})
  return { ok: true }
}

/** Add or take back one reaction on a message. */
export async function toggleReaction(conversationIdValue, messageId, emoji, userUid) {
  const clean = String(emoji || '').trim().slice(0, 8)
  if (!conversationIdValue || !messageId || !clean || !userUid) return { ok: false }
  const firestore = db()
  if (!firestore) {
    const store = readStore()
    let next = []
    store.messages = store.messages.map((row) => {
      if (row.id !== messageId || row.conversationId !== conversationIdValue) return row
      const reactions = { ...(row.reactions || {}) }
      const uids = Array.isArray(reactions[clean]) ? [...reactions[clean]] : []
      const at = uids.indexOf(userUid)
      if (at >= 0) uids.splice(at, 1)
      else uids.push(userUid)
      if (uids.length) reactions[clean] = uids
      else delete reactions[clean]
      next = reactions
      return { ...row, reactions }
    })
    writeStore(store)
    return { ok: true, reactions: next }
  }
  try {
    const ref = doc(firestore, 'conversations', conversationIdValue, 'messages', messageId)
    const snap = await getDoc(ref)
    const current = snap.exists() ? (snap.data()?.reactions || {}) : {}
    const reactions = { ...current }
    const uids = Array.isArray(reactions[clean]) ? [...reactions[clean]] : []
    const at = uids.indexOf(userUid)
    if (at >= 0) uids.splice(at, 1)
    else uids.push(userUid)
    if (uids.length) reactions[clean] = uids
    else delete reactions[clean]
    await updateDoc(ref, { reactions })
    return { ok: true, reactions }
  } catch (error) {
    return { ok: false, error: error.message || 'Could not react.' }
  }
}

/**
 * Send in any conversation: a direct chat, a group or a public room.
 * Photos, files and voice notes upload beside the message; text may be empty
 * when there is an attachment or an item card.
 */
export async function sendConversationMessage({
  from,
  conversation,
  body,
  item,
  photo,
  file,
  voice,
  expiresInMs,
  request = false,
}) {
  if (!from?.uid || !conversation?.id) return { ok: false, error: 'Pick a chat first.' }
  const text = String(body || '').trim().slice(0, 4000)
  const card = item?.title ? {
    title: String(item.title).slice(0, 180),
    summary: String(item.summary || '').slice(0, 300),
    url: item.url || null,
    type: item.type || 'article',
  } : null
  const attachment = photo || file || voice || null
  if (!text && !card && !attachment) return { ok: false, error: 'Write a message.' }
  const id = conversation.id
  const now = Date.now()
  const memberUids = [...new Set([...(conversation.memberUids || []), from.uid].filter(Boolean))].sort()
  const kind = conversation.kind === 'group' || conversation.kind === 'room' ? conversation.kind : 'dm'
  const isRoom = kind === 'room'
  const ttl = attachment ? normalizeMediaMs(expiresInMs) : normalizeDisappearMs(expiresInMs)
  const messageId = uid()
  const firestore = db()
  if (attachment && !firestore) return { ok: false, error: 'Photos, files and voice notes need the live account database.' }
  let media = null
  if (attachment) {
    const uploadKind = photo ? 'image' : voice ? 'voice' : 'file'
    const uploaded = await uploadChatMedia({
      conversationId: id,
      messageId,
      file: attachment,
      memberUids: [from.uid, ...memberUids.filter((row) => row !== from.uid)],
      kind: uploadKind,
      name: attachment.name || (photo ? 'Photo.jpg' : ''),
      durationMs: Number(voice?.durationMs) || 0,
      uploaderUid: from.uid,
      user: from,
    })
    if (!uploaded.ok) return uploaded
    media = uploaded.media
  }
  const fallbackBody = photo ? 'Photo' : voice ? 'Voice note' : file ? `File: ${file.name || 'Attachment'}` : (card ? `Sent “${card.title}”` : '')
  // A direct message or private group is encrypted for every member; a public
  // room stays plaintext, and a member without a key keeps the chat plaintext
  // so nobody is handed a message they cannot open.
  let envelope = null
  if (firestore && !isRoom) {
    try {
      envelope = await encryptForMembers({ text: text || fallbackBody, members: memberUids, sender: from })
    } catch {
      envelope = null
    }
  }
  const visibleBody = envelope ? E2EE_PLACEHOLDER : (text || fallbackBody)
  const message = {
    id: messageId,
    conversationId: id,
    fromUid: from.uid,
    senderName: String(from.displayName || 'Anonymous').slice(0, 80),
    senderEmoji: String(from.emoji || '◈').slice(0, 8),
    senderHandle: personHandle(from),
    body: visibleBody,
    ...(envelope ? { e2ee: envelope } : {}),
    ...(card ? { item: card } : {}),
    ...(media ? { media } : {}),
    createdAtMs: now,
    ...(ttl ? { expiresAtMs: now + ttl } : {}),
  }
  if (!firestore) {
    const store = readStore()
    let convo = store.conversations.find((row) => row.id === id)
    if (!convo) {
      convo = {
        id,
        kind,
        memberUids,
        members: membersOf([from]),
        unread: {},
        box: {},
        name: conversation.name || 'Chat',
      }
      store.conversations.push(convo)
    }
    convo.updatedAtMs = now
    convo.lastBody = message.body.slice(0, 140)
    convo.lastSender = message.senderName
    convo.unread = { ...(convo.unread || {}) }
    for (const uidValue of memberUids) {
      if (uidValue !== from.uid) convo.unread[uidValue] = (convo.unread[uidValue] || 0) + 1
    }
    convo.box = { ...(convo.box || {}), [from.uid]: 'inbox' }
    store.messages = [...store.messages, message]
    writeStore(store)
    return { ok: true, id, messageId }
  }
  const convoRef = doc(firestore, 'conversations', id)
  try {
    await setDoc(convoRef, {
      kind,
      ...(kind === 'room' ? { visibility: 'public', name: String(conversation.name || 'Room').slice(0, 80), emoji: String(conversation.emoji || ROOM_EMOJI).slice(0, 8), description: String(conversation.description || '').slice(0, 300) } : {}),
      ...(kind === 'group' ? { name: String(conversation.name || 'Group').slice(0, 80), emoji: String(conversation.emoji || GROUP_EMOJI).slice(0, 8) } : {}),
      memberUids,
      createdBy: conversation.createdBy || from.uid,
      updatedAtMs: now,
      lastBody: message.body.slice(0, 140),
      lastSender: message.senderName,
      updatedAt: serverTimestamp(),
    }, { merge: true })
    const extra = {
      [`box.${from.uid}`]: 'inbox',
      [`members.${from.uid}`]: profileOf(from),
    }
    for (const uidValue of memberUids) {
      if (uidValue === from.uid) continue
      if (!isRoom) extra[`unread.${uidValue}`] = increment(1)
    }
    if (request && kind === 'dm' && memberUids.length === 2) {
      const other = memberUids.find((row) => row !== from.uid)
      if (other) extra[`requests.${other}`] = true
    }
    await updateDoc(convoRef, extra)
    await setDoc(doc(firestore, 'conversations', id, 'messages', message.id), {
      ...message,
      createdAt: serverTimestamp(),
    })
    return { ok: true, id, messageId }
  } catch (error) {
    return { ok: false, error: error.message || 'The message did not go through.' }
  }
}

export async function fileReport({ reporter, reason, note, item, suggestedScore }) {
  const guest = guestRefusal(reporter)
  if (guest) return { ok: false, error: guest }
  const report = {
    id: uid(),
    reporterUid: reporter.uid,
    reporterName: reporter.displayName || 'Anonymous',
    reason,
    suggestedScore: Number.isFinite(Number(suggestedScore)) ? Number(suggestedScore) : null,
    note: String(note || '').trim().slice(0, 2000),
    target: {
      type: item?.type || 'site',
      title: String(item?.title || 'Site').slice(0, 180),
      url: item?.url || null,
      summary: String(item?.summary || '').slice(0, 300),
    },
    createdAtMs: Date.now(),
  }
  if (!['broken', 'misleading', 'false', 'score'].includes(report.reason)) return { ok: false, error: 'Pick a reason.' }
  const firestore = db()
  if (!firestore) {
    const store = readStore()
    store.reports = [report, ...store.reports]
    writeStore(store)
    return { ok: true }
  }
  await setDoc(doc(firestore, 'reports', report.id), { ...report, createdAt: serverTimestamp() })
  return { ok: true }
}

export async function markReportReviewed(reportId) {
  if (!reportId) return { ok: false }
  const firestore = db()
  if (!firestore) return { ok: false, error: 'Reports need the live account database.' }
  await updateDoc(doc(firestore, 'reports', reportId), { status: 'reviewed', reviewedAtMs: Date.now() })
  return { ok: true }
}

export function subscribeReports(cb) {
  const firestore = db()
  if (!firestore) return subscribeLocal((store) => store.reports, cb)
  const q = query(collection(firestore, 'reports'), orderBy('createdAtMs', 'desc'), limit(100))
  return onSnapshot(q, (snap) => {
    cb(snap.docs.map((row) => ({ id: row.id, ...row.data() })))
  }, () => cb([]))
}

export async function deleteOwnedContent(ownerUid) {
  const firestore = db()
  if (!firestore) {
    const store = readStore()
    store.profilePosts = store.profilePosts.filter((post) => post.ownerUid !== ownerUid)
    writeStore(store)
    return
  }
  // Remove the account's Storage files first: removing the user document drops
  // the avatar path and album list that the cleanup needs.
  const cleanup = await import('./mediaCleanup')
  await cleanup.deleteOwnedMedia(ownerUid).catch(() => {})
  // The profile's posts, albums, photos and wall comments live under the user
  // document, so they are removed here with it, together with the pal links on
  // both sides of every pair.
  const owned = collection(firestore, 'users', ownerUid, 'profile_posts')
  const posts = await getDocs(owned).catch(() => null)
  await Promise.all((posts?.docs || []).map((row) => deleteDoc(row.ref).catch(() => {})))
  const comments = await getDocs(collection(firestore, 'users', ownerUid, 'comments')).catch(() => null)
  await Promise.all((comments?.docs || []).map((row) => deleteDoc(row.ref).catch(() => {})))
  const albums = await getDocs(collection(firestore, 'users', ownerUid, 'albums')).catch(() => null)
  for (const album of albums?.docs || []) {
    const photos = await getDocs(collection(firestore, 'users', ownerUid, 'albums', album.id, 'photos')).catch(() => null)
    await Promise.all((photos?.docs || []).map((row) => deleteDoc(row.ref).catch(() => {})))
    await deleteDoc(album.ref).catch(() => {})
  }
  const pals = await getDocs(collection(firestore, 'users', ownerUid, 'pals')).catch(() => null)
  for (const pal of pals?.docs || []) {
    await deleteDoc(doc(firestore, 'users', pal.id, 'pals', ownerUid)).catch(() => {})
    await deleteDoc(pal.ref).catch(() => {})
  }
  const saved = await getDocs(query(collection(firestore, 'saved_items'), where('ownerUid', '==', ownerUid))).catch(() => null)
  await Promise.all((saved?.docs || []).map((row) => deleteDoc(row.ref).catch(() => {})))
  await deleteDoc(doc(firestore, 'users', ownerUid)).catch(() => {})
}

export const REPORT_CLIPS_KEY = 'supermap_report_clips'

export function queueReportClip(item) {
  let clips = []
  try { clips = JSON.parse(localStorage.getItem(REPORT_CLIPS_KEY) || '[]') } catch { clips = [] }
  if (!Array.isArray(clips)) clips = []
  clips.push({
    title: item.title || 'Untitled',
    summary: item.summary || '',
    url: item.url || '',
    lat: item.lat ?? null,
    lon: item.lon ?? null,
    type: item.type || 'article',
    at: Date.now(),
  })
  localStorage.setItem(REPORT_CLIPS_KEY, JSON.stringify(clips))
}
