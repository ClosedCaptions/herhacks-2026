import { useEffect, useRef } from 'react'
import { HAND_CONNECTIONS } from './geometry'
import { useHandTracking, type UseHandTrackingOptions } from './useHandTracking'

export interface HandTrackingPreviewProps extends Omit<UseHandTrackingOptions, 'videoRef'> {
  className?: string
  autoStart?: boolean
}

export function HandTrackingPreview({ className = '', autoStart = false, ...options }: HandTrackingPreviewProps) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const tracking = useHandTracking({ ...options, videoRef })

  useEffect(() => {
    if (autoStart) void tracking.start()
  }, [autoStart, tracking.start])

  return (
    <section className={`space-y-3 ${className}`}>
      <div className="relative aspect-video overflow-hidden rounded-3xl bg-slate-950 shadow-sm">
        <video
          ref={videoRef}
          className="h-full w-full scale-x-[-1] object-cover"
          muted
          autoPlay
          playsInline
          aria-label="Webcam hand preview"
        />
        {tracking.frame?.hands.map((hand) => (
          <svg
            key={`${hand.handedness}-${hand.landmarks[0]?.x ?? 0}`}
            viewBox="0 0 1 1"
            preserveAspectRatio="none"
            className="pointer-events-none absolute inset-0 h-full w-full scale-x-[-1]"
            aria-hidden="true"
          >
            {HAND_CONNECTIONS.map(([start, end]) => (
              <line
                key={`${start}-${end}`}
                x1={hand.landmarks[start]?.x}
                y1={hand.landmarks[start]?.y}
                x2={hand.landmarks[end]?.x}
                y2={hand.landmarks[end]?.y}
                stroke="#4ed3c0"
                strokeWidth="0.012"
                strokeLinecap="round"
              />
            ))}
            {hand.landmarks.map((point, index) => (
              <circle key={index} cx={point.x} cy={point.y} r="0.012" fill="#fb725c" />
            ))}
          </svg>
        ))}
        {tracking.status !== 'running' && (
          <div className="absolute inset-0 grid place-items-center bg-slate-950/70 p-6 text-center text-white">
            <div>
              <p className="text-lg font-semibold">{tracking.error ?? 'Camera tracking is paused'}</p>
              <button
                type="button"
                className="mt-4 rounded-xl bg-white px-5 py-3 font-semibold text-teal-900"
                onClick={() => void tracking.start()}
                disabled={tracking.status === 'loading'}
              >
                {tracking.status === 'loading' ? 'Starting camera…' : 'Start camera'}
              </button>
            </div>
          </div>
        )}
      </div>
      <p className="text-sm text-slate-600" aria-live="polite">
        {tracking.frame?.hands.length ? `${tracking.frame.hands.length} hand detected` : 'Place one hand in view of the camera.'}
      </p>
    </section>
  )
}
