import type { TendonPosition } from '../shared/types'

export type FingerName = 'index' | 'middle' | 'ring' | 'little'
export type FingerJoint = 'mcp' | 'pip' | 'dip'

export interface FingerAngles {
  mcp: number | null
  pip: number | null
  dip: number | null
}

export type FingerAngleSet = Record<FingerName, FingerAngles>

export interface AngleAnalysis {
  valid: boolean
  fingers: FingerAngleSet
  invalidJoints: string[]
  palmScale: number
}

export interface JointRange {
  min: number
  max: number
}

export type PositionAngleRanges = Record<FingerName, Record<FingerJoint, JointRange>>

export interface PositionClassification {
  position: TendonPosition | 'UNKNOWN'
  confidence: number
  angles: AngleAnalysis
  score: number
  feedback: string[]
  jointColors: Partial<Record<number, string>>
}
