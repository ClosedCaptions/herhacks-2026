import { calculateFingerAngles } from './angleAnalysis'
import type { HandPoint } from './geometry'
import { createReferenceHand, getReferencePose, REFERENCE_POSITIONS } from './referencePoses'
import type { TendonPosition } from '../shared/types'

const equal = (actual: unknown, expected: unknown, message?: string): void => { if (actual !== expected) throw new Error(message ?? `Expected ${String(expected)}, received ${String(actual)}`) }
const ok = (value: unknown, message: string): void => { if (!value) throw new Error(message) }

const poses = REFERENCE_POSITIONS.map((position) => [position, getReferencePose(position, 'Right')] as const)
equal(poses.length, 5, 'all five target positions need a reference pose')
const serialized = new Set<string>()

for (const [position, pose] of poses) {
  equal(pose.length, 21, `${position} should contain all 21 landmarks`)
  ok(pose.every((landmark) => Object.values(landmark).every(Number.isFinite)), `${position} contains invalid landmark coordinates`)
  ok(calculateFingerAngles(pose as unknown as HandPoint[]).valid, `${position} should provide valid finger-joint geometry`)
  serialized.add(JSON.stringify(pose))
  equal(createReferenceHand(position, 'Right').handedness, 'Right')
}
equal(serialized.size, 5, 'reference poses should be geometrically distinct')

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

console.log('Phase 4 reference-pose tests passed')
