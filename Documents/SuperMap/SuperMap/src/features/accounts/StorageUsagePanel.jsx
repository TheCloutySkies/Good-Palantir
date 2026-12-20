/**
 * Settings → Storage: the live upload budget, pause controls for the owner,
 * and the weekly audit report. The numbers here are what the upload gate uses.
 */
import { useEffect, useState } from 'react'
import { useSuperMapAccount } from './SuperMapAccounts'
import { getAppCheckStatus } from '../../lib/appCheck'
import {
  DAY_LIMIT,
  MONTH_LIMIT,
  STORED_BYTES_LIMIT,
  STORAGE_FREE_LIMITS,
  formatBytes,
  ownerAccount,
  setManualPause,
  subscribeStorageBudget,
} from '../../lib/storageBudget'

function when(ms) {
  if (!ms) return '—'
  const date = new Date(ms)
  return date.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
}

export default function StorageUsagePanel() {
  const { user, showToast } = useSuperMapAccount()
  const [budget, setBudget] = useState(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!user) return undefined
    return subscribeStorageBudget(user, setBudget)
  }, [user])

  const isOwner = ownerAccount(user)
  const usage = budget?.usage
  const config = budget?.config
  const audit = budget?.audit
  const paused = Boolean(budget?.paused)

  async function togglePause() {
    if (!isOwner || busy) return
    setBusy(true)
    const result = await setManualPause(user, !config?.manualPause)
    setBusy(false)
    if (result?.ok) {
      showToast?.({ tone: 'info', message: config?.manualPause ? 'Uploads resumed' : 'Uploads paused for everyone' })
    } else {
      showToast?.({ tone: 'danger', message: result?.error || 'Could not change the pause setting' })
    }
  }

  if (!user) {
    return <p className="sm-local-note">Sign in to see the storage budget.</p>
  }

  return (
    <section className="storage-usage-panel" aria-label="Storage usage">
      <p className="sm-local-note">
        Every photo, file, voice note, avatar, album photo, secure drop and vault backup passes this budget before upload.
        The hard caps stay below the Firebase no-cost allotment ({formatBytes(STORAGE_FREE_LIMITS.storedBytes)} stored,
        {' '}{STORAGE_FREE_LIMITS.uploadsPerMonth.toLocaleString()} uploads/month).
      </p>
      <dl className="storage-usage-stats">
        <div>
          <dt>Uploads this month</dt>
          <dd>{Number(usage?.uploads || 0).toLocaleString()} / {MONTH_LIMIT.toLocaleString()}</dd>
        </div>
        <div>
          <dt>Uploads today</dt>
          <dd>{Number(usage?.dayUploads || 0).toLocaleString()} / {DAY_LIMIT}</dd>
        </div>
        <div>
          <dt>Stored</dt>
          <dd>{formatBytes(usage?.storedBytes || 0)} / {formatBytes(STORED_BYTES_LIMIT)}</dd>
        </div>
        <div>
          <dt>Next reset</dt>
          <dd>{budget?.resetAt ? new Date(budget.resetAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : '—'} UTC</dd>
        </div>
      </dl>
      {paused ? (
        <p className="storage-usage-pause" role="status">
          {budget?.ownerOverride ? 'Owner override active. ' : ''}{budget?.message}
        </p>
      ) : (
        <p className="storage-usage-ok">Uploads are open. {Number(budget?.monthRemaining ?? MONTH_LIMIT).toLocaleString()} uploads left this month.</p>
      )}
      {isOwner ? (
        <div className="field-row">
          <button type="button" className="sm-ghost-btn" disabled={busy} onClick={togglePause}>
            {config?.manualPause ? 'Resume uploads' : 'Pause uploads (owner)'}
          </button>
          <span className="sm-local-note">
            Automatic limits pause everyone except you. This switch pauses uploads for everyone, including you.
          </span>
        </div>
      ) : null}
      <fieldset className="storage-audit-card">
        <legend>Weekly audit</legend>
        {audit ? (
          <dl className="storage-usage-stats">
            <div><dt>Bucket stored</dt><dd>{formatBytes(audit.bytesStored || 0)}</dd></div>
            <div><dt>Objects</dt><dd>{Number(audit.objectCount || 0).toLocaleString()}</dd></div>
            <div><dt>Auth accounts</dt><dd>{Number(audit.authUsers || 0).toLocaleString()}</dd></div>
            <div><dt>Firestore docs</dt><dd>{Number(audit.firestoreDocs || 0).toLocaleString()}</dd></div>
            <div><dt>PPN polls / events</dt><dd>{Number(audit.collections?.ppn_polls || 0)} / {Number(audit.collections?.ppn_events || 0)}</dd></div>
            <div><dt>Push devices / notifications</dt><dd>{Number(audit.collections?.devices || 0)} / {Number(audit.collections?.notifications || 0)}</dd></div>
            <div><dt>Checked</dt><dd>{when(audit.checkedAtMs)}</dd></div>
            <div><dt>Audit pause</dt><dd>{audit.pause ? 'On (80% threshold)' : 'Off'}</dd></div>
          </dl>
        ) : (
          <p className="sm-local-note">The weekly storage audit has not run yet.</p>
        )}
      </fieldset>
      <p className="sm-local-note">
        App Check: {getAppCheckStatus().ready ? `ready (${getAppCheckStatus().provider}), monitor mode` : 'not configured yet'}.
        {' '}Free limits on this bucket: {STORAGE_FREE_LIMITS.uploadsPerMonth.toLocaleString()} uploads/month,
        {' '}{STORAGE_FREE_LIMITS.downloadsPerMonth.toLocaleString()} download operations/month,
        {' '}{formatBytes(STORAGE_FREE_LIMITS.storedBytes)} stored, {formatBytes(STORAGE_FREE_LIMITS.downloadedBytesPerMonth)} downloaded/month.
      </p>
    </section>
  )
}
