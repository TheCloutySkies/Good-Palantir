/**
 * Create an encrypted secure drop and copy its one-time link. The key lives in
 * the link fragment, so it never reaches the server.
 */
import { useState } from 'react'
import { useSuperMapAccount } from './SuperMapAccounts'
import { createSecureDrop, DROP_EXPIRY_CHOICES, DROP_MAX_BYTES } from '../../lib/secureDrops'

function expiryLabel(ms) {
  return DROP_EXPIRY_CHOICES.find((row) => row.ms === Number(ms))?.label || '24 hours'
}

export default function SecureDropPanel() {
  const { user, showToast } = useSuperMapAccount()
  const [file, setFile] = useState(null)
  const [expiry, setExpiry] = useState(DROP_EXPIRY_CHOICES[1].ms)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState(null)

  async function create(event) {
    event.preventDefault()
    if (!file) { setError('Pick a file to encrypt.'); return }
    setBusy(true)
    setError('')
    const next = await createSecureDrop({ user, file, expiresInMs: expiry })
    setBusy(false)
    if (!next.ok) {
      setError(next.error || 'Could not make the secure drop.')
      return
    }
    setResult({ ...next, expiryLabel: expiryLabel(expiry) })
    setFile(null)
    showToast?.({ tone: 'success', message: 'Secure drop created' })
  }

  async function copyLink() {
    if (!result?.url) return
    try {
      await navigator.clipboard.writeText(result.url)
      showToast?.({ tone: 'success', message: 'Link copied' })
    } catch {
      showToast?.({ tone: 'info', message: 'Copy the link manually' })
    }
  }

  return (
    <section className="secure-drop-panel" aria-label="Secure drops">
      <h2 className="tools-resources-heading">Secure Drop</h2>
      <p className="xp-note">
        Encrypt a file in this browser, upload only the ciphertext and share a link. The key stays in
        the link fragment and never reaches the server. Drops expire automatically; keep files at 5 MB or less.
      </p>
      {user ? (
        <form className="secure-drop-form" onSubmit={create}>
          <label>
            File to encrypt
            <input
              type="file"
              onChange={(event) => {
                setError('')
                setFile(event.target.files?.[0] || null)
              }}
            />
          </label>
          <label>
            Expires after
            <select value={expiry} onChange={(event) => setExpiry(Number(event.target.value))}>
              {DROP_EXPIRY_CHOICES.map((choice) => (
                <option key={choice.id} value={choice.ms}>{choice.label}</option>
              ))}
            </select>
          </label>
          {file ? (
            <p className="xp-note">
              {file.name} · {Math.round(file.size / 1024)} KB{file.size > DROP_MAX_BYTES ? ' · over the 5 MB limit' : ''}
            </p>
          ) : null}
          {error ? <p className="xp-error-text" role="alert">{error}</p> : null}
          <button type="submit" disabled={busy || !file || file.size > DROP_MAX_BYTES}>
            {busy ? 'Encrypting…' : 'Create encrypted drop'}
          </button>
        </form>
      ) : (
        <p className="xp-note">Sign in to create a secure drop. Opening a drop link works without an account.</p>
      )}
      {result ? (
        <div className="secure-drop-result">
          <p className="secure-drop-label">Share this link (expires in {result.expiryLabel})</p>
          <input readOnly value={result.url} onClick={(event) => event.currentTarget.select()} aria-label="Secure drop link" />
          <div className="field-row">
            <button type="button" onClick={copyLink}>Copy link</button>
            <a href={result.url} target="_blank" rel="noopener noreferrer">Open in a new tab</a>
          </div>
          <p className="xp-note">Keep the link private: anyone who has it can decrypt the file until it expires.</p>
        </div>
      ) : null}
    </section>
  )
}
