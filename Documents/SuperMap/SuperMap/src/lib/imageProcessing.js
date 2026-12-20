/**
 * Client-side photo compression for Storage: keeps uploads small, fast to
 * download and well inside the Storage budget.
 */
export const AVATAR_MAX_EDGE = 512
export const AVATAR_TARGET_BYTES = 120 * 1024
export const PHOTO_MAX_EDGE = 1600
export const PHOTO_TARGET_BYTES = 600 * 1024

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(url)
      resolve(img)
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('That image could not be read.'))
    }
    img.src = url
  })
}

async function decode(file) {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
      return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close?.() }
    } catch { /* fall back to an image element */ }
  }
  const img = await loadImage(file)
  return { source: img, width: img.naturalWidth || img.width, height: img.naturalHeight || img.height, close: () => {} }
}

function canvasBlob(canvas, quality) {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), 'image/jpeg', quality)
  })
}

/**
 * Resize and compress to a JPEG under targetBytes. Falls back through lower
 * quality and then smaller dimensions so the result stays inside the limit.
 */
export async function prepareImageFile(file, options = {}) {
  if (!file || !/^image\//i.test(String(file.type || ''))) {
    throw new Error('Pick an image file.')
  }
  const maxEdge = Math.max(64, Number(options.maxEdge) || PHOTO_MAX_EDGE)
  const targetBytes = Math.max(16 * 1024, Number(options.targetBytes) || PHOTO_TARGET_BYTES)
  const maxBytes = Math.max(targetBytes, Number(options.maxBytes) || targetBytes)
  const square = options.square === true
  const decoded = await decode(file)
  try {
    if (!decoded.width || !decoded.height) throw new Error('That image has no size.')
    const canvas = document.createElement('canvas')
    const context = canvas.getContext('2d')
    if (!context) throw new Error('This browser cannot process photos.')
    let scale = Math.min(1, maxEdge / Math.max(decoded.width, decoded.height))
    if (square) scale = Math.min(scale, 1)
    let width = Math.max(1, Math.round((square ? Math.min(decoded.width, decoded.height) : decoded.width) * scale))
    let height = Math.max(1, Math.round((square ? Math.min(decoded.width, decoded.height) : decoded.height) * scale))
    let sx = square ? Math.max(0, (decoded.width - Math.min(decoded.width, decoded.height)) / 2) : 0
    let sy = square ? Math.max(0, (decoded.height - Math.min(decoded.width, decoded.height)) / 2) : 0
    let quality = Math.min(0.9, Math.max(0.4, Number(options.quality) || 0.78))
    let blob = null
    for (let attempt = 0; attempt < 10; attempt += 1) {
      canvas.width = width
      canvas.height = height
      context.fillStyle = '#fff'
      context.fillRect(0, 0, width, height)
      const sw = square ? Math.min(decoded.width, decoded.height) : decoded.width
      const sh = square ? Math.min(decoded.width, decoded.height) : decoded.height
      context.drawImage(decoded.source, sx, sy, sw, sh, 0, 0, width, height)
      blob = await canvasBlob(canvas, quality)
      if (blob && blob.size <= targetBytes) break
      if (quality > 0.4) {
        quality = Math.max(0.4, quality - 0.1)
      } else {
        width = Math.max(64, Math.round(width * 0.84))
        height = Math.max(64, Math.round(height * 0.84))
        quality = 0.68
      }
      if (blob && blob.size <= maxBytes && attempt >= 7) break
    }
    if (!blob) throw new Error('That image could not be processed.')
    if (blob.size > maxBytes) {
      throw new Error(`That photo is still over ${Math.round(maxBytes / 1024)} KB after compression.`)
    }
    const baseName = String(file.name || 'Photo').replace(/\.[a-z0-9]+$/i, '').slice(0, 80) || 'Photo'
    const name = `${baseName}.jpg`
    return new File([blob], name, { type: 'image/jpeg', lastModified: Date.now() })
  } finally {
    decoded.close()
  }
}

export function prepareAvatarImage(file) {
  return prepareImageFile(file, {
    maxEdge: AVATAR_MAX_EDGE,
    targetBytes: AVATAR_TARGET_BYTES,
    maxBytes: 250 * 1024,
    square: true,
    quality: 0.82,
  })
}

export function prepareChatImage(file) {
  return prepareImageFile(file, {
    maxEdge: PHOTO_MAX_EDGE,
    targetBytes: PHOTO_TARGET_BYTES,
    maxBytes: 1200 * 1024,
    quality: 0.78,
  })
}

export function prepareAlbumImage(file) {
  return prepareChatImage(file)
}
