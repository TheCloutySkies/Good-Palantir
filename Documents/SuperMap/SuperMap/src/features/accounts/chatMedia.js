/**
 * Disappearing photos for direct messages.
 *
 * A photo is uploaded under `chat_media/{conversationId}/{messageId}` with the
 * conversation members and sender stamped into the object's metadata, because
 * Storage rules have to check membership without reading Firestore and there is
 * no `split` in their language. The object is deleted when the message expires
 * (best effort) and by the `firebase-sweeper` workflow, which is the guarantee.
 *
 * Every upload passes the storage budget first, and photos are resized and
 * compressed before they leave the device.
 */
import { ref, uploadBytes, deleteObject, getDownloadURL } from 'firebase/storage'
import { getAccountsFirebase } from './firebaseClient'
import { prepareChatImage } from '../../lib/imageProcessing'
import { refundUpload, releaseStoredBytes, reserveUpload } from '../../lib/storageBudget'
import { appCheckSettled } from '../../lib/appCheck'

export const MAX_IMAGE_BYTES = 1200 * 1024
export const MAX_VOICE_BYTES = 512 * 1024
export const MAX_FILE_BYTES = 2 * 1024 * 1024
export const MAX_MEDIA_BYTES = MAX_FILE_BYTES
export const MAX_VOICE_MS = 30 * 1000

export function chatMediaPath(conversationId, messageId) {
  return `chat_media/${conversationId}/${messageId}`
}

function mediaError(kind, size) {
  if (kind === 'image' && size > MAX_IMAGE_BYTES) {
    return `Keep chat photos under ${Math.round(MAX_IMAGE_BYTES / 1024)} KB.`
  }
  if (kind === 'voice' && size > MAX_VOICE_BYTES) {
    return `Keep voice notes under ${Math.round(MAX_VOICE_BYTES / 1024)} KB and ${MAX_VOICE_MS / 1000} seconds.`
  }
  if (kind === 'file' && size > MAX_FILE_BYTES) {
    return `Keep attachments under ${Math.round(MAX_FILE_BYTES / 1024)} KB.`
  }
  return ''
}

export async function uploadChatMedia({
  conversationId,
  messageId,
  file,
  memberUids,
  kind = 'image',
  name = '',
  durationMs = 0,
  uploaderUid = '',
  user = null,
}) {
  if (!conversationId || !messageId || !file) return { ok: false, error: 'Pick something to send first.' }
  const firebase = getAccountsFirebase()
  if (!firebase?.storage) return { ok: false, error: 'Photos and files need the live account database.' }
  let prepared = file
  if (kind === 'image') {
    if (!/^image\//i.test(String(file.type || ''))) return { ok: false, error: 'Photos only.' }
    try {
      prepared = await prepareChatImage(file)
    } catch (error) {
      return { ok: false, error: error.message || 'That photo could not be prepared.' }
    }
  } else {
    const type = String(file.type || '')
    if (kind === 'voice' && !/^audio\//i.test(type)) return { ok: false, error: 'Voice notes only.' }
    if (kind === 'file' && type && !/^(image|audio|video|text|application)\//i.test(type)) {
      return { ok: false, error: 'That file type is not supported.' }
    }
  }
  if (kind === 'voice' && Number(durationMs) > MAX_VOICE_MS + 500) {
    return { ok: false, error: `Keep voice notes to ${MAX_VOICE_MS / 1000} seconds or less.` }
  }
  const type = String(prepared.type || (kind === 'image' ? 'image/jpeg' : 'application/octet-stream'))
  const sizeError = mediaError(kind, prepared.size)
  if (sizeError) return { ok: false, error: sizeError }
  await appCheckSettled()
  const ownerUser = user || (uploaderUid ? { uid: uploaderUid, email: firebase.auth?.currentUser?.email || '' } : firebase.auth?.currentUser || null)
  const reserved = await reserveUpload(ownerUser, prepared.size)
  if (!reserved.ok) return { ok: false, error: reserved.message || 'Uploads are paused.', budget: reserved.snapshot }
  const uniqueMembers = [...new Set((memberUids || []).filter(Boolean))].sort()
  const memberA = uniqueMembers[0] || ''
  const memberB = uniqueMembers[1] || memberA
  const uploader = String(uploaderUid || memberA || '')
  const path = chatMediaPath(conversationId, messageId)
  const objectRef = ref(firebase.storage, path)
  try {
    await uploadBytes(objectRef, prepared, {
      contentType: type || 'application/octet-stream',
      cacheControl: 'public, max-age=31536000, immutable',
      customMetadata: {
        memberA: memberA || '',
        memberB: memberB || '',
        conversationId,
        messageId,
        kind,
        uploaderUid: uploader,
      },
    })
  } catch (error) {
    await refundUpload(ownerUser, prepared.size)
    return { ok: false, error: error.message || 'Could not upload that' }
  }
  const url = await getDownloadURL(objectRef).catch(() => null)
  const finalName = name || (kind === 'image' ? (prepared.name || 'Photo.jpg') : '')
  return {
    ok: true,
    media: {
      path,
      mime: type || 'application/octet-stream',
      size: prepared.size,
      kind: ['image', 'file', 'voice'].includes(kind) ? kind : 'image',
      ...(finalName ? { name: String(finalName).slice(0, 120) } : {}),
      ...(Number(durationMs) > 0 ? { durationMs: Number(durationMs) } : {}),
      ...(url ? { url } : {}),
    },
    budget: reserved.snapshot,
    ownerOverride: reserved.ownerOverride,
  }
}

export async function deleteChatMedia(path, bytes = 0) {
  const firebase = getAccountsFirebase()
  if (!firebase?.storage || !path) return false
  try {
    await deleteObject(ref(firebase.storage, path))
  } catch {
    return false
  }
  const size = Math.max(0, Number(bytes) || 0)
  const authUser = firebase.auth?.currentUser
  if (size > 0 && authUser?.uid) {
    await releaseStoredBytes({ uid: authUser.uid, email: authUser.email || '' }, size)
  }
  return true
}
