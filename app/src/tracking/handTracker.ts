import {
  FilesetResolver,
  HandLandmarker,
  type HandLandmarkerResult,
} from '@mediapipe/tasks-vision'
import type { HandTrackingFrame, HandTrackingOptions, Handedness } from './types'

export const DEFAULT_WASM_ROOT =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.3/wasm'
export const DEFAULT_MODEL_ASSET_PATH =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task'

function handednessFromResult(result: HandLandmarkerResult, index: number): Handedness {
  const category = result.handedness[index]?.[0]
  if (category?.categoryName === 'Left' || category?.categoryName === 'Right') {
    return category.categoryName
  }
  return 'Unknown'
}

function confidenceFromResult(result: HandLandmarkerResult, index: number): number {
  return result.handedness[index]?.[0]?.score ?? 0
}

export function toHandTrackingFrame(result: HandLandmarkerResult, timestamp: number): HandTrackingFrame {
  return {
    timestamp,
    hands: result.landmarks.map((landmarks, index) => ({
      landmarks,
      worldLandmarks: result.worldLandmarks[index] ?? [],
      handedness: handednessFromResult(result, index),
      confidence: confidenceFromResult(result, index),
    })),
  }
}

export class HandTracker {
  private constructor(private readonly landmarker: HandLandmarker) {}

  static async create(options: HandTrackingOptions = {}): Promise<HandTracker> {
    const vision = await FilesetResolver.forVisionTasks(options.wasmRoot ?? DEFAULT_WASM_ROOT)
    const createLandmarker = (delegate: 'CPU' | 'GPU') =>
      HandLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: options.modelAssetPath ?? DEFAULT_MODEL_ASSET_PATH,
          delegate,
        },
        runningMode: 'VIDEO',
        numHands: options.numHands ?? 1,
        minHandDetectionConfidence: options.minHandDetectionConfidence ?? 0.55,
        minHandPresenceConfidence: options.minHandPresenceConfidence ?? 0.55,
        minTrackingConfidence: options.minTrackingConfidence ?? 0.55,
      })

    let landmarker: HandLandmarker
    try {
      landmarker = await createLandmarker(options.delegate ?? 'GPU')
    } catch (error) {
      if ((options.delegate ?? 'GPU') === 'CPU') throw error
      landmarker = await createLandmarker('CPU')
    }

    return new HandTracker(landmarker)
  }

  detect(video: HTMLVideoElement, timestamp: number): HandTrackingFrame {
    const result = this.landmarker.detectForVideo(video, timestamp)
    return toHandTrackingFrame(result, timestamp)
  }

  close(): void {
    this.landmarker.close()
  }
}
