import type { GripReading, Session, Symptoms } from '../shared/types'

/**
 * A pinch-strength session. `Session.positions` only holds the five tendon positions, so the exercise
 * is recorded in the session id ("pinchsession:<time>") and the share of hold time spent inside the
 * green zone becomes the form score.
 */

export interface PinchResult {
  /** Calibration maximum as an index, raw ÷ 1023 × 100. */
  maximumIndex: number
  /** Average reading while inside the green zone, as an index. */
  averageIndex?: number
  repetitions: number
  /** Share of the pinching time spent in the green zone, 0-100. */
  accuracy: number
  durationSeconds: number
}

const PREFIX = 'pinchsession:'

export function buildPinchSession(result: PinchResult, symptomsBefore: Symptoms | null, symptomsAfter: Symptoms | null): Session {
  const grip: GripReading = { maximumIndex: result.maximumIndex }
  if (result.averageIndex != null) grip.averageIndex = result.averageIndex
  const session: Session = {
    id: `${PREFIX}${Date.now()}`,
    completedAt: new Date().toISOString(),
    durationSeconds: result.durationSeconds,
    repetitions: result.repetitions,
    formScore: result.accuracy,
    positions: [],
    grip,
    source: 'actual',
  }
  if (symptomsBefore) session.symptomsBefore = symptomsBefore
  if (symptomsAfter) session.symptomsAfter = symptomsAfter
  return session
}

export function isPinchSession(sessionId: string): boolean {
  return sessionId.startsWith(PREFIX)
}
