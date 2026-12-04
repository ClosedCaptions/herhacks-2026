import type { Landmark, NormalizedLandmark } from '@mediapipe/tasks-vision'

export type HandPoint = NormalizedLandmark | Landmark

export const HAND_LANDMARK = {
  WRIST: 0,
  THUMB_CMC: 1,
  THUMB_MCP: 2,
  THUMB_IP: 3,
  THUMB_TIP: 4,
  INDEX_MCP: 5,
  INDEX_PIP: 6,
  INDEX_DIP: 7,
  INDEX_TIP: 8,
  MIDDLE_MCP: 9,
  MIDDLE_PIP: 10,
  MIDDLE_DIP: 11,
  MIDDLE_TIP: 12,
  RING_MCP: 13,
  RING_PIP: 14,
  RING_DIP: 15,
  RING_TIP: 16,
  PINKY_MCP: 17,
  PINKY_PIP: 18,
  PINKY_DIP: 19,
  PINKY_TIP: 20,
} as const

export const HAND_CONNECTIONS: readonly [number, number][] = [
  [0, 1],
  [1, 2],
  [2, 3],
  [3, 4],
  [0, 5],
  [5, 6],
  [6, 7],
  [7, 8],
  [5, 9],
  [9, 10],
  [10, 11],
  [11, 12],
  [9, 13],
  [13, 14],
  [14, 15],
  [15, 16],
  [13, 17],
  [17, 18],
  [18, 19],
  [19, 20],
  [0, 17],
]

export interface Point3D {
  x: number
  y: number
  z: number
}

export function distance3D(a: HandPoint, b: HandPoint): number {
  return Math.hypot(a.x - b.x, a.y - b.y, (a.z ?? 0) - (b.z ?? 0))
}

/** Returns the angle at point b, in degrees, in the range [0, 180]. */
export function angleDegrees(a: HandPoint, b: HandPoint, c: HandPoint): number {
  const ab = { x: a.x - b.x, y: a.y - b.y, z: (a.z ?? 0) - (b.z ?? 0) }
  const cb = { x: c.x - b.x, y: c.y - b.y, z: (c.z ?? 0) - (b.z ?? 0) }
  const denominator = Math.hypot(ab.x, ab.y, ab.z) * Math.hypot(cb.x, cb.y, cb.z)
  if (denominator === 0) return 0
  const cosine = Math.min(1, Math.max(-1, (ab.x * cb.x + ab.y * cb.y + ab.z * cb.z) / denominator))
  return (Math.acos(cosine) * 180) / Math.PI
}

export function jointAngles(landmarks: HandPoint[]): Record<string, number> {
  if (landmarks.length < 21) return {}
  return {
    thumb: angleDegrees(landmarks[HAND_LANDMARK.THUMB_MCP], landmarks[HAND_LANDMARK.THUMB_IP], landmarks[HAND_LANDMARK.THUMB_TIP]),
    index: angleDegrees(landmarks[HAND_LANDMARK.INDEX_PIP], landmarks[HAND_LANDMARK.INDEX_DIP], landmarks[HAND_LANDMARK.INDEX_TIP]),
    middle: angleDegrees(landmarks[HAND_LANDMARK.MIDDLE_PIP], landmarks[HAND_LANDMARK.MIDDLE_DIP], landmarks[HAND_LANDMARK.MIDDLE_TIP]),
    ring: angleDegrees(landmarks[HAND_LANDMARK.RING_PIP], landmarks[HAND_LANDMARK.RING_DIP], landmarks[HAND_LANDMARK.RING_TIP]),
    pinky: angleDegrees(landmarks[HAND_LANDMARK.PINKY_PIP], landmarks[HAND_LANDMARK.PINKY_DIP], landmarks[HAND_LANDMARK.PINKY_TIP]),
  }
}

export function palmScale(landmarks: HandPoint[]): number {
  if (landmarks.length < 21) return 0
  return distance3D(landmarks[HAND_LANDMARK.WRIST], landmarks[HAND_LANDMARK.MIDDLE_MCP])
}
