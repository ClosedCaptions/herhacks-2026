export type TendonPosition =
  | 'STRAIGHT'
  | 'HOOK'
  | 'FULL_FIST'
  | 'TABLETOP'
  | 'STRAIGHT_FIST'

export interface Symptoms {
  tingling: number
  numbness: number
  pain: number
  wokeAtNight: boolean
}

export interface RangeOfMotion {
  mcp: number
  pip: number
  dip: number
}

/** Pinch strength from the sensor as an index of 0-100 (raw reading ÷ 1023 × 100). Not a weight. */
export interface GripReading {
  maximumIndex: number
  averageIndex?: number
}

export interface PositionResult {
  position: TendonPosition
  repetitions: number
  durationSeconds: number
  formScore: number
  rangeOfMotion: RangeOfMotion
}

export interface Session {
  id: string
  completedAt: string
  durationSeconds: number
  repetitions: number
  formScore: number
  positions: PositionResult[]
  symptomsBefore?: Symptoms
  symptomsAfter?: Symptoms
  grip?: GripReading
  source?: 'actual' | 'demo'
}

export interface CoachFeedback {
  summary: string
  win: string
  focus_next: string
  symptom_trend: string
  encouragement: string
  source: 'gemini' | 'template'
}
