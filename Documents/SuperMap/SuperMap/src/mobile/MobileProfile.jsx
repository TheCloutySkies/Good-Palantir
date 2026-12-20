/**
 * The Profile tab: your PPN profile with the shared profile editor, plus the
 * ways to Settings, the All Screens grid and light or dark.
 */
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { AuthPanel, useSuperMapAccount } from '../features/accounts/SuperMapAccounts'
import { subscribeProfile, plainProfile, updateSocialProfile, touchProfilePresence } from '../features/social/socialApi'
import SocialProfile from '../features/social/SocialProfile'
import { setMobileTheme, useMobileTheme } from '../lib/mobileTheme'
import LoadingBar from '../components/LoadingBar'

export default function MobileProfile() {
  const navigate = useNavigate()
  const { user, authReady, updateAccount, openPublicProfile, showToast } = useSuperMapAccount()
  const [profile, setProfile] = useState(() => plainProfile(user || {}, user?.uid || ''))
  const [saving, setSaving] = useState(false)
  const theme = useMobileTheme()
  const dark = theme === 'dark'

  useEffect(() => {
    if (!user?.uid) return undefined
    touchProfilePresence(user).catch(() => {})
    return subscribeProfile(user.uid, setProfile)
  }, [user])

  if (!authReady) {
    return <div className="mob-stack"><div className="mob-load-card"><LoadingBar label="Checking your account…" /></div></div>
  }

  if (!user) {
    return (
      <div className="mob-stack mob-profile-tab">
        <section className="mob-card">
          <p className="mob-card-kicker">Profile</p>
          <h2 className="mob-card-title">Your PPN profile</h2>
          <p className="mob-card-text">Sign in to edit your photo, Top 8 and profile.</p>
        </section>
        <AuthPanel />
      </div>
    )
  }

  async function saveProfile(patch) {
    if (!user?.uid) return { ok: false, error: 'Sign in first.' }
    setSaving(true)
    const result = await updateSocialProfile(user, patch)
    if (result?.ok && (patch.displayName !== user.displayName || patch.emoji !== user.emoji)) {
      await updateAccount?.({ displayName: patch.displayName, emoji: patch.emoji })
    }
    setSaving(false)
    return result
  }

  return (
    <div className="mob-stack mob-profile-tab">
      <section className="mob-card mob-profile-quick">
        <div className="mob-card-head">
          <p className="mob-card-kicker">Profile</p>
          <button type="button" className="mob-action mob-action--small" onClick={() => setMobileTheme(dark ? 'light' : 'dark')}>
            {dark ? 'Light mode' : 'Dark mode'}
          </button>
        </div>
        <div className="mob-profile-links">
          <button type="button" className="mob-action" onClick={() => navigate('/settings')}>Settings</button>
          <button type="button" className="mob-action" onClick={() => navigate('/ppn')}>Open PPN</button>
        </div>
      </section>

      <div className="sp-page sp-page--embedded">
        <SocialProfile
          profile={profile || plainProfile(user, user.uid)}
          viewer={user}
          embedded
          canEdit={!user.anonymous}
          onOpenProfile={(person) => openPublicProfile?.(person)}
          onMessage={() => navigate('/ppn')}
          onSave={saveProfile}
          showToast={showToast}
          saving={saving}
        />
      </div>
    </div>
  )
}
