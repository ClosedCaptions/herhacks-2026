import type { HandPoint } from './geometry'
import type { Handedness, TrackedHand } from './types'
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
    let heading = (Math.atan2(baseX, -FINGER_BASE_Y) * 180) / Math.PI
    // Flex toward the palm center so curled poses stay anatomically compact.
    const bendDirection = FINGER_BASES[fingerIndex] >= 0 ? -1 : 1
    FLEXION[position].forEach((flexion, segmentIndex) => {
      // Tabletop flexes at the MCP into depth, then keeps the IP joints
      // extended. This avoids spreading the fingers sideways like a cage
      // while preserving the intended 3D MCP angle.
      const depthHeading = position === 'TABLETOP' ? 62 : 0
      if (position !== 'TABLETOP') heading += flexion * bendDirection
      const radians = (heading * Math.PI) / 180
      const depthRadians = (depthHeading * Math.PI) / 180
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

export const REFERENCE_POSITIONS = Object.keys(FLEXION) as TendonPosition[]
