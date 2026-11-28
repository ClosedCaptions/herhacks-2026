import type { Landmark, NormalizedLandmark } from '@mediapipe/tasks-vision'

export type Handedness = 'Left' | 'Right' | 'Unknown'

export interface TrackedHand {
  landmarks: NormalizedLandmark[]
  worldLandmarks: Landmark[]
  handedness: Handedness
  confidence: number
}

export interface HandTrackingFrame {
  timestamp: number
  hands: TrackedHand[]
}

export type HandTrackingStatus = 'idle' | 'loading' | 'running' | 'error'

export interface HandTrackingOptions {
  modelAssetPath?: string
  wasmRoot?: string
  numHands?: number
  minHandDetectionConfidence?: number
  minHandPresenceConfidence?: number
  minTrackingConfidence?: number
  delegate?: 'CPU' | 'GPU'
}
