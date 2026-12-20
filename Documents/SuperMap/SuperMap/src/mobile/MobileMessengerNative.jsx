/**
 * Hosts the native SwiftUI Messenger on the iPhone wrapper.
 *
 * The web app keeps Firebase auth, the conversation rows, the groups, public
 * rooms, requests and the send path. This component stays mounted behind the
 * native view, hands it a full snapshot on every change and runs each action
 * through the same account functions the page uses.
 */
import { useEffect, useRef } from 'react'
import { registerPlugin } from '@capacitor/core'
import {
  acceptConversationRequest,
  clearTyping,
  conversationId,
  declineConversationRequest,
  joinPublicRoom,
  loadUserProfile,
  markConversationRead,
  openDirectConversation,
  searchDiscoverableUsers,
  sendConversationMessage,
  setConversationBox,
  setConversationTimer,
  setTyping,
  createGroupConversation,
  createPublicRoom,
  subscribeConversations,
  subscribeMessages,
  subscribePublicRooms,
  subscribeTyping,
  toggleReaction,
} from '../features/accounts/socialData'
import { personHandle } from '../features/accounts/accountIdentity'
import { palsOf } from '../features/accounts/pals'
import { useSuperMapAccount } from '../features/accounts/SuperMapAccounts'
import { isNativeApp } from '../lib/nativePlatform'
import { subscribeStorageBudget } from '../lib/storageBudget'

const GoodPhone = registerPlugin('GoodPhone')

function plainPerson(person) {
  if (!person?.uid) return null
  const handle = person.handle || personHandle({ uid: person.uid, handle: person.handle })
  const name = String(person.displayName || '').trim()
  return {
    uid: person.uid,
    displayName: name && name.toLowerCase() !== 'anonymous' ? name : (handle || 'Member'),
    emoji: person.emoji || '◈',
    handle,
    presence: person.presence || 'offline',
    bulletinTagline: person.bulletinTagline || person.tagline || '',
    bio: person.bio || '',
    photoURL: person.photoURL || '',
  }
}

function plainMembers(row, profiles = null) {
  const out = {}
  const members = row.members && typeof row.members === 'object' ? row.members : {}
  const ids = new Set([...Object.keys(members), ...(Array.isArray(row.memberUids) ? row.memberUids : [])])
  for (const id of ids) {
    const value = members[id] || {}
    const profile = profiles?.get?.(id) || null
    const handle = value.handle || profile?.handle || personHandle({ uid: id })
    const rawName = String(value.displayName || '').trim()
    const fallbackName = String(profile?.displayName || '').trim()
    const name = rawName && rawName.toLowerCase() !== 'anonymous'
      ? rawName
      : (fallbackName && fallbackName.toLowerCase() !== 'anonymous' ? fallbackName : handle)
    out[id] = {
      displayName: name,
      emoji: (value.emoji && value.emoji !== '◈' ? value.emoji : '') || profile?.emoji || value.emoji || '◈',
      handle,
      presence: profile?.presence || value.presence || 'offline',
      bulletinTagline: profile?.bulletinTagline || value.bulletinTagline || '',
      bio: profile?.bio || '',
      photoURL: profile?.photoURL || value.photoURL || '',
    }
  }
  return out
}

function plainConversation(row, uid, options = {}) {
  const kind = ['group', 'room'].includes(row.kind) ? row.kind : 'dm'
  const memberUids = Array.isArray(row.memberUids) ? row.memberUids.map(String) : []
  const members = plainMembers(row, options.profiles || null)
  const otherUid = memberUids.find((id) => id !== uid) || null
  const other = otherUid ? (members[otherUid] || {}) : {}
  const publicRoom = kind === 'room' && (row.visibility === 'public' || row.public === true)
  const joined = kind === 'room' ? memberUids.includes(uid) : true
  const name = kind === 'dm' ? (other.displayName || other.handle || 'Member') : (row.name || (kind === 'room' ? 'Public room' : 'Group chat'))
  const requests = row.requests && typeof row.requests === 'object' ? row.requests : {}
  const readAtMs = row.readAtMs && typeof row.readAtMs === 'object' ? row.readAtMs : {}
  const unread = row.unread && typeof row.unread === 'object' ? Number(row.unread[uid] || 0) : Number(row.unread || 0)
  return {
    id: String(row.id || options.id || ''),
    name: String(name),
    emoji: kind === 'dm' ? (other.emoji || '◈') : (row.emoji || (kind === 'room' ? '🌐' : '👥')),
    handle: kind === 'dm' ? (other.handle || personHandle({ uid: otherUid || '' })) : '',
    presence: other.presence || 'offline',
    tagline: other.bulletinTagline || '',
    lastBody: String(row.lastBody || ''),
    lastSender: String(row.lastSender || ''),
    updatedMs: Number(row.updatedAtMs || 0),
    unread: Number.isFinite(unread) ? unread : 0,
    kind,
    description: String(row.description || ''),
    public: publicRoom,
    joined,
    request: requests[uid] === true,
    memberCount: memberUids.length || Object.keys(members).length,
    members: Object.entries(members)
      .filter(([id]) => id !== uid)
      .map(([id, value]) => plainPerson({ uid: id, ...value }))
      .filter(Boolean),
    readAtMs,
    createdBy: String(row.createdBy || ''),
    archived: row.archived === true || row.box?.[uid] === 'archived',
    disappearMs: Number(row.disappearMs || 0),
  }
}

function plainMessage(row, uid, conversation) {
  const media = row.media && typeof row.media === 'object' ? row.media : null
  const sender = conversation?.members?.find((person) => person.uid === row.fromUid)
  const reactions = {}
  if (row.reactions && typeof row.reactions === 'object') {
    for (const [emoji, uids] of Object.entries(row.reactions)) {
      if (Array.isArray(uids) && uids.length) reactions[emoji] = uids.map(String)
    }
  }
  return {
    id: row.id,
    conversationId: row.conversationId || conversation?.id || '',
    fromUid: row.fromUid || '',
    senderName: row.senderName || sender?.displayName || sender?.handle || 'Member',
    senderEmoji: row.senderEmoji || sender?.emoji || '◈',
    body: row.body || '',
    mine: row.fromUid === uid,
    createdMs: row.createdAtMs || 0,
    item: row.item ? { title: row.item.title || '' } : {},
    media: media ? {
      url: media.url || '',
      path: media.path || '',
      kind: media.kind || 'image',
      name: media.name || '',
      size: Number(media.size || 0),
      durationMs: Number(media.durationMs || 0),
      mime: media.mime || '',
    } : {},
    reactions,
  }
}

function mimeOf(kind, fallback) {
  if (kind === 'image') return 'image/jpeg'
  if (kind === 'voice') return 'audio/mp4'
  return fallback || 'application/octet-stream'
}

function fileFromBase64(base64, name, mime) {
  const binary = atob(String(base64 || ''))
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  const file = new File([bytes], name || 'Attachment', { type: mime })
  return file
}

export default function MobileMessengerNative() {
  const { user, messageDraft, closeMessages, openPublicProfile } = useSuperMapAccount()
  const uid = user?.uid || null
  const draftRef = useRef(null)
  const openDraftRef = useRef(null)
  const openProfileRef = useRef(null)
  const userRef = useRef(user)
  const budgetRef = useRef(null)
  const pushRef = useRef(null)
  draftRef.current = messageDraft || null
  userRef.current = user

  useEffect(() => {
    if (!user) { budgetRef.current = null; return undefined }
    return subscribeStorageBudget(user, (snapshot) => {
      budgetRef.current = snapshot
      pushRef.current?.()
    })
  }, [user])

  useEffect(() => {
    const meUser = userRef.current
    if (!isNativeApp() || !uid || !meUser) return undefined

    let alive = true
    let listener = null
    let stopConversations = null
    let stopRooms = null
    let stopMessages = null
    let stopTyping = null
    let presented = false
    let searchSeq = 0
    let activeId = null
    let activeConversation = null
    let activeRow = null

    const me = {
      uid,
      displayName: meUser.displayName || 'You',
      emoji: meUser.emoji || '◈',
      handle: personHandle(meUser),
    }
    const state = {
      conversations: [],
      rooms: [],
      messages: [],
      people: [],
      activeId: null,
      error: '',
      searching: false,
      typing: [],
    }
    const partners = new Map()
    const rawConversations = new Map()
    const rawRooms = new Map()
    const typingRows = { list: [] }
    const profileCache = new Map()
    const profileAsked = new Set()
    let lastMessageRows = []
    let refreshing = false

    function enrichedRow(row) {
      return { ...row, members: plainMembers(row, profileCache) }
    }

    function ensureProfiles(row) {
      for (const id of row?.memberUids || []) {
        if (!id || id === uid) continue
        const existing = row.members?.[id] || {}
        const hasName = existing.displayName && String(existing.displayName).toLowerCase() !== 'anonymous'
        if (hasName && existing.emoji && existing.emoji !== '◈') continue
        if (profileAsked.has(id)) continue
        profileAsked.add(id)
        loadUserProfile(id).then((profile) => {
          if (!alive || !profile) return
          profileCache.set(id, profile)
          refreshLists()
        }).catch(() => {})
      }
    }

    function refreshLists() {
      if (!alive || refreshing) return
      refreshing = true
      state.conversations = [...rawConversations.values()].map((row) => plainConversation(enrichedRow(row), uid, { profiles: profileCache }))
      state.rooms = [...rawRooms.values()].map((row) => plainConversation(enrichedRow(row), uid, { profiles: profileCache }))
      if (activeId) {
        const row = rawConversations.get(activeId) || rawRooms.get(activeId) || null
        if (row) {
          activeRow = enrichedRow(row)
          activeConversation = plainConversation(activeRow, uid, { profiles: profileCache })
          state.messages = (lastMessageRows || []).map((item) => plainMessage(item, uid, activeConversation))
        }
      }
      refreshing = false
      push()
    }

    function isPal(targetUid) {
      try {
        return palsOf(meUser).includes(targetUid)
      } catch {
        return false
      }
    }

    function payload() {
      return {
        me,
        conversations: state.conversations,
        rooms: state.rooms,
        messages: state.messages,
        people: state.people,
        activeId: state.activeId,
        error: state.error,
        searching: state.searching,
        typing: state.typing,
        budget: budgetRef.current
          ? {
            canUpload: Boolean(budgetRef.current.canUpload),
            paused: Boolean(budgetRef.current.paused),
            ownerOverride: Boolean(budgetRef.current.ownerOverride),
            message: String(budgetRef.current.message || ''),
          }
          : null,
      }
    }

    function push() {
      if (!alive) return
      const data = payload()
      if (!presented) {
        presented = true
        GoodPhone.presentMessenger({ data }).catch(() => {})
      } else {
        GoodPhone.updateMessenger({ data }).catch(() => {})
      }
    }
    pushRef.current = push

    function remember(row) {
      const otherUid = (row.memberUids || []).find((id) => id !== uid)
      if (!otherUid) return
      const member = row.members?.[otherUid] || {}
      partners.set(row.id, {
        uid: otherUid,
        displayName: member.displayName && member.displayName !== 'Anonymous' ? member.displayName : (member.handle || otherUid),
        emoji: member.emoji || '◈',
        handle: member.handle || personHandle({ uid: otherUid }),
        photoURL: member.photoURL || '',
      })
    }

    function refreshTypingNames() {
      const convo = activeConversation
      state.typing = (typingRows.list || [])
        .filter((row) => row.uid !== uid)
        .map((row) => {
          const member = convo?.members?.find((person) => person.uid === row.uid)
          return member?.displayName || 'Someone'
        })
        .slice(0, 4)
    }

    function setActive(id) {
      stopMessages?.()
      stopMessages = null
      stopTyping?.()
      stopTyping = null
      typingRows.list = []
      const next = id || null
      activeId = next
      activeRow = null
      activeConversation = null
      state.activeId = next
      state.messages = []
      state.error = ''
      state.typing = []
      if (!next) {
        push()
        return
      }
      const row = rawConversations.get(next) || rawRooms.get(next) || null
      if (row) ensureProfiles(row)
      activeRow = row ? enrichedRow(row) : null
      activeConversation = activeRow
        ? plainConversation(activeRow, uid, { profiles: profileCache })
        : state.conversations.find((item) => item.id === next) || state.rooms.find((item) => item.id === next) || null
      markConversationRead(next, uid).catch(() => {})
      stopMessages = subscribeMessages(next, (rows) => {
        if (!alive || activeId !== next) return
        lastMessageRows = Array.isArray(rows) ? rows : []
        state.messages = lastMessageRows.map((row) => plainMessage(row, uid, activeConversation))
        push()
      })
      stopTyping = subscribeTyping(next, (rows) => {
        if (!alive || activeId !== next) return
        typingRows.list = Array.isArray(rows) ? rows : []
        refreshTypingNames()
        push()
      })
      push()
    }

    async function openPerson(raw) {
      const person = plainPerson(raw)
      if (!person || person.uid === uid) return
      const id = conversationId(uid, person.uid)
      partners.set(id, person)
      state.error = ''
      const known = rawConversations.has(id) || state.conversations.some((row) => row.id === id)
      setActive(id)
      await openDirectConversation({ from: meUser, to: person }).catch(() => {})
      if (!known) {
        // A first message from someone outside the pal list waits as a request.
        activeConversation = { ...(activeConversation || {}), id, kind: 'dm', requestNew: !isPal(person.uid), memberUids: [uid, person.uid], members: [person] }
      }
      push()
    }

    async function sendMessage(action) {
      const row = activeRow
      const conversation = activeConversation || (row ? plainConversation(enrichedRow(row), uid, { profiles: profileCache }) : null)
      if (!conversation) {
        state.error = 'That chat has no one to send to.'
        push()
        return
      }
      const kind = action.type
      let payload = {
        from: meUser,
        conversation: {
          ...conversation,
          memberUids: row?.memberUids || [uid, ...(conversation.members || []).map((person) => person.uid)],
          createdBy: row?.createdBy || conversation.createdBy || uid,
        },
        request: Boolean(conversation.requestNew),
      }
      if (kind === 'send') {
        payload = { ...payload, body: String(action.text || '').trim() }
      } else if (kind === 'sendMedia') {
        const mediaKind = ['image', 'voice', 'file'].includes(action.kind) ? action.kind : 'file'
        const name = String(action.name || (mediaKind === 'image' ? 'Photo.jpg' : mediaKind === 'voice' ? 'Voice note.m4a' : 'Attachment'))
        const mime = String(action.mime || mimeOf(mediaKind))
        let file
        try {
          file = fileFromBase64(action.dataBase64, name, mime)
        } catch {
          state.error = 'That attachment could not be read.'
          push()
          return
        }
        if (mediaKind === 'image') payload = { ...payload, photo: file }
        else if (mediaKind === 'voice') {
          file.durationMs = Number(action.durationMs || 0)
          payload = { ...payload, voice: file }
        } else payload = { ...payload, file }
        payload = { ...payload, body: String(action.text || '').trim() }
      }
      clearTyping(activeId, uid).catch(() => {})
      const result = await sendConversationMessage(payload)
      if (!alive) return
      state.error = result?.ok ? '' : (result?.error || 'The message did not go through.')
      if (result?.ok && activeConversation) {
        activeConversation = { ...activeConversation, requestNew: false }
      }
      push()
    }

    async function handleAction(action) {
      if (!alive || !action) return
      const type = action.type
      if (type === 'close') {
        closeMessages()
        return
      }
      if (type === 'back') {
        setActive(null)
        return
      }
      if (type === 'select' && action.conversationId) {
        setActive(String(action.conversationId))
        return
      }
      if (type === 'openPerson') {
        await openPerson(action.person)
        return
      }
      if (type === 'send' || type === 'sendMedia') {
        await sendMessage(action)
        return
      }
      if (type === 'typing') {
        if (activeId) setTyping(activeId, uid).catch(() => {})
        return
      }
      if (type === 'react' && action.messageId && action.emoji) {
        const result = await toggleReaction(activeId, String(action.messageId), String(action.emoji), uid)
        if (!result?.ok) {
          state.error = result?.error || 'Could not react.'
          push()
        }
        return
      }
      if (type === 'acceptRequest' && action.conversationId) {
        await acceptConversationRequest(String(action.conversationId), uid)
        return
      }
      if (type === 'declineRequest' && action.conversationId) {
        await declineConversationRequest(String(action.conversationId), uid)
        return
      }
      if (type === 'createGroup') {
        const members = (Array.isArray(action.members) ? action.members : []).map(plainPerson).filter(Boolean)
        const result = await createGroupConversation({ from: meUser, members, name: action.name, emoji: action.emoji })
        if (!alive) return
        if (!result?.ok) {
          state.error = result?.error || 'Could not make that group.'
          push()
          return
        }
        state.error = ''
        // Wait one snapshot tick so the new row exists before selecting it.
        setTimeout(() => { if (alive) setActive(result.id) }, 350)
        return
      }
      if (type === 'createRoom') {
        const result = await createPublicRoom({ from: meUser, name: action.name, description: action.description, emoji: action.emoji })
        if (!alive) return
        if (!result?.ok) {
          state.error = result?.error || 'Could not make that room.'
          push()
          return
        }
        state.error = ''
        setTimeout(() => { if (alive) setActive(result.id) }, 350)
        return
      }
      if (type === 'setTimer' && action.conversationId) {
        const result = await setConversationTimer(String(action.conversationId), Number(action.ms) || 0)
        if (!result?.ok) {
          state.error = result?.error || 'Could not save that timer.'
          push()
        }
        return
      }
      if (type === 'archiveChat' && action.conversationId) {
        const result = await setConversationBox(String(action.conversationId), uid, action.archive ? 'archived' : 'inbox')
        if (!result?.ok) {
          state.error = result?.error || 'Could not archive that chat.'
          push()
        }
        return
      }
      if (type === 'deleteChat' && action.conversationId) {
        const id = String(action.conversationId)
        const result = await setConversationBox(id, uid, 'deleted')
        if (!result?.ok) {
          state.error = result?.error || 'Could not delete that chat.'
          push()
          return
        }
        if (activeId === id) setActive(null)
        return
      }
      if (type === 'joinRoom' && action.conversationId) {
        const id = String(action.conversationId)
        const result = await joinPublicRoom(id, meUser)
        if (!alive) return
        if (!result?.ok) {
          state.error = result?.error || 'Could not join that room.'
          push()
          return
        }
        state.error = ''
        setActive(id)
        return
      }
      if (type === 'openProfile') {
        const person = plainPerson(action.person)
        if (person && openPublicProfile) {
          openPublicProfile(person)
          // The native Messenger covers the web view; close it so the full
          // profile page underneath is visible and interactive.
          closeMessages()
        }
        return
      }
      if (type === 'clearPeople') {
        searchSeq += 1
        state.people = []
        state.searching = false
        push()
        return
      }
      if (type === 'searchPeople') {
        const text = String(action.query || '').trim()
        const seq = ++searchSeq
        if (!text) {
          state.people = []
          state.searching = false
          push()
          return
        }
        state.searching = true
        push()
        try {
          const rows = await searchDiscoverableUsers(text)
          if (!alive || seq !== searchSeq) return
          state.people = (Array.isArray(rows) ? rows : [])
            .map(plainPerson)
            .filter((person) => person && person.uid !== uid)
        } catch {
          if (!alive || seq !== searchSeq) return
          state.people = []
        }
        if (seq === searchSeq) state.searching = false
        push()
      }
    }

    openDraftRef.current = (draft) => {
      if (draft?.uid) openPerson(draft)
    }

    stopConversations = subscribeConversations(uid, (rows) => {
      if (!alive) return
      const list = (Array.isArray(rows) ? rows : []).filter((row) => {
        const box = row.box?.[uid] || 'inbox'
        return box !== 'deleted'
      })
      rawConversations.clear()
      for (const row of list) {
        rawConversations.set(row.id, row)
        if (!['group', 'room'].includes(row.kind)) remember(row)
      }
      list.forEach(ensureProfiles)
      state.conversations = list.map((row) => plainConversation(enrichedRow(row), uid, { profiles: profileCache }))
      if (activeId && !state.conversations.some((row) => row.id === activeId) && !state.rooms.some((row) => row.id === activeId)) {
        setActive(null)
        return
      }
      if (activeId && rawConversations.has(activeId)) {
        activeRow = enrichedRow(rawConversations.get(activeId))
        activeConversation = plainConversation(activeRow, uid, { profiles: profileCache })
        refreshTypingNames()
      }
      push()
    })

    stopRooms = subscribePublicRooms((rows) => {
      if (!alive) return
      rawRooms.clear()
      const roomRows = Array.isArray(rows) ? rows : []
      for (const row of roomRows) rawRooms.set(row.id, row)
      roomRows.forEach(ensureProfiles)
      state.rooms = roomRows.map((row) => plainConversation(enrichedRow(row), uid, { profiles: profileCache }))
      if (activeId && rawRooms.has(activeId)) {
        activeRow = enrichedRow(rawRooms.get(activeId))
        activeConversation = plainConversation(activeRow, uid, { profiles: profileCache })
        refreshTypingNames()
      }
      push()
    })

    GoodPhone.addListener('messengerAction', handleAction)
      .then((handle) => {
        if (!alive) handle.remove()
        else listener = handle
      })
      .catch(() => {})

    // Show the native view at once, before the first rows arrive.
    push()
    if (draftRef.current?.uid) openPerson(draftRef.current)

    return () => {
      alive = false
      openDraftRef.current = null
      openProfileRef.current = null
      searchSeq += 1
      if (listener) listener.remove()
      stopConversations?.()
      stopRooms?.()
      stopMessages?.()
      stopTyping?.()
      pushRef.current = null
      GoodPhone.dismissMessenger().catch(() => {})
    }
  }, [uid, closeMessages, openPublicProfile])

  useEffect(() => {
    if (!isNativeApp()) return
    const draft = messageDraft
    if (draft?.uid && openDraftRef.current) openDraftRef.current(draft)
  }, [messageDraft])

  return null
}
