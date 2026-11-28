/** The user's chosen routine: exercise ids in the order they will be done. */

const KEY = 'handrehab:v1:routine'

export function getRoutine(): string[] {
  try {
    const data = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(data) ? data.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

export function setRoutine(ids: string[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(ids))
  } catch {
    // ignore: the routine just will not persist
  }
}

/** Where "Start routine" goes. The route is built by the exercise screens, not here. */
export function planUrl(ids: string[]): string {
  return `/plan?ids=${ids.map(encodeURIComponent).join(',')}`
}
