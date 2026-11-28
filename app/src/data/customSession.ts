import type { Session, Symptoms } from '../shared/types'
import type { CustomExercise } from './storage'

/**
 * A session done with one of the user's own exercises.
 * `Session.positions` only holds the five built-in positions, so the exercise is recorded in the
 * session id ("customsession:<exercise id>:<time>") and the overall match becomes the form score.
 */

export interface CustomResult {
  repetitions: number
  /** Average match with the target pose while attempting it, 0-100. */
  formScore: number
  durationSeconds: number
}

const PREFIX = 'customsession:'

export function buildCustomSession(
  exercise: CustomExercise,
  result: CustomResult,
  symptomsBefore: Symptoms | null,
  symptomsAfter: Symptoms | null,
): Session {
  const session: Session = {
    id: `${PREFIX}${exercise.id}:${Date.now()}`,
    completedAt: new Date().toISOString(),
    durationSeconds: result.durationSeconds,
    repetitions: result.repetitions,
    formScore: result.formScore,
    positions: [],
    source: 'actual',
  }
  if (symptomsBefore) session.symptomsBefore = symptomsBefore
  if (symptomsAfter) session.symptomsAfter = symptomsAfter
  return session
}

/** The custom exercise id a session was done with, or null for a normal session. */
export function customExerciseId(sessionId: string): string | null {
  return sessionId.startsWith(PREFIX) ? sessionId.slice(PREFIX.length).split(':')[0] || null : null
}
