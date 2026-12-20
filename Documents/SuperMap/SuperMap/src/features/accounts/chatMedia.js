/**
 * Disappearing photos for direct messages.
 *
 * A photo is uploaded under `chat_media/{conversationId}/{messageId}` with both
 * members stamped into the object's metadata, because Storage rules have to check
 * membership without reading Firestore and there is no `split` in their language.
 * The object is deleted when the message expires (best effort) and by the
 * `firebase-sweeper` workflow, which is the guarantee.
 */
import { ref, uploadBytes, deleteObject, getDownloadURL } from 'firebase/storage'
import { getAccountsFirebase } from './firebaseClient'

export const MAX_MEDIA_BYTES = 10 * 1024 * 1024

export function chatMediaPath(conversationId, messageId) {
  return `chat_media/${conversationId}/${messageId}`
}

export async function uploadChatMedia({ conversationId, messageId, file, memberUids, kind = 'image', name = '', durationMs = 0, uploaderUid = '' }) {
  if (!conversationId || !messageId || !file) return { ok: false, error: 'Pick something to send first.' }
  const type = String(file.type || '')
  if (kind === 'image' && !/^image\//i.test(type)) return { ok: false, error: 'Photos only.' }
  if (kind === 'voice' && !/^(audio|video)\//i.test(type)) return { ok: false, error: 'Voice notes only.' }
  if (kind === 'file' && type && !/^(image|audio|video|text|application)\//i.test(type)) {
    return { ok: false, error: 'That file type is not supported.' }
  }
  if (file.size > MAX_MEDIA_BYTES) {
    return { ok: false, error: `Keep attachments under ${Math.round(MAX_MEDIA_BYTES / 1048576)} MB.` }
  }
  const firebase = getAccountsFirebase()
  if (!firebase?.storage) return { ok: false, error: 'Photos and files need the live account database.' }
  const uniqueMembers = [...new Set((memberUids || []).filter(Boolean))].sort()
  const memberA = uniqueMembers[0] || ''
  const memberB = uniqueMembers[1] || memberA
  const uploader = String(uploaderUid || memberA || '')
  const path = chatMediaPath(conversationId, messageId)
  const objectRef = ref(firebase.storage, path)
  try {
    await uploadBytes(objectRef, file, {
      contentType: type || 'application/octet-stream',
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
    return { ok: false, error: error.message || 'Could not upload that' }
  }
  const url = await getDownloadURL(objectRef).catch(() => null)
  return {
    ok: true,
    media: {
      path,
      mime: type || 'application/octet-stream',
      size: file.size,
      kind: ['image', 'file', 'voice'].includes(kind) ? kind : 'image',
      ...(name ? { name: String(name).slice(0, 120) } : {}),
      ...(Number(durationMs) > 0 ? { durationMs: Number(durationMs) } : {}),
      ...(url ? { url } : {}),
    },
  }
}

export async function deleteChatMedia(path) {
  const firebase = getAccountsFirebase()
  if (!firebase?.storage || !path) return false
  await deleteObject(ref(firebase.storage, path)).catch(() => {})
  return true
}
