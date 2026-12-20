/**
 * Opens a secure drop from a link (?drop=id#k=key) anywhere in the app,
 * decrypts it locally and offers the file for download.
 */
import { useEffect, useRef, useState } from 'react'
import {
  clearDropFromLocation,
  dropLinkFromLocation,
  openSecureDrop,
} from '../../lib/secureDrops'

function when(ms) {
  if (!ms) return '—'
  return new Date(ms).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
}

export default function SecureDropDialog() {
  const [state, setState] = useState(null)
  const [busy, setBusy] = useState(false)
  const [opened, setOpened] = useState(null)
  const started = useRef(false)

  useEffect(() => {
    function check() {
      const link = dropLinkFromLocation()
      if (!link) return
      setState({ link, result: null, error: '' })
    }
    check()
    window.addEventListener('hashchange', check)
    window.addEventListener('popstate', check)
    return () => {
      window.removeEventListener('hashchange', check)
      window.removeEventListener('popstate', check)
    }
  }, [])

  async function decrypt() {
    if (!state?.link || started.current) return
    started.current = true
    setBusy(true)
    const result = await openSecureDrop(state.link)
    started.current = false
    setBusy(false)
    setOpened(result)
  }

  if (!state) return null

  const result = opened
  const error = result && !result.ok ? result.error : ''

  function close() {
    setState(null)
    setOpened(null)
    clearDropFromLocation()
  }

  function download() {
    if (!result?.ok || !result.blob) return
    const url = URL.createObjectURL(result.blob)
    const link = document.createElement('a')
    link.href = url
    link.download = result.name || 'Secure drop.bin'
    document.body.appendChild(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 5000)
  }

  return (
    <div className="msn-modal secure-drop-modal" role="presentation" onClick={close}>
      <section
        className="msn-dialog secure-drop-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Secure drop"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="secure-drop-dialog-head">
          <h2>Secure drop</h2>
          <button type="button" className="sm-modal-close" onClick={close} aria-label="Close secure drop">×</button>
        </header>
        {!result ? (
          <>
            <p>This link points to an encrypted file. Decrypting downloads the ciphertext once and unlocks it in this browser.</p>
            <div className="field-row">
              <button type="button" className="sm-primary-btn" disabled={busy} onClick={decrypt}>
                {busy ? 'Decrypting…' : 'Open encrypted drop'}
              </button>
              <button type="button" onClick={close}>Cancel</button>
            </div>
          </>
        ) : null}
        {result?.ok ? (
          <>
            <dl className="storage-usage-stats">
              <div><dt>File</dt><dd>{result.name}</dd></div>
              <div><dt>Size</dt><dd>{Math.round(result.size / 1024)} KB</dd></div>
              <div><dt>Expires</dt><dd>{when(result.expiresAtMs)}</dd></div>
            </dl>
            <div className="field-row">
              <button type="button" className="sm-primary-btn" onClick={download}>Download decrypted file</button>
              <button type="button" onClick={close}>Close</button>
            </div>
            <p className="xp-note">The file is decrypted only in this page; the key stays in the link fragment.</p>
          </>
        ) : null}
        {error ? <p className="xp-error-text" role="alert">{error}</p> : null}
      </section>
    </div>
  )
}
