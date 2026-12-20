/**
 * The storage budget: a hard app-side ceiling well below the Firebase
 * firebasestorage.app no-cost allotment (5,000 uploads/month, 5 GB-months
 * stored). Every upload reserves one upload and its bytes here first; at a
 * limit or when the weekly audit pauses us, uploads stop for everyone except
 * the owner account. Owner uploads still count so the usage stays honest.
 */
import { doc, getDoc, onSnapshot, runTransaction, setDoc } from 'firebase/firestore'
import { getAccountsFirebase } from '../features/accounts/firebaseClient'

export const OWNER_EMAIL = 'lonnie034@gmail.com'
export const MONTH_LIMIT = 2500
export const DAY_LIMIT = 80
export const STORED_BYTES_LIMIT = 3.5 * 1024 * 1024 * 1024
export const MONTH_HINT = 'Resets on the first of next month (UTC).'
export const STORAGE_FREE_LIMITS = Object.freeze({
  uploadsPerMonth: 5000,
  downloadsPerMonth: 50000,
  storedBytes: 5 * 1024 * 1024 * 1024,
  downloadedBytesPerMonth: 100 * 1024 * 1024 * 1024,
})

const BUDGET_PATH = 'config/storageBudget'
const USAGE_PATH = 'config/storageUsage'

export function ownerAccount(user) {
  return String(user?.email || '').trim().toLowerCase() === OWNER_EMAIL
}

export function monthKey(now = Date.now()) {
  const date = new Date(now)
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`
}

export function dayKey(now = Date.now()) {
  const date = new Date(now)
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`
}

export function nextResetAt(now = Date.now()) {
  const date = new Date(now)
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1, 0, 0, 0)
}

export function formatBytes(value, digits = 1) {
  const bytes = Math.max(0, Number(value) || 0)
  if (bytes < 1024) return `${Math.round(bytes)} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(digits)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

function defaultConfig() {
  return {
    monthLimit: MONTH_LIMIT,
    dayLimit: DAY_LIMIT,
    storedBytesLimit: STORED_BYTES_LIMIT,
    manualPause: false,
    auditPause: false,
    audit: null,
    updatedAtMs: 0,
  }
}

function plainConfig(raw) {
  const base = defaultConfig()
  const source = raw || {}
  return {
    monthLimit: Number.isFinite(Number(source.monthLimit)) && Number(source.monthLimit) > 0
      ? Number(source.monthLimit) : base.monthLimit,
    dayLimit: Number.isFinite(Number(source.dayLimit)) && Number(source.dayLimit) > 0
      ? Number(source.dayLimit) : base.dayLimit,
    storedBytesLimit: Number.isFinite(Number(source.storedBytesLimit)) && Number(source.storedBytesLimit) > 0
      ? Number(source.storedBytesLimit) : base.storedBytesLimit,
    manualPause: source.manualPause === true,
    auditPause: source.auditPause === true,
    audit: source.audit && typeof source.audit === 'object' ? source.audit : null,
    updatedAtMs: Number(source.updatedAtMs) || 0,
  }
}

function rolledUsage(raw, now = Date.now()) {
  const source = raw || {}
  const month = monthKey(now)
  const day = dayKey(now)
  return {
    month,
    uploads: source.month === month ? Math.max(0, Number(source.uploads) || 0) : 0,
    day,
    dayUploads: source.day === day ? Math.max(0, Number(source.dayUploads) || 0) : 0,
    storedBytes: Math.max(0, Number(source.storedBytes) || 0),
    updatedAtMs: Number(source.updatedAtMs) || 0,
  }
}

function firestore() {
  return getAccountsFirebase()?.db || null
}

function blockedReason(config, usage, owner) {
  if (config.manualPause) return { code: 'manual', ownerAllowed: false }
  if (config.auditPause) return { code: 'audit', ownerAllowed: owner }
  if (usage.uploads >= config.monthLimit) return { code: 'month', ownerAllowed: owner }
  if (usage.dayUploads >= config.dayLimit) return { code: 'day', ownerAllowed: owner }
  if (usage.storedBytes >= config.storedBytesLimit) return { code: 'bytes', ownerAllowed: owner }
  return null
}

function blockMessage(code, config, now = Date.now()) {
  const reset = new Date(nextResetAt(now)).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
  if (code === 'manual') return 'Uploads are paused by the owner. Ask the owner to resume them in Settings.'
  if (code === 'month') return `This month's upload limit (${config.monthLimit.toLocaleString()}) is reached. ${MONTH_HINT} Reset: ${reset}.`
  if (code === 'day') return `Today's upload limit (${config.dayLimit}) is reached. Try again tomorrow.`
  if (code === 'bytes') return `The ${formatBytes(config.storedBytesLimit)} stored-data ceiling is reached. Old media will free space automatically.`
  if (code === 'audit') return `Uploads are paused by the weekly storage audit (80% of the budget used). ${MONTH_HINT}`
  return 'Uploads are paused until the budget resets.'
}

export function usageSnapshot(configRaw, usageRaw, user, now = Date.now()) {
  const config = plainConfig(configRaw)
  const usage = rolledUsage(usageRaw, now)
  const owner = ownerAccount(user)
  const block = blockedReason(config, usage, owner)
  const ownerOverride = Boolean(block && block.ownerAllowed)
  return {
    config,
    usage,
    owner,
    paused: Boolean(block),
    blockedCode: block?.code || '',
    ownerOverride,
    canUpload: !block || ownerOverride,
    message: block ? blockMessage(block.code, config, now) : '',
    monthRemaining: Math.max(0, config.monthLimit - usage.uploads),
    dayRemaining: Math.max(0, config.dayLimit - usage.dayUploads),
    bytesRemaining: Math.max(0, config.storedBytesLimit - usage.storedBytes),
    resetAt: nextResetAt(now),
    monthLabel: monthKey(now),
    dayLabel: dayKey(now),
    audit: config.audit,
  }
}

export function subscribeStorageBudget(user, cb) {
  const store = firestore()
  const now = Date.now()
  if (!store) {
    cb(usageSnapshot(null, null, user, now))
    return () => {}
  }
  let configRaw = null
  let usageRaw = null
  let configSeen = false
  let usageSeen = false
  const emit = () => {
    if (!configSeen || !usageSeen) return
    cb(usageSnapshot(configRaw, usageRaw, user))
  }
  const stopConfig = onSnapshot(doc(store, BUDGET_PATH), (snap) => {
    configRaw = snap.exists() ? snap.data() : null
    configSeen = true
    emit()
  }, () => {
    configRaw = null
    configSeen = true
    emit()
  })
  const stopUsage = onSnapshot(doc(store, USAGE_PATH), (snap) => {
    usageRaw = snap.exists() ? snap.data() : null
    usageSeen = true
    emit()
  }, () => {
    usageRaw = null
    usageSeen = true
    emit()
  })
  return () => {
    stopConfig()
    stopUsage()
  }
}

async function readBudgetNow() {
  const store = firestore()
  if (!store) return null
  const [configSnap, usageSnap] = await Promise.all([
    getDoc(doc(store, BUDGET_PATH)),
    getDoc(doc(store, USAGE_PATH)),
  ])
  return {
    config: configSnap.exists() ? configSnap.data() : null,
    usage: usageSnap.exists() ? usageSnap.data() : null,
  }
}

/**
 * Reserve one upload and its bytes. Returns { ok, snapshot, ownerOverride,
 * message }. A storage upload that fails should call refundUpload().
 */
export async function reserveUpload(user, bytes = 0) {
  const size = Math.max(0, Math.ceil(Number(bytes) || 0))
  const store = firestore()
  if (!store) {
    return {
      ok: true,
      snapshot: usageSnapshot(null, null, user),
      ownerOverride: false,
      remote: false,
    }
  }
  if (!user?.uid) {
    return { ok: false, snapshot: usageSnapshot(null, null, user), ownerOverride: false, message: 'Sign in to upload.' }
  }
  const owner = ownerAccount(user)
  try {
    const result = await runTransaction(store, async (tx) => {
      const configRef = doc(store, BUDGET_PATH)
      const usageRef = doc(store, USAGE_PATH)
      const [configSnap, usageSnap] = await Promise.all([tx.get(configRef), tx.get(usageRef)])
      const now = Date.now()
      const config = plainConfig(configSnap.exists() ? configSnap.data() : null)
      const usage = rolledUsage(usageSnap.exists() ? usageSnap.data() : null, now)
      const block = blockedReason(config, usage, owner)
      if (block && !block.ownerAllowed) {
        return {
          ok: false,
          ownerOverride: false,
          snapshot: usageSnapshot(config, usage, user, now),
          message: blockMessage(block.code, config, now),
        }
      }
      const next = {
        month: usage.month,
        uploads: usage.uploads + 1,
        day: usage.day,
        dayUploads: usage.dayUploads + 1,
        storedBytes: usage.storedBytes + size,
        updatedAtMs: now,
      }
      tx.set(usageRef, next)
      const snapshot = usageSnapshot(config, next, user, now)
      if (block) snapshot.ownerOverride = true
      return { ok: true, ownerOverride: Boolean(block), snapshot, message: block ? blockMessage(block.code, config, now) : '' }
    })
    return { ...result, remote: true }
  } catch (error) {
    // Fail closed for normal accounts; the owner may still upload, and the
    // weekly audit corrects the counters.
    if (!owner) {
      return {
        ok: false,
        ownerOverride: false,
        remote: true,
        message: 'Could not verify the storage budget. Try again in a moment.',
        error: error.message || 'budget check failed',
      }
    }
    return {
      ok: true,
      ownerOverride: true,
      remote: true,
      message: 'Could not verify the storage budget; owner upload allowed.',
      snapshot: usageSnapshot(null, null, user),
    }
  }
}

export async function refundUpload(user, bytes = 0) {
  const store = firestore()
  if (!store || !user?.uid) return
  const size = Math.max(0, Math.ceil(Number(bytes) || 0))
  try {
    await runTransaction(store, async (tx) => {
      const usageRef = doc(store, USAGE_PATH)
      const snap = await tx.get(usageRef)
      if (!snap.exists()) return
      const now = Date.now()
      const usage = rolledUsage(snap.data(), now)
      tx.set(usageRef, {
        month: usage.month,
        uploads: Math.max(0, usage.uploads - 1),
        day: usage.day,
        dayUploads: Math.max(0, usage.dayUploads - 1),
        storedBytes: Math.max(0, usage.storedBytes - size),
        updatedAtMs: now,
      })
    })
  } catch { /* best effort; the weekly audit corrects drift */ }
}

export async function releaseStoredBytes(user, bytes = 0) {
  const store = firestore()
  if (!store || !user?.uid) return
  const size = Math.max(0, Math.ceil(Number(bytes) || 0))
  if (!size) return
  try {
    await runTransaction(store, async (tx) => {
      const usageRef = doc(store, USAGE_PATH)
      const snap = await tx.get(usageRef)
      if (!snap.exists()) return
      const now = Date.now()
      const usage = rolledUsage(snap.data(), now)
      tx.set(usageRef, {
        ...usage,
        storedBytes: Math.max(0, usage.storedBytes - size),
        updatedAtMs: now,
      })
    })
  } catch { /* best effort; the weekly audit corrects drift */ }
}

export async function setManualPause(user, paused) {
  if (!ownerAccount(user)) return { ok: false, error: 'Only the owner can pause uploads.' }
  const store = firestore()
  if (!store) return { ok: false, error: 'Storage settings need the account database.' }
  try {
    await setDoc(doc(store, BUDGET_PATH), {
      manualPause: Boolean(paused),
      updatedAtMs: Date.now(),
    }, { merge: true })
    return { ok: true }
  } catch (error) {
    return { ok: false, error: error.message || 'Could not save the pause setting.' }
  }
}

export async function checkBudget(user) {
  const store = firestore()
  if (!store) return usageSnapshot(null, null, user)
  try {
    const data = await readBudgetNow()
    return usageSnapshot(data?.config, data?.usage, user)
  } catch {
    return usageSnapshot(null, null, user)
  }
}

export function describeStoredLimit() {
  return `${formatBytes(STORED_BYTES_LIMIT)} stored, ${MONTH_LIMIT.toLocaleString()} uploads per month, ${DAY_LIMIT} per day`
}
