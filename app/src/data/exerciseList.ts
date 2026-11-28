/**
 * Stand-in exercise list, same shape as EXERCISES in src/exercises/catalog.ts.
 * When that file exists, change the one import in RoutineBuilder.tsx to use it and delete this file.
 */

export type TrackedBy = 'camera' | 'timer' | 'sensor'

export interface ExerciseInfo {
  id: string
  name: string
  description: string
  trackedBy: TrackedBy
  /** Default pictures. Empty here; the app shows a placeholder until the user picks one. */
  images: string[]
}

export const EXERCISE_LIST: ExerciseInfo[] = [
  { id: 'tendon_glide', name: 'Tendon gliding sequence', description: 'All five hand positions in order, holding each for 5 seconds.', trackedBy: 'camera', images: [] },
  { id: 'hook_fist', name: 'Hook fist', description: 'Keep your big knuckles straight and bend only the top two joints.', trackedBy: 'camera', images: [] },
  { id: 'full_fist', name: 'Full fist', description: 'Curl your fingertips all the way into your palm.', trackedBy: 'camera', images: [] },
  { id: 'tabletop', name: 'Tabletop', description: 'Keep your fingers straight and bend only at the big knuckles.', trackedBy: 'camera', images: [] },
  { id: 'straight_fist', name: 'Straight fist', description: 'Keep your fingertips straight while the other knuckles bend.', trackedBy: 'camera', images: [] },
  { id: 'thumb_bend', name: 'Thumb bend', description: 'Move your thumb out to the side, then across your palm toward your little finger.', trackedBy: 'camera', images: [] },
  { id: 'thumb_stretch', name: 'Thumb stretch', description: 'Gently stretch your thumb with your other hand and hold.', trackedBy: 'timer', images: [] },
  { id: 'fingertip_press', name: 'Fingertip press', description: 'Press your fingertips together and hold.', trackedBy: 'timer', images: [] },
  { id: 'grip_squeeze', name: 'Grip squeeze', description: 'Squeeze the sensor as hard as is comfortable, then relax.', trackedBy: 'sensor', images: [] },
]

export function trackedByLabel(t: string): string {
  const k = t.toLowerCase()
  if (k.includes('cam') || k.includes('web')) return 'Tracked by camera'
  if (k.includes('sens') || k.includes('squeeze') || k.includes('hardware')) return 'Tracked by squeeze sensor'
  return 'Timer only'
}
