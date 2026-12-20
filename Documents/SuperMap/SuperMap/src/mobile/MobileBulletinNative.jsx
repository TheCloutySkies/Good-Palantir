/**
 * Hosts the native SwiftUI social platform on the iPhone wrapper.
 *
 * Profiles, bulletins and comments, groups and threads, photo albums, pals,
 * friend requests and the activity feed come from the same Firestore
 * subscriptions the web page uses. Actions run through the same functions.
 */
import { useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { registerPlugin } from '@capacitor/core'
import { useSuperMapAccount } from '../features/accounts/SuperMapAccounts'
import { personHandle } from '../features/accounts/accountIdentity'
import {
  addThreadPost,
  createBoard,
  createThread,
  ensureStarterBoards,
  joinBoard,
  leaveBoard,
  searchDiscoverableUsers,
  setThreadSticky,
  subscribeBoards,
  subscribePosts,
  subscribeThreads,
} from '../features/accounts/socialData'
import {
  answerRequest,
  palsOf,
  removePal,
  requestPal,
  subscribePals,
  subscribeRequests,
  subscribeSentRequests,
} from '../features/accounts/pals'
import {
  SOCIAL_THEMES,
  addAlbumPhoto,
  addBulletinComment,
  addProfileComment,
  createAlbum,
  createBulletin,
  createStatus,
  deleteAlbum,
  deleteAlbumPhoto,
  deleteBulletin,
  deleteBulletinComment,
  deleteProfileComment,
  deleteStatus,
  loadProfilesByIds,
  logActivity,
  sanitizeCustomCss,
  setProfilePhoto,
  subscribeActivity,
  subscribeAlbumPhotos,
  subscribeAlbums,
  subscribeBulletinComments,
  subscribeBulletins,
  subscribeProfile,
  subscribeProfileComments,
  subscribePublicAlbums,
  subscribeStatuses,
  updateSocialProfile,
} from '../features/social/socialApi'
import { isNativeApp } from '../lib/nativePlatform'
import { subscribeStorageBudget } from '../lib/storageBudget'

const GoodPhone = registerPlugin('GoodPhone')

function fileFromBase64(base64, name, mime) {
  const binary = atob(String(base64 || ''))
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return new File([bytes], name || 'Photo.jpg', { type: mime || 'image/jpeg' })
}

function plainPerson(row, fallback = {}) {
  const source = row || {}
  const handle = String(source.handle || fallback.handle || '')
  const rawName = String(source.displayName || fallback.displayName || '').trim()
  const generic = !rawName || ['anonymous', 'member'].includes(rawName.toLowerCase())
  return {
    uid: String(source.uid || source.id || fallback.uid || ''),
    displayName: generic ? (handle || 'Member') : rawName,
    emoji: String(source.emoji || fallback.emoji || '◈'),
    handle,
    photoURL: String(source.photoURL || fallback.photoURL || ''),
    presence: String(source.presence || 'offline'),
    bio: String(source.bio || ''),
    headline: String(source.headline || source.bulletinTagline || fallback.headline || ''),
    accountNumber: String(source.accountNumber || ''),
  }
}

function plainComment(row, viewerUid, ownerUid, index) {
  return {
    id: String(row?.id || `comment-${index}`),
    authorUid: String(row?.authorUid || ''),
    authorName: String(row?.authorName || 'Member'),
    authorEmoji: String(row?.authorEmoji || '◈'),
    authorHandle: String(row?.authorHandle || ''),
    body: String(row?.body || '').slice(0, 2000),
    createdAtMs: Number(row?.createdAtMs || 0),
    canDelete: Boolean(viewerUid && (row?.authorUid === viewerUid || ownerUid === viewerUid)),
  }
}

function plainBulletin(row, viewerUid, index) {
  return {
    id: String(row?.id || `bulletin-${index}`),
    authorUid: String(row?.authorUid || ''),
    authorName: String(row?.authorName || 'Member'),
    authorEmoji: String(row?.authorEmoji || '◈'),
    authorHandle: String(row?.authorHandle || ''),
    authorPhotoURL: String(row?.authorPhotoURL || ''),
    title: String(row?.title || '').slice(0, 180),
    body: String(row?.body || '').slice(0, 4000),
    mood: String(row?.mood || '').slice(0, 120),
    createdAtMs: Number(row?.createdAtMs || 0),
    mine: Boolean(viewerUid && row?.authorUid === viewerUid),
  }
}

function plainActivity(row, index) {
  return {
    id: String(row?.id || `activity-${index}`),
    actorUid: String(row?.actorUid || ''),
    actorName: String(row?.actorName || 'Member'),
    actorEmoji: String(row?.actorEmoji || '◈'),
    actorPhotoURL: String(row?.actorPhotoURL || ''),
    type: String(row?.type || 'profile'),
    text: String(row?.text || ''),
    targetId: String(row?.targetId || ''),
    targetType: String(row?.targetType || ''),
    createdAtMs: Number(row?.createdAtMs || 0),
  }
}

function plainAlbum(row, viewerUid, index) {
  return {
    id: String(row?.id || `album-${index}`),
    ownerUid: String(row?.ownerUid || ''),
    ownerName: String(row?.ownerName || 'Member'),
    title: String(row?.title || 'Album').slice(0, 100),
    description: String(row?.description || '').slice(0, 400),
    createdAtMs: Number(row?.createdAtMs || 0),
    mine: Boolean(viewerUid && row?.ownerUid === viewerUid),
  }
}

function plainPhoto(row, viewerUid, index) {
  return {
    id: String(row?.id || `photo-${index}`),
    albumId: String(row?.albumId || ''),
    ownerUid: String(row?.ownerUid || ''),
    ownerName: String(row?.ownerName || 'Member'),
    url: String(row?.url || ''),
    caption: String(row?.caption || '').slice(0, 240),
    createdAtMs: Number(row?.createdAtMs || 0),
    mine: Boolean(viewerUid && row?.ownerUid === viewerUid),
  }
}

function plainStatus(row, index) {
  return {
    id: String(row?.id || `status-${index}`),
    text: String(row?.title || '').slice(0, 180),
    summary: String(row?.summary || '').slice(0, 1000),
    createdAtMs: Number(row?.createdAtMs || 0),
  }
}

function plainBoard(row, viewerUid, index) {
  const members = Array.isArray(row?.memberUids) ? row.memberUids.map(String) : []
  return {
    id: String(row?.id || `board-${index}`),
    name: String(row?.name || 'Group'),
    description: String(row?.description || '').slice(0, 240),
    emoji: String(row?.emoji || '💬'),
    threadCount: Number(row?.threadCount || 0),
    memberCount: Number(row?.memberCount || members.length || 0),
    joined: Boolean(viewerUid && members.includes(viewerUid)),
    mine: Boolean(viewerUid && row?.createdBy === viewerUid),
  }
}

function plainThread(row, index) {
  return {
    id: String(row?.id || `thread-${index}`),
    boardId: String(row?.boardId || ''),
    title: String(row?.title || 'Untitled thread'),
    authorName: String(row?.authorName || row?.lastAuthorName || 'Member'),
    authorUid: String(row?.authorUid || ''),
    authorEmoji: String(row?.authorEmoji || row?.lastEmoji || '◈'),
    replyCount: Number(row?.replyCount || 0),
    updatedMs: Number(row?.lastPostAtMs || row?.createdAtMs || 0),
    sticky: Boolean(row?.sticky),
  }
}

function plainPost(row, index) {
  return {
    id: String(row?.id || `post-${index}`),
    body: String(row?.body || '').slice(0, 4000),
    authorUid: String(row?.authorUid || ''),
    authorName: String(row?.authorName || 'Member'),
    authorEmoji: String(row?.authorEmoji || '◈'),
    createdAtMs: Number(row?.createdAtMs || 0),
    original: Boolean(row?.original),
  }
}

function plainRequest(row, person) {
  return {
    id: String(row?.id || ''),
    fromUid: String(row?.fromUid || ''),
    toUid: String(row?.toUid || ''),
    person: plainPerson(person || {}, { uid: row?.fromUid || row?.toUid || '' }),
  }
}

export default function MobileBulletinNative() {
  const navigate = useNavigate()
  const navigateRef = useRef(navigate)
  useEffect(() => {
    navigateRef.current = navigate
  }, [navigate])
  const account = useSuperMapAccount()
  const { user, updateAccount } = account
  const userRef = useRef(user)
  userRef.current = user
  const updateAccountRef = useRef(updateAccount)
  updateAccountRef.current = updateAccount

  const alive = useRef(true)
  const presented = useRef(false)
  const budgetRef = useRef(null)
  const state = useRef({
    boards: [],
    threads: [],
    posts: [],
    bulletins: [],
    bulletinComments: [],
    bulletinId: '',
    activity: [],
    albums: [],
    photos: [],
    albumId: '',
    profile: null,
    profileComments: [],
    profileStatuses: [],
    profileAlbums: [],
    profileTop: [],
    profilePals: [],
    requests: [],
    sentRequests: [],
    pals: [],
    people: [],
    searching: false,
    error: '',
    busy: false,
  })
  const raw = useRef({
    viewerUid: '',
    boards: [],
    threads: [],
    posts: [],
    thread: null,
    bulletins: [],
    albums: [],
    album: null,
    photos: [],
    profile: null,
    profileSeed: null,
    profileKey: '',
    profilePalsKey: '',
    profileTopKey: '',
    myProfile: null,
    myPalsKey: '',
    requests: [],
    sent: [],
    people: [],
    searchSeq: 0,
  })
  const stops = useRef({})

  const push = (forcePresent = false) => {
    if (!alive.current) return
    const me = userRef.current
    const current = state.current
    const profile = current.profile
      ? {
        ...current.profile,
        comments: current.profileComments,
        statuses: current.profileStatuses,
        albums: current.profileAlbums,
        topPeople: current.profileTop,
        palsPeople: current.profilePals,
        pending: raw.current.sent.some((row) => row.toUid === current.profile?.uid),
      }
      : null
    const payload = {
      signedIn: Boolean(me?.uid),
      realAccount: Boolean(me?.uid && me.anonymous !== true),
      uid: String(me?.uid || ''),
      name: String(me?.displayName || ''),
      emoji: String(me?.emoji || '◈'),
      handle: String(me?.handle || personHandle(me || {})),
      photoURL: String(me?.photoURL || ''),
      boards: current.boards,
      threads: current.threads,
      posts: current.posts,
      boardId: current.boardId || '',
      threadId: current.threadId || '',
      bulletins: current.bulletins,
      bulletinComments: current.bulletinComments,
      bulletinId: current.bulletinId,
      activity: current.activity,
      albums: current.albums,
      photos: current.photos,
      albumId: current.albumId,
      profile,
      requests: current.requests,
      sentRequests: current.sentRequests,
      pals: current.pals,
      people: current.people,
      searching: current.searching,
      error: current.error,
      busy: current.busy,
      themes: SOCIAL_THEMES.map((theme) => ({ id: theme.id, label: theme.label })),
      budget: budgetRef.current
        ? {
          canUpload: Boolean(budgetRef.current.canUpload),
          paused: Boolean(budgetRef.current.paused),
          ownerOverride: Boolean(budgetRef.current.ownerOverride),
          message: String(budgetRef.current.message || ''),
        }
        : null,
    }
    if (!presented.current || forcePresent) {
      presented.current = true
      GoodPhone.presentBulletin({ data: payload }).catch(() => {})
    } else {
      GoodPhone.updateBulletin({ data: payload }).catch(() => {})
    }
  }

  useEffect(() => {
    if (!user) { budgetRef.current = null; return undefined }
    return subscribeStorageBudget(user, (snapshot) => {
      budgetRef.current = snapshot
      push()
    })
    // push reads live refs, so it is stable for this subscription.
  }, [user])

  useEffect(() => {
    if (!isNativeApp()) return undefined
    const meUid = user?.uid || ''
    alive.current = true
    raw.current.viewerUid = meUid
    const stopBag = stops.current
    const currentStops = () => stopBag

    function clearProfileSubs() {
      const list = currentStops()
      list.stopProfile?.()
      list.stopProfileComments?.()
      list.stopProfileStatuses?.()
      list.stopProfileAlbums?.()
      list.stopProfilePals?.()
      list.stopProfileTop?.()
      list.stopProfile = null
      list.stopProfileComments = null
      list.stopProfileStatuses = null
      list.stopProfileAlbums = null
      list.stopProfilePals = null
      list.stopProfileTop = null
    }

    function clearAlbumSubs() {
      const list = currentStops()
      list.stopPhotos?.()
      list.stopPhotos = null
    }

    function clearBulletinSubs() {
      const list = currentStops()
      list.stopBulletinComments?.()
      list.stopBulletinComments = null
    }

    function clearMyPals() {
      const list = currentStops()
      list.stopMyPals?.()
      list.stopMyPals = null
    }

    function computeProfile() {
      if (!alive.current) return
      const p = raw.current.profile
      if (!p) {
        state.current.profile = null
        push()
        return
      }
      const me = userRef.current
      const seed = raw.current.profileSeed || {}
      const base = seed.uid === p.uid ? seed : {}
      const name = p.displayName && p.displayName !== 'Member'
        ? p.displayName
        : (base.displayName || p.displayName || 'Member')
      const emoji = p.emoji && p.emoji !== '◈' ? p.emoji : (base.emoji || '◈')
      const handle = p.handle || base.handle || ''
      const isSelf = Boolean(me?.uid && p.uid === me.uid)
      const pals = Array.isArray(p.pals) ? p.pals : []
      // The viewer's own pal list is readable even when this profile hides
      // its list, so it decides whether the viewer is one of its pals.
      const isPal = Boolean(me?.uid && (pals.includes(me.uid) || (me?.pals || []).includes(p.uid)))
      const locked = p.visibility === 'private' && !isSelf && !isPal
      const showPals = isSelf || p.showPals === 'everyone' || (p.showPals === 'pals' && isPal)
      const topKey = (p.topFriends || []).join(',')
      const palsKey = pals.join(',')
      const list = currentStops()
      if (topKey !== raw.current.profileTopKey) {
        raw.current.profileTopKey = topKey
        list.stopProfileTop?.()
        list.stopProfileTop = null
        state.current.profileTop = []
        if (topKey) {
          loadProfilesByIds(topKey.split(',')).then((rows) => {
            if (!alive.current || raw.current.profileTopKey !== topKey) return
            const map = new Map(rows.map((row) => [row.uid, plainPerson(row)]))
            state.current.profileTop = topKey.split(',').map((id) => map.get(id)).filter(Boolean).slice(0, 8)
            computeProfile()
          }).catch(() => {})
        }
      }
      if (palsKey !== raw.current.profilePalsKey) {
        raw.current.profilePalsKey = palsKey
        list.stopProfilePals?.()
        list.stopProfilePals = null
        state.current.profilePals = []
        if (showPals && palsKey) {
          list.stopProfilePals = subscribePals(palsKey.split(','), (rows) => {
            if (!alive.current) return
            state.current.profilePals = (Array.isArray(rows) ? rows : []).map((row) => plainPerson(row, { uid: row.uid }))
            computeProfile()
          })
        }
      }
      state.current.profile = {
        uid: p.uid,
        displayName: name,
        emoji,
        handle,
        accountNumber: p.accountNumber || '',
        photoURL: p.photoURL || base.photoURL || '',
        presence: p.presence || 'offline',
        mood: p.mood || '',
        headline: p.headline || p.bulletinTagline || '',
        aboutMe: p.aboutMe || p.bio || '',
        interests: p.interests || '',
        music: p.music || '',
        profileTheme: p.profileTheme || 'midnight',
        customCss: p.customCss || '',
        profileViews: Number(p.profileViews || 0),
        lastActiveMs: Number(p.lastActiveMs || 0),
        visibility: p.visibility || 'public',
        isSelf,
        isPal,
        locked,
        showPals,
        palsCount: pals.length,
        topFriends: Array.isArray(p.topFriends) ? p.topFriends : [],
        palUids: pals,
        pending: raw.current.sent.some((row) => row.toUid === p.uid),
      }
      push()
    }

    function openProfile(uidValue, seedPerson) {
      const target = String(uidValue || '')
      clearProfileSubs()
      clearAlbumSubs()
      raw.current.profile = null
      raw.current.profileSeed = seedPerson || null
      raw.current.profileKey = target
      raw.current.profileTopKey = ''
      raw.current.profilePalsKey = ''
      state.current.profileComments = []
      state.current.profileStatuses = []
      state.current.profileAlbums = []
      state.current.profileTop = []
      state.current.profilePals = []
      state.current.profile = null
      if (!target) {
        push()
        return
      }
      const list = currentStops()
      list.stopProfile = subscribeProfile(target, (row) => {
        if (!alive.current || raw.current.profileKey !== target) return
        raw.current.profile = row
        computeProfile()
      })
      list.stopProfileComments = subscribeProfileComments(target, (rows) => {
        if (!alive.current || raw.current.profileKey !== target) return
        state.current.profileComments = (Array.isArray(rows) ? rows : [])
          .map((row, index) => plainComment(row, userRef.current?.uid, target, index))
        computeProfile()
      })
      const lockedNow = () => {
        const p = raw.current.profile
        const me = userRef.current
        if (!p) return false
        const isSelf = Boolean(me?.uid && p.uid === me.uid)
        const isPal = Boolean(me?.uid && ((p.pals || []).includes(me.uid) || (me?.pals || []).includes(p.uid)))
        return p.visibility === 'private' && !isSelf && !isPal
      }
      list.stopProfileStatuses = subscribeStatuses(target, (rows) => {
        if (!alive.current || raw.current.profileKey !== target) return
        state.current.profileStatuses = lockedNow() ? [] : (Array.isArray(rows) ? rows : [])
          .map((row, index) => plainStatus(row, index))
        computeProfile()
      })
      list.stopProfileAlbums = subscribeAlbums(target, (rows) => {
        if (!alive.current || raw.current.profileKey !== target) return
        state.current.profileAlbums = lockedNow() ? [] : (Array.isArray(rows) ? rows : [])
          .map((row, index) => plainAlbum(row, userRef.current?.uid, index))
        computeProfile()
      })
      computeProfile()
    }

    function openAlbum(albumIdValue) {
      const target = String(albumIdValue || '')
      clearAlbumSubs()
      state.current.albumId = target
      state.current.photos = []
      raw.current.photos = []
      raw.current.album = raw.current.albums.find((row) => row.id === target) || null
      if (target) {
        const list = currentStops()
        list.stopPhotos = subscribeAlbumPhotos(raw.current.album?.ownerUid || '', target, (rows) => {
          if (!alive.current || state.current.albumId !== target) return
          raw.current.photos = Array.isArray(rows) ? rows : []
          state.current.photos = raw.current.photos
            .map((row, index) => plainPhoto(row, userRef.current?.uid, index))
          push()
        })
      }
      push()
    }

    function openBulletin(bulletinIdValue) {
      const target = String(bulletinIdValue || '')
      clearBulletinSubs()
      const next = state.current.bulletinId === target ? '' : target
      state.current.bulletinId = next
      state.current.bulletinComments = []
      if (next) {
        const list = currentStops()
        list.stopBulletinComments = subscribeBulletinComments(next, (rows) => {
          if (!alive.current || state.current.bulletinId !== next) return
          state.current.bulletinComments = (Array.isArray(rows) ? rows : [])
            .map((row, index) => plainComment(row, userRef.current?.uid, '', index))
          push()
        })
      }
      push()
    }

    function selectBoard(boardIdValue) {
      const target = String(boardIdValue || '')
      state.current.boardId = target
      state.current.threadId = ''
      state.current.threads = []
      state.current.posts = []
      const list = currentStops()
      list.stopThreads?.()
      list.stopPosts?.()
      list.stopThreads = null
      list.stopPosts = null
      raw.current.thread = null
      if (target) {
        list.stopThreads = subscribeThreads(target, (rows) => {
          if (!alive.current) return
          const listRows = Array.isArray(rows) ? rows : []
          raw.current.threads = listRows
          state.current.threads = listRows.map(plainThread)
          raw.current.thread = listRows.find((row) => row.id === state.current.threadId) || null
          push()
        })
      }
      push()
    }

    function selectThread(threadIdValue) {
      const target = String(threadIdValue || '')
      state.current.threadId = target
      state.current.posts = []
      const list = currentStops()
      list.stopPosts?.()
      list.stopPosts = null
      raw.current.thread = raw.current.threads.find((row) => row.id === target) || null
      if (target) {
        list.stopPosts = subscribePosts(target, (rows) => {
          if (!alive.current) return
          state.current.posts = (Array.isArray(rows) ? rows : []).map(plainPost)
          push()
        })
      }
      push()
    }

    function refreshRequests() {
      const requestIds = raw.current.requests.map((row) => row.fromUid)
      const sentIds = raw.current.sent.map((row) => row.toUid)
      const ids = [...new Set([...requestIds, ...sentIds].filter(Boolean))]
      if (!ids.length) {
        state.current.requests = []
        state.current.sentRequests = []
        push()
        return
      }
      loadProfilesByIds(ids).then((rows) => {
        if (!alive.current) return
        const map = new Map(rows.map((row) => [row.uid, row]))
        state.current.requests = raw.current.requests
          .map((row) => plainRequest(row, map.get(row.fromUid) || { uid: row.fromUid }))
        state.current.sentRequests = raw.current.sent
          .map((row) => plainRequest(row, map.get(row.toUid) || { uid: row.toUid }))
        push()
      }).catch(() => {})
    }

    function syncMyPals(profileRow) {
      const pals = palsOf(profileRow)
      const key = pals.join(',')
      if (key === raw.current.myPalsKey) return
      raw.current.myPalsKey = key
      clearMyPals()
      if (!key) {
        state.current.pals = []
        return
      }
      const list = currentStops()
      list.stopMyPals = subscribePals(key.split(','), (rows) => {
        if (!alive.current) return
        state.current.pals = (Array.isArray(rows) ? rows : [])
          .map((row) => plainPerson(row, { uid: row.uid }))
        push()
      })
    }

    ensureStarterBoards().catch(() => {})
    const list = currentStops()
    list.stopBoards = subscribeBoards((rows) => {
      if (!alive.current) return
      raw.current.boards = Array.isArray(rows) ? rows : []
      state.current.boards = raw.current.boards.map((row, index) => plainBoard(row, userRef.current?.uid, index))
      push()
    })
    list.stopActivity = subscribeActivity((rows) => {
      if (!alive.current) return
      state.current.activity = (Array.isArray(rows) ? rows : []).map(plainActivity)
      push()
    })
    list.stopBulletins = subscribeBulletins((rows) => {
      if (!alive.current) return
      raw.current.bulletins = Array.isArray(rows) ? rows : []
      state.current.bulletins = raw.current.bulletins.map((row, index) => plainBulletin(row, userRef.current?.uid, index))
      push()
    })
    list.stopAlbums = subscribePublicAlbums((rows) => {
      if (!alive.current) return
      raw.current.albums = Array.isArray(rows) ? rows : []
      state.current.albums = raw.current.albums.map((row, index) => plainAlbum(row, userRef.current?.uid, index))
      if (state.current.albumId) {
        raw.current.album = raw.current.albums.find((row) => row.id === state.current.albumId) || null
      }
      push()
    })
    if (meUid) {
      list.stopMyProfile = subscribeProfile(meUid, (row) => {
        if (!alive.current) return
        raw.current.myProfile = row
        syncMyPals(row)
        if (!state.current.profile || state.current.profile.uid === meUid) {
          raw.current.profile = row
          raw.current.profileKey = meUid
          computeProfile()
        }
      })
      list.stopRequests = subscribeRequests(meUid, (rows) => {
        if (!alive.current) return
        raw.current.requests = Array.isArray(rows) ? rows : []
        refreshRequests()
      })
      list.stopSent = subscribeSentRequests(meUid, (rows) => {
        if (!alive.current) return
        raw.current.sent = Array.isArray(rows) ? rows : []
        refreshRequests()
        if (state.current.profile) computeProfile()
      })
    }

    function refreshBoards() {
      // The subscription re-emits on each board change; a join or leave writes
      // the member list through the same local/Firestore path.
    }

    function fail(message) {
      state.current.error = message || ''
      push()
    }

    async function handleAction(event) {
      if (!alive.current || !event) return
      const type = event.type
      const me = userRef.current
      const viewerUid = me?.uid || ''
      if (type === 'close') {
        navigateRef.current('/dashboard')
        return
      }
      if (type === 'go' && event.path) {
        navigateRef.current(String(event.path))
        return
      }
      if (type === 'signIn') {
        navigateRef.current('/settings')
        return
      }
      if (type === 'selectBoard') { selectBoard(event.boardId); return }
      if (type === 'selectThread') { selectThread(event.threadId); return }
      if (type === 'openBulletin') { openBulletin(event.bulletinId); return }
      if (type === 'openAlbum') { openAlbum(event.albumId); return }
      if (type === 'openProfile') {
        const seed = event.person ? plainPerson(event.person) : null
        openProfile(event.uid || seed?.uid || '', seed)
        return
      }
      if (type === 'closeProfile') {
        openProfile('', null)
        return
      }
      if (type === 'openSelfProfile') {
        if (!me) { fail('Sign in first.'); return }
        openProfile(me.uid, plainPerson(me, { uid: me.uid }))
        return
      }
      if (type === 'message') {
        const person = plainPerson(event.person || {}, { uid: event.uid || '' })
        if (!person.uid) return
        window.dispatchEvent(new CustomEvent('supermap:open-messages', { detail: person }))
        return
      }
      if (type === 'clearError') {
        state.current.error = ''
        push()
        return
      }
      if (type === 'joinBoard' || type === 'leaveBoard') {
        if (!me) { fail('Sign in to join groups.'); return }
        state.current.busy = true
        push()
        const result = type === 'joinBoard'
          ? await joinBoard(String(event.boardId || ''), me)
          : await leaveBoard(String(event.boardId || ''), me)
        state.current.busy = false
        if (!result.ok) fail(result.error || 'Could not update the membership.')
        else {
          if (type === 'joinBoard') {
            const board = raw.current.boards.find((row) => row.id === event.boardId)
            logActivity({ actor: me, type: 'group', text: `joined the group ${board?.name || 'group'}`, targetId: event.boardId, targetType: 'group' })
          }
          state.current.error = ''
          push()
        }
        refreshBoards()
        return
      }
      if (type === 'reply') {
        const thread = raw.current.thread
        const body = String(event.body || '').trim().slice(0, 6000)
        if (!me || !thread || !body) {
          fail(!me ? 'Sign in to post a reply.' : (body ? '' : 'Write a reply first.'))
          return
        }
        state.current.busy = true
        push()
        const result = await addThreadPost({ thread, body, author: me })
        state.current.busy = false
        if (!result?.ok) fail(result?.error || 'Could not post the reply.')
        else state.current.error = ''
        push()
        return
      }
      if (type === 'createThread') {
        const boardId = state.current.boardId
        const title = String(event.title || '').trim().slice(0, 180)
        const body = String(event.body || '').trim().slice(0, 6000)
        if (!me) { fail('Sign in to start a thread.'); return }
        state.current.busy = true
        push()
        const result = await createThread({ boardId, title, body, author: me })
        state.current.busy = false
        if (!result?.ok) fail(result?.error || 'Could not start the thread.')
        else {
          state.current.error = ''
          const board = raw.current.boards.find((row) => row.id === boardId)
          logActivity({ actor: me, type: 'group', text: `started a thread in ${board?.name || 'a group'}: ${title}`, targetId: result.id, targetType: 'thread' })
          state.current.threadId = result.id
          selectThread(result.id)
        }
        push()
        return
      }
      if (type === 'pinThread') {
        const thread = raw.current.thread
        if (!me || !thread) return
        await setThreadSticky(thread, !thread.sticky).catch(() => {})
        return
      }
      if (type === 'createBoard') {
        if (!me) { fail('Sign in to start a group.'); return }
        state.current.busy = true
        push()
        const result = await createBoard({
          name: String(event.name || '').trim().slice(0, 80),
          description: String(event.description || '').trim().slice(0, 240),
          emoji: String(event.emoji || '💬'),
          author: me,
        })
        state.current.busy = false
        if (!result?.ok) fail(result?.error || 'Could not start the group.')
        else {
          state.current.error = ''
          logActivity({ actor: me, type: 'group', text: `created the group ${String(event.name || '').trim()}`, targetId: result.id, targetType: 'group' })
        }
        push()
        return
      }
      if (type === 'createBulletin') {
        if (!me) { fail('Sign in to post a bulletin.'); return }
        state.current.busy = true
        push()
        const result = await createBulletin({
          author: me,
          title: event.title,
          body: event.body,
          mood: event.mood,
        })
        state.current.busy = false
        if (!result?.ok) fail(result?.error || 'Could not post the bulletin.')
        else state.current.error = ''
        push()
        return
      }
      if (type === 'deleteBulletin') {
        const bulletin = raw.current.bulletins.find((row) => row.id === event.bulletinId)
        if (!bulletin) return
        await deleteBulletin(bulletin)
        if (state.current.bulletinId === bulletin.id) {
          clearBulletinSubs()
          state.current.bulletinId = ''
          state.current.bulletinComments = []
        }
        push()
        return
      }
      if (type === 'addBulletinComment') {
        if (!me) { fail('Sign in to comment.'); return }
        const body = String(event.body || '').trim()
        const bulletinId = state.current.bulletinId
        if (!bulletinId || !body) return
        state.current.busy = true
        push()
        const result = await addBulletinComment({ bulletinId, author: me, body })
        state.current.busy = false
        if (!result?.ok) fail(result?.error || 'Could not post the comment.')
        else state.current.error = ''
        push()
        return
      }
      if (type === 'deleteBulletinComment') {
        const result = await deleteBulletinComment(state.current.bulletinId, { id: event.commentId })
        if (!result?.ok) fail('Could not delete the comment.')
        push()
        return
      }
      if (type === 'createAlbum') {
        if (!me) { fail('Sign in to create an album.'); return }
        state.current.busy = true
        push()
        const result = await createAlbum({
          author: me,
          title: event.title,
          description: event.description,
          visibility: me.visibility === 'private' ? 'private' : 'public',
        })
        state.current.busy = false
        if (!result?.ok) fail(result?.error || 'Could not create the album.')
        else state.current.error = ''
        push()
        return
      }
      if (type === 'deleteAlbum') {
        const album = raw.current.albums.find((row) => row.id === event.albumId)
        if (!album) return
        await deleteAlbum(album)
        if (state.current.albumId === album.id) openAlbum('')
        push()
        return
      }
      if (type === 'addAlbumPhoto') {
        if (!me) { fail('Sign in to add photos.'); return }
        const album = raw.current.album
        if (!album) { fail('Open an album first.'); return }
        let file
        try {
          file = fileFromBase64(event.dataBase64, event.name || 'Photo.jpg', event.mime || 'image/jpeg')
        } catch {
          fail('That photo could not be read.')
          return
        }
        state.current.busy = true
        push()
        const result = await addAlbumPhoto({ album, author: me, file, caption: event.caption })
        state.current.busy = false
        if (!result?.ok) fail(result?.error || 'Could not add the photo.')
        else state.current.error = ''
        push()
        return
      }
      if (type === 'deleteAlbumPhoto') {
        const photo = state.current.photos.find((row) => row.id === event.photoId)
        if (!photo) return
        const rawPhoto = raw.current.photos.find((row) => row.id === photo.id)
        const result = await deleteAlbumPhoto({
          id: photo.id,
          albumId: state.current.albumId,
          ownerUid: rawPhoto?.ownerUid || photo.ownerUid || state.current.album?.ownerUid || me?.uid || '',
          path: rawPhoto?.path || '',
          size: Number(rawPhoto?.size || 0),
        })
        if (!result?.ok) fail('Could not delete the photo.')
        else state.current.error = ''
        push()
        return
      }
      if (type === 'saveProfile') {
        if (!me) { fail('Sign in first.'); return }
        state.current.busy = true
        push()
        const result = await updateSocialProfile(me, {
          displayName: event.displayName,
          emoji: event.emoji,
          mood: event.mood,
          headline: event.headline,
          aboutMe: event.aboutMe,
          interests: event.interests,
          music: event.music,
          profileTheme: event.profileTheme,
          customCss: sanitizeCustomCss(event.customCss || ''),
          topFriends: Array.isArray(event.topFriends) ? event.topFriends : [],
        })
        if (result?.ok && (event.displayName !== me.displayName || event.emoji !== me.emoji)) {
          await updateAccountRef.current?.({ displayName: event.displayName, emoji: event.emoji })
        }
        state.current.busy = false
        if (!result?.ok) fail(result?.error || 'Could not save the profile.')
        else state.current.error = ''
        push()
        return
      }
      if (type === 'uploadProfilePhoto') {
        if (!me) { fail('Sign in first.'); return }
        let file
        try {
          file = fileFromBase64(event.dataBase64, event.name || 'Profile.jpg', event.mime || 'image/jpeg')
        } catch {
          fail('That photo could not be read.')
          return
        }
        state.current.busy = true
        push()
        const result = await setProfilePhoto(me, file)
        state.current.busy = false
        if (!result?.ok) fail(result?.error || 'Could not upload the profile photo.')
        else state.current.error = ''
        push()
        return
      }
      if (type === 'createStatus') {
        if (!me) { fail('Sign in first.'); return }
        const result = await createStatus({ author: me, body: event.body })
        if (!result?.ok) fail(result?.error || 'Could not post the status.')
        else state.current.error = ''
        push()
        return
      }
      if (type === 'deleteStatus') {
        await deleteStatus({ id: event.statusId })
        push()
        return
      }
      if (type === 'addProfileComment') {
        if (!me) { fail('Sign in to comment.'); return }
        const profileUid = state.current.profile?.uid || raw.current.profile?.uid
        if (!profileUid) return
        const result = await addProfileComment({ profileUid, author: me, body: event.body })
        if (!result?.ok) fail(result?.error || 'Could not post the comment.')
        else state.current.error = ''
        push()
        return
      }
      if (type === 'deleteProfileComment') {
        const profileUid = state.current.profile?.uid || raw.current.profile?.uid
        if (!profileUid) return
        const result = await deleteProfileComment(profileUid, { id: event.commentId })
        if (!result?.ok) fail('Could not delete the comment.')
        push()
        return
      }
      if (type === 'addPal') {
        if (!me) { fail('Sign in to add a pal.'); return }
        const target = String(event.uid || '')
        if (!target) return
        state.current.busy = true
        push()
        const result = await requestPal(me.uid, target)
        state.current.busy = false
        if (!result?.ok) fail(result?.error || 'Could not send the request.')
        else {
          state.current.error = ''
          const person = state.current.profile?.uid === target
            ? state.current.profile
            : state.current.people.find((row) => row.uid === target)
          logActivity({ actor: me, type: 'pal', text: `sent a pal request to ${person?.displayName || 'someone'}`, targetId: target, targetType: 'profile' })
        }
        push()
        return
      }
      if (type === 'removePal') {
        if (!me) return
        const result = await removePal(me.uid, String(event.uid || ''))
        if (!result?.ok) fail(result?.error || 'Could not remove that pal.')
        else state.current.error = ''
        push()
        return
      }
      if (type === 'answerRequest') {
        if (!me) return
        const request = state.current.requests.find((row) => row.id === event.requestId)
        if (!request) return
        state.current.busy = true
        push()
        const result = await answerRequest({ id: request.id, fromUid: request.fromUid, toUid: request.toUid }, Boolean(event.accept))
        state.current.busy = false
        if (!result?.ok) fail(result?.error || 'Could not answer the request.')
        else {
          state.current.error = ''
          if (event.accept) {
            logActivity({ actor: me, type: 'pal', text: `became pals with ${request.person?.displayName || 'someone'}`, targetId: request.fromUid, targetType: 'profile' })
          }
        }
        push()
        return
      }
      if (type === 'searchPeople') {
        const text = String(event.query || '').trim()
        const seq = ++raw.current.searchSeq
        if (!text) {
          state.current.people = []
          state.current.searching = false
          push()
          return
        }
        state.current.searching = true
        push()
        try {
          const rows = await searchDiscoverableUsers(text)
          if (!alive.current || seq !== raw.current.searchSeq) return
          state.current.people = (Array.isArray(rows) ? rows : [])
            .filter((row) => row.uid !== viewerUid)
            .map((row) => plainPerson(row, { uid: row.uid }))
        } catch {
          if (seq === raw.current.searchSeq) state.current.people = []
        }
        if (seq === raw.current.searchSeq) state.current.searching = false
        push()
      }
    }

    GoodPhone.addListener('bulletinAction', handleAction)
      .then((handle) => {
        if (!alive.current) handle.remove()
        else stopBag.listener = handle
      })
      .catch(() => {})

    push(true)

    return () => {
      alive.current = false
      const all = stopBag
      all.listener?.remove()
      all.stopBoards?.()
      all.stopActivity?.()
      all.stopBulletins?.()
      all.stopAlbums?.()
      all.stopMyProfile?.()
      all.stopRequests?.()
      all.stopSent?.()
      all.stopThreads?.()
      all.stopPosts?.()
      all.stopPhotos?.()
      all.stopBulletinComments?.()
      clearProfileSubs()
      clearMyPals()
      GoodPhone.dismissBulletin().catch(() => {})
    }
    // The screen listens once for its mount; account changes flow through refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    push()
  }, [user])

  return null
}
