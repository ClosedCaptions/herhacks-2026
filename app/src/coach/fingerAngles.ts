import type { HandPoint } from '../tracking'
import type { FingerKey } from './thresholds'

/**
 * Finger bend measured only in the direction fingers actually bend.
 *
 * The tracking code measures the full angle between bones. For a straight finger that is spread
 * sideways (as in a V sign), that angle is not zero, so a straight knuckle read as "bent".
 * Here each finger's bones are flattened onto that finger's own bending plane first, so sideways
 * spread is ignored and only real flexion counts. 0 degrees = straight.
 */

type V3 = [number, number, number]
export interface FingerBend {
  mcp: number
  pip: number
  dip: number
}

// Landmark indices: wrist 0; then MCP, PIP, DIP, TIP for each finger.
const FINGER_LANDMARKS: Record<FingerKey, [number, number, number, number]> = {
  index: [5, 6, 7, 8],
  middle: [9, 10, 11, 12],
  ring: [13, 14, 15, 16],
  little: [17, 18, 19, 20],
}

const v = (p: HandPoint): V3 => [p.x, p.y, p.z ?? 0]
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const len = (a: V3) => Math.hypot(a[0], a[1], a[2])
const scale = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k]

function unit(a: V3): V3 | null {
  const l = len(a)
  return l > 1e-6 ? scale(a, 1 / l) : null
}

function angleBetween(a: V3, b: V3): number {
  const la = len(a)
  const lb = len(b)
  if (la < 1e-6 || lb < 1e-6) return 0
  const c = Math.max(-1, Math.min(1, dot(a, b) / (la * lb)))
  return (Math.acos(c) * 180) / Math.PI
}

/** Readings smaller than this are tracking noise on a straight joint. */
const DEAD_ZONE = 8

const clean = (deg: number) => (deg < DEAD_ZONE ? 0 : Math.min(140, deg))

/** Per-finger bend, or null if the palm cannot be measured. */
export function flexionAngles(landmarks: HandPoint[]): Record<FingerKey, FingerBend> | null {
  if (landmarks.length < 21) return null
  const wrist = v(landmarks[0])
  const normal = unit(cross(sub(v(landmarks[5]), wrist), sub(v(landmarks[17]), wrist)))
  if (!normal) return null

  const out = {} as Record<FingerKey, FingerBend>
  for (const finger of Object.keys(FINGER_LANDMARKS) as FingerKey[]) {
    const [m, p, d, t] = FINGER_LANDMARKS[finger].map((i) => v(landmarks[i])) as [V3, V3, V3, V3]
    const palmBone = unit(sub(m, wrist))
    if (!palmBone) return null
    // The finger bends in the plane that holds the palm bone and the palm's normal.
    const side = unit(cross(palmBone, normal))
    if (!side) return null
    const flat = (a: V3): V3 => sub(a, scale(side, dot(a, side)))

    const b1 = flat(sub(p, m))
    const b2 = flat(sub(d, p))
    const b3 = flat(sub(t, d))
    out[finger] = {
      mcp: clean(angleBetween(palmBone, b1)),
      pip: clean(angleBetween(b1, b2)),
      dip: clean(angleBetween(b2, b3)),
    }
  }
  return out
}
