/**
 * A full social profile: theme, mood, Top 8, about me, interests, music,
 * statuses, albums, pals and profile comments. Used inside the profile
 * overlay and on the Profile tab of the social page.
 */
import { useEffect, useMemo, useState } from 'react'
import { useSuperMapAccount } from '../accounts/SuperMapAccounts'
import { personHandle, personNumber, personTitle } from '../accounts/accountIdentity'
import { presenceLabel, presenceValue } from '../accounts/messageBits'
import { palsOf, requestPal, subscribePals, subscribeSentRequests } from '../accounts/pals'
import {
  SOCIAL_THEMES,
  activityWhen,
  addProfileComment,
  createStatus,
  customThemeStyle,
  deleteProfileComment,
  deleteStatus,
  loadProfilesByIds,
  logActivity,
  profileActivityText,
  recordProfileView,
  setProfilePhoto,
  socialTheme,
  subscribeAlbums,
  subscribeProfileComments,
  subscribeStatuses,
} from './socialApi'
import { AlbumPhotos } from './Albums'

function Avatar({ profile, size = 48 }) {
  const url = String(profile?.photoURL || '')
  return (
    <span
      className="sp-avatar"
      style={{ width: size, height: size, fontSize: Math.round(size * 0.46) }}
      aria-hidden="true"
    >
      {url ? <img src={url} alt="" referrerPolicy="no-referrer" /> : (profile?.emoji || '◈')}
    </span>
  )
}

function profileStyle(profile) {
  const theme = socialTheme(profile)
  const base = {
    '--sp-accent': theme.accent,
    '--sp-bg': theme.bg,
    '--sp-card': theme.card,
    '--sp-ink': theme.ink,
  }
  return profile?.profileTheme === 'custom' ? { ...base, ...customThemeStyle(profile.customCss) } : base
}

function ProfileEditor({ profile, palsRows, viewer, showToast, onSave, onUploadPhoto, saving }) {
  const [form, setForm] = useState(() => ({
    displayName: profile.displayName || '',
    emoji: profile.emoji || '◈',
    mood: profile.mood || '',
    headline: profile.headline || '',
    aboutMe: profile.aboutMe || '',
    interests: profile.interests || '',
    music: profile.music || '',
    photoURL: profile.photoURL || '',
    profileTheme: profile.profileTheme || 'midnight',
    customCss: profile.customCss || '',
  }))
  const [topFriends, setTopFriends] = useState(() => (Array.isArray(profile.topFriends) ? profile.topFriends : []))
  const [uploading, setUploading] = useState(false)

  function set(key, value) {
    setForm((current) => ({ ...current, [key]: value }))
  }

  function toggleTop(friendUid) {
    setTopFriends((current) => (
      current.includes(friendUid)
        ? current.filter((id) => id !== friendUid)
        : (current.length >= 8 ? current : [...current, friendUid])
    ))
  }

  async function uploadPhoto(event) {
    const file = event.target.files?.[0]
    if (!file) return
    setUploading(true)
    const result = await onUploadPhoto(file)
    setUploading(false)
    if (result?.ok) {
      set('photoURL', result.photoURL || '')
      showToast?.({ tone: 'success', message: 'Profile photo saved' })
    } else {
      showToast?.({ tone: 'danger', message: result?.error || 'Could not upload the photo' })
    }
  }

  async function submit(event) {
    event.preventDefault()
    const result = await onSave({ ...form, topFriends })
    if (!result?.ok) {
      showToast?.({ tone: 'danger', message: result?.error || 'Could not save the profile' })
    } else {
      showToast?.({ tone: 'success', message: 'Profile saved' })
    }
  }

  return (
    <form className="sp-editor" onSubmit={submit}>
      <h3>Edit your profile</h3>
      <div className="sp-editor-grid">
        <label>
          Display name
          <input value={form.displayName} maxLength={60} required onChange={(event) => set('displayName', event.target.value)} />
        </label>
        <label>
          Status emoji
          <input value={form.emoji} maxLength={8} onChange={(event) => set('emoji', event.target.value)} />
        </label>
        <label>
          Mood
          <input value={form.mood} maxLength={120} placeholder="e.g. listening to rain" onChange={(event) => set('mood', event.target.value)} />
        </label>
        <label>
          Headline
          <input value={form.headline} maxLength={120} placeholder="One line about you" onChange={(event) => set('headline', event.target.value)} />
        </label>
      </div>
      <label>
        About me
        <textarea rows={4} value={form.aboutMe} maxLength={2000} onChange={(event) => set('aboutMe', event.target.value)} />
      </label>
      <label>
        Interests
        <textarea rows={2} value={form.interests} maxLength={1000} placeholder="maps, radio, night walks" onChange={(event) => set('interests', event.target.value)} />
      </label>
      <label>
        Music
        <textarea rows={2} value={form.music} maxLength={500} placeholder="Bands and albums you play" onChange={(event) => set('music', event.target.value)} />
      </label>
      <div className="sp-editor-grid">
        <label>
          Profile theme
          <select value={form.profileTheme} onChange={(event) => set('profileTheme', event.target.value)}>
            {SOCIAL_THEMES.map((theme) => (
              <option key={theme.id} value={theme.id}>{theme.label}</option>
            ))}
          </select>
        </label>
        <label>
          Profile photo
          <input type="file" accept="image/*" disabled={uploading} onChange={uploadPhoto} />
        </label>
      </div>
      {form.photoURL ? (
        <p className="sp-editor-note">
          Photo set. <button type="button" className="sp-link-btn" onClick={() => set('photoURL', '')}>Remove photo</button>
        </p>
      ) : null}
      {form.profileTheme === 'custom' ? (
        <label>
          Custom colors (CSS variables)
          <textarea
            rows={3}
            value={form.customCss}
            maxLength={4000}
            placeholder="--sp-bg: #0c0b14; --sp-card: #17152a; --sp-accent: #a78bfa; --sp-ink: #ece9ff;"
            onChange={(event) => set('customCss', event.target.value)}
          />
        </label>
      ) : null}
      <fieldset className="sp-top8-pick">
        <legend>Top 8 ({topFriends.length}/8)</legend>
        {palsRows.length === 0 ? (
          <p className="sp-editor-note">Add pals first, then pick your Top 8 here.</p>
        ) : (
          <div className="sp-top8-list">
            {palsRows.map((pal) => {
              const picked = topFriends.includes(pal.uid)
              return (
                <label key={pal.uid} className={`sp-top8-option ${picked ? 'is-picked' : ''}`}>
                  <input type="checkbox" checked={picked} onChange={() => toggleTop(pal.uid)} />
                  <Avatar profile={pal} size={28} />
                  <span>{personTitle(pal)}</span>
                </label>
              )
            })}
          </div>
        )}
      </fieldset>
      <p className="sp-editor-note">
        Saved as {personTitle(viewer)}. Profile text is public to signed-in accounts.
      </p>
      <div className="sp-actions">
        <button type="submit" className="sp-btn sp-btn--primary" disabled={saving}>{saving ? 'Saving…' : 'Save profile'}</button>
      </div>
    </form>
  )
}

export default function SocialProfile({
  profile: profileProp,
  viewer,
  embedded = false,
  canEdit = false,
  onClose,
  onOpenProfile,
  onMessage,
  onSave,
  showToast,
  onSignIn,
  saving = false,
}) {
  const { openPublicProfile } = useSuperMapAccount()
  const profile = profileProp
  const own = Boolean(viewer?.uid && profile?.uid === viewer.uid) || canEdit
  const [editing, setEditing] = useState(false)
  const [comments, setComments] = useState([])
  const [statuses, setStatuses] = useState([])
  const [albums, setAlbums] = useState([])
  const [selectedAlbum, setSelectedAlbum] = useState(null)
  const [palRows, setPalRows] = useState([])
  const [topRows, setTopRows] = useState([])
  const [sent, setSent] = useState([])
  const [asked, setAsked] = useState(false)
  const [commentDraft, setCommentDraft] = useState('')
  const [statusDraft, setStatusDraft] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const pals = palsOf(profile)
  const palKey = pals.join(',')
  // The viewer's own pal list is the one list they can always read, so it
  // answers whether they are a pal even when this profile hides its own list.
  const isPal = Boolean(viewer?.uid && (pals.includes(viewer.uid) || palsOf(viewer).includes(profile?.uid)))
  const isSelf = Boolean(viewer?.uid && profile?.uid === viewer.uid)
  const locked = profile?.visibility === 'private' && !isSelf && !isPal
  const palListOpen = own || profile?.showPals === 'everyone' || (profile?.showPals === 'pals' && isPal)
  const pending = asked || sent.some((row) => row.toUid === profile?.uid)
  const topKey = (profile?.topFriends || []).join(',')
  const style = useMemo(() => profileStyle(profile), [profile])

  useEffect(() => {
    if (!profile?.uid) return
    recordProfileView(profile.uid, viewer?.uid)
  }, [profile?.uid, viewer?.uid])

  useEffect(() => {
    if (locked) return undefined
    return subscribeProfileComments(profile?.uid, setComments)
  }, [profile?.uid, locked])
  useEffect(() => {
    if (locked) return undefined
    return subscribeStatuses(profile?.uid, setStatuses)
  }, [profile?.uid, locked])
  useEffect(() => {
    if (locked) return undefined
    return subscribeAlbums(profile.uid, setAlbums)
  }, [profile?.uid, locked])
  useEffect(() => subscribeSentRequests(viewer?.uid, setSent), [viewer?.uid])
  useEffect(() => {
    if (!palListOpen || !palKey) return undefined
    return subscribePals(palKey.split(','), setPalRows)
  }, [palKey, palListOpen])
  useEffect(() => {
    let stop = false
    if (!topKey) return undefined
    const ids = topKey.split(',').filter(Boolean)
    loadProfilesByIds(ids).then((rows) => {
      if (stop) return
      const map = new Map(rows.map((row) => [row.uid, row]))
      setTopRows(ids.map((id) => map.get(id)).filter(Boolean))
    }).catch(() => {})
    return () => { stop = true }
  }, [topKey])
  const visiblePals = palKey ? palRows.filter((row) => palKey.split(',').includes(row.uid)) : []
  const visibleTop = topKey ? topRows.filter((row) => topKey.split(',').includes(row.uid)).slice(0, 8) : []

  const interests = useMemo(() => (
    String(profile?.interests || '').split(/[,\n]/).map((part) => part.trim()).filter(Boolean).slice(0, 24)
  ), [profile?.interests])
  const mood = String(profile?.mood || '').trim()
  const headline = String(profile?.headline || profile?.bulletinTagline || '').trim()
  const aboutMe = String(profile?.aboutMe || profile?.bio || '').trim()
  const music = String(profile?.music || '').trim()

  function openPerson(person) {
    if (!person?.uid) return
    if (own && onOpenProfile) { onOpenProfile(person); return }
    if (openPublicProfile) { openPublicProfile(person); return }
    onOpenProfile?.(person)
  }

  function startMessage() {
    if (!viewer?.uid) { onSignIn?.(); return }
    if (onMessage) { onMessage(); return }
    window.dispatchEvent(new CustomEvent('supermap:open-messages', {
      detail: {
        uid: profile.uid,
        displayName: profile.displayName || '',
        emoji: profile.emoji || '◈',
        handle: personHandle(profile),
      },
    }))
    onClose?.()
  }

  async function addPal() {
    if (!viewer?.uid) { onSignIn?.(); return }
    if (viewer.anonymous) {
      showToast?.({ tone: 'info', message: 'Sign in with an email to add a pal' })
      return
    }
    setBusy(true)
    const result = await requestPal(viewer.uid, profile.uid)
    setBusy(false)
    if (!result.ok) {
      showToast?.({ tone: 'danger', message: result.error || 'Could not send the request' })
      return
    }
    setAsked(true)
    logActivity({ actor: viewer, type: 'pal', text: `sent a pal request to ${personTitle(profile)}`, targetId: profile.uid, targetType: 'profile' })
    showToast?.({ tone: 'success', message: 'Pal request sent' })
  }

  async function postComment(event) {
    event.preventDefault()
    if (!viewer?.uid) { onSignIn?.(); return }
    setError('')
    const result = await addProfileComment({ profileUid: profile.uid, author: viewer, body: commentDraft })
    if (!result.ok) setError(result.error || 'Could not post the comment')
    else setCommentDraft('')
  }

  async function removeComment(comment) {
    const result = await deleteProfileComment(profile.uid, comment)
    if (!result.ok) setError('Could not delete the comment')
  }

  async function postStatus(event) {
    event.preventDefault()
    if (!viewer?.uid) { onSignIn?.(); return }
    const text = statusDraft.trim()
    if (!text) return
    const result = await createStatus({ author: viewer, body: text })
    if (!result.ok) setError(result.error || 'Could not post the status')
    else setStatusDraft('')
  }

  async function removeStatus(status) {
    await deleteStatus(status)
  }

  if (!profile?.uid) return <p className="sp-note">Loading profile…</p>

  return (
    <article className={`sp-profile ${embedded ? 'sp-profile--embedded' : ''}`} style={style}>
      <header className="sp-cover">
        <div className="sp-cover-bar">
          <span className="sp-cover-brand">Good Palantir · Social</span>
          {onClose ? (
            <button type="button" className="sp-icon-btn" onClick={onClose} aria-label="Close profile">Close</button>
          ) : null}
        </div>
        <div className="sp-identity">
          <Avatar profile={profile} size={92} />
          <div className="sp-identity-copy">
            <h2 className="sp-name">
              <span className={`sp-dot sp-dot--${presenceValue(profile.presence)}`} title={presenceLabel(profile.presence)} />
              {personTitle(profile)}
            </h2>
            <p className="sp-handle">{personHandle(profile)} · #{personNumber(profile)}</p>
            {mood ? <p className="sp-mood"><span>Mood</span> {mood}</p> : null}
            {headline ? <p className="sp-headline">{headline}</p> : null}
            <p className="sp-presence-line">
              {profileActivityText(profile)} · {Number(profile.profileViews || 0)} profile view{Number(profile.profileViews) === 1 ? '' : 's'}
            </p>
            <div className="sp-actions">
              {!isSelf ? (
                <>
                  <button type="button" className="sp-btn sp-btn--primary" onClick={startMessage}>Message</button>
                  {isPal ? (
                    <span className="sp-chip">Pal</span>
                  ) : (
                    <button type="button" className="sp-btn" disabled={pending || busy} onClick={addPal}>
                      {pending ? 'Request sent' : busy ? 'Sending…' : 'Add pal'}
                    </button>
                  )}
                </>
              ) : null}
              {own ? (
                <button type="button" className="sp-btn" onClick={() => setEditing((value) => !value)}>
                  {editing ? 'Close editor' : 'Edit profile'}
                </button>
              ) : null}
            </div>
          </div>
        </div>
      </header>

      {editing ? (
        <ProfileEditor
          key={`${profile.uid}-${profile.mood}-${profile.profileTheme}-${profile.topFriends.length}`}
          profile={profile}
          palsRows={visiblePals}
          viewer={viewer}
          showToast={showToast}
          saving={saving}
          onSave={async (patch) => {
            const result = await onSave(patch)
            if (result?.ok) setEditing(false)
            return result
          }}
          onUploadPhoto={async (file) => {
            if (!viewer?.uid) return { ok: false, error: 'Sign in first.' }
            return setProfilePhoto(viewer, file)
          }}
        />
      ) : null}

      {locked ? (
        <section className="sp-section sp-locked">
          <h3>This profile is private</h3>
          <p>{viewer ? 'Its details, comments and albums open for pals only.' : 'Sign in and send a pal request to ask for access.'}</p>
        </section>
      ) : (
        <>
          <div className="sp-columns">
            <div className="sp-main-column">
              <section className="sp-section">
                <h3>About me</h3>
                {aboutMe ? <p className="sp-prose">{aboutMe}</p> : <p className="sp-note">No about me yet.</p>}
              </section>

              <section className="sp-section">
                <h3>Interests</h3>
                {interests.length ? (
                  <div className="sp-tags">
                    {interests.map((interest) => <span key={interest} className="sp-chip">{interest}</span>)}
                  </div>
                ) : <p className="sp-note">No interests listed yet.</p>}
              </section>

              <section className="sp-section">
                <h3>Music</h3>
                {music ? <p className="sp-prose">{music}</p> : <p className="sp-note">No music listed yet.</p>}
              </section>

              <section className="sp-section">
                <div className="sp-section-head">
                  <h3>Status updates</h3>
                  <span className="sp-count">{statuses.length}</span>
                </div>
                {isSelf ? (
                  <form className="sp-inline-form" onSubmit={postStatus}>
                    <textarea rows={2} value={statusDraft} maxLength={1000} placeholder="What are you up to?" onChange={(event) => setStatusDraft(event.target.value)} />
                    <button type="submit" className="sp-btn sp-btn--primary" disabled={!statusDraft.trim()}>Post status</button>
                  </form>
                ) : null}
                {statuses.length ? (
                  <ul className="sp-list">
                    {statuses.map((status) => (
                      <li key={status.id} className="sp-status-row">
                        <div>
                          <strong>{status.title}</strong>
                          {status.summary ? <p>{status.summary}</p> : null}
                          <time>{activityWhen(status.createdAtMs)}</time>
                        </div>
                        {isSelf ? (
                          <button type="button" className="sp-link-btn" onClick={() => removeStatus(status)}>Delete</button>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                ) : <p className="sp-note">No status updates yet.</p>}
              </section>

              <section className="sp-section">
                <div className="sp-section-head">
                  <h3>Profile comments</h3>
                  <span className="sp-count">{comments.length}</span>
                </div>
                {comments.length ? (
                  <ul className="sp-comment-list">
                    {comments.map((comment) => (
                      <li key={comment.id} className="sp-comment">
                        <div className="sp-comment-head">
                          <button type="button" className="sp-person-link" onClick={() => openPerson({
                            uid: comment.authorUid,
                            displayName: comment.authorName,
                            emoji: comment.authorEmoji,
                            handle: comment.authorHandle,
                          })}
                          >
                            {comment.authorEmoji || '◈'} {comment.authorName || 'Member'}
                          </button>
                          <time>{activityWhen(comment.createdAtMs)}</time>
                          {isSelf || comment.authorUid === viewer?.uid ? (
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
                    <textarea rows={2} value={commentDraft} maxLength={1000} placeholder="Leave a comment" onChange={(event) => setCommentDraft(event.target.value)} />
                    <button type="submit" className="sp-btn" disabled={!commentDraft.trim()}>Post comment</button>
                  </form>
                ) : (
                  <button type="button" className="sp-btn" onClick={() => onSignIn?.()}>Sign in to comment</button>
                )}
              </section>
            </div>

            <aside className="sp-side-column">
              <section className="sp-section">
                <div className="sp-section-head">
                  <h3>Top 8</h3>
                  <span className="sp-count">{visibleTop.length}/8</span>
                </div>
                {visibleTop.length ? (
                  <ul className="sp-top8">
                    {visibleTop.map((person) => (
                      <li key={person.uid}>
                        <button type="button" className="sp-top8-tile" onClick={() => openPerson(person)}>
                          <Avatar profile={person} size={46} />
                          <span>{personTitle(person)}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : <p className="sp-note">{isSelf ? 'Pick up to 8 pals in Edit profile.' : 'No Top 8 picked yet.'}</p>}
              </section>

              <section className="sp-section">
                <div className="sp-section-head">
                  <h3>Pals</h3>
                  <span className="sp-count">{palListOpen ? pals.length : '—'}</span>
                </div>
                {!palListOpen ? (
                  <p className="sp-note">Pals are visible to this account's pals.</p>
                ) : visiblePals.length ? (
                  <ul className="sp-pal-list">
                    {visiblePals.map((pal) => (
                      <li key={pal.uid}>
                        <button type="button" className="sp-person-link" onClick={() => openPerson(pal)}>
                          {pal.emoji || '◈'} {personTitle(pal)}
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : <p className="sp-note">No pals yet.</p>}
              </section>

              <section className="sp-section">
                <div className="sp-section-head">
                  <h3>Photo albums</h3>
                  <span className="sp-count">{albums.length}</span>
                </div>
                {selectedAlbum ? (
                  <AlbumPhotos
                    album={selectedAlbum}
                    viewer={viewer}
                    canEdit={isSelf}
                    onBack={() => setSelectedAlbum(null)}
                    showToast={showToast}
                  />
                ) : albums.length ? (
                  <ul className="sp-album-list">
                    {albums.map((album) => (
                      <li key={album.id}>
                        <button type="button" className="sp-album-row" onClick={() => setSelectedAlbum(album)}>
                          <strong>{album.title}</strong>
                          {album.description ? <em>{album.description}</em> : null}
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : <p className="sp-note">{isSelf ? 'Add a photo album from the Albums tab.' : 'No photo albums yet.'}</p>}
              </section>
            </aside>
          </div>
        </>
      )}

      {error ? <p className="sp-error" role="alert">{error}</p> : null}
    </article>
  )
}
