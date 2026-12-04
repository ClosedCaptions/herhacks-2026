import { HAND_LANDMARK, angleDegrees, distance3D } from './geometry'
import type { HandPoint } from './geometry'
import type { AngleAnalysis, FingerAngleSet, FingerAngles, FingerJoint, FingerName } from './exerciseTypes'

const FINGERS: { name: FingerName; mcp: number; pip: number; dip: number; tip: number }[] = [
  { name: 'index', mcp: HAND_LANDMARK.INDEX_MCP, pip: HAND_LANDMARK.INDEX_PIP, dip: HAND_LANDMARK.INDEX_DIP, tip: HAND_LANDMARK.INDEX_TIP },
  { name: 'middle', mcp: HAND_LANDMARK.MIDDLE_MCP, pip: HAND_LANDMARK.MIDDLE_PIP, dip: HAND_LANDMARK.MIDDLE_DIP, tip: HAND_LANDMARK.MIDDLE_TIP },
  { name: 'ring', mcp: HAND_LANDMARK.RING_MCP, pip: HAND_LANDMARK.RING_PIP, dip: HAND_LANDMARK.RING_DIP, tip: HAND_LANDMARK.RING_TIP },
  { name: 'little', mcp: HAND_LANDMARK.PINKY_MCP, pip: HAND_LANDMARK.PINKY_PIP, dip: HAND_LANDMARK.PINKY_DIP, tip: HAND_LANDMARK.PINKY_TIP },
]

function validPoint(point: HandPoint | undefined): point is HandPoint {
  return Boolean(point && Number.isFinite(point.x) && Number.isFinite(point.y) && Number.isFinite(point.z ?? 0))
}

function flexionAt(landmarks: HandPoint[], a: number, b: number, c: number): number | null {
  const first = landmarks[a]
  const vertex = landmarks[b]
  const second = landmarks[c]
  if (!validPoint(first) || !validPoint(vertex) || !validPoint(second)) return null
  const included = angleDegrees(first, vertex, second)
  const firstLength = distance3D(first, vertex)
  const secondLength = distance3D(second, vertex)
  if (!firstLength || !secondLength || !Number.isFinite(included)) return null
  // Convention: 0° flexion is a straight joint; larger values mean more bending.
  return Math.max(0, Math.min(180, 180 - included))
}

export function calculateFingerAngles(landmarks: HandPoint[]): AngleAnalysis {
  const fingers = {} as FingerAngleSet
  const invalidJoints: string[] = []
  for (const finger of FINGERS) {
    const values: FingerAngles = {
      mcp: flexionAt(landmarks, HAND_LANDMARK.WRIST, finger.mcp, finger.pip),
      pip: flexionAt(landmarks, finger.mcp, finger.pip, finger.dip),
      dip: flexionAt(landmarks, finger.pip, finger.dip, finger.tip),
    }
    ;(['mcp', 'pip', 'dip'] as FingerJoint[]).forEach((joint) => {
      if (values[joint] == null) invalidJoints.push(`${finger.name}.${joint}`)
    })
    fingers[finger.name] = values
  }
  const palmScale = validPoint(landmarks[HAND_LANDMARK.WRIST]) && validPoint(landmarks[HAND_LANDMARK.MIDDLE_MCP])
    ? distance3D(landmarks[HAND_LANDMARK.WRIST], landmarks[HAND_LANDMARK.MIDDLE_MCP])
    : 0
  return { valid: invalidJoints.length === 0 && palmScale > 0, fingers, invalidJoints, palmScale }
}

export const FINGER_ORDER: FingerName[] = ['index', 'middle', 'ring', 'little']
