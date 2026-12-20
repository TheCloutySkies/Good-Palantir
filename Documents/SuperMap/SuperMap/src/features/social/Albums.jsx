/**
 * Photo gallery for one album: a responsive grid, a lightbox, and — for the
 * album's owner — upload and delete. Shared by the Albums tab and profiles.
 */
import { useEffect, useState } from 'react'
import {
  activityWhen,
  addAlbumPhoto,
  deleteAlbumPhoto,
  subscribeAlbumPhotos,
} from './socialApi'

export function AlbumPhotos({ album, viewer, canEdit = false, onBack, showToast }) {
  const [photos, setPhotos] = useState([])
  const [file, setFile] = useState(null)
  const [caption, setCaption] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [lightbox, setLightbox] = useState('')
  const [fileInputKey, setFileInputKey] = useState(0)

  useEffect(() => {
    if (!album?.id || !album?.ownerUid) return undefined
    return subscribeAlbumPhotos(album.ownerUid, album.id, setPhotos)
  }, [album?.ownerUid, album?.id])

  async function upload(event) {
    event.preventDefault()
    if (!viewer?.uid) {
      setError('Sign in to add photos.')
      return
    }
    if (!file) {
      setError('Pick a photo first.')
      return
    }
    setBusy(true)
    setError('')
    const result = await addAlbumPhoto({ album, author: viewer, file, caption })
    setBusy(false)
    if (!result.ok) {
      setError(result.error || 'Could not add the photo.')
      return
    }
    setFile(null)
    setCaption('')
    setFileInputKey((value) => value + 1)
    showToast?.({ tone: 'success', message: 'Photo added' })
  }

  async function remove(photo) {
    if (typeof window !== 'undefined' && !window.confirm('Delete this photo from the album?')) return
    const result = await deleteAlbumPhoto(photo)
    if (!result.ok) setError('Could not delete the photo.')
  }

  return (
    <div className="sp-album-view">
      {onBack ? (
        <button type="button" className="sp-btn sp-btn--small" onClick={onBack}>Back to albums</button>
      ) : null}
      <h3 className="sp-album-title">{album?.title || 'Album'}</h3>
      {album?.description ? <p className="sp-note">{album.description}</p> : null}
      {photos.length ? (
        <ul className="sp-photo-grid">
          {photos.map((photo) => (
            <li key={photo.id} className="sp-photo-tile">
              <button type="button" className="sp-photo-open" onClick={() => setLightbox(photo.url)}>
                <img src={photo.url} alt={photo.caption || ''} loading="lazy" referrerPolicy="no-referrer" />
              </button>
              {photo.caption ? <p className="sp-photo-caption">{photo.caption}</p> : null}
              <span className="sp-photo-meta">
                {photo.ownerName || 'Member'} · {activityWhen(photo.createdAtMs)}
              </span>
              {canEdit ? (
                <button type="button" className="sp-link-btn" onClick={() => remove(photo)}>Delete photo</button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="sp-note">This album has no photos yet.</p>
      )}
      {canEdit ? (
        <form className="sp-inline-form sp-album-upload" onSubmit={upload}>
          <label>
            Add a photo
            <input
              key={fileInputKey}
              type="file"
              accept="image/*"
              onChange={(event) => setFile(event.target.files?.[0] || null)}
            />
          </label>
          <label>
            Caption
            <input value={caption} maxLength={240} onChange={(event) => setCaption(event.target.value)} />
          </label>
          <button type="submit" className="sp-btn sp-btn--primary" disabled={busy || !file}>
            {busy ? 'Uploading…' : 'Add photo'}
          </button>
        </form>
      ) : null}
      {error ? <p className="sp-error" role="alert">{error}</p> : null}
      {lightbox ? (
        <div className="sp-lightbox" role="dialog" aria-modal="true" aria-label="Photo" onClick={() => setLightbox('')}>
          <img src={lightbox} alt="" referrerPolicy="no-referrer" />
          <button type="button" className="sp-btn" onClick={() => setLightbox('')}>Close</button>
        </div>
      ) : null}
    </div>
  )
}

export default AlbumPhotos
