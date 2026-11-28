import type { HandPoint } from './geometry'
import type { Handedness, TrackedHand } from './types'
import { calculateFingerAngles } from './angleAnalysis'
import type { FingerAngleSet } from './exerciseTypes'
import type { TendonPosition } from '../shared/types'

export interface ReferencePosePoint {
  x: number
  y: number
  z: number
}

// Canonical right-hand palm coordinates. The MCPs are compact and each
// straight finger begins along its wrist-to-MCP vector. That keeps the
// straight pose anatomical instead of reading as four elongated posts.
const FINGER_BASES = [0.16, 0.05, -0.05, -0.14]
const FINGER_BASE_Y = -0.25
const FINGER_CHAINS = [[5, 6, 7, 8], [9, 10, 11, 12], [13, 14, 15, 16], [17, 18, 19, 20]]
const SEGMENT_LENGTHS = [
  [0.30, 0.24, 0.18],
  [0.32, 0.25, 0.19],
  [0.30, 0.23, 0.17],
  [0.26, 0.20, 0.15],
] as const

const FLEXION: Record<TendonPosition, [number, number, number]> = {
  STRAIGHT: [0, 0, 0],
  HOOK: [0, 78, 48],
  FULL_FIST: [58, 76, 48],
  TABLETOP: [72, 0, 0],
  // The knuckle and middle joints flex; the end joints stay comparatively open.
  STRAIGHT_FIST: [48, 72, 34],
}

function point(x: number, y: number, z = 0): ReferencePosePoint {
  return { x, y, z }
}

function shortestAngleDelta(from: number, to: number): number {
  return ((to - from + 540) % 360) - 180
}

function retargetMcpFlexion(mcp: number | null, pip: number | null, dip: number | null): number {
  if (mcp == null) return 0
  // The wrist-to-MCP angle includes the natural fan-out of an open hand. A
  // straight hand therefore must not be sent to the rig as MCP curl. Keep
  // that splay in the palm orientation and reserve MCP flexion for a real
  // knuckle bend. The tabletop pose is the intentional exception.
  const straightLike = (pip ?? 0) < 35 && (dip ?? 0) < 35
  if (straightLike && mcp < 70) return 0
  // Hook fingers keep their knuckles extended while PIP/DIP curl.
  if ((pip ?? 0) >= 45 && (dip ?? 0) >= 25 && mcp < 70) return 0
  return Math.max(0, Math.min(120, mcp - 18))
}

function makeCanonicalPose(position: TendonPosition): ReferencePosePoint[] {
  const points = Array.from({ length: 21 }, () => point(0, 0, 0))
  points[0] = point(0, 0, 0.02)

  FINGER_CHAINS.forEach((chain, fingerIndex) => {
    // Fixed palm anchors plus fixed segment lengths make every pose a forward-
    // kinematic variation of the same hand rather than unrelated coordinates.
    const baseX = FINGER_BASES[fingerIndex]
    let current = point(baseX, FINGER_BASE_Y, 0)
    points[chain[0]] = current
    // Heading is measured clockwise from the upward direction. Aligning the
    // straight pose with the wrist-to-MCP vector keeps MCP flexion near zero.
    const straightHeading = (Math.atan2(baseX, -FINGER_BASE_Y) * 180) / Math.PI
    const palmHeading = (Math.atan2(-baseX, -1) * 180) / Math.PI + 360
    const compactCurlHeading = straightHeading + shortestAngleDelta(straightHeading, palmHeading) * 0.7
    const headings = position === 'FULL_FIST'
      ? [compactCurlHeading, compactCurlHeading, compactCurlHeading]
      : position === 'STRAIGHT_FIST'
        ? [straightHeading + 80, straightHeading + 80, straightHeading + 80]
        : position === 'HOOK'
          ? [straightHeading, straightHeading + 82, straightHeading + 130]
          : [straightHeading, straightHeading, straightHeading]
    const depthHeadings = position === 'FULL_FIST'
      ? [0, 78, 126]
      : position === 'STRAIGHT_FIST'
        ? [0, 65, 99]
        : position === 'TABLETOP'
          ? [62, 62, 62]
          : [0, 0, 0]
    FLEXION[position].forEach((_flexion, segmentIndex) => {
      const radians = (headings[segmentIndex] * Math.PI) / 180
      const depthRadians = (depthHeadings[segmentIndex] * Math.PI) / 180
      const length = SEGMENT_LENGTHS[fingerIndex][segmentIndex]
      current = point(
        current.x + Math.sin(radians) * Math.cos(depthRadians) * length,
        current.y - Math.cos(radians) * Math.cos(depthRadians) * length,
        current.z + Math.sin(depthRadians) * length,
      )
      points[chain[segmentIndex + 1]] = current
    })
  })

  const thumbStraight = [point(0.14, 0.01, 0.04), point(0.30, -0.05, 0.04), point(0.40, -0.20, 0.04), point(0.43, -0.36, 0.04)]
  const thumbAcrossPalm = [point(0.14, 0.01, 0.04), point(0.29, -0.08, 0.04), point(0.13, -0.28, 0.04), point(-0.03, -0.34, 0.04)]
  ;[1, 2, 3, 4].forEach((index, offset) => { points[index] = (position === 'FULL_FIST' || position === 'STRAIGHT_FIST' ? thumbAcrossPalm : thumbStraight)[offset] })
  return points
}

function makeAngleDrivenPose(angles: FingerAngleSet): ReferencePosePoint[] {
  const points = Array.from({ length: 21 }, () => point(0, 0, 0))
  points[0] = point(0, 0, 0.02)
  const fingers: (keyof FingerAngleSet)[] = ['index', 'middle', 'ring', 'little']

  FINGER_CHAINS.forEach((chain, fingerIndex) => {
    const baseX = FINGER_BASES[fingerIndex]
    let current = point(baseX, FINGER_BASE_Y, 0)
    points[chain[0]] = current
    const straightHeading = (Math.atan2(baseX, -FINGER_BASE_Y) * 180) / Math.PI
    const palmHeading = (Math.atan2(-baseX, -1) * 180) / Math.PI + 360
    const finger = angles[fingers[fingerIndex]]
    const rawMcp = Math.max(0, Math.min(120, finger.mcp ?? 0))
    const pip = Math.max(0, Math.min(120, finger.pip ?? 0))
    const dip = Math.max(0, Math.min(80, finger.dip ?? 0))
    const mcp = retargetMcpFlexion(rawMcp, pip, dip)
    const isTabletop = rawMcp >= 38 && pip < 35 && dip < 38
    const compactHeading = straightHeading + shortestAngleDelta(straightHeading, palmHeading) * 0.7 * (mcp / 120)
    const headings = isTabletop ? [straightHeading, straightHeading, straightHeading] : [compactHeading, compactHeading, compactHeading]
    const depthHeadings = isTabletop ? [mcp, mcp, mcp] : [0, pip, Math.min(160, pip + dip)]

    ;[0, 1, 2].forEach((segmentIndex) => {
      const radians = (headings[segmentIndex] * Math.PI) / 180
      const depthRadians = (depthHeadings[segmentIndex] * Math.PI) / 180
      const length = SEGMENT_LENGTHS[fingerIndex][segmentIndex]
      current = point(
        current.x + Math.sin(radians) * Math.cos(depthRadians) * length,
        current.y - Math.cos(radians) * Math.cos(depthRadians) * length,
        current.z + Math.sin(depthRadians) * length,
      )
      points[chain[segmentIndex + 1]] = current
    })
  })

  const thumb = angles.index.mcp != null && angles.index.mcp > 70
    ? [point(0.14, 0.01, 0.04), point(0.28, -0.08, 0.04), point(0.12, -0.25, 0.04), point(-0.02, -0.31, 0.04)]
    : [point(0.14, 0.01, 0.04), point(0.30, -0.05, 0.04), point(0.40, -0.20, 0.04), point(0.43, -0.36, 0.04)]
  ;[1, 2, 3, 4].forEach((index, offset) => { points[index] = thumb[offset] })
  return points
}

export function getReferencePose(position: TendonPosition, handedness: Handedness = 'Right'): ReferencePosePoint[] {
  return makeCanonicalPose(position).map((landmark) => ({
    ...landmark,
    x: handedness === 'Left' ? -landmark.x : landmark.x,
  }))
}

export function createReferenceHand(position: TendonPosition, handedness: Handedness = 'Right'): TrackedHand {
  const pose = getReferencePose(position, handedness)
  const landmarks = pose as unknown as HandPoint[]
  return {
    landmarks: landmarks as TrackedHand['landmarks'],
    worldLandmarks: landmarks as TrackedHand['worldLandmarks'],
    handedness,
    confidence: 1,
  }
}

export function createAngleDrivenHand(hand: TrackedHand): TrackedHand {
  const source = hand.worldLandmarks.length === 21 ? hand.worldLandmarks : hand.landmarks
  const angles = calculateFingerAngles(source).fingers
  const pose = makeAngleDrivenPose(angles).map((landmark) => ({
    ...landmark,
    x: hand.handedness === 'Left' ? -landmark.x : landmark.x,
  }))
  return {
    ...hand,
    landmarks: pose as unknown as TrackedHand['landmarks'],
    worldLandmarks: pose as unknown as TrackedHand['worldLandmarks'],
  }
}

export const REFERENCE_POSITIONS = Object.keys(FLEXION) as TendonPosition[]
