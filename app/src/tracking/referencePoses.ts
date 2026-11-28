import { distance3D } from './geometry'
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

function subtract(a: HandPoint, b: HandPoint): ReferencePosePoint {
  return { x: a.x - b.x, y: a.y - b.y, z: (a.z ?? 0) - (b.z ?? 0) }
}

function dot(a: ReferencePosePoint, b: ReferencePosePoint): number {
  return a.x * b.x + a.y * b.y + a.z * b.z
}

function length(vector: ReferencePosePoint): number {
  return Math.hypot(vector.x, vector.y, vector.z)
}

function normalize(vector: ReferencePosePoint): ReferencePosePoint {
  const magnitude = length(vector)
  return magnitude > 0.0001 ? { x: vector.x / magnitude, y: vector.y / magnitude, z: vector.z / magnitude } : { x: 0, y: 1, z: 0 }
}

function cross(a: ReferencePosePoint, b: ReferencePosePoint): ReferencePosePoint {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  }
}

/**
 * Convert a real captured hand into the same canonical palm coordinate system
 * used by the procedural/reference renderer. The basis comes only from the
 * wrist and MCP landmarks, so finger flexion cannot change the palm scale or
 * orientation. The captured result is intentionally just data: no scoring or
 * classifier code depends on it.
 */
export function normalizeCapturedReferencePose(hand: TrackedHand): ReferencePosePoint[] | null {
  const source = hand.worldLandmarks.length === 21 ? hand.worldLandmarks : hand.landmarks
  if (source.length < 21 || source.some((landmark) => !Number.isFinite(landmark?.x) || !Number.isFinite(landmark?.y) || !Number.isFinite(landmark?.z ?? 0))) return null

  const wrist = source[0]
  const index = source[5]
  const middle = source[9]
  const little = source[17]
  const acrossRaw = subtract(index, little)
  const acrossLength = length(acrossRaw)
  if (acrossLength < 0.01) return null
  const across = normalize(acrossRaw)
  const forwardRaw = subtract(middle, wrist)
  const forwardProjected = {
    x: forwardRaw.x - across.x * dot(forwardRaw, across),
    y: forwardRaw.y - across.y * dot(forwardRaw, across),
    z: forwardRaw.z - across.z * dot(forwardRaw, across),
  }
  if (length(forwardProjected) < 0.01) return null
  const forward = normalize(forwardProjected)
  const normalRaw = cross(across, forward)
  if (length(normalRaw) < 0.01) return null
  const normal = normalize(normalRaw)
  const palmScale = distance3D(wrist, middle)
  if (!Number.isFinite(palmScale) || palmScale < 0.01) return null

  const scale = 0.39 / palmScale
  return source.slice(0, 21).map((landmark) => {
    const relative = subtract(landmark, wrist)
    return {
      x: dot(relative, across) * scale,
      y: dot(relative, forward) * scale,
      z: dot(relative, normal) * scale,
    }
  })
}

// Canonical right-hand palm coordinates. The MCPs are compact and each
// straight finger begins along its wrist-to-MCP vector. That keeps the
// straight pose anatomical instead of reading as four elongated posts.
const FINGER_BASES = [0.16, 0.05, -0.05, -0.14]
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

function makeForwardKinematicPose(flexion: [number, number, number], tabletop = false, compactThumb = false): ReferencePosePoint[] {
  const points = Array.from({ length: 21 }, () => point(0, 0, 0))
  // The palm anchors never change between poses. Only phalange directions
  // change, so the renderer's rounded palm stays rigid while fingers remain
  // attached to the same MCP locations.
  points[0] = point(0, 0, 0.02)

  FINGER_CHAINS.forEach((chain, fingerIndex) => {
    const baseX = FINGER_BASES[fingerIndex]
    const baseY = [-0.36, -0.39, -0.37, -0.32][fingerIndex]
    let current = point(baseX, baseY, 0)
    points[chain[0]] = current
    const straightHeading = Math.atan2(baseY, baseX)
    // Index curls toward the thumb on the left side of the image; ring and
    // little curl in the opposite direction. This keeps a fist compact
    // without making every finger converge on the same point.
    const bendSign = baseX > 0.08 ? -1 : 1
    let heading = straightHeading
    flexion.forEach((jointFlexion, segmentIndex) => {
      if (!tabletop) heading += (jointFlexion * Math.PI / 180) * bendSign
      // Tabletop rotates the whole finger chain at the MCP. Keeping the
      // depth direction identical across all three segments leaves PIP/DIP
      // extended instead of accidentally folding them too.
      const depth = tabletop ? flexion[0] * Math.PI / 180 : 0
      const length = SEGMENT_LENGTHS[fingerIndex][segmentIndex]
      current = point(
        current.x + Math.cos(heading) * Math.cos(depth) * length,
        current.y + Math.sin(heading) * Math.cos(depth) * length,
        current.z + Math.sin(depth) * length,
      )
      points[chain[segmentIndex + 1]] = current
    })
  })

  const thumbStraight = [point(0.14, 0.01, 0.04), point(0.30, -0.05, 0.04), point(0.40, -0.20, 0.04), point(0.43, -0.36, 0.04)]
  const thumbAcrossPalm = [point(0.14, 0.01, 0.04), point(0.29, -0.08, 0.04), point(0.13, -0.28, 0.04), point(-0.03, -0.34, 0.04)]
  ;[1, 2, 3, 4].forEach((index, offset) => { points[index] = (compactThumb ? thumbAcrossPalm : thumbStraight)[offset] })
  return points
}

function makeCanonicalPose(position: TendonPosition): ReferencePosePoint[] {
  return makeForwardKinematicPose(FLEXION[position], position === 'TABLETOP')
}

function makeAngleDrivenPose(angles: FingerAngleSet): ReferencePosePoint[] {
  const fingers: (keyof FingerAngleSet)[] = ['index', 'middle', 'ring', 'little']
  const flexion: [number, number, number] = [
    Math.max(0, Math.min(120, angles[fingers[1]].mcp ?? 0)),
    Math.max(0, Math.min(120, angles[fingers[1]].pip ?? 0)),
    Math.max(0, Math.min(80, angles[fingers[1]].dip ?? 0)),
  ]
  const pose = makeForwardKinematicPose(flexion, flexion[0] >= 38 && flexion[1] < 35 && flexion[2] < 38, (angles.index.mcp ?? 0) > 70)
  FINGER_CHAINS.forEach((chain, fingerIndex) => {
    const finger = angles[fingers[fingerIndex]]
    const fingerFlexion: [number, number, number] = [
      retargetMcpFlexion(finger.mcp, finger.pip, finger.dip),
      Math.max(0, Math.min(120, finger.pip ?? 0)),
      Math.max(0, Math.min(80, finger.dip ?? 0)),
    ]
    const fingerPose = makeForwardKinematicPose(fingerFlexion, fingerFlexion[0] >= 38 && fingerFlexion[1] < 35 && fingerFlexion[2] < 38, (finger.mcp ?? 0) > 70)
    chain.forEach((landmark) => { pose[landmark] = fingerPose[landmark] })
  })
  return pose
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

export function createCapturedReferenceHand(pose: ReferencePosePoint[], handedness: Handedness = 'Right'): TrackedHand {
  const mirrored = pose.slice(0, 21).map((landmark) => ({
    ...landmark,
    x: handedness === 'Left' ? -landmark.x : landmark.x,
  }))
  const landmarks = mirrored as unknown as HandPoint[]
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
