/**
 * Alerts: PPN mentions and notifications, unread messages and pal requests in
 * one place. Threat alerts stay on Home; this is the social inbox.
 */
import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useSuperMapAccount } from '../features/accounts/SuperMapAccounts'
import { AuthPanel } from '../features/accounts/SuperMapAccounts'
import { subscribeConversations } from '../features/accounts/socialData'
import { subscribeRequests, answerRequest } from '../features/accounts/pals'
import {
  deleteNotification,
  loadPpnProfiles,
  markNotificationRead,
  subscribeNotifications,
} from '../features/social/ppnApi'
import { personTitle } from '../features/accounts/accountIdentity'
import { activityWhen } from '../features/social/socialApi'
import LoadingBar from '../components/LoadingBar'

export default function MobileAlerts() {
  const navigate = useNavigate()
  const { user, authReady, openMessages } = useSuperMapAccount()
  const uid = user?.uid || ''
  const [notifications, setNotifications] = useState([])
  const [conversations, setConversations] = useState([])
  const [requests, setRequests] = useState([])
  const [people, setPeople] = useState({})
  const [error, setError] = useState('')

  useEffect(() => subscribeNotifications(uid, setNotifications), [uid])
  useEffect(() => subscribeConversations(uid, setConversations), [uid])
  useEffect(() => subscribeRequests(uid, setRequests), [uid])

  const requestUids = useMemo(() => requests.map((row) => row.fromUid).filter(Boolean), [requests])
  useEffect(() => {
    if (!requestUids.length) return undefined
    let stop = false
    loadPpnProfiles(requestUids).then((rows) => {
      if (stop) return
      setPeople(Object.fromEntries(rows.map((row) => [row.uid, row])))
    }).catch(() => {})
    return () => { stop = true }
  }, [requestUids])

  if (!authReady) {
    return <div className="mob-stack"><div className="mob-load-card"><LoadingBar label="Checking your account…" /></div></div>
  }

  if (!user) {
    return (
      <div className="mob-stack mob-alerts">
        <section className="mob-card">
          <p className="mob-card-kicker">Alerts</p>
          <h2 className="mob-card-title">Sign in for your alerts</h2>
          <p className="mob-card-text">Mentions, unread messages and pal requests arrive in your account.</p>
        </section>
        <AuthPanel />
      </div>
    )
  }

  const inbox = conversations.filter((row) => (
    (row.box?.[uid] || 'inbox') !== 'archived'
    && row.box?.[uid] !== 'deleted'
    && row.requests?.[uid] !== true
    && !row.muted?.[uid]
  ))
  const messageUnread = inbox.reduce((sum, row) => sum + (Number(row.unread?.[uid]) || 0), 0)
  const unreadAlerts = notifications.filter((row) => !row.read).length

  async function markAllRead() {
    const unread = notifications.filter((row) => !row.read)
    await Promise.all(unread.map((row) => markNotificationRead(uid, row.id)))
  }

  async function answer(request, accept) {
    setError('')
    const result = await answerRequest(request, accept)
    if (!result?.ok) setError(result?.error || 'Could not answer the request.')
  }

  return (
    <div className="mob-stack mob-alerts">
      <section className="mob-card">
        <div className="mob-card-head">
          <p className="mob-card-kicker">Alerts</p>
          {unreadAlerts > 0 ? (
            <button type="button" className="mob-alert-mark" onClick={markAllRead}>Mark all read</button>
          ) : null}
        </div>
        <div className="mob-alert-stats">
          <button type="button" className="mob-alert-stat" onClick={() => navigate('/ppn')}>
            <strong>{messageUnread}</strong>
            <span>unread messages</span>
          </button>
          <button type="button" className="mob-alert-stat" onClick={() => navigate('/ppn')}>
            <strong>{requests.length}</strong>
            <span>pal requests</span>
          </button>
          <div className="mob-alert-stat">
            <strong>{unreadAlerts}</strong>
            <span>notifications</span>
          </div>
        </div>
        <button type="button" className="mob-action" onClick={() => openMessages?.()}>Open Messages</button>
      </section>

      {requests.length ? (
        <section className="mob-card">
          <p className="mob-card-kicker">Pal requests</p>
          <ul className="mob-list">
            {requests.map((request) => {
              const person = people[request.fromUid] || { uid: request.fromUid }
              return (
                <li key={request.id || request.fromUid} className="mob-alert-row">
                  <div>
                    <span className="mob-row-title">{personTitle(person)}</span>
                    <span className="mob-row-meta">wants to be pals</span>
                  </div>
                  <div className="mob-alert-actions">
                    <button type="button" className="mob-action mob-action--small" onClick={() => answer(request, true)}>Accept</button>
                    <button type="button" className="mob-action mob-action--small" onClick={() => answer(request, false)}>Decline</button>
                  </div>
                </li>
              )
            })}
          </ul>
          {error ? <p className="mob-error" role="alert">{error}</p> : null}
        </section>
      ) : null}

      <section className="mob-card">
        <div className="mob-card-head">
          <p className="mob-card-kicker">Notifications</p>
          <span className="mob-details-count">{notifications.length}</span>
        </div>
        {notifications.length ? (
          <ul className="mob-list">
            {notifications.map((row) => (
              <li key={row.id} className={`mob-alert-row${row.read ? '' : ' is-unread'}`}>
                <div>
                  <span className="mob-row-title">{row.actorEmoji || '◈'} {row.text || 'New activity'}</span>
                  <span className="mob-row-meta">
                    {row.type || 'mention'} · {activityWhen(row.createdAtMs)}
                  </span>
                </div>
                <div className="mob-alert-actions">
                  {!row.read ? (
                    <button type="button" className="mob-action mob-action--small" onClick={() => markNotificationRead(uid, row.id)}>
                      Read
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="mob-action mob-action--small"
                    aria-label="Delete notification"
                    onClick={() => deleteNotification(uid, row.id)}
                  >
                    ✕
                  </button>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mob-card-text">Nothing yet. Mentions, comments, events and poll invitations land here.</p>
        )}
      </section>
    </div>
  )
}
