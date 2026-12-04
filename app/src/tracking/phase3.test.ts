import { calculateFingerAngles } from './angleAnalysis'
import { classifyHand } from './recognition'
import { HoldTimer, SequenceCounter } from './guidedSequence'
import { PositionStabilizer } from './stability'
import type { HandPoint } from './geometry'
import type { TrackedHand } from './types'

type Point = { x: number; y: number; z: number }
const point = (x: number, y: number, z = 0): Point => ({ x, y, z })
const equal = (actual: unknown, expected: unknown, message?: string): void => { if (actual !== expected) throw new Error(message ?? `Expected ${String(expected)}, received ${String(actual)}`) }
const ok = (value: unknown, message: string): void => { if (!value) throw new Error(message) }

function straightLandmarks(): Point[] {
  const landmarks = Array.from({ length: 21 }, () => point(0, 0, 0))
  landmarks[0] = point(0, 0, 0)
  const bases = [0.45, 0.15, -0.15, -0.45]
  const chains = [[5, 6, 7, 8], [9, 10, 11, 12], [13, 14, 15, 16], [17, 18, 19, 20]]
  chains.forEach((chain, finger) => chain.forEach((index, segment) => { landmarks[index] = point(bases[finger], -(segment + 1) * 0.35) }))
  return landmarks
}

const tracked = (worldLandmarks: Point[]): TrackedHand => ({ landmarks: worldLandmarks as unknown as TrackedHand['landmarks'], worldLandmarks: worldLandmarks as unknown as TrackedHand['worldLandmarks'], handedness: 'Right', confidence: 0.99 })
const straight = straightLandmarks() as unknown as HandPoint[]
const angles = calculateFingerAngles(straight)
equal(angles.valid, true)
ok((angles.fingers.index.pip ?? 99) < 1, 'a collinear joint should have 0° flexion')
equal(calculateFingerAngles([]).valid, false, 'missing landmarks must be invalid')
equal(calculateFingerAngles(straight.map((p, index) => index === 6 ? point(p.x, p.y, Number.NaN) : p) as HandPoint[]).valid, false)

const straightClassification = classifyHand(tracked(straight), 'STRAIGHT')
equal(straightClassification.position, 'STRAIGHT')
ok(straightClassification.score >= 58, 'straight fixture should meet the target threshold')
equal(classifyHand(tracked(straight)).position, 'STRAIGHT', 'straight hand should classify independently of the selected target')
equal(classifyHand(tracked(Array.from({ length: 21 }, () => point(0, 0, 0)))).position, 'UNKNOWN')

const stabilizer = new PositionStabilizer(3)
equal(stabilizer.update('STRAIGHT'), 'UNKNOWN')
equal(stabilizer.update('STRAIGHT'), 'UNKNOWN')
equal(stabilizer.update('STRAIGHT'), 'STRAIGHT')
stabilizer.reset()
equal(stabilizer.update('UNKNOWN'), 'UNKNOWN')

const timer = new HoldTimer(1000)
equal(timer.update(0, true).progress, 0)
equal(timer.update(500, true).completed, false)
equal(timer.update(500, true).elapsedMs, 500, 'hold elapsed time should come from timestamps')
equal(timer.update(1000, true).completed, true)
equal(timer.update(1500, true).completed, false, 'a hold completes only once')
equal(timer.update(1600, false).progress, 0, 'lost tracking resets the hold')
equal(timer.update(1700, true, true).progress, 0, 'paused tracking cannot advance the hold')
equal(timer.update(1600, true).elapsedMs, 0, 'a backwards timestamp resets the hold')

// Target-fit evaluation must remain independent of the selected target.
equal(classifyHand(tracked(straight), 'STRAIGHT').position, 'STRAIGHT')
ok(classifyHand(tracked(straight), 'HOOK').position !== 'HOOK', 'straight landmarks must not satisfy a hook target')

const sequence = new SequenceCounter(['STRAIGHT', 'HOOK'])
equal(sequence.completeCurrent('HOOK').advanced, false)
equal(sequence.completeCurrent('STRAIGHT').index, 1)
const completed = sequence.completeCurrent('HOOK')
equal(completed.completedSequence, true)
equal(completed.sequences, 1)
equal(sequence.current, 'STRAIGHT')

console.log('Phase 3 tracking tests passed')
