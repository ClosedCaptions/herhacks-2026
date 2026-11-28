import type { HandPoint } from './geometry'
import type { Handedness, TrackedHand } from './types'
import type { TendonPosition } from '../shared/types'

export interface ReferencePosePoint {
  x: number
  y: number
  z: number
}

const FINGER_BASES = [0.43, 0.14, -0.14, -0.42]
const FINGER_CHAINS = [[5, 6, 7, 8], [9, 10, 11, 12], [13, 14, 15, 16], [17, 18, 19, 20]]
const SEGMENT_LENGTHS = [0.31, 0.27, 0.22]

const FLEXION: Record<TendonPosition, [number, number, number]> = {
  STRAIGHT: [0, 0, 0],
  HOOK: [0, 78, 48],
  FULL_FIST: [58, 76, 48],
  TABLETOP: [72, 0, 0],
  STRAIGHT_FIST: [44, 72, 46],
}

function point(x: number, y: number, z = 0): ReferencePosePoint {
  return { x, y, z }
}

function makeCanonicalPose(position: TendonPosition): ReferencePosePoint[] {
  const points = Array.from({ length: 21 }, () => point(0, 0, 0))
  points[0] = point(0, 0, 0.02)

  FINGER_CHAINS.forEach((chain, fingerIndex) => {
    let current = point(FINGER_BASES[fingerIndex], -0.08, 0)
    points[chain[0]] = current
    let heading = 0
    FLEXION[position].forEach((flexion, segmentIndex) => {
      heading += flexion
      const radians = (heading * Math.PI) / 180
      current = point(
        current.x + Math.sin(radians) * SEGMENT_LENGTHS[segmentIndex],
        current.y - Math.cos(radians) * SEGMENT_LENGTHS[segmentIndex],
        0.015 * segmentIndex,
      )
      points[chain[segmentIndex + 1]] = current
    })
  })

  const thumbStraight = [point(0.18, 0.03, 0.04), point(0.40, -0.02, 0.06), point(0.53, -0.22, 0.07), point(0.57, -0.43, 0.06)]
  const thumbAcrossPalm = [point(0.18, 0.03, 0.04), point(0.38, -0.08, 0.06), point(0.18, -0.34, 0.10), point(-0.02, -0.39, 0.12)]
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
