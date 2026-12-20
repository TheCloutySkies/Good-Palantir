/**
 * The one profile editor. Settings → Profile, the Profile tab and PPN all mount
 * this component, so every social field, the photo, Top 8 and the theme are
 * edited in one place.
 *
 * While editing, the compact preview header is the only profile shown: the old
 * read-only sections are hidden by the caller, so nothing unedited lingers
 * underneath the form.
 */
import { useRef, useState } from 'react'
import { personHandle, personTitle } from '../accounts/accountIdentity'
import { SOCIAL_THEMES } from './socialApi'

export function ProfilePreview({ profile, form, topFriends }) {
  const draft = form || profile || {}
  const count = Array.isArray(topFriends) ? topFriends.length : (draft.topFriends || []).length
  return (
    <div className="sp-editor-preview" aria-label="Profile preview">
      <span className="sp-avatar" style={{ width: 56, height: 56, fontSize: 26 }} aria-hidden="true">
        {draft.photoURL
          ? <img src={draft.photoURL} alt="" referrerPolicy="no-referrer" />
          : (draft.emoji || '◈')}
      </span>
      <div className="sp-editor-preview-copy">
        <strong>{personTitle({ ...(profile || {}), ...draft })}</strong>
        <span>{personHandle(profile)} · Top 8 {count}/8</span>
        {draft.headline ? <span className="sp-editor-preview-headline">{draft.headline}</span> : null}
      </div>
    </div>
  )
}

export default function ProfileEditor({
  profile,
  palsRows = [],
  viewer,
  showToast,
  onSave,
  onSaved,
  onUploadPhoto,
  saving = false,
  onRemovePhoto,
}) {
  const source = profile || {}
  const [form, setForm] = useState(() => ({
    displayName: source.displayName || '',
    emoji: source.emoji || '◈',
    mood: source.mood || '',
    headline: source.headline || '',
    aboutMe: source.aboutMe || '',
    interests: source.interests || '',
    music: source.music || '',
    photoURL: source.photoURL || '',
    profileTheme: source.profileTheme || 'midnight',
    customCss: source.customCss || '',
  }))
  const [topFriends, setTopFriends] = useState(() => (Array.isArray(source.topFriends) ? source.topFriends : []))
  const [uploading, setUploading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [uploadError, setUploadError] = useState('')
  const fileRef = useRef(null)

  function set(key, value) {
    setError('')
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
    event.target.value = ''
    if (!file || uploading) return
    if (file.size > 30 * 1024 * 1024) {
      setUploadError('Pick an image under 30 MB.')
      showToast?.({ tone: 'danger', message: 'Pick an image under 30 MB.' })
      return
    }
    setUploadError('')
    setUploading(true)
    try {
      const result = await onUploadPhoto?.(file)
      if (result?.ok) {
        set('photoURL', result.photoURL || '')
        showToast?.({ tone: 'success', message: 'Profile photo saved' })
      } else {
        const message = result?.error || 'Could not upload the photo'
        setUploadError(message)
        showToast?.({ tone: 'danger', message })
      }
    } catch (uploadFailure) {
      const message = uploadFailure?.message || 'Could not upload the photo'
      setUploadError(message)
      showToast?.({ tone: 'danger', message })
    } finally {
      setUploading(false)
    }
  }

  async function removePhoto() {
    if (!onRemovePhoto && !onSave) return
    setUploadError('')
    setUploading(true)
    try {
      if (onRemovePhoto) {
        const result = await onRemovePhoto()
        if (result?.ok) {
          set('photoURL', '')
          showToast?.({ tone: 'success', message: 'Profile photo removed' })
        } else {
          setUploadError(result?.error || 'Could not remove the photo')
        }
      } else {
        const result = await onSave({ ...form, photoURL: '', topFriends })
        if (result?.ok) set('photoURL', '')
        else setUploadError(result?.error || 'Could not remove the photo')
      }
    } finally {
      setUploading(false)
    }
  }

  async function submit(event) {
    event.preventDefault()
    if (busy || saving) return
    setError('')
    setBusy(true)
    try {
      const result = await onSave({ ...form, topFriends })
      if (!result?.ok) {
        const message = result?.error || 'Could not save the profile'
        setError(message)
        showToast?.({ tone: 'danger', message })
        return
      }
      showToast?.({ tone: 'success', message: 'Profile saved' })
      onSaved?.()
    } catch (failure) {
      const message = failure?.message || 'Could not save the profile'
      setError(message)
      showToast?.({ tone: 'danger', message })
    } finally {
      setBusy(false)
    }
  }

  const working = busy || saving

  return (
    <form className="sp-editor" onSubmit={submit}>
      <div className="sp-editor-head">
        <h3>Edit your profile</h3>
        <ProfilePreview profile={source} form={form} topFriends={topFriends} />
      </div>

      <div className="sp-editor-photo-row">
        <button
          type="button"
          className="sp-editor-photo-btn"
          aria-label={uploading ? 'Uploading profile photo' : 'Change profile photo'}
          disabled={uploading || working}
          onClick={() => fileRef.current?.click()}
        >
          <span className="sp-avatar" style={{ width: 64, height: 64, fontSize: 28 }} aria-hidden="true">
            {form.photoURL
              ? <img src={form.photoURL} alt="" referrerPolicy="no-referrer" />
              : (form.emoji || '◈')}
          </span>
          <span>{uploading ? 'Uploading…' : form.photoURL ? 'Change photo' : 'Add photo'}</span>
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="sp-editor-photo-input"
          disabled={uploading || working}
          onChange={uploadPhoto}
        />
        {form.photoURL ? (
          <button type="button" className="sp-link-btn" disabled={uploading || working} onClick={removePhoto}>
            Remove photo
          </button>
        ) : null}
        {uploadError ? <p className="sp-error" role="alert">{uploadError}</p> : null}
      </div>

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

      <div className="sp-editor-grid">
        <label>
          Interests
          <textarea rows={2} value={form.interests} maxLength={1000} placeholder="maps, radio, night walks" onChange={(event) => set('interests', event.target.value)} />
        </label>
        <label>
          Music
          <textarea rows={2} value={form.music} maxLength={500} placeholder="Bands and albums you play" onChange={(event) => set('music', event.target.value)} />
        </label>
      </div>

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
          Custom colours (CSS)
          <textarea
            rows={3}
            value={form.customCss}
            maxLength={4000}
            placeholder="--sp-accent: #60a5fa;"
            onChange={(event) => set('customCss', event.target.value)}
          />
        </label>
      </div>

      <section className="sp-editor-top">
        <h4>Top 8</h4>
        {palsRows.length ? (
          <div className="sp-editor-pals">
            {palsRows.map((pal) => {
              const picked = topFriends.includes(pal.uid)
              const full = topFriends.length >= 8 && !picked
              return (
                <label key={pal.uid} className={`sp-editor-pal${full ? ' is-full' : ''}`}>
                  <input type="checkbox" checked={picked} disabled={full} onChange={() => toggleTop(pal.uid)} />
                  <span>{pal.emoji || '◈'} {personTitle(pal)}</span>
                </label>
              )
            })}
          </div>
        ) : (
          <p className="sp-editor-note">Add pals first, then pick your Top 8 here.</p>
        )}
      </section>

      <p className="sp-editor-note">
        Saved as {personTitle(viewer || source)}. Profile text is public to signed-in accounts.{' '}
        <a href="/settings">Privacy settings</a>
      </p>

      {error ? <p className="sp-error" role="alert">{error}</p> : null}

      <div className="sp-editor-actions">
        <button type="submit" className="sp-btn sp-btn--primary" disabled={working}>
          {working ? 'Saving…' : 'Save profile'}
        </button>
      </div>
    </form>
  )
}
