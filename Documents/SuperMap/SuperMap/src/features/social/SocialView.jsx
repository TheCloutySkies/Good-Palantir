/**
 * The social platform: a profile page, bulletins with comments, groups and
 * forums, photo albums, pals and friend requests, and the activity feed.
 *
 * Everything reads from the same Firestore collections the phone app uses.
 * Guests can read; signed-in accounts write.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { useSuperMapAccount } from '../accounts/SuperMapAccounts'
import { personTitle } from '../accounts/accountIdentity'
import {
  acceptConversationRequest,
  addThreadPost,
  createBoard,
  createThread,
  declineConversationRequest,
  ensureStarterBoards,
  joinBoard,
  leaveBoard,
  markConversationRead,
  muteConversation,
  pinConversation,
  searchDiscoverableUsers,
  setConversationBox,
  setThreadSticky,
  subscribeBoards,
  subscribeConversations,
  subscribeLatestThreads,
  subscribePosts,
  subscribeThreads,
} from '../accounts/socialData'
import {
  answerRequest,
  palsOf,
  removePal,
  requestPal,
  subscribePals,
  subscribeRequests,
  subscribeSentRequests,
} from '../accounts/pals'
import {
  activityWhen,
  addBulletinComment,
  createAlbum,
  createBulletin,
  deleteAlbum,
  deleteBulletin,
  deleteBulletinComment,
  loadProfilesByIds,
  logActivity,
  plainProfile,
  sanitizeCustomCss,
  subscribeActivity,
  subscribeBulletinComments,
  subscribeBulletins,
  subscribeProfile,
  subscribePublicAlbums,
  touchProfilePresence,
  updateSocialProfile,
} from './socialApi'
import {
  createEvent,
  createPoll,
  deleteEvent,
  deletePoll,
  notifyMentions,
  pollTally,
  pushNotification,
  rsvpEvent,
  subscribeEvents,
  subscribePolls,
  votePoll,
} from './ppnApi'
import SocialProfile from './SocialProfile'
import { AlbumPhotos } from './Albums'
import './Social.css'

/** PPN's top tabs. The Profile tab is its own bottom-bar screen on a phone. */
const PPN_TABS = [
  { id: 'feed', label: 'Feed' },
  { id: 'pals', label: 'Pals' },
  { id: 'groups', label: 'Groups' },
  { id: 'albums', label: 'Albums' },
  { id: 'messages', label: 'Messages' },
]
const TABS = [...PPN_TABS, { id: 'profile', label: 'Profile' }]

function eventDate(ms) {
  const date = new Date(Number(ms) || 0)
  if (!Number.isFinite(date.getTime()) || !ms) return ''
  return date.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
}

function when(ms) {
  return activityWhen(ms)
}

function Avatar({ profile, size = 32 }) {
  return (
    <span className="sp-avatar" style={{ width: size, height: size, fontSize: Math.round(size * 0.46) }} aria-hidden="true">
      {profile?.photoURL
        ? <img src={profile.photoURL} alt="" referrerPolicy="no-referrer" />
        : (profile?.emoji || '◈')}
    </span>
  )
}

function PersonButton({ person, onOpen }) {
  const label = personTitle(person)
  return (
    <button
      type="button"
      className="sp-person-btn"
      onClick={() => onOpen?.(person)}
    >
      <Avatar profile={person} size={24} />
      <span>{label}</span>
    </button>
  )
}

function BulletinCard({ bulletin, viewer, onOpenProfile, onDelete }) {
  const [comments, setComments] = useState([])
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const author = {
    uid: bulletin.authorUid,
    displayName: bulletin.authorName,
    emoji: bulletin.authorEmoji,
    handle: bulletin.authorHandle,
    photoURL: bulletin.authorPhotoURL,
  }
  const mine = Boolean(viewer?.uid && bulletin.authorUid === viewer.uid)

  useEffect(() => {
    if (!open) return undefined
    return subscribeBulletinComments(bulletin.id, setComments)
  }, [open, bulletin.id])

  async function postComment(event) {
    event.preventDefault()
    if (!viewer?.uid) return
    setBusy(true)
    setError('')
    const result = await addBulletinComment({ bulletinId: bulletin.id, author: viewer, body: draft })
    setBusy(false)
    if (!result.ok) setError(result.error || 'Could not post the comment')
    else {
      setDraft('')
      pushNotification(bulletin.authorUid, {
        actor: viewer,
        type: 'comment',
        text: `${viewer?.displayName || 'Someone'} commented on your post`,
        targetId: bulletin.id,
        targetType: 'bulletin',
      }).catch(() => {})
    }
  }

  async function removeComment(comment) {
    const result = await deleteBulletinComment(bulletin.id, comment)
    if (!result.ok) setError('Could not delete the comment')
  }

  return (
    <article className="sp-card sp-bulletin-card">
      <header className="sp-card-head">
        <PersonButton person={author} onOpen={onOpenProfile} />
        <time className="sp-time">{when(bulletin.createdAtMs)}</time>
      </header>
      {bulletin.mood ? <p className="sp-mood"><span>Mood</span> {bulletin.mood}</p> : null}
      {bulletin.title ? <h3 className="sp-card-title">{bulletin.title}</h3> : null}
      <p className="sp-prose">{bulletin.body}</p>
      <div className="sp-card-actions">
        <button type="button" className="sp-btn sp-btn--small" onClick={() => setOpen((value) => !value)}>
          {open ? 'Hide comments' : 'Comments'}
        </button>
        {mine ? (
          <button type="button" className="sp-link-btn" onClick={() => onDelete?.(bulletin)}>Delete</button>
        ) : null}
      </div>
      {open ? (
        <div className="sp-comments">
          {comments.length ? (
            <ul className="sp-comment-list">
              {comments.map((comment) => (
                <li key={comment.id} className="sp-comment">
                  <div className="sp-comment-head">
                    <button
                      type="button"
                      className="sp-person-link"
                      onClick={() => onOpenProfile?.({
                        uid: comment.authorUid,
                        displayName: comment.authorName,
                        emoji: comment.authorEmoji,
                        handle: comment.authorHandle,
                      })}
                    >
                      {comment.authorEmoji || '◈'} {comment.authorName || 'Member'}
                    </button>
                    <time>{when(comment.createdAtMs)}</time>
                    {comment.authorUid === viewer?.uid ? (
                      <button type="button" className="sp-link-btn" onClick={() => removeComment(comment)}>Delete</button>
                    ) : null}
                  </div>
                  <p>{comment.body}</p>
                </li>
              ))}
            </ul>
          ) : <p className="sp-note">No comments yet.</p>}
          {viewer ? (
            <form className="sp-inline-form" onSubmit={postComment}>
              <textarea rows={2} value={draft} maxLength={2000} placeholder="Write a comment" onChange={(event) => setDraft(event.target.value)} />
              <button type="submit" className="sp-btn sp-btn--small" disabled={!draft.trim() || busy}>Post comment</button>
            </form>
          ) : (
            <p className="sp-note">Sign in to comment.</p>
          )}
          {error ? <p className="sp-error" role="alert">{error}</p> : null}
        </div>
      ) : null}
    </article>
  )
}

export function LatestBulletin({ onOpen }) {
  const [threads, setThreads] = useState([])
  useEffect(() => {
    ensureStarterBoards().catch(() => {})
    return subscribeLatestThreads(setThreads)
  }, [])
  return (
    <section className="bb-home" aria-label="The Bulletin Board">
      <header className="bb-home-head">
        <h2>Groups &amp; forums</h2>
        <button type="button" className="sp-btn sp-btn--small" onClick={onOpen}>Open the community</button>
      </header>
      {threads.length === 0 ? (
        <p className="bb-home-empty">No threads yet. Open the community and start one.</p>
      ) : (
        <ul>
          {threads.map((thread) => (
            <li key={thread.id}>
              <button type="button" onClick={onOpen}>
                <span className="bb-home-emoji" aria-hidden>{thread.lastEmoji || thread.authorEmoji || '▤'}</span>
                <span className="bb-home-title">{thread.title}</span>
                <span className="bb-home-meta">{thread.lastAuthorName || thread.authorName} · {when(thread.lastPostAtMs)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

export default function SocialView({ embedded = false, ppn = false } = {}) {
  const { user, setOverlay, openPublicProfile, showToast, updateAccount, openMessages } = useSuperMapAccount()
  const tabs = ppn ? PPN_TABS : TABS
  const [tab, setTab] = useState('feed')
  const [notice, setNotice] = useState('')
  const [myProfile, setMyProfile] = useState(() => plainProfile(user || {}, user?.uid || ''))
  const [profileSaving, setProfileSaving] = useState(false)
  const [activity, setActivity] = useState([])
  const [bulletins, setBulletins] = useState([])
  const [albums, setAlbums] = useState([])
  const [boards, setBoards] = useState([])
  const [requests, setRequests] = useState([])
  const [sent, setSent] = useState([])
  const [palRows, setPalRows] = useState([])
  const [requestsRows, setRequestsRows] = useState([])
  const [sentRows, setSentRows] = useState([])

  // Bulletin composer
  const [bTitle, setBTitle] = useState('')
  const [bBody, setBBody] = useState('')
  const [bMood, setBMood] = useState('')
  const [bError, setBError] = useState('')
  const [bBusy, setBBusy] = useState(false)

  // Groups & threads
  const [boardId, setBoardId] = useState(null)
  const [threadId, setThreadId] = useState(null)
  const [threads, setThreads] = useState([])
  const [posts, setPosts] = useState([])
  const [groupName, setGroupName] = useState('')
  const [groupAbout, setGroupAbout] = useState('')
  const [groupError, setGroupError] = useState('')
  const [subject, setSubject] = useState('')
  const [body, setBody] = useState('')
  const [reply, setReply] = useState('')
  const [postsAuthors, setPostsAuthors] = useState({})

  // Albums
  const [albumTitle, setAlbumTitle] = useState('')
  const [albumAbout, setAlbumAbout] = useState('')
  const [albumError, setAlbumError] = useState('')
  const [selectedAlbum, setSelectedAlbum] = useState(null)

  // Pals
  const [searchText, setSearchText] = useState('')
  const [searchRows, setSearchRows] = useState([])
  const [searching, setSearching] = useState(false)
  const [palError, setPalError] = useState('')

  // PPN polls, events and the Messages tab.
  const [polls, setPolls] = useState([])
  const [events, setEvents] = useState([])
  const [conversations, setConversations] = useState([])
  const [messagesBox, setMessagesBox] = useState('chats')
  const [undo, setUndo] = useState(null)
  const undoRef = useRef(null)
  const [pollQuestion, setPollQuestion] = useState('')
  const [pollOptions, setPollOptions] = useState(['', ''])
  const [pollError, setPollError] = useState('')
  const [pollBusy, setPollBusy] = useState(false)
  const [eventTitle, setEventTitle] = useState('')
  const [eventPlace, setEventPlace] = useState('')
  const [eventWhen, setEventWhen] = useState('')
  const [eventAbout, setEventAbout] = useState('')
  const [eventError, setEventError] = useState('')
  const [eventBusy, setEventBusy] = useState(false)

  const signedIn = Boolean(user?.uid)
  const realAccount = Boolean(user?.uid && user.anonymous !== true)
  const myPalsKey = (myProfile.pals || []).join(',')
  const searchTimer = useRef(null)

  useEffect(() => {
    if (!user?.uid) return undefined
    touchProfilePresence(user).catch(() => {})
    return subscribeProfile(user.uid, setMyProfile)
  }, [user])
  useEffect(() => subscribeActivity(setActivity), [])
  useEffect(() => subscribeBulletins(setBulletins), [])
  useEffect(() => subscribePublicAlbums(setAlbums), [])
  useEffect(() => {
    ensureStarterBoards().catch(() => {})
    return subscribeBoards(setBoards)
  }, [])
  useEffect(() => subscribeRequests(user?.uid, setRequests), [user?.uid])
  useEffect(() => subscribeSentRequests(user?.uid, setSent), [user?.uid])
  useEffect(() => subscribePolls(setPolls), [])
  useEffect(() => subscribeEvents(setEvents), [])
  useEffect(() => subscribeConversations(user?.uid, setConversations), [user?.uid])
  useEffect(() => () => { if (undoRef.current) window.clearTimeout(undoRef.current) }, [])
  useEffect(() => {
    if (!user?.uid || !myPalsKey) return undefined
    return subscribePals(myPalsKey.split(','), setPalRows)
  }, [user?.uid, myPalsKey])
  useEffect(() => {
    const ids = [...new Set([...requests.map((row) => row.fromUid), ...sent.map((row) => row.toUid)].filter(Boolean))]
    if (!ids.length) return undefined
    let stop = false
    loadProfilesByIds(ids).then((rows) => {
      if (stop) return
      const map = new Map(rows.map((row) => [row.uid, row]))
      setRequestsRows(requests.map((row) => ({ ...row, person: map.get(row.fromUid) })).filter((row) => row.person))
      setSentRows(sent.map((row) => ({ ...row, person: map.get(row.toUid) })).filter((row) => row.person))
    }).catch(() => {})
    return () => { stop = true }
  }, [requests, sent])

  const visiblePalRows = user?.uid && myPalsKey
    ? palRows.filter((row) => myPalsKey.split(',').includes(row.uid))
    : []
  const visibleRequests = requestsRows.filter((row) => requests.some((request) => request.id === row.id))
  const visibleSent = sentRows.filter((row) => sent.some((request) => request.id === row.id))
  const board = boards.find((row) => row.id === boardId) || null
  const thread = threads.find((row) => row.id === threadId) || null

  useEffect(() => {
    if (!boardId) return undefined
    return subscribeThreads(boardId, setThreads)
  }, [boardId])
  useEffect(() => {
    if (!threadId) return undefined
    return subscribePosts(threadId, setPosts)
  }, [threadId])
  useEffect(() => {
    const ids = [...new Set(posts.map((post) => post.authorUid).filter(Boolean))]
    if (!ids.length) return undefined
    let stop = false
    loadProfilesByIds(ids).then((rows) => {
      if (stop) return
      const next = {}
      rows.forEach((row) => { if (row?.uid) next[row.uid] = row })
      setPostsAuthors(next)
    }).catch(() => {})
    return () => { stop = true }
  }, [posts])

  useEffect(() => {
    if (searchTimer.current) clearTimeout(searchTimer.current)
    const text = searchText.trim()
    if (!text) return undefined
    searchTimer.current = setTimeout(() => {
      searchDiscoverableUsers(text).then((rows) => {
        setSearchRows(rows.filter((row) => row.uid !== user?.uid))
        setSearching(false)
      }).catch(() => {
        setSearchRows([])
        setSearching(false)
      })
    }, 300)
    return () => { if (searchTimer.current) clearTimeout(searchTimer.current) }
  }, [searchText, user?.uid])

  const orderedThreads = useMemo(() => (
    [...threads].sort((a, b) => {
      if (Boolean(a.sticky) !== Boolean(b.sticky)) return a.sticky ? -1 : 1
      return (b.lastPostAtMs || 0) - (a.lastPostAtMs || 0)
    })
  ), [threads])

  function requireRealUser(message = 'Sign in with an email to post.') {
    if (realAccount) return true
    if (signedIn) { setNotice(message); return false }
    setOverlay?.('auth')
    return false
  }

  function openPerson(person) {
    if (!person?.uid) return
    openPublicProfile?.({
      uid: person.uid,
      displayName: person.displayName || '',
      emoji: person.emoji || '◈',
      handle: person.handle || '',
      accountNumber: person.accountNumber || '',
      bio: person.bio || '',
      presence: person.presence,
      bulletinTagline: person.bulletinTagline || person.headline || '',
      photoURL: person.photoURL || '',
    })
  }

  async function saveProfile(patch) {
    if (!user?.uid) return { ok: false, error: 'Sign in first.' }
    setProfileSaving(true)
    const result = await updateSocialProfile(user, {
      ...patch,
      customCss: patch.customCss != null ? sanitizeCustomCss(patch.customCss) : undefined,
    })
    if (result.ok && (patch.displayName !== user.displayName || patch.emoji !== user.emoji)) {
      await updateAccount?.({ displayName: patch.displayName, emoji: patch.emoji })
    }
    setProfileSaving(false)
    return result
  }

  async function postBulletin(event) {
    event.preventDefault()
    if (!requireRealUser()) return
    setBBusy(true)
    setBError('')
    const result = await createBulletin({ author: user, title: bTitle, body: bBody, mood: bMood })
    setBBusy(false)
    if (!result.ok) {
      setBError(result.error || 'Could not post the bulletin.')
      return
    }
    setBTitle('')
    setBBody('')
    setBMood('')
    showToast?.({ tone: 'success', message: 'Post published' })
    notifyMentions({
      text: `${bTitle} ${bBody}`,
      author: user,
      targetId: result.id || '',
      targetType: 'bulletin',
      people: visiblePalRows,
    }).catch(() => {})
  }

  async function postPoll(event) {
    event.preventDefault()
    if (!requireRealUser()) return
    setPollBusy(true)
    setPollError('')
    const result = await createPoll({
      author: user,
      question: pollQuestion,
      options: pollOptions,
    })
    setPollBusy(false)
    if (!result?.ok) {
      setPollError(result?.error || 'Could not post the poll.')
      return
    }
    setPollQuestion('')
    setPollOptions(['', ''])
    showToast?.({ tone: 'success', message: 'Poll posted' })
    const pals = palsOf(myProfile)
    if (pals.length) {
      await Promise.all(pals.slice(0, 8).map((uid) => pushNotification(uid, {
        actor: user,
        type: 'poll',
        text: `${personTitle(myProfile)} posted a poll: ${String(pollQuestion || '').slice(0, 80)}`,
        targetId: result.id || '',
        targetType: 'poll',
      }))).catch(() => {})
    }
  }

  async function voteOnPoll(poll, index) {
    if (!signedIn) { setOverlay?.('auth'); return }
    const result = await votePoll(poll, user, index)
    if (!result?.ok && result?.error) showToast?.({ tone: 'danger', message: result.error })
  }

  async function removePoll(poll) {
    if (typeof window !== 'undefined' && !window.confirm('Delete this poll?')) return
    const result = await deletePoll(poll)
    if (!result?.ok) showToast?.({ tone: 'danger', message: result?.error || 'Could not delete the poll.' })
  }

  async function postEvent(event) {
    event.preventDefault()
    if (!requireRealUser()) return
    const startAtMs = new Date(eventWhen).getTime()
    if (!Number.isFinite(startAtMs)) {
      setEventError('Pick a date and time for the event.')
      return
    }
    setEventBusy(true)
    setEventError('')
    const result = await createEvent({
      author: user,
      title: eventTitle,
      description: eventAbout,
      place: eventPlace,
      startAtMs,
    })
    setEventBusy(false)
    if (!result?.ok) {
      setEventError(result?.error || 'Could not post the event.')
      return
    }
    setEventTitle('')
    setEventPlace('')
    setEventWhen('')
    setEventAbout('')
    showToast?.({ tone: 'success', message: 'Event posted' })
  }

  async function rsvp(eventRow, going) {
    if (!signedIn) { setOverlay?.('auth'); return }
    const result = await rsvpEvent(eventRow, user, going)
    if (!result?.ok && result?.error) showToast?.({ tone: 'danger', message: result.error })
  }

  async function removeEvent(eventRow) {
    if (typeof window !== 'undefined' && !window.confirm('Delete this event?')) return
    const result = await deleteEvent(eventRow)
    if (!result?.ok) showToast?.({ tone: 'danger', message: result?.error || 'Could not delete the event.' })
  }

  /** Chat actions in the Messages tab offer Undo for five seconds. */
  function offerUndo(label, run) {
    if (undoRef.current) window.clearTimeout(undoRef.current)
    setUndo({ label, run })
    undoRef.current = window.setTimeout(() => {
      setUndo(null)
      undoRef.current = null
    }, 5000)
  }

  async function runUndo() {
    if (undoRef.current) window.clearTimeout(undoRef.current)
    undoRef.current = null
    const pending = undo
    setUndo(null)
    if (!pending) return
    try { await pending.run() } catch { /* the row stays as it is */ }
  }

  async function conversationAction(row, action) {
    if (!row?.id || !user?.uid) return
    const boxNow = row.box?.[user.uid] || 'inbox'
    const pinnedNow = Boolean(row.pinned?.[user.uid])
    const mutedNow = Boolean(row.muted?.[user.uid])
    if (action === 'pin') {
      await pinConversation(row.id, user.uid, !pinnedNow)
      offerUndo(pinnedNow ? 'Chat unpinned' : 'Chat pinned', () => pinConversation(row.id, user.uid, pinnedNow))
      return
    }
    if (action === 'mute') {
      await muteConversation(row.id, user.uid, !mutedNow)
      offerUndo(mutedNow ? 'Chat unmuted' : 'Chat muted', () => muteConversation(row.id, user.uid, mutedNow))
      return
    }
    if (action === 'archive') {
      const next = boxNow === 'archived' ? 'inbox' : 'archived'
      await setConversationBox(row.id, user.uid, next)
      offerUndo(next === 'archived' ? 'Chat archived' : 'Chat unarchived', () => setConversationBox(row.id, user.uid, boxNow))
      return
    }
    if (action === 'delete') {
      await setConversationBox(row.id, user.uid, 'deleted')
      offerUndo('Chat deleted', () => setConversationBox(row.id, user.uid, boxNow === 'deleted' ? 'inbox' : boxNow))
    }
  }

  function openConversationRow(row) {
    if (!row?.id) return
    if (user?.uid) markConversationRead(row.id, user.uid).catch(() => {})
    const uidValue = row.memberUids?.find((id) => id !== user?.uid)
    if (row.kind !== 'group' && row.kind !== 'room') {
      const person = row.members?.[uidValue] || {}
      window.dispatchEvent(new CustomEvent('supermap:open-messages', {
        detail: {
          uid: uidValue,
          displayName: person.displayName || '',
          emoji: person.emoji || '◈',
          handle: person.handle || '',
        },
      }))
      return
    }
    openMessages?.()
  }

  async function removeBulletin(bulletin) {
    if (typeof window !== 'undefined' && !window.confirm('Delete this bulletin?')) return
    await deleteBulletin(bulletin)
  }

  async function onCreateGroup(event) {
    event.preventDefault()
    if (!requireRealUser()) return
    setGroupError('')
    const result = await createBoard({ name: groupName, description: groupAbout, emoji: '▤', author: user })
    if (!result.ok) {
      setGroupError(result.error || 'Could not create the group.')
      return
    }
    setGroupName('')
    setGroupAbout('')
    logActivity({ actor: user, type: 'group', text: `created the group ${groupName.trim()}`, targetId: result.id, targetType: 'group' })
    showToast?.({ tone: 'success', message: 'Group created' })
  }

  async function toggleMembership(group) {
    if (!requireRealUser('Sign in with an email to join groups.')) return
    const members = Array.isArray(group.memberUids) ? group.memberUids : []
    const joined = members.includes(user.uid)
    const result = joined ? await leaveBoard(group.id, user) : await joinBoard(group.id, user)
    if (!result.ok) {
      setGroupError(result.error || 'Could not update the membership.')
      return
    }
    if (!joined) logActivity({ actor: user, type: 'group', text: `joined the group ${group.name}`, targetId: group.id, targetType: 'group' })
  }

  async function onCreateThread(event) {
    event.preventDefault()
    if (!requireRealUser()) return
    setGroupError('')
    const result = await createThread({ boardId, title: subject, body, author: user })
    if (!result.ok) {
      setGroupError(result.error || 'Could not post the thread.')
      return
    }
    setSubject('')
    setBody('')
    setThreadId(result.id)
    logActivity({ actor: user, type: 'group', text: `started a thread in ${board?.name || 'a group'}: ${subject.trim().slice(0, 80)}`, targetId: result.id, targetType: 'thread' })
  }

  async function onReply(event) {
    event.preventDefault()
    if (!requireRealUser() || !thread) return
    setGroupError('')
    const result = await addThreadPost({ thread, body: reply, author: user })
    if (!result.ok) {
      setGroupError(result.error || 'Could not post the reply.')
      return
    }
    setReply('')
  }

  async function postAlbum(event) {
    event.preventDefault()
    if (!requireRealUser()) return
    setAlbumError('')
    const result = await createAlbum({
      author: user,
      title: albumTitle,
      description: albumAbout,
      visibility: user?.visibility === 'private' ? 'private' : 'public',
    })
    if (!result.ok) {
      setAlbumError(result.error || 'Could not create the album.')
      return
    }
    setAlbumTitle('')
    setAlbumAbout('')
    showToast?.({ tone: 'success', message: 'Album created' })
  }

  async function removeAlbum(album) {
    if (typeof window !== 'undefined' && !window.confirm(`Delete the album "${album.title}" and all its photos?`)) return
    await deleteAlbum(album)
    if (selectedAlbum?.id === album.id) setSelectedAlbum(null)
  }

  async function addPalTo(person) {
    if (!user?.uid) { setOverlay?.('auth'); return }
    if (user.anonymous) { setPalError('Sign in with an email to add a pal.'); return }
    setPalError('')
    const result = await requestPal(user.uid, person.uid)
    if (!result.ok) {
      setPalError(result.error || 'Could not send the request.')
      return
    }
    logActivity({ actor: user, type: 'pal', text: `sent a pal request to ${personTitle(person)}`, targetId: person.uid, targetType: 'profile' })
    showToast?.({ tone: 'success', message: 'Pal request sent' })
  }

  async function answer(request, accept) {
    setPalError('')
    const result = await answerRequest(request, accept)
    if (!result.ok) {
      setPalError(result.error || 'Could not answer the request.')
      return
    }
    showToast?.({
      tone: 'success',
      message: accept ? `You and ${personTitle(request.person || {})} are now pals` : 'Request declined',
    })
    if (accept) {
      logActivity({ actor: user, type: 'pal', text: `became pals with ${personTitle(request.person || {})}`, targetId: request.fromUid, targetType: 'profile' })
    }
  }

  async function dropPal(person) {
    if (typeof window !== 'undefined' && !window.confirm(`Remove ${personTitle(person)} from your pals?`)) return
    const result = await removePal(user.uid, person.uid)
    if (!result.ok) setPalError(result.error || 'Could not remove that pal.')
  }

  function startMessage(person) {
    window.dispatchEvent(new CustomEvent('supermap:open-messages', {
      detail: {
        uid: person.uid,
        displayName: person.displayName || '',
        emoji: person.emoji || '◈',
        handle: person.handle || '',
      },
    }))
  }

  function openGroup(boardRow) {
    setBoardId(boardRow.id)
    setThreadId(null)
    setPosts([])
    setGroupError('')
  }

  function goBack() {
    if (threadId) { setThreadId(null); setPosts([]); return }
    if (boardId) { setBoardId(null); setThreads([]); return }
  }

  function openTab(next) {
    setTab(next)
    setNotice('')
    if (next !== 'groups') { setBoardId(null); setThreadId(null) }
    if (next !== 'albums') setSelectedAlbum(null)
  }

  const nav = (
    <nav className="sp-tabs" role="tablist" aria-label="PPN sections">
      {tabs.map((item) => (
        <button
          key={item.id}
          type="button"
          role="tab"
          aria-selected={tab === item.id}
          className={`sp-tab ${tab === item.id ? 'is-active' : ''}`}
          onClick={() => openTab(item.id)}
        >
          {item.label}
        </button>
      ))}
    </nav>
  )

  const signedOut = (
    <div className="sp-signed-out">
      <p>Sign in to post bulletins, pick a Top 8, comment on profiles and keep photo albums.</p>
      <button type="button" className="sp-btn sp-btn--primary" onClick={() => setOverlay?.('auth')}>Sign in</button>
    </div>
  )

  const feedTab = (
    <div className="sp-tab-panel">
      {realAccount ? (
        <div className="sp-feed-compose">
          <form className="sp-section sp-compose" onSubmit={postBulletin}>
            <h3>Post to PPN</h3>
            <label>
              Subject (optional)
              <input value={bTitle} maxLength={180} onChange={(event) => setBTitle(event.target.value)} />
            </label>
            <label>
              Post
              <textarea rows={3} value={bBody} maxLength={4000} required placeholder="Share something with the network. Mention pals with @handle." onChange={(event) => setBBody(event.target.value)} />
            </label>
            <label>
              Mood (optional)
              <input value={bMood} maxLength={120} onChange={(event) => setBMood(event.target.value)} />
            </label>
            {bError ? <p className="sp-error" role="alert">{bError}</p> : null}
            <button type="submit" className="sp-btn sp-btn--primary" disabled={bBusy || !bBody.trim()}>
              {bBusy ? 'Posting…' : 'Post'}
            </button>
          </form>

          <details className="sp-section sp-compose sp-compose--more">
            <summary>Make a poll</summary>
            <form onSubmit={postPoll}>
              <label>
                Question
                <input value={pollQuestion} maxLength={180} required placeholder="Ask the network" onChange={(event) => setPollQuestion(event.target.value)} />
              </label>
              {pollOptions.map((option, index) => (
                <label key={index}>
                  Option {index + 1}
                  <input
                    value={option}
                    maxLength={80}
                    required={index < 2}
                    onChange={(event) => setPollOptions((current) => current.map((row, i) => (i === index ? event.target.value : row)))}
                  />
                </label>
              ))}
              <div className="sp-card-actions">
                {pollOptions.length < 4 ? (
                  <button type="button" className="sp-btn sp-btn--small" onClick={() => setPollOptions((current) => [...current, ''])}>
                    Add option
                  </button>
                ) : null}
                {pollOptions.length > 2 ? (
                  <button type="button" className="sp-link-btn" onClick={() => setPollOptions((current) => current.slice(0, -1))}>
                    Remove last option
                  </button>
                ) : null}
              </div>
              {pollError ? <p className="sp-error" role="alert">{pollError}</p> : null}
              <button type="submit" className="sp-btn sp-btn--primary" disabled={pollBusy || !pollQuestion.trim() || pollOptions.slice(0, 2).some((row) => !row.trim())}>
                {pollBusy ? 'Posting…' : 'Post poll'}
              </button>
            </form>
          </details>

          <details className="sp-section sp-compose sp-compose--more">
            <summary>Make an event</summary>
            <form onSubmit={postEvent}>
              <label>
                Event title
                <input value={eventTitle} maxLength={120} required onChange={(event) => setEventTitle(event.target.value)} />
              </label>
              <label>
                Place or link
                <input value={eventPlace} maxLength={160} onChange={(event) => setEventPlace(event.target.value)} />
              </label>
              <label>
                Starts
                <input type="datetime-local" value={eventWhen} required onChange={(event) => setEventWhen(event.target.value)} />
              </label>
              <label>
                Details
                <textarea rows={2} value={eventAbout} maxLength={800} onChange={(event) => setEventAbout(event.target.value)} />
              </label>
              {eventError ? <p className="sp-error" role="alert">{eventError}</p> : null}
              <button type="submit" className="sp-btn sp-btn--primary" disabled={eventBusy || !eventTitle.trim() || !eventWhen}>
                {eventBusy ? 'Posting…' : 'Post event'}
              </button>
            </form>
          </details>
        </div>
      ) : signedOut}

      <section className="sp-section">
        <div className="sp-section-head">
          <h3>Latest posts</h3>
          <span className="sp-count">{bulletins.length}</span>
        </div>
        <div className="sp-list-column">
          {bulletins.map((bulletin) => (
            <BulletinCard
              key={bulletin.id}
              bulletin={bulletin}
              viewer={user}
              onOpenProfile={openPerson}
              onDelete={removeBulletin}
            />
          ))}
          {!bulletins.length ? <p className="sp-note">No posts yet. Be the first to post one.</p> : null}
        </div>
      </section>

      <section className="sp-section">
        <div className="sp-section-head">
          <h3>Polls</h3>
          <span className="sp-count">{polls.length}</span>
        </div>
        {polls.length ? (
          <ul className="sp-card-list">
            {polls.map((poll) => {
              const tally = pollTally(poll)
              // eslint-disable-next-line react-hooks/purity
              const ended = Number(poll.expiresAtMs) > 0 && Number(poll.expiresAtMs) < Date.now()
              const mine = Boolean(user?.uid && poll.authorUid === user.uid)
              const myVote = user?.uid && poll.votes ? poll.votes[user.uid] : undefined
              return (
                <li key={poll.id} className="sp-card sp-poll-card">
                  <div className="sp-card-head">
                    <PersonButton
                      person={{
                        uid: poll.authorUid,
                        displayName: poll.authorName,
                        emoji: poll.authorEmoji,
                        handle: poll.authorHandle,
                      }}
                      onOpen={openPerson}
                    />
                    <time className="sp-time">{ended ? `Ended ${when(poll.expiresAtMs)}` : `Ends ${when(poll.expiresAtMs)}`}</time>
                  </div>
                  <h3 className="sp-card-title">{poll.question}</h3>
                  <div className="sp-poll-options">
                    {(poll.options || []).map((option, index) => {
                      const count = tally.counts[index] || 0
                      const percent = tally.total ? Math.round((count / tally.total) * 100) : 0
                      const voted = Number(myVote) === index
                      return (
                        <button
                          key={`${poll.id}-${index}`}
                          type="button"
                          className={`sp-poll-option${voted ? ' is-mine' : ''}`}
                          disabled={ended}
                          aria-pressed={voted}
                          onClick={() => voteOnPoll(poll, index)}
                        >
                          <span className="sp-poll-bar" style={{ width: `${percent}%` }} aria-hidden="true" />
                          <span className="sp-poll-label">{option}</span>
                          <span className="sp-poll-count">{count} · {percent}%</span>
                        </button>
                      )
                    })}
                  </div>
                  <div className="sp-card-actions">
                    <span className="sp-count">{tally.total} vote{tally.total === 1 ? '' : 's'}</span>
                    {mine ? <button type="button" className="sp-link-btn" onClick={() => removePoll(poll)}>Delete poll</button> : null}
                  </div>
                </li>
              )
            })}
          </ul>
        ) : <p className="sp-note">No polls yet.</p>}
      </section>

      <section className="sp-section">
        <div className="sp-section-head">
          <h3>Events</h3>
          <span className="sp-count">{events.length}</span>
        </div>
        {events.length ? (
          <ul className="sp-card-list">
            {events.map((eventRow) => {
              const mine = Boolean(user?.uid && eventRow.authorUid === user.uid)
              const going = Boolean(user?.uid && (eventRow.attendeeUids || []).includes(user.uid))
              const attendees = eventRow.attendeeUids?.length || 0
              return (
                <li key={eventRow.id} className="sp-card sp-event-card">
                  <div className="sp-card-head">
                    <PersonButton
                      person={{
                        uid: eventRow.authorUid,
                        displayName: eventRow.authorName,
                        emoji: eventRow.authorEmoji,
                      }}
                      onOpen={openPerson}
                    />
                    <time className="sp-time">{eventDate(eventRow.startAtMs)}</time>
                  </div>
                  <h3 className="sp-card-title">{eventRow.title}</h3>
                  {eventRow.place ? <p className="sp-note">{eventRow.place}</p> : null}
                  {eventRow.description ? <p className="sp-prose">{eventRow.description}</p> : null}
                  <div className="sp-card-actions">
                    <button type="button" className={`sp-btn sp-btn--small${going ? ' is-on' : ''}`} aria-pressed={going} onClick={() => rsvp(eventRow, !going)}>
                      {going ? 'Going' : 'RSVP'}
                    </button>
                    <span className="sp-count">{attendees} going</span>
                    {mine ? <button type="button" className="sp-link-btn" onClick={() => removeEvent(eventRow)}>Delete event</button> : null}
                  </div>
                </li>
              )
            })}
          </ul>
        ) : <p className="sp-note">No events yet.</p>}
      </section>

      <section className="sp-section">
        <div className="sp-section-head">
          <h3>Activity</h3>
          <span className="sp-count">{activity.length}</span>
        </div>
        {activity.length ? (
          <ul className="sp-activity-list">
            {activity.map((row) => (
              <li key={row.id} className="sp-activity-row">
                <PersonButton
                  person={{
                    uid: row.actorUid,
                    displayName: row.actorName,
                    emoji: row.actorEmoji,
                    photoURL: row.actorPhotoURL,
                  }}
                  onOpen={openPerson}
                />
                <span>{row.text}</span>
                <time>{when(row.createdAtMs)}</time>
              </li>
            ))}
          </ul>
        ) : <p className="sp-note">The activity feed is quiet right now.</p>}
      </section>
    </div>
  )

  const groupsTab = (
    <div className="sp-tab-panel">
      {thread ? (
        <section className="sp-section">
          <button type="button" className="sp-btn sp-btn--small" onClick={goBack}>{board?.name || 'Group'}</button>
          <div className="sp-section-head sp-thread-head">
            <h3>{thread.title}</h3>
            {user?.uid === thread.authorUid ? (
              <button type="button" className="sp-btn sp-btn--small" onClick={() => setThreadSticky(thread, !thread.sticky)}>
                {thread.sticky ? 'Unpin' : 'Pin thread'}
              </button>
            ) : null}
          </div>
          <ol className="sp-posts">
            {posts.map((post) => {
              const author = postsAuthors[post.authorUid] || {
                uid: post.authorUid,
                displayName: post.authorName,
                emoji: post.authorEmoji,
              }
              return (
                <li key={post.id} className={`sp-post ${post.original ? 'is-original' : ''}`}>
                  <div className="sp-card-head">
                    <PersonButton person={author} onOpen={openPerson} />
                    <time>{when(post.createdAtMs)}</time>
                  </div>
                  <p className="sp-prose">{post.body}</p>
                </li>
              )
            })}
          </ol>
          {posts.length === 0 ? <p className="sp-note">No posts yet.</p> : null}
          {realAccount ? (
            <form className="sp-inline-form" onSubmit={onReply}>
              <textarea rows={3} value={reply} maxLength={6000} placeholder="Write a reply" onChange={(event) => setReply(event.target.value)} required />
              <button type="submit" className="sp-btn sp-btn--primary" disabled={!reply.trim()}>Post reply</button>
            </form>
          ) : signedOut}
          {groupError ? <p className="sp-error" role="alert">{groupError}</p> : null}
        </section>
      ) : board ? (
        <section className="sp-section">
          <button type="button" className="sp-btn sp-btn--small" onClick={goBack}>All groups</button>
          <div className="sp-section-head sp-thread-head">
            <h3>{board.emoji || '▤'} {board.name}</h3>
            <button
              type="button"
              className={`sp-btn sp-btn--small ${(board.memberUids || []).includes(user?.uid) ? 'is-on' : ''}`}
              onClick={() => toggleMembership(board)}
            >
              {(board.memberUids || []).includes(user?.uid) ? 'Leave group' : 'Join group'}
            </button>
          </div>
          <p className="sp-note">{board.description || 'A discussion group.'}</p>
          <p className="sp-note">
            {Number(board.memberCount || (board.memberUids || []).length || 0)} member{Number(board.memberCount || 0) === 1 ? '' : 's'} · {Number(board.threadCount || 0)} thread{Number(board.threadCount) === 1 ? '' : 's'}
          </p>
          <ul className="sp-list">
            {orderedThreads.map((item) => (
              <li key={item.id} className="sp-row">
                <button type="button" className="sp-row-main" onClick={() => setThreadId(item.id)}>
                  <strong>{item.sticky ? 'Pinned · ' : ''}{item.title}</strong>
                  <span>{item.authorName} · {item.replyCount || 0} repl{item.replyCount === 1 ? 'y' : 'ies'} · {when(item.lastPostAtMs || item.createdAtMs)}</span>
                </button>
              </li>
            ))}
          </ul>
          {orderedThreads.length === 0 ? <p className="sp-note">This group has no threads yet.</p> : null}
          {realAccount ? (
            <form className="sp-compose sp-compose--nested" onSubmit={onCreateThread}>
              <h3>New thread</h3>
              <label>
                Subject
                <input value={subject} maxLength={180} required onChange={(event) => setSubject(event.target.value)} />
              </label>
              <label>
                First post
                <textarea rows={4} value={body} maxLength={6000} required onChange={(event) => setBody(event.target.value)} />
              </label>
              <button type="submit" className="sp-btn sp-btn--primary" disabled={!subject.trim() || !body.trim()}>Post thread</button>
            </form>
          ) : signedOut}
          {groupError ? <p className="sp-error" role="alert">{groupError}</p> : null}
        </section>
      ) : (
        <>
          <section className="sp-section">
            <div className="sp-section-head">
              <h3>Groups &amp; forums</h3>
              <span className="sp-count">{boards.length}</span>
            </div>
            <p className="sp-note">Join a group to follow its threads, or start one of your own.</p>
            <ul className="sp-card-list">
              {boards.map((row) => {
                const members = Array.isArray(row.memberUids) ? row.memberUids : []
                const joined = Boolean(user?.uid && members.includes(user.uid))
                return (
                  <li key={row.id} className="sp-card sp-group-card">
                    <div className="sp-card-head">
                      <button type="button" className="sp-row-main" onClick={() => openGroup(row)}>
                        <strong>{row.emoji || '▤'} {row.name}</strong>
                        <span>{row.description || 'A discussion group.'}</span>
                      </button>
                      <span className="sp-time">{row.threadCount || 0} thread{Number(row.threadCount) === 1 ? '' : 's'}</span>
                    </div>
                    <div className="sp-card-actions">
                      <button type="button" className="sp-btn sp-btn--small" onClick={() => openGroup(row)}>Open</button>
                      <button
                        type="button"
                        className={`sp-btn sp-btn--small ${joined ? 'is-on' : ''}`}
                        onClick={() => toggleMembership(row)}
                      >
                        {joined ? 'Joined · Leave' : 'Join'}
                      </button>
                      <span className="sp-count">{Number(row.memberCount || members.length || 0)} member{Number(row.memberCount || members.length || 0) === 1 ? '' : 's'}</span>
                    </div>
                  </li>
                )
              })}
            </ul>
          </section>
          {realAccount ? (
            <form className="sp-section sp-compose" onSubmit={onCreateGroup}>
              <h3>Start a group</h3>
              <label>
                Group name
                <input value={groupName} maxLength={80} required onChange={(event) => setGroupName(event.target.value)} />
              </label>
              <label>
                Description
                <input value={groupAbout} maxLength={240} onChange={(event) => setGroupAbout(event.target.value)} />
              </label>
              <button type="submit" className="sp-btn sp-btn--primary" disabled={!groupName.trim()}>Create group</button>
            </form>
          ) : signedOut}
          {groupError ? <p className="sp-error" role="alert">{groupError}</p> : null}
        </>
      )}
    </div>
  )

  const albumsTab = (
    <div className="sp-tab-panel">
      {selectedAlbum ? (
        <section className="sp-section">
          <AlbumPhotos
            album={selectedAlbum}
            viewer={user}
            canEdit={Boolean(user?.uid && selectedAlbum.ownerUid === user.uid)}
            onBack={() => setSelectedAlbum(null)}
            showToast={showToast}
          />
        </section>
      ) : (
        <>
          <section className="sp-section">
            <div className="sp-section-head">
              <h3>Photo albums</h3>
              <span className="sp-count">{albums.length}</span>
            </div>
            {albums.length ? (
              <ul className="sp-card-list sp-album-cards">
                {albums.map((album) => {
                  const owner = { uid: album.ownerUid, displayName: album.ownerName || 'Member', emoji: '◈' }
                  return (
                    <li key={album.id} className="sp-card">
                      <div className="sp-card-head">
                        <button type="button" className="sp-row-main" onClick={() => setSelectedAlbum(album)}>
                          <strong>{album.title}</strong>
                          {album.description ? <span>{album.description}</span> : null}
                        </button>
                        <time>{when(album.createdAtMs)}</time>
                      </div>
                      <div className="sp-card-actions">
                        <PersonButton person={owner} onOpen={openPerson} />
                        <button type="button" className="sp-btn sp-btn--small" onClick={() => setSelectedAlbum(album)}>Open album</button>
                        {user?.uid === album.ownerUid ? (
                          <button type="button" className="sp-link-btn" onClick={() => removeAlbum(album)}>Delete album</button>
                        ) : null}
                      </div>
                    </li>
                  )
                })}
              </ul>
            ) : <p className="sp-note">No photo albums yet.</p>}
          </section>
          {realAccount ? (
            <form className="sp-section sp-compose" onSubmit={postAlbum}>
              <h3>Create a photo album</h3>
              <label>
                Album name
                <input value={albumTitle} maxLength={100} required onChange={(event) => setAlbumTitle(event.target.value)} />
              </label>
              <label>
                Description
                <input value={albumAbout} maxLength={400} onChange={(event) => setAlbumAbout(event.target.value)} />
              </label>
              <button type="submit" className="sp-btn sp-btn--primary" disabled={!albumTitle.trim()}>Create album</button>
            </form>
          ) : signedOut}
          {albumError ? <p className="sp-error" role="alert">{albumError}</p> : null}
        </>
      )}
    </div>
  )

  const palsTab = (
    <div className="sp-tab-panel">
      {!signedIn ? signedOut : (
        <>
          <section className="sp-section">
            <h3>Find people</h3>
            <input
              className="sp-search"
              value={searchText}
              onChange={(event) => {
                const value = event.target.value
                setSearchText(value)
                if (!value.trim()) { setSearchRows([]); setSearching(false) } else { setSearching(true) }
              }}
              placeholder="Search by name or @handle"
              aria-label="Find people on Good Palantir"
            />
            {searching ? <p className="sp-note">Looking for people…</p> : null}
            {searchRows.length ? (
              <ul className="sp-list">
                {searchRows.map((person) => {
                  const pals = palsOf(myProfile)
                  const isPal = pals.includes(person.uid)
                  const pending = sent.some((row) => row.toUid === person.uid)
                  return (
                    <li key={person.uid} className="sp-row">
                      <div className="sp-card-head">
                        <PersonButton person={person} onOpen={openPerson} />
                        <div className="sp-card-actions">
                          {isPal ? <span className="sp-chip">Pal</span> : (
                            <button type="button" className="sp-btn sp-btn--small" disabled={pending} onClick={() => addPalTo(person)}>
                              {pending ? 'Request sent' : 'Add pal'}
                            </button>
                          )}
                          <button type="button" className="sp-btn sp-btn--small" onClick={() => startMessage(person)}>Message</button>
                        </div>
                      </div>
                    </li>
                  )
                })}
              </ul>
            ) : (!searching && searchText.trim() ? <p className="sp-note">No accounts matched that search.</p> : null)}
          </section>

          <section className="sp-section">
            <div className="sp-section-head">
              <h3>Pal requests</h3>
              <span className="sp-count">{visibleRequests.length}</span>
            </div>
            {visibleRequests.length ? (
              <ul className="sp-list">
                {visibleRequests.map((row) => (
                  <li key={row.id} className="sp-row">
                    <div className="sp-card-head">
                      <PersonButton person={row.person} onOpen={openPerson} />
                      <div className="sp-card-actions">
                        <button type="button" className="sp-btn sp-btn--small sp-btn--primary" onClick={() => answer(row, true)}>Accept</button>
                        <button type="button" className="sp-btn sp-btn--small" onClick={() => answer(row, false)}>Decline</button>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            ) : <p className="sp-note">No pal requests waiting.</p>}
            {visibleSent.length ? (
              <p className="sp-note">
                Waiting on: {visibleSent.map((row) => personTitle(row.person)).join(', ')}
              </p>
            ) : null}
          </section>

          <section className="sp-section">
            <div className="sp-section-head">
              <h3>Your pals</h3>
              <span className="sp-count">{visiblePalRows.length}</span>
            </div>
            {visiblePalRows.length ? (
              <ul className="sp-list">
                {visiblePalRows.map((pal) => (
                  <li key={pal.uid} className="sp-row">
                    <div className="sp-card-head">
                      <PersonButton person={pal} onOpen={openPerson} />
                      <div className="sp-card-actions">
                        <button type="button" className="sp-btn sp-btn--small" onClick={() => startMessage(pal)}>Message</button>
                        <button type="button" className="sp-link-btn" onClick={() => dropPal(pal)}>Remove pal</button>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            ) : <p className="sp-note">No pals yet. Search for someone and send a pal request.</p>}
          </section>
          {palError ? <p className="sp-error" role="alert">{palError}</p> : null}
          {user?.anonymous ? (
            <p className="sp-note">You are reading as a guest. Sign in with an email to send pal requests.</p>
          ) : null}
        </>
      )}
    </div>
  )

  const messagesTab = (
    <div className="sp-tab-panel">
      {!signedIn ? signedOut : (
        <>
          <nav className="sp-tabs sp-tabs--sub" role="tablist" aria-label="Message boxes">
            {[
              ['chats', 'Chats'],
              ['requests', 'Requests'],
              ['rooms', 'Rooms'],
              ['archived', 'Archived'],
            ].map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={messagesBox === id}
                className={`sp-tab${messagesBox === id ? ' is-active' : ''}`}
                onClick={() => setMessagesBox(id)}
              >
                {label}
              </button>
            ))}
          </nav>
          {(() => {
            const uid = user.uid
            const boxOf = (row) => row.box?.[uid] || 'inbox'
            const rows = conversations.filter((row) => {
              const box = boxOf(row)
              const request = row.requests?.[uid] === true
              if (messagesBox === 'archived') return box === 'archived'
              if (messagesBox === 'requests') return box !== 'archived' && box !== 'deleted' && request
              if (messagesBox === 'chats') return box !== 'archived' && box !== 'deleted' && !request
              if (messagesBox === 'rooms') return box !== 'archived' && box !== 'deleted' && row.kind === 'room'
              return false
            })
            const sorted = messagesBox === 'rooms' ? rows : [...rows].sort((a, b) => (
              (Number(Boolean(b.pinned?.[uid])) - Number(Boolean(a.pinned?.[uid])))
              || ((b.updatedAtMs || 0) - (a.updatedAtMs || 0))
            ))
            if (!sorted.length) {
              return (
                <p className="sp-note">
                  {messagesBox === 'requests' ? 'No message requests.' : messagesBox === 'rooms' ? 'No public rooms.' : messagesBox === 'archived' ? 'No archived chats.' : 'No chats yet. Open a pal and press Message to start one.'}
                </p>
              )
            }
            return (
              <ul className="sp-list sp-messages-list">
                {sorted.map((row) => {
                  const partnerUid = row.memberUids?.find((id) => id !== uid)
                  const person = row.kind === 'group' || row.kind === 'room'
                    ? { uid: row.id, displayName: row.name || 'Chat', emoji: row.emoji || '👥', handle: row.description || '' }
                    : { ...(row.members?.[partnerUid] || {}), uid: partnerUid }
                  const unread = Number(row.unread?.[uid]) || 0
                  const muted = Boolean(row.muted?.[uid])
                  const pinned = Boolean(row.pinned?.[uid])
                  return (
                    <li key={row.id} className="sp-row sp-message-row">
                      <button type="button" className="sp-row-main" onClick={() => openConversationRow(row)}>
                        <strong>
                          {row.kind === 'group' || row.kind === 'room' ? (row.name || 'Chat') : personTitle(person || {})}
                          {pinned ? <span className="sp-chip">Pinned</span> : null}
                          {muted ? <span className="sp-chip">Muted</span> : null}
                          {unread > 0 && !muted ? <span className="sp-chip">{unread} unread</span> : null}
                        </strong>
                        <span>{row.lastBody || (row.kind === 'room' ? 'Public room' : row.kind === 'group' ? 'Group chat' : 'Start the conversation')} · {when(row.updatedAtMs || row.createdAtMs)}</span>
                      </button>
                      {messagesBox === 'requests' ? (
                        <div className="sp-card-actions">
                          <button
                            type="button"
                            className="sp-btn sp-btn--small sp-btn--primary"
                            onClick={async () => {
                              const result = await acceptConversationRequest(row.id, uid)
                              if (!result?.ok) showToast?.({ tone: 'danger', message: 'Could not accept the chat.' })
                            }}
                          >
                            Accept
                          </button>
                          <button
                            type="button"
                            className="sp-btn sp-btn--small"
                            onClick={async () => {
                              const result = await declineConversationRequest(row.id, uid)
                              if (!result?.ok) showToast?.({ tone: 'danger', message: 'Could not decline the chat.' })
                            }}
                          >
                            Decline
                          </button>
                        </div>
                      ) : (
                        <div className="sp-card-actions">
                          <button type="button" className="sp-btn sp-btn--small" onClick={() => conversationAction(row, 'pin')}>
                            {pinned ? 'Unpin' : 'Pin'}
                          </button>
                          <button type="button" className="sp-btn sp-btn--small" onClick={() => conversationAction(row, 'mute')}>
                            {muted ? 'Unmute' : 'Mute'}
                          </button>
                          <button type="button" className="sp-btn sp-btn--small" onClick={() => conversationAction(row, 'archive')}>
                            {messagesBox === 'archived' ? 'Unarchive' : 'Archive'}
                          </button>
                          <button type="button" className="sp-link-btn" onClick={() => conversationAction(row, 'delete')}>
                            Delete
                          </button>
                        </div>
                      )}
                    </li>
                  )
                })}
              </ul>
            )
          })()}
          {undo ? (
            <div className="sp-undo" role="status" aria-live="polite">
              <span>{undo.label}</span>
              <button type="button" className="sp-btn sp-btn--small" onClick={runUndo}>Undo</button>
            </div>
          ) : null}
        </>
      )}
    </div>
  )

  const profileTab = (
    <div className="sp-tab-panel">
      {signedIn ? (
        <div className="sp-profile-wrap">
          <SocialProfile
            profile={myProfile}
            viewer={user}
            embedded
            canEdit={realAccount}
            onOpenProfile={openPerson}
            onMessage={() => setOverlay?.('auth')}
            onSave={saveProfile}
            showToast={showToast}
            saving={profileSaving}
            onSignIn={() => setOverlay?.('auth')}
          />
          {!realAccount ? (
            <p className="sp-note">Guest accounts can look around. Sign in with an email to edit your profile and post.</p>
          ) : null}
        </div>
      ) : signedOut}
    </div>
  )

  return (
    <div className={`sp-page ${embedded ? 'sp-page--embedded' : ''}`}>
      <header className="sp-page-head">
        <div>
          <p className="sp-kicker">Good Palantir</p>
          <h1>PPN</h1>
          <p className="sp-sub">
            Palantir Pals Network · {signedIn
              ? (realAccount ? `Signed in as ${personTitle(myProfile)}` : 'Reading as a guest account')
              : 'Profiles, posts, pals, groups, albums and messages'}
          </p>
        </div>
        {signedIn ? (
          <div className="sp-page-me">
            <PersonButton person={myProfile} onOpen={() => openTab('profile')} />
          </div>
        ) : null}
      </header>
      {nav}
      {notice ? <p className="sp-notice" role="status">{notice}</p> : null}
      {tab === 'feed' ? feedTab : null}
      {tab === 'messages' ? messagesTab : null}
      {tab === 'groups' ? groupsTab : null}
      {tab === 'albums' ? albumsTab : null}
      {tab === 'pals' ? palsTab : null}
      {tab === 'profile' ? profileTab : null}
    </div>
  )
}
