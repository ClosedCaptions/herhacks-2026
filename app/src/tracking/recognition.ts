import { HAND_LANDMARK, distance3D } from './geometry'
import { calculateFingerAngles, FINGER_ORDER } from './angleAnalysis'
import type { TrackedHand } from './types'
import type { AngleAnalysis, FingerJoint, JointRange, PositionAngleRanges, PositionClassification } from './exerciseTypes'
import type { TendonPosition } from '../shared/types'

export const POSITION_LABELS: Record<TendonPosition | 'UNKNOWN', string> = {
  STRAIGHT: 'Straight hand',
  HOOK: 'Hook position',
  FULL_FIST: 'Full fist',
  TABLETOP: 'Tabletop position',
  STRAIGHT_FIST: 'Straight fist',
  UNKNOWN: 'Unknown position',
}

export const PROVISIONAL_RANGES: Record<TendonPosition, PositionAngleRanges> = {
  STRAIGHT: uniformRanges({ mcp: [0, 28], pip: [0, 28], dip: [0, 28] }),
  HOOK: uniformRanges({ mcp: [0, 38], pip: [48, 125], dip: [30, 105] }),
  FULL_FIST: uniformRanges({ mcp: [45, 125], pip: [72, 155], dip: [45, 125] }),
  TABLETOP: uniformRanges({ mcp: [38, 115], pip: [0, 35], dip: [0, 38] }),
  STRAIGHT_FIST: uniformRanges({ mcp: [28, 88], pip: [52, 140], dip: [32, 115] }),
}

function uniformRanges(ranges: Record<FingerJoint, [number, number]>): PositionAngleRanges {
  return Object.fromEntries(FINGER_ORDER.map((finger) => [finger, {
    mcp: { min: ranges.mcp[0], max: ranges.mcp[1] },
    pip: { min: ranges.pip[0], max: ranges.pip[1] },
    dip: { min: ranges.dip[0], max: ranges.dip[1] },
  }])) as PositionAngleRanges
}

function inRange(value: number | null, range: JointRange): boolean {
  return value != null && value >= range.min && value <= range.max
}

function rangeScore(value: number | null, range: JointRange): number {
  if (value == null) return 0
  if (inRange(value, range)) return 1
  const distance = value < range.min ? range.min - value : value - range.max
  return Math.max(0, 1 - distance / 55)
}

function tipCompactness(hand: TrackedHand, analysis: AngleAnalysis): number {
  if (!analysis.palmScale || hand.worldLandmarks.length < 21) return 0
  const wrist = hand.worldLandmarks[HAND_LANDMARK.WRIST]
  const tips = [HAND_LANDMARK.INDEX_TIP, HAND_LANDMARK.MIDDLE_TIP, HAND_LANDMARK.RING_TIP, HAND_LANDMARK.PINKY_TIP]
  const average = tips.reduce((sum, index) => sum + distance3D(wrist, hand.worldLandmarks[index]), 0) / tips.length
  return average / analysis.palmScale
}

function candidateScore(hand: TrackedHand, analysis: AngleAnalysis, position: TendonPosition): number {
  const ranges = PROVISIONAL_RANGES[position]
  let total = 0
  let count = 0
  for (const finger of FINGER_ORDER) {
    for (const joint of ['mcp', 'pip', 'dip'] as FingerJoint[]) {
      total += rangeScore(analysis.fingers[finger][joint], ranges[finger][joint])
      count++
    }
  }
  let score = count ? total / count : 0
  const compactness = tipCompactness(hand, analysis)
  if (position === 'FULL_FIST') score += compactness < 2.1 ? 0.12 : -0.08
  if (position === 'HOOK') score += compactness >= 2.1 ? 0.08 : -0.04
  return Math.max(0, Math.min(1, score))
}

function makeFeedback(analysis: AngleAnalysis, target: TendonPosition, confidence: number): string[] {
  if (!analysis.valid) return ['Move your hand fully into view so the joints can be tracked.']
  if (confidence >= 0.84) return [`Hold the ${POSITION_LABELS[target].toLowerCase()}.`]
  const feedback: string[] = []
  const ranges = PROVISIONAL_RANGES[target]
  // Plain-language joint names for the user: MCP / PIP / DIP mean nothing to most people.
  const jointNames: Record<FingerJoint, string> = { mcp: 'big knuckles', pip: 'middle joints', dip: 'fingertip joints' }
  const fingerNames: Record<string, string> = { index: 'index', middle: 'middle', ring: 'ring', little: 'little' }
  for (const joint of ['mcp', 'pip', 'dip'] as FingerJoint[]) {
    const bend: string[] = []
    const straighten: string[] = []
    for (const finger of FINGER_ORDER) {
      const value = analysis.fingers[finger][joint]
      const range = ranges[finger][joint]
      if (value == null || inRange(value, range)) continue
      ;(value < range.min ? bend : straighten).push(fingerNames[finger])
    }
    // Name the fingers only when just one or two are off; otherwise it applies to the whole hand.
    const where = (fingers: string[]) =>
      fingers.length === FINGER_ORDER.length || fingers.length > 2
        ? `your ${jointNames[joint]}`
        : `your ${jointNames[joint]} on your ${fingers.join(' and ')} finger${fingers.length > 1 ? 's' : ''}`
    if (bend.length) feedback.push(`Gently bend ${where(bend)}.`)
    if (straighten.length) feedback.push(`Straighten ${where(straighten)}.`)
  }
  return feedback.slice(0, 2).length ? feedback.slice(0, 2) : ['Adjust your hand slightly toward the target position.']
}

export function classifyHand(hand: TrackedHand, target?: TendonPosition): PositionClassification {
  const landmarks = hand.worldLandmarks.length === 21 ? hand.worldLandmarks : hand.landmarks
  const angles = calculateFingerAngles(landmarks)
  if (!angles.valid) return { position: 'UNKNOWN', confidence: 0, angles, score: 0, feedback: ['Move your hand fully into view so the joints can be tracked.'], jointColors: {} }
  const candidates = (Object.keys(PROVISIONAL_RANGES) as TendonPosition[]).map((position) => ({ position, score: candidateScore(hand, angles, position) }))
  candidates.sort((a, b) => b.score - a.score)
  const best = target ?? candidates[0].position
  const bestScore = target ? candidateScore(hand, angles, target) : candidates[0].score
  const competing = target ? Math.max(...candidates.filter((candidate) => candidate.position !== target).map((candidate) => candidate.score)) : candidates[1]?.score ?? 0
  const confidence = Math.max(0, bestScore - competing * 0.35)
  const position = bestScore >= 0.58 && (!target || confidence >= 0.38) ? best : 'UNKNOWN'
  const jointColors: Partial<Record<number, string>> = {}
  const ranges = target ? PROVISIONAL_RANGES[target] : undefined
  for (const [fingerIndex, finger] of FINGER_ORDER.entries()) {
    for (const [jointIndex, joint] of (['mcp', 'pip', 'dip'] as FingerJoint[]).entries()) {
      const landmarkIndex = [5, 6, 7, 9, 10, 11, 13, 14, 15, 17, 18, 19][fingerIndex * 3 + jointIndex]
      const value = angles.fingers[finger][joint]
      jointColors[landmarkIndex] = ranges && inRange(value, ranges[finger][joint]) ? '#2eae75' : ranges ? '#d49322' : '#FF765E'
    }
  }
  return { position, confidence, angles, score: Math.round(bestScore * 100), feedback: makeFeedback(angles, target ?? best, confidence), jointColors }
}

export function positionLabel(position: TendonPosition | 'UNKNOWN'): string {
  return POSITION_LABELS[position]
}
