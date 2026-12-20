/**
 * Remove the Storage files an account owns when the account is deleted or its
 * profile media is replaced. Deletes are free Storage operations; the byte
 * release keeps the budget honest.
 */
import { collection, deleteDoc, doc, getDoc, getDocs } from 'firebase/firestore'
import { deleteObject, ref } from 'firebase/storage'
import { getAccountsFirebase } from './firebaseClient'
import { releaseStoredBytes } from '../../lib/storageBudget'

async function removeObject(cloud, path) {
  if (!cloud || !path) return 0
  try {
    await deleteObject(ref(cloud, path))
  } catch {
    return 0
  }
  return 1
}

async function removeFileWithSize(cloud, path, size) {
  if (!cloud || !path) return 0
  try {
    await deleteObject(ref(cloud, path))
  } catch {
    return 0
  }
  return Math.max(0, Number(size) || 0)
}

export async function deleteOwnedMedia(ownerUid) {
  if (!ownerUid) return { ok: false }
  const firebase = getAccountsFirebase()
  const db = firebase?.db || null
  const cloud = firebase?.storage || null
  if (!db || !cloud) return { ok: false }
  const user = { uid: ownerUid, email: firebase.auth?.currentUser?.email || '' }
  let released = 0
  try {
    const snap = await getDoc(doc(db, 'users', ownerUid)).catch(() => null)
    const data = snap?.exists?.() ? snap.data() : {}
    if (data.photoPath) {
      const deleted = await removeFileWithSize(cloud, data.photoPath, data.photoBytes || 0)
      released += deleted
    }
  } catch { /* continue */ }
  // Profile-scoped albums, the layout the app uses.
  try {
    const legacyAlbums = await getDocs(collection(db, 'users', ownerUid, 'albums')).catch(() => null)
    for (const album of legacyAlbums?.docs || []) {
      const photos = await getDocs(collection(db, 'users', ownerUid, 'albums', album.id, 'photos')).catch(() => null)
      for (const photo of photos?.docs || []) {
        const row = photo.data() || {}
        released += await removeFileWithSize(cloud, row.path, row.size || 0)
        await deleteDoc(photo.ref).catch(() => {})
      }
      await deleteDoc(album.ref).catch(() => {})
    }
  } catch { /* continue */ }
  try {
    const priv = await getDoc(doc(db, 'users', ownerUid, 'private', 'profile')).catch(() => null)
    const privData = priv?.exists?.() ? priv.data() : {}
    const backupPath = String(privData.vaultBackupPath || `vault_backup/${ownerUid}/backup.json`)
    released += await removeFileWithSize(cloud, backupPath, privData.vaultBackupBytes || 0)
  } catch { /* continue */ }
  if (released > 0) await releaseStoredBytes(user, released).catch(() => {})
  return { ok: true, released }
}

export async function deleteStoredPath(path, bytes = 0, user = null) {
  const firebase = getAccountsFirebase()
  const cloud = firebase?.storage || null
  if (!cloud || !path) return 0
  const owner = user || {
    uid: firebase.auth?.currentUser?.uid || '',
    email: firebase.auth?.currentUser?.email || '',
  }
  const deleted = await removeObject(cloud, path)
  if (!deleted) return 0
  const size = Math.max(0, Number(bytes) || 0)
  if (size > 0 && owner?.uid) await releaseStoredBytes(owner, size).catch(() => {})
  return size
}
