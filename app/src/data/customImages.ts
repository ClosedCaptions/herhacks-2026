/**
 * Pictures the user chose for exercises (cropped square JPEG data URLs, stored on this device only).
 * Anywhere an exercise image is shown, use:  getCustomImage(id) ?? exercise.images[0]
 */

const KEY = 'handrehab:v1:custom-images'

function readAll(): Record<string, string> {
  try {
    const data = JSON.parse(localStorage.getItem(KEY) ?? '{}')
    return data && typeof data === 'object' && !Array.isArray(data) ? data : {}
  } catch {
    return {}
  }
}

export function getCustomImage(id: string): string | null {
  const v = readAll()[id]
  return typeof v === 'string' && v.startsWith('data:image/') ? v : null
}

/** Returns false if the browser refused to store it (storage full or unavailable). */
export function setCustomImage(id: string, dataUrl: string): boolean {
  if (!dataUrl.startsWith('data:image/')) return false
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...readAll(), [id]: dataUrl }))
    return true
  } catch {
    return false
  }
}

export function clearCustomImage(id: string): void {
  const all = readAll()
  delete all[id]
  try {
    localStorage.setItem(KEY, JSON.stringify(all))
  } catch {
    // ignore
  }
}
