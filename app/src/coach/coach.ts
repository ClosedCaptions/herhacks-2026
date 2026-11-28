import type { CoachFeedback, Session } from '../shared/types'

export async function getCoachFeedback(
  _latest: Session,
  _history: Session[],
): Promise<CoachFeedback> {
  return {
    summary: 'Coach feedback will be available after the coaching phase is connected.',
    win: 'Your session data is ready to review.',
    focus_next: 'Keep movements slow and comfortable.',
    symptom_trend: 'Symptom trends will appear when check-in data is recorded.',
    encouragement: 'Every consistent session is a meaningful step.',
    source: 'template',
  }
}
