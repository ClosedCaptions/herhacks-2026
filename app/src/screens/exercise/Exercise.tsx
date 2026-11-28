import { useState } from 'react'
import { Hand3DView, HandSurfaceView, HandTrackingPreview } from '../../tracking'
import type { HandTrackingFrame, TrackedHand } from '../../tracking'

export interface ExerciseProps {
  onComplete: () => void
  onExit: () => void
}

export function Exercise({ onComplete, onExit }: ExerciseProps) {
  const [handsDetected, setHandsDetected] = useState(0)
  const [trackedHand, setTrackedHand] = useState<TrackedHand | null>(null)
  const [renderer, setRenderer] = useState<'surface' | 'landmarks'>('surface')

  const handleFrame = (frame: HandTrackingFrame) => {
    setHandsDetected(frame.hands.length)
    setTrackedHand(frame.hands[0] ?? null)
  }

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.2em] text-teal-700">Live session</p>
          <h2 className="mt-1 text-2xl font-semibold tracking-tight text-teal-950">Tendon-gliding practice</h2>
          <p className="mt-1 max-w-2xl text-sm text-slate-600">
            Keep your hand relaxed and comfortably in view. The motion map follows your live hand depth and articulation.
          </p>
        </div>
        <button
          type="button"
          className="rounded-xl bg-white px-4 py-2.5 text-sm font-semibold text-teal-900 ring-1 ring-teal-700/30 hover:bg-teal-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
          onClick={onExit}
        >
          Exit exercise
        </button>
      </div>

      <div className="grid items-start gap-4 xl:grid-cols-2">
        <HandTrackingPreview autoStart onFrame={handleFrame} />
        {renderer === 'surface' ? (
          <HandSurfaceView hand={trackedHand} onUseFallback={() => setRenderer('landmarks')} />
        ) : (
          <div className="space-y-2">
            <Hand3DView hand={trackedHand} />
            <button
              type="button"
              className="rounded-lg px-3 py-2 text-xs font-semibold text-teal-800 ring-1 ring-teal-700/25 hover:bg-teal-50"
              onClick={() => setRenderer('surface')}
            >
              Return to digital hand
            </button>
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white px-4 py-3 shadow-sm ring-1 ring-teal-900/5" aria-live="polite">
        <div className="flex items-center gap-3 text-sm text-slate-600">
          <span className={`h-2.5 w-2.5 rounded-full ${handsDetected ? 'bg-emerald-500' : 'bg-slate-300'}`} />
          <span className="font-semibold text-teal-950">{handsDetected ? 'Tracking active' : 'Waiting for hand'}</span>
          <span className="hidden text-slate-400 sm:inline">·</span>
          <span>{handsDetected === 1 ? '1 hand in view' : 'Place one hand in view'}</span>
        </div>
        <button
          type="button"
          className="rounded-xl bg-teal-800 px-4 py-2.5 text-sm font-bold text-white hover:bg-teal-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
          onClick={onComplete}
        >
          Finish exercise
        </button>
      </div>
    </section>
  )
}
