/**
 * Settings → Notifications: turn free push on or off. The browser or phone
 * asks for permission only after this switch is tapped, with the sentence
 * below saying why; nothing is asked at first launch.
 */
import { useEffect, useState } from 'react'
import { useSuperMapAccount } from './SuperMapAccounts'
import { disablePush, enablePush, pushEnabled, pushSupported, subscribePush } from '../../lib/push'

export default function PushSettings() {
  const { user, showToast } = useSuperMapAccount()
  const [enabled, setEnabled] = useState(() => pushEnabled())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const supported = pushSupported()

  useEffect(() => subscribePush(setEnabled), [])

  async function toggle() {
    if (busy) return
    setError('')
    if (!user?.uid) {
      setError('Sign in first to keep notifications on your account.')
      return
    }
    setBusy(true)
    const result = enabled ? await disablePush(user) : await enablePush(user)
    setBusy(false)
    if (!result?.ok) {
      setError(result?.error || 'Could not change notifications.')
      return
    }
    showToast?.({ tone: 'success', message: enabled ? 'Notifications off' : 'Notifications on' })
  }

  return (
    <div className="sm-push-panel">
      <p className="sm-local-note">
        Notifications tell you about new messages, mentions, pal requests, comments and
        threat level changes. They use Firebase Cloud Messaging, which is free. Permission
        is asked the first time you turn this on.
      </p>
      {!supported ? (
        <p className="sm-local-note">This browser needs a notification permission and the site&apos;s VAPID key to receive push.</p>
      ) : null}
      <label className="sm-check">
        <input
          type="checkbox"
          checked={enabled}
          disabled={busy}
          onChange={toggle}
        />
        {busy ? 'Updating…' : enabled ? 'Notifications are on' : 'Turn notifications on'}
      </label>
      {error ? <p className="sm-auth-error" role="alert">{error}</p> : null}
      <p className="sm-local-note">
        At most five devices are kept per account. Muted chats stay silent; the threat
        topic sends only when the threat level changes.
      </p>
    </div>
  )
}
