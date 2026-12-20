import React, { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import Draggable from 'react-draggable'
import { useSuperMapAccount } from './SuperMapAccounts'
import SystemEmojiButton from './SystemEmoji'
import { personHandle, personTitle } from './accountIdentity'
import { MAX_FILE_BYTES, MAX_VOICE_MS } from './chatMedia'
import { mediaReady } from './firebaseClient'
import { ago, countdownText, presenceLabel, presenceValue, when } from './messageBits'
import { palsOf } from './pals'
import {
  acceptConversationRequest,
  clearTyping,
  conversationId,
  createGroupConversation,
  createPublicRoom,
  declineConversationRequest,
  DISAPPEAR_CHOICES,
  disappearLabel,
  joinPublicRoom,
  loadUserProfile,
  markConversationRead,
  muteConversation,
  openDirectConversation,
  recountUnread,
  searchDiscoverableUsers,
  sendConversationMessage,
  pinConversation,
  setConversationBox,
  setConversationTimer,
  setTyping,
  subscribeConversations,
  subscribeMessages,
  subscribePublicRooms,
  subscribeTyping,
  toggleReaction,
  TYPING_LIVE_MS,
} from './socialData'
import { raiseError } from '../../lib/xpErrors'
import { decryptForUser } from '../social/e2eeClient'
import { notifyPushInBackground } from '../../lib/push'
import { isIosNativeApp } from '../../lib/nativePlatform'
import { subscribeStorageBudget } from '../../lib/storageBudget'
import MobileMessengerNative from '../../mobile/MobileMessengerNative'
import './msn.css'

/**
 * Accounts → Messages as an MSN Messenger window pair.
 *
 * Presentation only: conversations, messages, unread counts, disappearing
 * timers, photos and profile reads all come from socialData.js exactly as
 * before. The two windows float over the workspace, and a contact row opens
 * the conversation window beside it.
 */

/** Live profile reads, so a contact row can show presence, tagline and picture. */
const PROFILE_TTL_MS = 30 * 1000
const profileCache = new Map()

function useProfiles(uids) {
  const [rows, setRows] = useState({})
  const key = uids.join(',')

  useEffect(() => {
    if (!key) return undefined
    let cancelled = false
    const now = Date.now()
    const stale = uids.filter((uid) => {
      const hit = profileCache.get(uid)
      return !hit || now - hit.at > PROFILE_TTL_MS
    })
    const reads = stale.map((uid) => loadUserProfile(uid)
      .then((row) => { if (row) profileCache.set(uid, { at: Date.now(), row }) }))
    Promise.all(reads).then(() => {
      if (cancelled) return
      const next = {}
      for (const uid of uids) next[uid] = profileCache.get(uid)?.row || null
      setRows(next)
    })
    return () => { cancelled = true }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  return rows
}

function useNarrow() {
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && window.innerWidth <= 900)
  useEffect(() => {
    const query = window.matchMedia('(max-width: 900px)')
    const onChange = (event) => setNarrow(event.matches)
    query.addEventListener('change', onChange)
    return () => query.removeEventListener('change', onChange)
  }, [])
  return narrow
}

/** A ticking clock for live countdowns; pauses while the tab is hidden. */
function useNow(intervalMs = 1000) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    let timer = null
    const start = () => {
      if (timer) return
      setNow(Date.now())
      timer = setInterval(() => setNow(Date.now()), intervalMs)
    }
    const stop = () => {
      if (!timer) return
      clearInterval(timer)
      timer = null
    }
    const onVisibility = () => (document.hidden ? stop() : start())
    start()
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      stop()
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [intervalMs])
  return now
}

function MsnStatus({ presence, className = '' }) {
  const value = presenceValue(presence)
  const label = presenceLabel(presence)
  return (
    <span
      className={`msn-status msn-status--${value}${className ? ` ${className}` : ''}`}
      title={label}
      aria-label={label}
      role="img"
    >
      {value === 'away' ? (
        <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
          <circle cx="8" cy="8" r="6.4" fill="none" stroke="currentColor" strokeWidth="1.6" />
          <path d="M8 4.4v4.1l2.5 1.6" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      ) : (
        <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
          <circle cx="8" cy="4.5" r="2.7" fill="currentColor" />
          <path d="M8 8.4c-2.8 0-5 2.3-5 4.3h10c0-2-2.2-4.3-5-4.3z" fill="currentColor" />
        </svg>
      )}
    </span>
  )
}

function MsnPicture({ person, size = 40, label = '' }) {
  const src = person?.photoURL || ''
  return (
    <span className={`msn-picture msn-picture--${size}`} title={label || undefined}>
      <span className="msn-picture-fallback" aria-hidden="true">{person?.emoji || '◈'}</span>
      {src ? (
        <img
          src={src}
          alt=""
          referrerPolicy="no-referrer"
          loading="lazy"
          onError={(event) => { event.currentTarget.hidden = true }}
        />
      ) : null}
    </span>
  )
}

function MsnWindow({
  title,
  icon,
  className = '',
  width,
  start,
  state,
  canDrag,
  onClose,
  onShade,
  onFill,
  children,
}) {
  const nodeRef = useRef(null)
  const frame = (
    <div
      ref={nodeRef}
      className={`window msn-window ${className}`.trim()}
      style={{ width }}
      role="dialog"
      aria-label={title}
      data-state={state}
    >
      <div className="title-bar">
        <div className="title-bar-text">
          {icon ? <span className="msn-title-mark" aria-hidden="true">{icon}</span> : null}
          {title}
        </div>
        <div className="title-bar-controls">
          <button type="button" aria-label="Minimize" title="Minimize" onClick={onShade} />
          <button type="button" aria-label="Maximize" title="Maximize" onClick={onFill} />
          <button type="button" aria-label="Close" title="Close" onClick={onClose} />
        </div>
      </div>
      {children}
    </div>
  )

  if (!canDrag) return frame
  return (
    <Draggable
      nodeRef={nodeRef}
      handle=".title-bar"
      cancel=".title-bar-controls"
      bounds="parent"
      disabled={state !== 'normal'}
      defaultPosition={start}
    >
      {frame}
    </Draggable>
  )
}

function MsnMenuBar({ menus, open, onOpen, onClose }) {
  const boxRef = useRef(null)

  useEffect(() => {
    if (!open) return undefined
    const onPointer = (event) => {
      if (!boxRef.current?.contains(event.target)) onClose()
    }
    const onKey = (event) => { if (event.key === 'Escape') onClose() }
    document.addEventListener('pointerdown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [open, onClose])

  return (
    <div className="msn-menubar" ref={boxRef} role="menubar">
      {menus.map((menu) => (
        <div className="msn-menu" key={menu.id}>
          <button
            type="button"
            role="menuitem"
            className={open === menu.id ? 'is-open' : ''}
            aria-expanded={open === menu.id}
            onClick={() => (open === menu.id ? onClose() : onOpen(menu.id))}
          >
            {menu.label}
          </button>
          {open === menu.id ? (
            <div className="msn-menu-pop" role="menu">
              {menu.items.map((item) => (
                <button
                  key={item.label}
                  type="button"
                  role="menuitem"
                  disabled={item.disabled}
                  title={item.title || undefined}
                  onClick={() => {
                    onClose()
                    item.onSelect?.()
                  }}
                >
                  {item.checked ? <span className="msn-menu-check" aria-hidden="true">✓</span> : null}
                  {item.label}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      ))}
    </div>
  )
}

const URL_RE = /(https?:\/\/[^\s<>"']+|(?:www\.)?(?:x\.com|twitter\.com)\/[^\s<>"']+)/gi

function normalizeHref(raw) {
  const text = String(raw || '').trim()
  if (/^https?:\/\//i.test(text)) return text
  return `https://${text}`
}

/** Render message text with clickable links (X posts open directly). */
function bodyWithLinks(body) {
  const text = String(body || '')
  if (!text) return null
  const parts = []
  let last = 0
  let match
  URL_RE.lastIndex = 0
  while ((match = URL_RE.exec(text)) !== null) {
    if (match.index > last) parts.push(text.slice(last, match.index))
    const raw = match[0].replace(/[.,;:!?)]+$/, '')
    const trailing = match[0].slice(raw.length)
    const href = normalizeHref(raw)
    parts.push(
      <a key={`${match.index}-${raw}`} href={href} target="_blank" rel="noopener noreferrer" className="msn-link" onClick={(event) => event.stopPropagation()}>
        {raw}
      </a>,
    )
    if (trailing) parts.push(trailing)
    last = match.index + match[0].length
  }
  if (last < text.length) parts.push(text.slice(last))
  return parts
}

/**
 * One conversation row: left swipe reveals Mute, Archive and Delete; right swipe
 * pins or unpins; a long press opens the same menu as the ⋯ button. The menu
 * stays as the visible fallback, so gestures are never the only path.
 */
const SWIPE_ACTION_W = 62

function ChatSwipeRow({ row, userId, menuOpen, onToggleMenu, onAction, children }) {
  const pinned = Boolean(userId && row.pinned?.[userId])
  const muted = Boolean(userId && row.muted?.[userId])
  const archived = row.box?.[userId] === 'archived'
  const [offset, setOffset] = useState(0)
  const [openLeft, setOpenLeft] = useState(false)
  const [dragging, setDragging] = useState(false)
  const startRef = useRef(null)
  const pressTimer = useRef(null)
  const movedRef = useRef(false)
  const longRef = useRef(false)
  const offsetRef = useRef(0)
  const openRef = useRef(false)
  const width = SWIPE_ACTION_W * 3

  useEffect(() => {
    offsetRef.current = offset
  }, [offset])
  useEffect(() => {
    openRef.current = openLeft
  }, [openLeft])
  useEffect(() => () => {
    if (pressTimer.current) window.clearTimeout(pressTimer.current)
  }, [])

  function cancelPress() {
    if (pressTimer.current) {
      window.clearTimeout(pressTimer.current)
      pressTimer.current = null
    }
  }

  function close() {
    setOpenLeft(false)
    setOffset(0)
  }

  function down(event) {
    if (event.pointerType === 'mouse' && event.button !== 0) return
    // Controls inside the row keep their own taps; dragging starts on the row
    // body, not on the picture or the ⋯ button.
    if (event.target.closest?.('.msn-row-pic, .msn-row-more, .msn-row-menu')) return
    startRef.current = { x: event.clientX, y: event.clientY, base: openRef.current ? -width : 0 }
    movedRef.current = false
    longRef.current = false
    setDragging(true)
    cancelPress()
    pressTimer.current = window.setTimeout(() => {
      if (movedRef.current) return
      longRef.current = true
      onToggleMenu?.()
    }, 520)
  }

  function move(event) {
    const start = startRef.current
    if (!start) return
    const dx = event.clientX - start.x
    const dy = event.clientY - start.y
    if (!movedRef.current) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return
      if (Math.abs(dy) > Math.abs(dx)) {
        // Vertical scroll: let the list move, and forget the press.
        startRef.current = null
        cancelPress()
        setDragging(false)
        setOffset(start.base)
        return
      }
      movedRef.current = true
      cancelPress()
    }
    if (event.cancelable) event.preventDefault()
    let next = start.base + dx
    if (next > 54) next = 54 + (next - 54) * 0.25
    if (next < -width - 14) next = -width - 14 + (next + width + 14) * 0.25
    setOffset(next)
  }

  function up() {
    const start = startRef.current
    startRef.current = null
    cancelPress()
    setDragging(false)
    if (!start) return
    const current = offsetRef.current
    const swipeRight = current - start.base
    if (longRef.current) {
      setOffset(openRef.current ? -width : 0)
      return
    }
    if (!movedRef.current) return
    if (swipeRight > 44 && !openRef.current) {
      onAction?.('pin')
      close()
      return
    }
    if (current <= -width * 0.55) {
      setOpenLeft(true)
      setOffset(-width)
      return
    }
    close()
  }

  return (
    <div
      className={`msn-swipe${openLeft ? ' is-open' : ''}${dragging ? ' is-dragging' : ''}`}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onClickCapture={(event) => {
        if (movedRef.current) {
          movedRef.current = false
          event.preventDefault()
          event.stopPropagation()
        }
      }}
    >
      <div className="msn-swipe-actions" aria-hidden={!openLeft}>
        <button
          type="button"
          tabIndex={openLeft ? 0 : -1}
          onClick={() => { close(); onAction?.('mute') }}
        >
          {muted ? 'Unmute' : 'Mute'}
        </button>
        <button
          type="button"
          tabIndex={openLeft ? 0 : -1}
          onClick={() => { close(); onAction?.('archive') }}
        >
          {archived ? 'Unarchive' : 'Archive'}
        </button>
        <button
          type="button"
          tabIndex={openLeft ? 0 : -1}
          className="is-danger"
          onClick={() => { close(); onAction?.('delete') }}
        >
          Delete
        </button>
      </div>
      <div
        className="msn-swipe-canvas"
        style={{ transform: `translateX(${offset}px)`, transition: dragging ? 'none' : 'transform 180ms ease' }}
      >
        {children}
        {pinned || muted ? (
          <span className="msn-row-flags" aria-hidden="true">
            {pinned ? <span className="msn-flag">Pinned</span> : null}
            {muted ? <span className="msn-flag">Muted</span> : null}
          </span>
        ) : null}
        {menuOpen ? (
          <div className="msn-row-menu" role="menu">
            <button type="button" role="menuitem" onClick={() => { onToggleMenu?.(); onAction?.('pin') }}>
              {pinned ? 'Unpin' : 'Pin to top'}
            </button>
            <button type="button" role="menuitem" onClick={() => { onToggleMenu?.(); onAction?.('mute') }}>
              {muted ? 'Unmute' : 'Mute'}
            </button>
            <button type="button" role="menuitem" onClick={() => { onToggleMenu?.(); onAction?.('archive') }}>
              {archived ? 'Unarchive' : 'Archive'}
            </button>
            <button type="button" role="menuitem" onClick={() => { onToggleMenu?.(); onAction?.('delete') }}>
              Delete
            </button>
          </div>
        ) : null}
      </div>
    </div>
  )
}

/** The bubble text: plaintext as stored, or decrypted for this account. */
function MessageText({ message, user }) {
  const [result, setResult] = useState(null)
  useEffect(() => {
    if (!message.e2ee) return undefined
    let alive = true
    decryptForUser(user, message.e2ee).then((decrypted) => {
      if (alive) setResult(decrypted || { ok: false, missingKey: true })
    }).catch(() => {
      if (alive) setResult({ ok: false, missingKey: true })
    })
    return () => { alive = false }
  }, [message.e2ee, user])
  if (!message.e2ee) {
    return message.body ? <p className="msn-text">{bodyWithLinks(message.body)}</p> : null
  }
  if (!result) return <p className="msn-text msn-text--locked">Decrypting…</p>
  if (!result.ok) {
    return (
      <p className="msn-text msn-text--locked" title="Restore your encryption key with the vault passcode in Settings to read this message.">
        Encrypted message · encrypted for another key
      </p>
    )
  }
  return result.text ? <p className="msn-text">{bodyWithLinks(result.text)}</p> : null
}

export default function MsnMessenger() {
  const navigate = useNavigate()
  const account = useSuperMapAccount()
  const { user, messageDraft, firebaseReady: ready, openPublicProfile, updateAccount, closeMessages } = account
  const narrow = useNarrow()

  const [conversations, setConversations] = useState([])
  const [pickedId, setPickedId] = useState(null)
  const [activePerson, setActivePerson] = useState(null)
  const [messages, setMessages] = useState([])
  const [text, setText] = useState('')
  const [sendError, setSendError] = useState('')
  const [burst, setBurst] = useState('')
  const [photo, setPhoto] = useState(null)
  const [photoError, setPhotoError] = useState('')
  const [budget, setBudget] = useState(null)
  const voiceTimerRef = useRef(null)
  const [typingUids, setTypingUids] = useState([])
  const [taglineDraft, setTaglineDraft] = useState(null)
  const [menu, setMenu] = useState(null)
  const [rowMenuId, setRowMenuId] = useState(null)
  const [undo, setUndo] = useState(null)
  const undoTimerRef = useRef(null)
  const [addOpen, setAddOpen] = useState(false)
  const [find, setFind] = useState('')
  const [people, setPeople] = useState([])
  const [searching, setSearching] = useState(false)
  const [about, setAbout] = useState(false)
  const [lightbox, setLightbox] = useState(null)
  const [shake, setShake] = useState(false)
  const [listState, setListState] = useState('normal')
  const [chatState, setChatState] = useState('normal')
  const [rooms, setRooms] = useState([])
  const [tab, setTab] = useState('chats')
  const [panel, setPanel] = useState(null)
  const [groupName, setGroupName] = useState('')
  const [groupEmoji, setGroupEmoji] = useState('👥')
  const [groupPicked, setGroupPicked] = useState([])
  const [roomName, setRoomName] = useState('')
  const [roomDesc, setRoomDesc] = useState('')
  const [roomEmoji, setRoomEmoji] = useState('🌐')
  const [file, setFile] = useState(null)
  const [voice, setVoice] = useState(null)
  const [recording, setRecording] = useState(false)
  const [chatSearch, setChatSearch] = useState('')
  const [showChatSearch, setShowChatSearch] = useState(false)
  const [reactFor, setReactFor] = useState(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [readReceipts, setReadReceipts] = useState(() => {
    try { return window.localStorage.getItem('supermap.messenger.readReceipts') !== '0' } catch { return true }
  })
  const [typingOn, setTypingOn] = useState(() => {
    try { return window.localStorage.getItem('supermap.messenger.typing') !== '0' } catch { return true }
  })

  const photoRef = useRef(null)
  const fileRef = useRef(null)
  const voiceRecorderRef = useRef(null)
  const voiceChunksRef = useRef([])
  const voiceStartedRef = useRef(0)
  const logRef = useRef(null)
  const composerRef = useRef(null)
  const now = useNow(1000)

  useEffect(() => subscribeConversations(user?.uid, setConversations), [user?.uid])
  useEffect(() => subscribePublicRooms(setRooms), [])
  useEffect(() => {
    try { window.localStorage.setItem('supermap.messenger.readReceipts', readReceipts ? '1' : '0') } catch { /* private mode */ }
  }, [readReceipts])
  useEffect(() => {
    try { window.localStorage.setItem('supermap.messenger.typing', typingOn ? '1' : '0') } catch { /* private mode */ }
  }, [typingOn])
  useEffect(() => () => {
    if (voiceTimerRef.current) window.clearTimeout(voiceTimerRef.current)
    if (undoTimerRef.current) window.clearTimeout(undoTimerRef.current)
    try { voiceRecorderRef.current?.stop?.() } catch { /* not recording */ }
  }, [])

  useEffect(() => {
    if (!user) { setBudget(null); return undefined }
    return subscribeStorageBudget(user, setBudget)
  }, [user])

  useEffect(() => {
    if (!messageDraft?.uid || !user?.uid) return undefined
    const person = {
      uid: messageDraft.uid,
      displayName: messageDraft.displayName || 'Anonymous',
      emoji: messageDraft.emoji || '◈',
      handle: personHandle(messageDraft),
    }
    setActivePerson(person)
    setPickedId(conversationId(user.uid, person.uid))
    openDirectConversation({ from: user, to: person }).catch(() => {})
    return undefined
  }, [messageDraft, user])

  const activeId = pickedId

  useEffect(() => {
    if (!activeId || !user?.uid) return undefined
    markConversationRead(activeId, user.uid).catch(() => {})
    return subscribeMessages(activeId, setMessages)
  }, [activeId, user?.uid])

  useEffect(() => {
    const query = find.trim()
    if (!ready || !addOpen || query.length < 1) {
      setPeople([])
      setSearching(false)
      return undefined
    }
    let cancel = false
    setSearching(true)
    const timer = setTimeout(async () => {
      try {
        const rows = await searchDiscoverableUsers(query)
        if (!cancel) setPeople(rows.filter((person) => person.uid !== user?.uid))
      } catch {
        if (!cancel) setPeople([])
      } finally {
        if (!cancel) setSearching(false)
      }
    }, 180)
    return () => {
      cancel = true
      clearTimeout(timer)
    }
  }, [find, ready, addOpen, user?.uid])

  useEffect(() => {
    const el = logRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [messages, activeId])

  useEffect(() => {
    if (!activeId || !user?.uid) return undefined
    return subscribeTyping(activeId, (rows) => {
      setTypingUids(rows.filter((row) => row.uid !== user.uid))
    })
  }, [activeId, user?.uid])

  // A typing row hides itself six seconds after the last keystroke.
  useEffect(() => {
    if (!typingUids.length) return undefined
    const timer = setTimeout(() => setTypingUids([]), TYPING_LIVE_MS + 500)
    return () => clearTimeout(timer)
  }, [typingUids])

  // Reading a thread while it is open keeps its badge at zero.
  useEffect(() => {
    if (!activeId || !user?.uid) return
    markConversationRead(activeId, user.uid).catch(() => {})
    recountUnread(activeId).catch(() => {})
  }, [activeId, user?.uid, messages.length])

  const active = conversations.find((row) => row.id === activeId)
    || rooms.find((row) => row.id === activeId)
    || null
  const activeKind = ['group', 'room'].includes(active?.kind) ? active.kind : 'dm'
  const isDirect = activeKind === 'dm'
  const partnerId = isDirect ? (active?.memberUids?.find((id) => id !== user?.uid) || activePerson?.uid || null) : null
  const partner = isDirect
    ? ((partnerId && active?.members?.[partnerId]) || (activePerson?.uid === partnerId ? activePerson : null))
    : (active ? { uid: active.id, displayName: active.name || (activeKind === 'room' ? 'Public room' : 'Group chat'), emoji: active.emoji || (activeKind === 'room' ? '🌐' : '👥'), handle: activeKind === 'room' ? 'Public room' : `${active.memberUids?.length || 0} members`, bulletinTagline: active.description || '', presence: 'online' } : null)
  const other = partner
    ? {
      uid: isDirect ? partnerId : active.id,
      displayName: partner.displayName || 'Anonymous',
      emoji: partner.emoji || '◈',
      handle: isDirect ? personHandle({ ...partner, uid: partnerId }) : (partner.handle || ''),
      kind: activeKind,
    }
    : (active && !isDirect ? { uid: active.id, displayName: active.name || 'Chat', emoji: active.emoji || '👥', handle: '', kind: activeKind } : null)
  const chatTitle = isDirect ? (other ? personTitle(other) : '') : (active?.name || 'Chat')

  const knownIds = new Set(conversations.map((row) => row.id))
  const isPinned = (row) => Boolean(user?.uid && row.pinned?.[user.uid])
  const inboxAll = conversations
    .filter((row) => (row.box?.[user?.uid] || 'inbox') !== 'archived' && row.box?.[user?.uid] !== 'deleted')
    .sort((a, b) => (Number(isPinned(b)) - Number(isPinned(a))) || ((b.updatedAtMs || 0) - (a.updatedAtMs || 0)))
  const inbox = inboxAll.filter((row) => row.requests?.[user?.uid] !== true)
  const pinnedCount = inbox.filter(isPinned).length
  const requestRows = inboxAll.filter((row) => row.requests?.[user?.uid] === true)
  const archived = conversations.filter((row) => row.box?.[user?.uid] === 'archived')
  const liveMessages = messages
    .filter((message) => !message.expiresAtMs || message.expiresAtMs > Date.now())
    .filter((message) => {
      const needle = chatSearch.trim().toLowerCase()
      if (!needle) return true
      return `${message.body || ''} ${message.senderName || ''} ${message.media?.name || ''} ${message.item?.title || ''}`.toLowerCase().includes(needle)
    })

  const palUids = useMemo(() => (user ? palsOf(user).filter((id) => id && id !== user.uid) : []), [user])
  const contactUids = useMemo(
    () => [...new Set([
      ...inboxAll, ...archived, ...rooms,
    ].flatMap((row) => (row.memberUids || [])).filter((id) => id && id !== user?.uid))],
    [inboxAll, archived, rooms, user?.uid],
  )
  const profiles = useProfiles(useMemo(() => [...new Set([...contactUids, ...palUids])], [contactUids, palUids]))
  const myProfile = useProfiles([user?.uid || ''])[user?.uid] || user || null
  const contactProfile = isDirect
    ? (other ? (profiles[other.uid] || active?.members?.[other.uid] || other) : null)
    : (active ? { displayName: active.name || 'Chat', emoji: active.emoji || '👥', presence: 'online', bulletinTagline: active.description || '' } : null)
  const contactPresence = isDirect ? presenceValue(contactProfile?.presence) : 'online'
  const contactTagline = String(contactProfile?.bulletinTagline || '').trim()
  const tagline = taglineDraft ?? (user?.bulletinTagline || '')
  const presence = presenceValue(user?.presence)

  /** One bubble group per run of messages from the same person. */
  const groups = useMemo(() => {
    const rows = []
    for (const message of liveMessages) {
      const previous = rows[rows.length - 1]
      const same = previous
        && previous.items[previous.items.length - 1].fromUid === message.fromUid
        && Math.abs(Number(message.createdAtMs || 0) - Number(previous.items[previous.items.length - 1].createdAtMs || 0)) < 4 * 60 * 1000
      if (same) previous.items.push(message)
      else rows.push({ key: message.id, fromUid: message.fromUid, mine: message.fromUid === user?.uid, items: [message] })
    }
    return rows
  }, [liveMessages, user?.uid])

  async function setBox(id, box) {
    setRowMenuId(null)
    await setConversationBox(id, user.uid, box).catch((error) => setSendError(error.message || 'Could not update the chat'))
    if (box === 'deleted' && id === activeId) {
      setPickedId(null)
      setActivePerson(null)
    }
  }

  /** Every chat action offers Undo for five seconds, newest action first. */
  function offerUndo(label, run) {
    if (undoTimerRef.current) window.clearTimeout(undoTimerRef.current)
    setUndo({ label, run })
    undoTimerRef.current = window.setTimeout(() => {
      setUndo(null)
      undoTimerRef.current = null
    }, 5000)
  }

  async function runUndo() {
    if (undoTimerRef.current) window.clearTimeout(undoTimerRef.current)
    undoTimerRef.current = null
    const pending = undo
    setUndo(null)
    if (!pending) return
    try {
      await pending.run()
    } catch (error) {
      setSendError(error?.message || 'Could not undo that.')
    }
  }

  /** Swipe, long press and the ⋯ menu all land here. */
  async function chatAction(row, action) {
    if (!row?.id || !user?.uid) return
    const uid = user.uid
    const boxNow = row.box?.[uid] || 'inbox'
    const pinnedNow = Boolean(row.pinned?.[uid])
    const mutedNow = Boolean(row.muted?.[uid])
    setRowMenuId(null)
    if (action === 'pin') {
      await pinConversation(row.id, uid, !pinnedNow).catch(() => {})
      offerUndo(pinnedNow ? 'Chat unpinned' : 'Chat pinned', () => pinConversation(row.id, uid, pinnedNow))
      return
    }
    if (action === 'mute') {
      await muteConversation(row.id, uid, !mutedNow).catch(() => {})
      offerUndo(mutedNow ? 'Chat unmuted' : 'Chat muted', () => muteConversation(row.id, uid, mutedNow))
      return
    }
    if (action === 'archive') {
      const next = boxNow === 'archived' ? 'inbox' : 'archived'
      await setBox(row.id, next)
      offerUndo(next === 'archived' ? 'Chat archived' : 'Chat unarchived', () => setConversationBox(row.id, uid, boxNow).catch(() => {}))
      return
    }
    if (action === 'delete') {
      await setBox(row.id, 'deleted')
      offerUndo('Chat deleted', async () => {
        await setConversationBox(row.id, uid, boxNow === 'deleted' ? 'inbox' : boxNow).catch(() => {})
        const partnerUid = row.memberUids?.find((id) => id !== uid)
        if (partnerUid && row.kind !== 'group' && row.kind !== 'room') {
          const person = row.members?.[partnerUid] || {}
          choose({ ...person, uid: partnerUid })
        }
      })
    }
  }

  function insertEmoji(mark) {
    const el = composerRef.current
    const start = el?.selectionStart ?? text.length
    const end = el?.selectionEnd ?? start
    const next = `${text.slice(0, start)}${mark}${text.slice(end)}`
    setText(next)
    requestAnimationFrame(() => {
      el?.focus()
      const caret = start + mark.length
      el?.setSelectionRange?.(caret, caret)
    })
  }

  async function choose(person) {
    if (!user?.uid || !person?.uid || person.uid === user.uid) return
    const next = {
      uid: person.uid,
      displayName: person.displayName || 'Anonymous',
      emoji: person.emoji || '◈',
      handle: personHandle(person),
    }
    const id = conversationId(user.uid, next.uid)
    setSendError('')
    setActivePerson(next)
    setPickedId(id)
    setAddOpen(false)
    setFind('')
    setPeople([])
    clearPhoto()
    setFile(null)
    setVoice(null)
    if (id !== pickedId) setMessages([])
    await openDirectConversation({ from: user, to: next }).catch(() => {})
    composerRef.current?.focus()
  }

  function openContact(person) {
    if (!person?.uid) return
    choose(person)
  }

  function closeChat() {
    setPickedId(null)
    setActivePerson(null)
    setChatState('normal')
  }

  function openRow(row) {
    if (!row?.id || !user?.uid) return
    setSendError('')
    if (!['group', 'room'].includes(row.kind)) {
      const targetId = row.memberUids?.find((id) => id !== user.uid) || null
      const dep = row.members?.[targetId] || {}
      const profile = profiles[targetId] || dep
      setActivePerson({
        uid: targetId,
        displayName: profile.displayName || 'Anonymous',
        emoji: profile.emoji || '◈',
        handle: profile.handle || personHandle({ uid: targetId }),
      })
    } else {
      setActivePerson(null)
    }
    setPickedId(row.id)
    setPanel(null)
    setAddOpen(false)
    clearPhoto()
    setFile(null)
    setVoice(null)
    if (fileRef.current) fileRef.current.value = ''
  }

  async function onSend(event) {
    event.preventDefault()
    if (!other || !user?.uid) return
    const expiresInMs = Number(burst) || Number(active?.disappearMs) || 0
    await clearTyping(activeId, user.uid).catch(() => {})
    let conversation
    if (active) {
      conversation = { ...active, id: activeId || active.id }
    } else if (isDirect && other.uid) {
      conversation = {
        id: conversationId(user.uid, other.uid),
        kind: 'dm',
        name: other.displayName,
        memberUids: [user.uid, other.uid].sort(),
        members: [],
      }
    }
    if (!conversation) return
    const targetUid = isDirect ? other.uid : null
    const isPal = targetUid ? palsOf(user).includes(targetUid) : true
    const request = Boolean(isDirect && targetUid && !isPal && active?.requests?.[targetUid] !== false)
    const result = await sendConversationMessage({
      from: user,
      conversation,
      body: text,
      photo: photo || null,
      file: file || null,
      voice,
      expiresInMs,
      request,
    })
    if (result.ok) {
      setText('')
      setPhoto(null)
      setFile(null)
      setVoice(null)
      setPhotoError('')
      setSendError('')
      setPickedId(result.id)
      if (photoRef.current) photoRef.current.value = ''
      if (fileRef.current) fileRef.current.value = ''
      // A message to a DM or private group wakes the other devices; the server
      // checks membership and mute, and a failed push never undoes the send.
      if (conversation.kind !== 'room') {
        notifyPushInBackground(user, {
          type: 'message',
          title: String(user.displayName || 'New message'),
          body: text || (photo ? 'Photo' : file ? `File: ${file.name || 'Attachment'}` : voice ? 'Voice note' : 'New message'),
          conversationId: result.id || conversation.id,
          recipientUids: (conversation.memberUids || []).filter((id) => id && id !== user.uid),
          route: '/ppn',
        })
      }
    } else {
      setSendError(result.error || 'Could not send')
      raiseError('Message not sent', result.error || 'The message did not go through.')
    }
  }

  function pickFile(event) {
    const next = event.target.files?.[0] || null
    setFile(null)
    setPhotoError('')
    if (!next) return
    if (!/^(image|audio|video|text|application)\//i.test(next.type || '')) {
      setPhotoError('That file type is not supported.')
      event.target.value = ''
      return
    }
    if (next.size > MAX_FILE_BYTES) {
      setPhotoError(`Keep attachments under ${Math.round(MAX_FILE_BYTES / 1024)} KB.`)
      event.target.value = ''
      return
    }
    setFile(next)
  }

  async function toggleVoice() {
    if (recording) {
      try { voiceRecorderRef.current?.stop?.() } catch { /* already stopped */ }
      return
    }
    if (budget && !budget.canUpload) {
      setPhotoError(budget.message || 'Uploads are paused.')
      return
    }
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setPhotoError('Voice notes need a browser with a microphone.')
      return
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      let recorder
      try {
        recorder = new MediaRecorder(stream, { audioBitsPerSecond: 32000 })
      } catch {
        recorder = new MediaRecorder(stream)
      }
      voiceChunksRef.current = []
      voiceStartedRef.current = Date.now()
      recorder.ondataavailable = (event) => { if (event.data && event.data.size) voiceChunksRef.current.push(event.data) }
      recorder.onstop = () => {
        if (voiceTimerRef.current) { window.clearTimeout(voiceTimerRef.current); voiceTimerRef.current = null }
        const blob = new Blob(voiceChunksRef.current, { type: recorder.mimeType || 'audio/webm' })
        stream.getTracks().forEach((track) => track.stop())
        setRecording(false)
        if (!blob.size) return
        const note = new File([blob], 'Voice note.webm', { type: blob.type || 'audio/webm' })
        note.durationMs = Math.min(MAX_VOICE_MS, Date.now() - voiceStartedRef.current)
        setVoice(note)
      }
      voiceRecorderRef.current = recorder
      recorder.start()
      voiceTimerRef.current = window.setTimeout(() => {
        try { recorder.stop() } catch { /* already stopped */ }
      }, MAX_VOICE_MS)
      setRecording(true)
      setPhotoError('')
    } catch {
      setPhotoError('Allow the microphone to record a voice note.')
    }
  }

  async function react(messageId, emoji) {
    if (!activeId || !user?.uid) return
    setReactFor(null)
    const result = await toggleReaction(activeId, messageId, emoji, user.uid)
    if (!result?.ok) setSendError(result?.error || 'Could not react.')
  }

  async function acceptRequest(id) {
    await acceptConversationRequest(id, user.uid).catch(() => {})
  }

  async function declineRequest(id) {
    await declineConversationRequest(id, user.uid).catch(() => {})
  }

  async function openRoom(room) {
    if (!room?.id || !user?.uid) return
    const joined = Array.isArray(room.memberUids) && room.memberUids.includes(user.uid)
    if (!joined) {
      const result = await joinPublicRoom(room.id, user).catch(() => ({ ok: false }))
      if (!result?.ok) {
        setSendError(result?.error || 'Could not join that room.')
        return
      }
    }
    openRow(room)
  }

  async function makeGroup() {
    const members = groupPicked.map((id) => {
      const profile = profiles[id] || {}
      return { uid: id, displayName: profile.displayName || 'Anonymous', emoji: profile.emoji || '◈', handle: profile.handle || personHandle({ uid: id }) }
    })
    const result = await createGroupConversation({ from: user, members, name: groupName, emoji: groupEmoji })
    if (!result?.ok) {
      setSendError(result?.error || 'Could not make that group.')
      return
    }
    setPanel(null)
    setGroupName('')
    setGroupPicked([])
    setPickedId(result.id)
    setActivePerson(null)
  }

  async function makeRoom() {
    const result = await createPublicRoom({ from: user, name: roomName, description: roomDesc, emoji: roomEmoji })
    if (!result?.ok) {
      setSendError(result?.error || 'Could not make that room.')
      return
    }
    setPanel(null)
    setRoomName('')
    setRoomDesc('')
    setPickedId(result.id)
    setActivePerson(null)
  }

  function clearPhoto() {
    setPhotoError('')
    setPhoto(null)
  }

  function pickPhoto(event) {
    const file = event.target.files?.[0] || null
    setPhotoError('')
    if (!file) {
      setPhoto(null)
      return
    }
    if (!/^image\//i.test(file.type || '')) {
      setPhotoError('Photos only.')
      raiseError('Not a photo', 'Only image files can be attached.')
      setPhoto(null)
      event.target.value = ''
      return
    }
    if (file.size > 30 * 1024 * 1024) {
      setPhotoError('Pick a photo under 30 MB; it will be compressed before upload.')
      raiseError('Photo too large', 'Pick a photo under 30 MB.')
      setPhoto(null)
      event.target.value = ''
      return
    }
    setPhoto(file)
  }

  function onComposerChange(event) {
    setText(event.target.value)
    if (typingOn && event.target.value.trim()) setTyping(activeId, user.uid).catch(() => {})
  }

  function onComposerBlur() {
    clearTyping(activeId, user.uid).catch(() => {})
  }

  function onComposerKey(event) {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      event.currentTarget.form?.requestSubmit()
    }
  }

  function nudge() {
    setShake(true)
    window.setTimeout(() => setShake(false), 620)
  }

  async function saveTagline() {
    const next = String(taglineDraft ?? tagline).trim().slice(0, 80)
    setTaglineDraft(null)
    if (next === (user?.bulletinTagline || '')) return
    await updateAccount({ bulletinTagline: next }).catch(() => {})
  }

  async function setMyPresence(value) {
    await updateAccount({ presence: value }).catch(() => {})
  }

  const typingNames = typingUids.length
    ? typingUids.map((row) => active?.members?.[row.uid]?.displayName || profiles[row.uid]?.displayName || 'Someone')
    : []

  const start = useMemo(() => {
    const wide = typeof window !== 'undefined' && window.innerWidth > 1040
    return wide
      ? { list: { x: 20, y: 20 }, chat: { x: 372, y: 44 } }
      : { list: { x: 12, y: 12 }, chat: { x: 12, y: 24 } }
  }, [])

  const menus = [
    {
      id: 'file',
      label: 'File',
      items: [
        { label: 'Sign out', onSelect: () => account.signOutUser?.() },
        { label: 'Close Messenger', onSelect: () => closeMessages() },
      ],
    },
    {
      id: 'contacts',
      label: 'Contacts',
      items: [
        { label: 'Add a Contact…', onSelect: () => setAddOpen(true) },
        { label: 'My profile', onSelect: () => openPublicProfile({ ...user, isSelf: true }) },
      ],
    },
    {
      id: 'actions',
      label: 'Actions',
      items: [
        { label: 'Online', checked: presence === 'online', onSelect: () => setMyPresence('online') },
        { label: 'Away', checked: presence === 'away', onSelect: () => setMyPresence('away') },
        { label: 'Busy', checked: presence === 'busy', onSelect: () => setMyPresence('busy') },
        { label: 'Appear Offline', checked: presence === 'incognito', onSelect: () => setMyPresence('incognito') },
        { label: 'Offline', checked: presence === 'offline', onSelect: () => setMyPresence('offline') },
        {
          label: active?.pinned?.[user?.uid] ? 'Unpin this chat' : 'Pin this chat',
          disabled: !active || !conversations.some((row) => row.id === activeId),
          onSelect: () => chatAction(conversations.find((row) => row.id === activeId) || active, 'pin'),
        },
        {
          label: active?.muted?.[user?.uid] ? 'Unmute this chat' : 'Mute this chat',
          disabled: !active || !conversations.some((row) => row.id === activeId),
          onSelect: () => chatAction(conversations.find((row) => row.id === activeId) || active, 'mute'),
        },
        {
          label: active?.box?.[user?.uid] === 'archived' ? 'Unarchive this chat' : 'Archive this chat',
          disabled: !active,
          onSelect: () => (conversations.some((row) => row.id === activeId)
            ? chatAction(conversations.find((row) => row.id === activeId) || active, 'archive')
            : setBox(activeId, active?.box?.[user?.uid] === 'archived' ? 'inbox' : 'archived')),
        },
        {
          label: 'Delete this chat',
          disabled: !active,
          onSelect: () => (conversations.some((row) => row.id === activeId)
            ? chatAction(conversations.find((row) => row.id === activeId) || active, 'delete')
            : setBox(activeId, 'deleted')),
        },
      ],
    },
    {
      id: 'tools',
      label: 'Tools',
      items: [
        { label: 'Attach a photo or file', disabled: !other || !mediaReady, onSelect: () => photoRef.current?.click() },
        { label: 'Record a voice note', disabled: !other, onSelect: toggleVoice },
        { label: 'Search this chat', disabled: !other, onSelect: () => setShowChatSearch((value) => !value) },
        { label: readReceipts ? 'Hide read receipts' : 'Show read receipts', onSelect: () => setReadReceipts((value) => !value) },
        { label: typingOn ? 'Turn typing indicators off' : 'Turn typing indicators on', onSelect: () => setTypingOn((value) => !value) },
        { label: 'Message settings', onSelect: () => setSettingsOpen(true) },
        { label: 'Send a nudge', disabled: !other, onSelect: nudge },
      ],
    },
    {
      id: 'help',
      label: 'Help',
      items: [{ label: 'About GP Messenger', onSelect: () => setAbout(true) }],
    },
  ]

  return (
    <div
      className={`msn-layer${other ? ' is-thread-open' : ''}${narrow ? ' is-narrow' : ''}`}
      role="presentation"
      aria-label="GP Messenger"
    >
      <MsnWindow
        title="GP Messenger"
        icon="◈"
        className={`msn-window--list${listState === 'shaded' ? ' is-shaded' : ''}${listState === 'filled' ? ' is-filled' : ''}`}
        width={narrow ? '100%' : 336}
        start={start.list}
        state={listState}
        canDrag={!narrow}
        onClose={() => closeMessages()}
        onShade={() => setListState((value) => (value === 'shaded' ? 'normal' : 'shaded'))}
        onFill={() => setListState((value) => (value === 'filled' ? 'normal' : 'filled'))}
      >
        <MsnMenuBar menus={menus} open={menu} onOpen={setMenu} onClose={() => setMenu(null)} />
        <div className="window-body msn-list">
          <div className="msn-me">
            <MsnPicture person={myProfile} size={48} label="Your display picture" />
            <div className="msn-me-copy">
              <p className="msn-me-name">
                {personTitle(user)}
                <span className="msn-me-status">({presenceLabel(presence)})</span>
              </p>
              <input
                className="msn-tagline"
                value={tagline}
                maxLength={80}
                aria-label="Personal message"
                placeholder="<Type a personal message>"
                onChange={(event) => setTaglineDraft(event.target.value)}
                onBlur={saveTagline}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    event.currentTarget.blur()
                  }
                }}
              />
            </div>
          </div>

          <p className="msn-banner">
            <span className="msn-banner-mark" aria-hidden="true">i</span>
            Messages disappear on the timer you set in the conversation.
          </p>

          <div className="msn-tabs" role="tablist" aria-label="Messenger sections">
            <button type="button" role="tab" aria-selected={tab === 'chats'} className={tab === 'chats' ? 'is-on' : ''} onClick={() => setTab('chats')}>
              Chats{inbox.length ? ` (${inbox.length})` : ''}
            </button>
            <button type="button" role="tab" aria-selected={tab === 'requests'} className={tab === 'requests' ? 'is-on' : ''} onClick={() => setTab('requests')}>
              Requests{requestRows.length ? ` (${requestRows.length})` : ''}
            </button>
            <button type="button" role="tab" aria-selected={tab === 'rooms'} className={tab === 'rooms' ? 'is-on' : ''} onClick={() => setTab('rooms')}>
              Rooms
            </button>
          </div>
          <div className="msn-add-row">
            <button type="button" className="msn-add" onClick={() => setAddOpen(true)}>
              <span className="msn-add-plus" aria-hidden="true">+</span>
              Add a Contact
            </button>
            <button type="button" className="msn-add msn-add--small" onClick={() => { setGroupPicked([]); setGroupName(''); setPanel(panel === 'group' ? null : 'group') }}>
              New group
            </button>
            <button type="button" className="msn-add msn-add--small" onClick={() => { setRoomName(''); setRoomDesc(''); setPanel(panel === 'room' ? null : 'room') }}>
              New room
            </button>
          </div>
          {panel === 'group' ? (
            <div className="msn-panel" aria-label="New group chat">
              <strong>New group chat</strong>
              <div className="msn-panel-row">
                <input value={groupEmoji} maxLength={4} onChange={(event) => setGroupEmoji(event.target.value)} aria-label="Group emoji" className="msn-emoji-input" />
                <input value={groupName} maxLength={80} onChange={(event) => setGroupName(event.target.value)} placeholder="Group name" aria-label="Group name" />
              </div>
              {palUids.length === 0 ? <p className="msn-hint">Add pals from Settings to start a group with them.</p> : null}
              <div className="msn-pick-list">
                {palUids.map((id) => {
                  const profile = profiles[id] || {}
                  const on = groupPicked.includes(id)
                  return (
                    <label key={id} className="msn-pick-row">
                      <input
                        type="checkbox"
                        checked={on}
                        onChange={() => setGroupPicked((prev) => (on ? prev.filter((row) => row !== id) : [...prev, id]))}
                      />
                      <MsnPicture person={{ ...profile, uid: id }} size={26} />
                      <span>{personTitle({ ...profile, uid: id })}</span>
                    </label>
                  )
                })}
              </div>
              <div className="msn-panel-actions">
                <button type="button" className="sm-primary-btn" disabled={!groupName.trim() || !groupPicked.length} onClick={makeGroup}>Create group</button>
                <button type="button" onClick={() => setPanel(null)}>Cancel</button>
              </div>
            </div>
          ) : null}
          {panel === 'room' ? (
            <div className="msn-panel" aria-label="New public room">
              <strong>New public room</strong>
              <p className="msn-hint">Anyone can read a public room. Signing in lets people post in it.</p>
              <div className="msn-panel-row">
                <input value={roomEmoji} maxLength={4} onChange={(event) => setRoomEmoji(event.target.value)} aria-label="Room emoji" className="msn-emoji-input" />
                <input value={roomName} maxLength={80} onChange={(event) => setRoomName(event.target.value)} placeholder="Room name" aria-label="Room name" />
              </div>
              <textarea rows={2} value={roomDesc} maxLength={300} onChange={(event) => setRoomDesc(event.target.value)} placeholder="What is this room about" aria-label="Room description" />
              <div className="msn-panel-actions">
                <button type="button" className="sm-primary-btn" disabled={!roomName.trim()} onClick={makeRoom}>Create room</button>
                <button type="button" onClick={() => setPanel(null)}>Cancel</button>
              </div>
            </div>
          ) : null}
          {!ready ? <p className="msn-hint">Sign in to look people up. Saved chats are still below.</p> : null}

          <div className="msn-list-scroll">
            {other && activeId && isDirect && !knownIds.has(activeId) ? (
              <div className="msn-row is-active">
                <MsnStatus presence={contactProfile?.presence} className="msn-row-status" />
                <MsnPicture person={other} size={40} />
                <button type="button" className="msn-row-main" onClick={() => openContact(other)}>
                  <span className="msn-row-name">{personTitle(other)}</span>
                  <span className="msn-row-tagline">{contactTagline || other.handle}</span>
                </button>
              </div>
            ) : null}

            {tab === 'chats' && pinnedCount > 0 && inbox.slice(0, pinnedCount).some(isPinned) ? (
              <p className="msn-group-caption">Pinned</p>
            ) : null}
            {tab === 'chats' ? inbox.map((row, rowIndex) => {
              const kind = ['group', 'room'].includes(row.kind) ? row.kind : 'dm'
              const unread = row.unread?.[user.uid] || 0
              const pinnedRow = isPinned(row)
              const showPinnedBreak = !pinnedRow && rowIndex === pinnedCount && pinnedCount > 0 && inbox.slice(0, pinnedCount).some(isPinned)
              const wrap = (node) => (
                <React.Fragment key={row.id}>
                  {showPinnedBreak ? <p className="msn-group-caption">All chats</p> : null}
                  <ChatSwipeRow
                    row={row}
                    userId={user.uid}
                    menuOpen={rowMenuId === row.id}
                    onToggleMenu={() => setRowMenuId(rowMenuId === row.id ? null : row.id)}
                    onAction={(action) => chatAction(row, action)}
                  >
                    {node}
                  </ChatSwipeRow>
                </React.Fragment>
              )
              if (kind !== 'dm') {
                const memberCount = row.memberUids?.length || 0
                return wrap(
                  <div className={`msn-row${row.id === activeId ? ' is-active' : ''}`}>
                    <span className="msn-row-status" aria-hidden="true">{kind === 'room' ? '🌐' : '👥'}</span>
                    <button
                      type="button"
                      className="msn-row-pic"
                      onClick={() => openRow(row)}
                      aria-label={`Open ${row.name || 'chat'}`}
                    >
                      <MsnPicture person={{ emoji: row.emoji, photoURL: '' }} size={40} />
                    </button>
                    <button type="button" className="msn-row-main" onClick={() => openRow(row)}>
                      <span className="msn-row-name">
                        {row.name || (kind === 'room' ? 'Public room' : 'Group chat')}
                        <em className="msn-row-status-word">({kind === 'room' ? `public · ${memberCount}` : `${memberCount} members`})</em>
                        {unread > 0 && !row.muted?.[user.uid] ? <span className="msn-unread" aria-label={`${unread} unread`} /> : null}
                      </span>
                      <span className="msn-row-tagline">{row.description || row.lastSender || row.emoji || ''}</span>
                      <span className="msn-row-preview">{row.lastBody || 'Start of the conversation'}</span>
                    </button>
                    <span className="msn-row-tail">
                      {row.updatedAtMs ? <time>{ago(row.updatedAtMs)}</time> : null}
                      <button
                        type="button"
                        className="msn-row-more"
                        aria-label={`Options for ${row.name || 'chat'}`}
                        aria-expanded={rowMenuId === row.id}
                        onClick={() => setRowMenuId(rowMenuId === row.id ? null : row.id)}
                      >
                        ⋯
                      </button>
                    </span>
                  </div>,
                )
              }
              const partnerUid = row.memberUids?.find((id) => id !== user?.uid)
              const person = row.members?.[partnerUid] || {}
              const profile = profiles[partnerUid] || person
              const preview = row.lastBody || 'Start of the conversation'
              const name = personTitle({ ...person, uid: partnerUid })
              return wrap(
                <div className={`msn-row${row.id === activeId ? ' is-active' : ''}`}>
                  <MsnStatus presence={profile?.presence} className="msn-row-status" />
                  <button
                    type="button"
                    className="msn-row-pic"
                    onClick={() => openPublicProfile({ ...profile, uid: partnerUid })}
                    aria-label={`View ${name}'s profile`}
                  >
                    <MsnPicture person={{ ...profile, uid: partnerUid }} size={40} />
                  </button>
                  <button type="button" className="msn-row-main" onClick={() => openRow(row)}>
                    <span className="msn-row-name">
                      {name}
                      <em className="msn-row-status-word">({presenceLabel(profile?.presence)})</em>
                      {unread > 0 && !row.muted?.[user.uid] ? <span className="msn-unread" aria-label={`${unread} unread`} /> : null}
                    </span>
                    <span className="msn-row-tagline">{String(profile?.bulletinTagline || '').trim() || personHandle({ ...person, uid: partnerUid })}</span>
                    <span className="msn-row-preview">{preview}</span>
                  </button>
                  <span className="msn-row-tail">
                    {row.updatedAtMs ? <time>{ago(row.updatedAtMs)}</time> : null}
                    <button
                      type="button"
                      className="msn-row-more"
                      aria-label={`Options for ${name}`}
                      aria-expanded={rowMenuId === row.id}
                      onClick={() => setRowMenuId(rowMenuId === row.id ? null : row.id)}
                    >
                      ⋯
                    </button>
                  </span>
                </div>,
              )
            }) : null}

            {tab === 'requests' ? (
              requestRows.length ? requestRows.map((row) => {
                const partnerUid = row.memberUids?.find((id) => id !== user?.uid)
                const person = row.members?.[partnerUid] || {}
                const profile = profiles[partnerUid] || person
                const name = personTitle({ ...person, uid: partnerUid })
                return (
                  <div key={row.id} className="msn-request-row">
                    <button type="button" className="msn-row-pic" onClick={() => openPublicProfile({ ...profile, uid: partnerUid })} aria-label={`View ${name}'s profile`}>
                      <MsnPicture person={{ ...profile, uid: partnerUid }} size={40} />
                    </button>
                    <div className="msn-row-main">
                      <span className="msn-row-name">{name}</span>
                      <span className="msn-row-preview">{row.lastBody || 'Wants to message you'}</span>
                    </div>
                    <div className="msn-request-actions">
                      <button type="button" className="sm-primary-btn" onClick={() => acceptRequest(row.id)}>Accept</button>
                      <button type="button" onClick={() => declineRequest(row.id)}>Decline</button>
                    </div>
                  </div>
                )
              }) : <p className="msn-hint">No message requests. Messages from people outside your pals wait here until you accept them.</p>
            ) : null}

            {tab === 'rooms' ? (
              <>
                {rooms.length ? rooms.map((room) => {
                  const joined = Array.isArray(room.memberUids) && room.memberUids.includes(user?.uid)
                  return (
                    <div key={room.id} className={`msn-row msn-row--room${room.id === activeId ? ' is-active' : ''}`}>
                      <span className="msn-row-status" aria-hidden="true">🌐</span>
                      <button type="button" className="msn-row-pic" onClick={() => openRoom(room)} aria-label={`Open ${room.name || 'room'}`}>
                        <MsnPicture person={{ emoji: room.emoji || '🌐', photoURL: '' }} size={40} />
                      </button>
                      <button type="button" className="msn-row-main" onClick={() => openRoom(room)}>
                        <span className="msn-row-name">
                          {room.name || 'Public room'}
                          <em className="msn-row-status-word">({joined ? 'joined' : 'join'})</em>
                        </span>
                        <span className="msn-row-tagline">{room.description || 'Public room · anyone can read, signed-in accounts can post'}</span>
                        <span className="msn-row-preview">{(room.memberUids?.length || 0)} member{(room.memberUids?.length || 0) === 1 ? '' : 's'}{room.lastBody ? ` · ${room.lastBody}` : ''}</span>
                      </button>
                    </div>
                  )
                }) : <p className="msn-hint">No public rooms yet. Use New room to make the first one.</p>}
                {archived.length ? <p className="msn-hint">Archived chats stay under Chats with the archive option.</p> : null}
              </>
            ) : null}

            {tab === 'chats' && inbox.length === 0 && !other ? (
              <p className="msn-hint">No chats yet. Add a contact to start one, or make a group or public room.</p>
            ) : null}

            {archived.length ? (
              <>
                <p className="msn-group-caption">Archived</p>
                {archived.map((row) => {
                  const uid = row.memberUids?.find((id) => id !== user?.uid)
                  const person = row.members?.[uid] || {}
                  const profile = profiles[uid] || person
                  const name = personTitle({ ...person, uid })
                  return (
                    <div key={row.id} className={`msn-row${row.id === activeId ? ' is-active' : ''}`}>
                      <MsnStatus presence={profile?.presence} className="msn-row-status" />
                      <button type="button" className="msn-row-main" onClick={() => openContact({ ...person, ...profile, uid })}>
                        <span className="msn-row-name">{name}</span>
                        <span className="msn-row-preview">{row.lastBody || 'Archived chat'}</span>
                      </button>
                      <span className="msn-row-tail">
                        <button type="button" className="msn-row-more" aria-label={`Restore ${name}`} onClick={() => chatAction(row, 'archive')}>↩</button>
                        <button type="button" className="msn-row-more" aria-label={`Delete ${name}`} onClick={() => chatAction(row, 'delete')}>✕</button>
                      </span>
                    </div>
                  )
                })}
              </>
            ) : null}
          </div>

          <div className="msn-strip">
            <span className="msn-strip-logo" aria-hidden="true"><span className="msn-strip-blocks" />GPN</span>
            <span className="msn-strip-text">Good Palantir Network</span>
          </div>
        </div>
      </MsnWindow>

      {other ? (
        <MsnWindow
          title={`${chatTitle} - Conversation`}
          icon="◈"
          className={`msn-window--chat${chatState === 'shaded' ? ' is-shaded' : ''}${chatState === 'filled' ? ' is-filled' : ''}${shake ? ' is-shaking' : ''}`}
          width={narrow ? '100%' : 566}
          start={start.chat}
          state={chatState}
          canDrag={!narrow}
          onClose={closeChat}
          onShade={() => setChatState((value) => (value === 'shaded' ? 'normal' : 'shaded'))}
          onFill={() => setChatState((value) => (value === 'filled' ? 'normal' : 'filled'))}
        >
          <div className="window-body msn-chat">
            <div className="msn-toolbar" role="toolbar" aria-label="Conversation tools">
              <button type="button" className="msn-tool" title="Invite someone" onClick={() => setAddOpen(true)}>
                <span aria-hidden="true">✉</span> Invite
              </button>
              <button
                type="button"
                className="msn-tool"
                title={!mediaReady ? 'Photos need the live account database' : (budget && !budget.canUpload ? budget.message : 'Send a photo')}
                disabled={!mediaReady || Boolean(budget && !budget.canUpload)}
                onClick={() => photoRef.current?.click()}
              >
                <span aria-hidden="true">▤</span> Send Files
              </button>
              <button type="button" className="msn-tool" title="Open broadcasts" onClick={() => navigate('/news/broadcasts')}>
                <span aria-hidden="true">◍</span> Voice
              </button>
              <button type="button" className="msn-tool" title="Open Tools/Resources" onClick={() => navigate('/tools')}>
                <span aria-hidden="true">▦</span> Activities
              </button>
              <button type="button" className="msn-tool" title="Open Tools/Resources" onClick={() => navigate('/tools')}>
                <span aria-hidden="true">▧</span> Games
              </button>
            </div>

            <div className="msn-chat-head">
              <button type="button" className="msn-back" onClick={closeChat}>Chats</button>
              {isDirect ? (
                <p className="msn-to">
                  To:{' '}
                  <button
                    type="button"
                    className="msn-to-link"
                    onClick={() => other?.uid && openPublicProfile({ ...contactProfile, uid: other.uid })}
                  >
                    <strong>{chatTitle}</strong>
                  </button>{' '}
                  &lt;{other?.handle}&gt;
                </p>
              ) : (
                <p className="msn-to">
                  <strong>{chatTitle}</strong>{' '}
                  <em className="msn-row-status-word">
                    ({activeKind === 'room' ? 'public room' : 'group'} · {active?.memberUids?.length || 0} member{(active?.memberUids?.length || 0) === 1 ? '' : 's'})
                  </em>
                </p>
              )}
              <span className="msn-chat-head-actions">
                <button
                  type="button"
                  className="msn-tool msn-tool--icon"
                  title="Search this chat"
                  aria-label="Search this chat"
                  aria-pressed={showChatSearch}
                  onClick={() => { setShowChatSearch((value) => !value); if (showChatSearch) setChatSearch('') }}
                >
                  ⌕
                </button>
                <button
                  type="button"
                  className="msn-tool msn-tool--icon"
                  title="Message settings"
                  aria-label="Message settings"
                  onClick={() => setSettingsOpen(true)}
                >
                  ⚙
                </button>
              </span>
            </div>

            {showChatSearch ? (
              <div className="msn-chat-search">
                <input
                  value={chatSearch}
                  onChange={(event) => setChatSearch(event.target.value)}
                  placeholder="Search this chat"
                  aria-label="Search this chat"
                />
                {chatSearch ? <button type="button" onClick={() => setChatSearch('')}>Clear</button> : null}
              </div>
            ) : null}

            {isDirect && contactPresence !== 'online' ? (
              <p className="msn-banner msn-banner--away">
                <span className="msn-banner-mark" aria-hidden="true">i</span>
                {chatTitle} may not reply because their status is {presenceLabel(contactPresence)}.
              </p>
            ) : null}

            <p className="msn-security">Never give out your password or credit card number in an instant message.</p>

            <div className="msn-chat-main">
              <div className={`msn-log${shake ? ' is-shaking' : ''}`} ref={logRef} role="log" aria-label={`Messages with ${personTitle(other)}`}>
                {groups.length === 0 ? (
                  <p className="msn-hint">
                    {chatSearch.trim()
                      ? 'No messages in this chat match that search.'
                      : `This is the start of your conversation with ${chatTitle}.`}
                  </p>
                ) : null}
                {groups.map((group) => {
                  const imageOwner = group.mine ? myProfile : contactProfile
                  const firstSender = group.items[0] || {}
                  const senderUid = firstSender.fromUid
                  const senderMember = active?.members?.[senderUid] || profiles[senderUid] || null
                  const senderName = group.mine ? 'You' : (isDirect ? chatTitle : (firstSender.senderName || senderMember?.displayName || 'Someone'))
                  const senderPerson = group.mine
                    ? myProfile
                    : (isDirect ? contactProfile : { ...(senderMember || {}), displayName: senderName, emoji: firstSender.senderEmoji || senderMember?.emoji || '◈', uid: senderUid })
                  const partnerReadAt = isDirect && partnerId ? Number(active?.readAtMs?.[partnerId] || 0) : 0
                  return (
                    <div key={group.key} className={`msn-group${group.mine ? ' is-mine' : ''}`}>
                      {group.items.map((message) => {
                        const left = message.expiresAtMs ? Number(message.expiresAtMs) - now : null
                        const reactions = message.reactions && typeof message.reactions === 'object' ? Object.entries(message.reactions) : []
                        const mediaKind = message.media?.kind || (message.media?.url ? 'image' : '')
                        const readState = message.mine && readReceipts && isDirect
                          ? (partnerReadAt >= Number(message.createdAtMs || 0) && partnerReadAt > 0 ? ' · Read' : ' · Sent')
                          : ''
                        return (
                          <div key={message.id} className={`msn-bubble-row${left != null && left <= 10000 ? ' is-expiring' : ''}`}>
                            {!group.mine && !isDirect ? (
                              <button
                                type="button"
                                className="msn-bubble-sender"
                                onClick={() => senderPerson?.uid && openPublicProfile({ ...senderPerson, uid: senderUid })}
                              >
                                <MsnPicture person={senderPerson} size={22} />
                                <span>{senderName}</span>
                              </button>
                            ) : null}
                            <div className="msn-bubble">
                              {message.item?.title ? <p className="msn-card">{message.item.title}</p> : null}
                              {mediaKind === 'image' && message.media?.path && message.media?.url ? (
                                <button type="button" className="msn-photo" onClick={() => setLightbox(message.media.url)}>
                                  <img
                                    src={message.media.url}
                                    alt=""
                                    loading="lazy"
                                    referrerPolicy="no-referrer"
                                    onError={(event) => { event.currentTarget.hidden = true }}
                                  />
                                </button>
                              ) : null}
                              {mediaKind === 'voice' && message.media?.url ? (
                                <div className="msn-voice">
                                  <audio controls src={message.media.url} preload="none" />
                                  <span>Voice note{message.media.durationMs ? ` · ${Math.round(message.media.durationMs / 1000)}s` : ''}</span>
                                </div>
                              ) : null}
                              {mediaKind === 'file' && message.media?.url ? (
                                <a className="msn-file" href={message.media.url} target="_blank" rel="noopener noreferrer">
                                  ▤ {message.media.name || 'Attachment'}
                                </a>
                              ) : null}
                              {message.body || message.e2ee ? <MessageText key={message.id} message={message} user={user} /> : null}
                              {reactions.length ? (
                                <div className="msn-reactions">
                                  {reactions.map(([emoji, uids]) => (
                                    <button
                                      key={emoji}
                                      type="button"
                                      className={`msn-reaction${Array.isArray(uids) && uids.includes(user?.uid) ? ' is-mine' : ''}`}
                                      onClick={() => react(message.id, emoji)}
                                      aria-label={`${emoji} ${Array.isArray(uids) ? uids.length : 0}`}
                                    >
                                      {emoji}{Array.isArray(uids) && uids.length > 1 ? ` ${uids.length}` : ''}
                                    </button>
                                  ))}
                                </div>
                              ) : null}
                              <div className="msn-reaction-bar">
                                {reactFor === message.id ? (
                                  ['👍', '❤️', '😂', '😮', '😢'].map((emoji) => (
                                    <button key={emoji} type="button" className="msn-reaction" onClick={() => react(message.id, emoji)}>{emoji}</button>
                                  ))
                                ) : (
                                  <button type="button" className="msn-reaction-add" onClick={() => setReactFor(reactFor === message.id ? null : message.id)} aria-label="React to this message">☺+</button>
                                )}
                              </div>
                            </div>
                            <p className="msn-stamp">
                              {when(message.createdAtMs)}
                              {left != null ? ` · Disappears in ${countdownText(left)}` : ''}
                              {readState}
                            </p>
                          </div>
                        )
                      })}
                      <div className="msn-group-foot">
                        {!group.mine && senderUid ? (
                          <button
                            type="button"
                            className="msn-group-foot-profile"
                            onClick={() => openPublicProfile({ ...(senderPerson || contactProfile || {}), uid: senderUid })}
                            aria-label={`Open ${senderName}'s profile`}
                          >
                            <MsnPicture person={senderPerson || contactProfile} size={40} />
                          </button>
                        ) : (
                          <MsnPicture person={imageOwner} size={40} />
                        )}
                        <span>{senderName}</span>
                      </div>
                    </div>
                  )
                })}
                {typingNames.length ? (
                  <p className="msn-typing" aria-live="polite">
                    {typingNames.join(', ')} {typingNames.length === 1 ? 'is' : 'are'} typing…
                  </p>
                ) : null}
              </div>

              <aside className="msn-pictures" aria-label="Display pictures">
                {isDirect ? (
                  <div className="msn-pic-panel">
                    <MsnPicture person={contactProfile} size={64} label={chatTitle} />
                    <button
                      type="button"
                      className="msn-pic-caret"
                      aria-label={`Open ${chatTitle}'s profile`}
                      onClick={() => other?.uid && openPublicProfile({ ...contactProfile, uid: other.uid })}
                    >
                      ▾
                    </button>
                  </div>
                ) : (
                  <div className="msn-room-info">
                    <p className="msn-about-title">{active?.emoji} {chatTitle}</p>
                    <p className="msn-hint">{active?.description || (activeKind === 'room' ? 'Public room' : 'Group chat')}</p>
                    <p className="msn-group-caption">Members</p>
                    {Object.entries(active?.members || {}).slice(0, 12).map(([memberUid, member]) => (
                      <button
                        key={memberUid}
                        type="button"
                        className="msn-member-row"
                        onClick={() => openPublicProfile({ ...(profiles[memberUid] || member), uid: memberUid })}
                      >
                        <MsnPicture person={{ ...member, uid: memberUid }} size={24} />
                        <span>{member.displayName || 'Anonymous'}</span>
                      </button>
                    ))}
                  </div>
                )}
                <div className="msn-pic-panel">
                  <MsnPicture person={myProfile} size={64} label="Your display picture" />
                  <SystemEmojiButton
                    label="Change your display picture"
                    value={String(user?.emoji || '')}
                    placement="up"
                    triggerClassName="msn-pic-caret"
                    triggerContent={<span aria-hidden="true">▾</span>}
                    onPick={(mark) => updateAccount({ emoji: mark }).catch(() => {})}
                  />
                </div>
              </aside>
            </div>

            <form className="msn-compose" onSubmit={onSend}>
              <div className="msn-format" role="toolbar" aria-label="Formatting">
                <button type="button" className="msn-fmt" disabled title="Fonts follow the Windows face here">A</button>
                <SystemEmojiButton
                  label="Emoticon"
                  placement="up"
                  targetRef={composerRef}
                  triggerClassName="msn-fmt"
                  triggerContent={<span aria-hidden="true">☺</span>}
                  onPick={insertEmoji}
                />
                <button
                  type="button"
                  className={`msn-fmt${recording ? ' is-recording' : ''}`}
                  title={recording ? 'Stop and attach the voice note' : (!mediaReady ? 'Voice notes need the live account database' : (budget && !budget.canUpload ? budget.message : 'Record a voice note'))}
                  aria-pressed={recording}
                  disabled={!mediaReady || (!recording && Boolean(budget && !budget.canUpload))}
                  onClick={toggleVoice}
                >
                  {recording ? '■' : '♪'}
                </button>
                <button type="button" className="msn-fmt" disabled title="Winks are not installed">☺!</button>
                <button
                  type="button"
                  className="msn-fmt"
                  title={!mediaReady ? 'Photos need the live account database' : (budget && !budget.canUpload ? budget.message : 'Send a photo')}
                  disabled={!mediaReady || Boolean(budget && !budget.canUpload)}
                  onClick={() => photoRef.current?.click()}
                >
                  ▣
                </button>
                <button
                  type="button"
                  className="msn-fmt"
                  title={!mediaReady ? 'Files need the live account database' : (budget && !budget.canUpload ? budget.message : 'Send a file')}
                  disabled={!mediaReady || Boolean(budget && !budget.canUpload)}
                  onClick={() => fileRef.current?.click()}
                >
                  ▤
                </button>
                <button type="button" className="msn-fmt" disabled title="Gifts are not installed">✦</button>
                <button type="button" className="msn-fmt" title="Nudge this window" onClick={nudge}>⚡</button>
              </div>
              <div className="msn-compose-row">
                <textarea
                  ref={composerRef}
                  rows={2}
                  value={text}
                  onChange={onComposerChange}
                  onBlur={onComposerBlur}
                  onKeyDown={onComposerKey}
                  placeholder={`Message ${chatTitle}`}
                  aria-label={`Message ${chatTitle}`}
                />
                <button type="submit" className="msn-send" disabled={!text.trim() && !photo && !file && !voice && !recording}>Send</button>
              </div>
              <div className="msn-compose-extra">
                <input
                  ref={photoRef}
                  type="file"
                  accept="image/*"
                  className="msn-hidden-file"
                  onChange={pickPhoto}
                  aria-label="Attach a photo"
                />
                <input
                  ref={fileRef}
                  type="file"
                  className="msn-hidden-file"
                  onChange={pickFile}
                  aria-label="Attach a file"
                />
                {photo ? <span className="msn-chip">Photo attached</span> : null}
                {file ? <span className="msn-chip">{file.name} attached</span> : null}
                {voice ? <span className="msn-chip">Voice note attached</span> : null}
                {recording ? <span className="msn-chip msn-chip--live">Recording… press ■ to attach</span> : null}
                {budget && budget.paused ? <span className="msn-chip">{budget.message}</span> : null}
                <label className="msn-field">
                  Timer
                  <select
                    value={String(active?.disappearMs || '')}
                    onChange={(event) => setConversationTimer(activeId, Number(event.target.value) || 0).catch((error) => setSendError(error.message || 'Could not save that timer'))}
                  >
                    <option value="">Off</option>
                    {DISAPPEAR_CHOICES.map((choice) => <option key={choice.id} value={choice.ms}>{choice.label}</option>)}
                  </select>
                </label>
                <label className="msn-field">
                  This message
                  <select value={burst} onChange={(event) => setBurst(event.target.value)} aria-label="Short disappearing time">
                    <option value="">{active?.disappearMs ? `Chat timer (${disappearLabel(active.disappearMs)})` : 'Stays'}</option>
                    {DISAPPEAR_CHOICES.filter((choice) => choice.short).map((choice) => (
                      <option key={choice.id} value={choice.ms}>{choice.label}</option>
                    ))}
                  </select>
                </label>
              </div>
              {sendError ? <p className="msn-error">{sendError}</p> : null}
              {photoError ? <p className="msn-error">{photoError}</p> : null}
            </form>
          </div>
        </MsnWindow>
      ) : null}

      {addOpen ? (
        <div className="msn-modal" role="presentation" onClick={(event) => { if (event.target === event.currentTarget) setAddOpen(false) }}>
          <div className="window msn-dialog" role="dialog" aria-label="Add a Contact">
            <div className="title-bar">
              <div className="title-bar-text">Add a Contact</div>
              <div className="title-bar-controls">
                <button type="button" aria-label="Close" title="Close" onClick={() => setAddOpen(false)} />
              </div>
            </div>
            <div className="window-body">
              <label className="msn-field">
                Find a person
                <input
                  value={find}
                  onChange={(event) => setFind(event.target.value)}
                  placeholder="Name or handle"
                  autoFocus
                />
              </label>
              <div className="msn-find-list">
                {people.map((person) => (
                  <div key={person.uid} className="msn-find-row">
                    <MsnStatus presence={person.presence} />
                    <MsnPicture person={person} size={40} />
                    <span className="msn-find-copy">
                      <strong>{personTitle(person)}</strong>
                      <em>{personHandle(person)}{person.bulletinTagline ? ` · ${person.bulletinTagline}` : ''}</em>
                    </span>
                    <button type="button" className="sm-primary-btn" onClick={() => choose(person)}>Message</button>
                  </div>
                ))}
                {find.trim() && !searching && people.length === 0 ? <p className="msn-hint">No accounts match.</p> : null}
                {!ready ? <p className="msn-hint">Sign in to look people up.</p> : null}
              </div>
              <div className="msn-dialog-actions">
                <button type="button" onClick={() => setAddOpen(false)}>Close</button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {settingsOpen ? (
        <div className="msn-modal" role="presentation" onClick={(event) => { if (event.target === event.currentTarget) setSettingsOpen(false) }}>
          <div className="window msn-dialog" role="dialog" aria-label="Message settings">
            <div className="title-bar">
              <div className="title-bar-text">Message settings</div>
              <div className="title-bar-controls">
                <button type="button" aria-label="Close" title="Close" onClick={() => setSettingsOpen(false)} />
              </div>
            </div>
            <div className="window-body">
              <label className="sm-check">
                <input type="checkbox" checked={readReceipts} onChange={(event) => setReadReceipts(event.target.checked)} />
                Read receipts — show Read once the other person has opened the chat
              </label>
              <label className="sm-check">
                <input type="checkbox" checked={typingOn} onChange={(event) => setTypingOn(event.target.checked)} />
                Typing indicators — let the chat see when you are typing
              </label>
              {active ? (
                <>
                  <label className="msn-field">
                    Disappearing messages in this chat
                    <select
                      value={String(active.disappearMs || '')}
                      onChange={(event) => setConversationTimer(activeId, Number(event.target.value) || 0).catch((error) => setSendError(error.message || 'Could not save that timer'))}
                    >
                      <option value="">Off</option>
                      {DISAPPEAR_CHOICES.map((choice) => <option key={choice.id} value={choice.ms}>{choice.label}</option>)}
                    </select>
                  </label>
                  <div className="msn-settings-actions">
                    <button type="button" onClick={() => { setBox(activeId, active?.box?.[user?.uid] === 'archived' ? 'inbox' : 'archived'); setSettingsOpen(false) }}>
                      {active?.box?.[user?.uid] === 'archived' ? 'Unarchive chat' : 'Archive chat'}
                    </button>
                    <button
                      type="button"
                      className="msn-danger-btn"
                      onClick={() => {
                        if (typeof window !== 'undefined' && !window.confirm('Delete this chat from your list? It disappears from your messages.')) return
                        setBox(activeId, 'deleted')
                        setSettingsOpen(false)
                        closeChat()
                      }}
                    >
                      Delete chat
                    </button>
                  </div>
                </>
              ) : null}
              <p className="msn-hint">Photos, files and voice notes stay in the chat like any message; the disappearing timer still applies. These settings are kept on this device.</p>
              <div className="msn-dialog-actions">
                <button type="button" onClick={() => setSettingsOpen(false)}>Done</button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {about ? (
        <div className="msn-modal" role="presentation" onClick={(event) => { if (event.target === event.currentTarget) setAbout(false) }}>
          <div className="window msn-dialog" role="dialog" aria-label="About GP Messenger">
            <div className="title-bar">
              <div className="title-bar-text">About GP Messenger</div>
              <div className="title-bar-controls">
                <button type="button" aria-label="Close" title="Close" onClick={() => setAbout(false)} />
              </div>
            </div>
            <div className="window-body">
              <p className="msn-about-title">GP Messenger</p>
              <p>Chat with other accounts on Good Palantir. Messages, unread counts and the disappearing timer are kept in your account database.</p>
              <p className="msn-security">Never give out your password or credit card number in an instant message.</p>
              <div className="msn-dialog-actions">
                <button type="button" onClick={() => setAbout(false)}>OK</button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {lightbox ? (
        <div className="msn-modal msn-modal--photo" role="presentation" onClick={() => setLightbox(null)}>
          <div className="window msn-dialog msn-dialog--photo" role="dialog" aria-label="Photo">
            <div className="title-bar">
              <div className="title-bar-text">Photo</div>
              <div className="title-bar-controls">
                <button type="button" aria-label="Close" title="Close" onClick={() => setLightbox(null)} />
              </div>
            </div>
            <div className="window-body">
              <img src={lightbox} alt="" referrerPolicy="no-referrer" />
              <div className="msn-dialog-actions">
                <button type="button" onClick={() => setLightbox(null)}>Close</button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
      {undo ? (
        <div className="msn-undo" role="status" aria-live="polite">
          <span>{undo.label}</span>
          <button type="button" onClick={runUndo}>Undo</button>
        </div>
      ) : null}
    </div>
  )
}


/**
 * The messenger over the desktop: the tray opens it where the visitor is, and the
 * Accounts window no longer holds it, so one click opens one window.
 */
export function MessengerOverlay() {
  const { messengerOpen } = useSuperMapAccount()
  if (!messengerOpen) return null
  // The iPhone wrapper has its own native Messenger; Android and the browser keep MSN.
  return isIosNativeApp() ? <MobileMessengerNative /> : <MsnMessenger />
}
