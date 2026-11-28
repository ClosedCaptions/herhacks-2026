import { useState } from 'react'
import { Hand3DView, HandTrackingPreview } from '../../tracking'
import type { HandTrackingFrame, TrackedHand } from '../../tracking'

export interface ExerciseProps {
  onComplete: () => void
  onExit: () => void
}

export function Exercise({ onComplete, onExit }: ExerciseProps) {
  const [handsDetected, setHandsDetected] = useState(0)
  const [trackedHand, setTrackedHand] = useState<TrackedHand | null>(null)

  const handleFrame = (frame: HandTrackingFrame) => {
    setHandsDetected(frame.hands.length)
    setTrackedHand(frame.hands[0] ?? null)
  }

  return (
    <section className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-base font-semibold uppercase tracking-[0.18em] text-teal-800">Exercise</p>
          <h2 className="mt-2 text-3xl font-semibold text-teal-950">Follow your hand on screen</h2>
          <p className="mt-3 max-w-2xl text-lg text-slate-700">
            Keep your hand comfortably in view. Live landmarks confirm that the camera can see your movement.
          </p>
        </div>
        <button
          type="button"
          className="rounded-2xl bg-white px-5 py-3 text-lg font-semibold text-teal-900 ring-2 ring-teal-700/40 hover:bg-teal-50"
          onClick={onExit}
        >
          Exit exercise
        </button>
      </div>

      <div className="grid gap-6 xl:grid-cols-2">
        <HandTrackingPreview autoStart onFrame={handleFrame} />
        <Hand3DView hand={trackedHand} />
      </div>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(18rem,1fr)]">
        <aside className="rounded-3xl bg-white p-6 shadow-sm ring-1 ring-teal-900/5 sm:p-8">
          <p className="text-base font-semibold uppercase tracking-[0.18em] text-teal-800">Live status</p>
          <p className="mt-4 text-4xl font-bold text-teal-950">{handsDetected}</p>
          <p className="text-lg text-slate-700">{handsDetected === 1 ? 'hand detected' : 'hands detected'}</p>
          <p className="mt-6 text-base text-slate-600">
            Camera access stays active only while this exercise screen is open. Leaving this screen stops the camera.
          </p>
          <button
            type="button"
            className="mt-8 w-full rounded-2xl bg-teal-800 px-6 py-4 text-xl font-bold text-white hover:bg-teal-900 focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
            onClick={onComplete}
          >
            Finish exercise
          </button>
        </aside>
      </div>
    </section>
  )
}
