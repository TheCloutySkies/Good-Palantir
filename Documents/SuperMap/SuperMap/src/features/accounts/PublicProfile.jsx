import { useEffect, useMemo, useState } from 'react'
import { useSuperMapAccount } from './SuperMapAccounts'
import SocialProfile from '../social/SocialProfile'
import { plainProfile, subscribeProfile } from '../social/socialApi'
import '../social/Social.css'

/**
 * The public profile dialog. The full profile page (theme, Top 8, comments,
 * albums…) lives in SocialProfile so the profile page, the social tab and this
 * overlay all show the same thing.
 */
export default function PublicProfile({ seed, onClose }) {
  const { user: viewer, showToast, setOverlay } = useSuperMapAccount()
  const [live, setLive] = useState(null)

  useEffect(() => {
    if (!seed?.uid) return undefined
    let stop = false
    const unsubscribe = subscribeProfile(seed.uid, (row) => {
      if (!stop) setLive(row)
    })
    return () => {
      stop = true
      if (typeof unsubscribe === 'function') unsubscribe()
    }
  }, [seed?.uid])

  const profile = useMemo(() => {
    const base = plainProfile(seed || {}, seed?.uid)
    if (!live || live.uid !== seed?.uid) return base
    const name = live.displayName && live.displayName !== 'Member'
      ? live.displayName
      : (base.displayName || 'Member')
    const emoji = live.emoji && live.emoji !== '◈' ? live.emoji : (base.emoji || '◈')
    return {
      ...base,
      ...live,
      displayName: name,
      emoji,
      handle: live.handle || base.handle || '',
      photoURL: live.photoURL || base.photoURL || '',
      presence: live.presence || base.presence || 'offline',
    }
  }, [seed, live])

  useEffect(() => {
    function onKey(event) {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  if (!profile?.uid) return null

  return (
    <div className="sm-public-scrim" role="presentation" onClick={onClose}>
      <section
        className="sm-public sp-public"
        role="dialog"
        aria-modal="true"
        aria-label={`${profile.displayName || 'Member'} profile`}
        onClick={(event) => event.stopPropagation()}
      >
        <SocialProfile
          profile={profile}
          viewer={viewer}
          onClose={onClose}
          showToast={showToast}
          canEdit={false}
          onSignIn={() => {
            onClose?.()
            setOverlay?.('auth')
          }}
        />
      </section>
    </div>
  )
}
