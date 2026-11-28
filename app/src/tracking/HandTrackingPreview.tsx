import { useEffect, useRef, useState } from 'react'
import { HAND_CONNECTIONS } from './geometry'
import { useHandTracking, type UseHandTrackingOptions } from './useHandTracking'

export interface HandTrackingPreviewProps extends Omit<UseHandTrackingOptions, 'videoRef'> {
  className?: string
  autoStart?: boolean
  jointColors?: Partial<Record<number, string>>
}

export function HandTrackingPreview({ className = '', autoStart = false, jointColors, ...options }: HandTrackingPreviewProps) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const overlayRef = useRef<SVGSVGElement>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const [aspectRatio, setAspectRatio] = useState(16 / 9)
  const tracking = useHandTracking({ ...options, videoRef })

  useEffect(() => {
    if (autoStart) void tracking.start()
  }, [autoStart, tracking.start])

  useEffect(() => {
    const element = containerRef.current
    if (!element) return
    const updateRatio = () => setAspectRatio(element.clientWidth / Math.max(1, element.clientHeight))
    updateRatio()
    const observer = new ResizeObserver(updateRatio)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  return (
    <section className={`flex h-full flex-col rounded-3xl bg-white p-4 shadow-sm ring-1 ring-teal-900/5 sm:p-5 ${className}`}>
      <header className="flex items-center justify-between gap-3 pb-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-teal-700">Camera view</p>
          <p className="mt-1 text-base font-semibold text-teal-950">Live hand tracking</p>
        </div>
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-600" aria-live="polite">
          <span className={`h-2 w-2 rounded-full ${tracking.status === 'running' ? 'bg-emerald-500' : tracking.status === 'error' ? 'bg-orange-500' : 'bg-slate-300'}`} />
          {tracking.status === 'running' ? 'Live' : tracking.status === 'loading' ? 'Starting' : tracking.status === 'error' ? 'Needs attention' : 'Ready'}
        </div>
      </header>
      <div ref={containerRef} className="relative aspect-video overflow-hidden rounded-2xl bg-slate-950 shadow-sm">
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
            ref={overlayRef}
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
                stroke="#227f76"
                strokeWidth="0.004"
                strokeLinecap="round"
              />
            ))}
            {hand.landmarks.map((point, index) => (
              <ellipse
                key={index}
                cx={point.x}
                cy={point.y}
                rx="0.009"
                ry={0.009 * aspectRatio}
                fill={jointColors?.[index] ?? '#FF765E'}
                stroke="#ffffff"
                strokeWidth="0.0025"
              />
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
      <p className="pt-2 text-xs text-slate-500" aria-live="polite">
        {tracking.frame?.hands.length ? `${tracking.frame.hands.length} hand detected` : 'Place one hand in view of the camera.'}
      </p>
    </section>
  )
}
