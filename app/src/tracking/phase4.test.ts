import { calculateFingerAngles } from './angleAnalysis'
import { classifyHand } from './recognition'
import { distance3D } from './geometry'
import type { HandPoint } from './geometry'
import { createCapturedReferenceHand, createReferenceHand, getReferencePose, normalizeCapturedReferencePose, REFERENCE_POSITIONS } from './referencePoses'
import type { TendonPosition } from '../shared/types'

const equal = (actual: unknown, expected: unknown, message?: string): void => { if (actual !== expected) throw new Error(message ?? `Expected ${String(expected)}, received ${String(actual)}`) }
const ok = (value: unknown, message: string): void => { if (!value) throw new Error(message) }

const poses = REFERENCE_POSITIONS.map((position) => [position, getReferencePose(position, 'Right')] as const)
equal(poses.length, 5, 'all five target positions need a reference pose')
const serialized = new Set<string>()
const chains = [[5, 6, 7, 8], [9, 10, 11, 12], [13, 14, 15, 16], [17, 18, 19, 20]]
const expectedLengths = [
  [0.30, 0.24, 0.18],
  [0.32, 0.25, 0.19],
  [0.30, 0.23, 0.17],
  [0.26, 0.20, 0.15],
]

for (const [position, pose] of poses) {
  equal(pose.length, 21, `${position} should contain all 21 landmarks`)
  ok(pose.every((landmark) => Object.values(landmark).every(Number.isFinite)), `${position} contains invalid landmark coordinates`)
  ok(calculateFingerAngles(pose as unknown as HandPoint[]).valid, `${position} should provide valid finger-joint geometry`)
  serialized.add(JSON.stringify(pose))
  chains.forEach((chain, fingerIndex) => chain.slice(0, -1).forEach((index, segment) => {
    const actualLength = distance3D(pose[index] as unknown as HandPoint, pose[chain[segment + 1]] as unknown as HandPoint)
    ok(Math.abs(actualLength - expectedLengths[fingerIndex][segment]) < 0.000001, `${position} should preserve fixed forward-kinematic bone lengths`)
  }))
  const referenceHand = createReferenceHand(position, 'Right')
  equal(referenceHand.handedness, 'Right')
  const classification = classifyHand(referenceHand, position)
  equal(classification.position, position, `${position} reference should satisfy its provisional classifier target`)
  ok(classification.score >= 58, `${position} reference should clear its provisional target score`)
  const indexAngles = calculateFingerAngles(pose as unknown as HandPoint[]).fingers.index
  if (position === 'STRAIGHT') ok((indexAngles.pip ?? 180) < 8 && (indexAngles.dip ?? 180) < 8, 'straight pose should keep PIP/DIP extended')
  if (position === 'HOOK') ok((indexAngles.mcp ?? 180) < 10 && (indexAngles.pip ?? 0) > 60 && (indexAngles.dip ?? 0) > 30, 'hook pose should flex only PIP/DIP')
  if (position === 'FULL_FIST') ok((indexAngles.mcp ?? 0) > 40 && (indexAngles.pip ?? 0) > 60 && (indexAngles.dip ?? 0) > 35, 'full fist should flex all finger joints')
  if (position === 'TABLETOP') ok((indexAngles.mcp ?? 0) > 55 && (indexAngles.pip ?? 180) < 10 && (indexAngles.dip ?? 180) < 10, 'tabletop should flex MCP while keeping PIP/DIP extended')
  if (position === 'STRAIGHT_FIST') ok((indexAngles.mcp ?? 0) > 35 && (indexAngles.pip ?? 0) > 55 && (indexAngles.dip ?? 180) < 50, 'straight fist should keep DIP relatively extended')
}
equal(serialized.size, 5, 'reference poses should be geometrically distinct')
const straightFistAngles = calculateFingerAngles(getReferencePose('STRAIGHT_FIST', 'Right') as unknown as HandPoint[]).fingers.index
ok((straightFistAngles.mcp ?? 0) > 20, 'straight fist should flex the MCP')
ok((straightFistAngles.pip ?? 0) > 50, 'straight fist should flex the PIP')
ok((straightFistAngles.dip ?? 180) < (straightFistAngles.pip ?? 0), 'straight fist should keep the DIP relatively extended')

for (const position of REFERENCE_POSITIONS as TendonPosition[]) {
  const right = getReferencePose(position, 'Right')
  const left = getReferencePose(position, 'Left')
  right.forEach((landmark, index) => {
    equal(left[index].x, -landmark.x, `${position} should mirror x coordinates for a left hand`)
    equal(left[index].y, landmark.y)
    equal(left[index].z, landmark.z)
  })
}

const referenceWithoutTracking = createReferenceHand('HOOK', 'Left')
equal(referenceWithoutTracking.worldLandmarks.length, 21, 'reference hand must remain available without a live hand')
equal(referenceWithoutTracking.handedness, 'Left')

const captured = normalizeCapturedReferencePose(createReferenceHand('HOOK', 'Right'))
ok(captured && captured.length === 21, 'captured reference normalization should preserve all landmarks')
ok(captured?.every((landmark) => Object.values(landmark).every(Number.isFinite)), 'captured reference normalization should produce finite coordinates')
equal(captured?.[0].x, 0, 'captured reference should use the wrist as its origin')
equal(captured?.[0].y, 0, 'captured reference should use the wrist as its origin')
equal(captured?.[0].z, 0, 'captured reference should use the wrist as its origin')
const capturedHand = createCapturedReferenceHand(captured ?? [], 'Left')
equal(capturedHand.worldLandmarks.length, 21, 'captured reference hand should be renderable for either handedness')
equal(capturedHand.handedness, 'Left')

console.log('Phase 4 reference-pose tests passed')
