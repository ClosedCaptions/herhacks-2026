import { useEffect, useRef, useState } from 'react'
import { DemoHand } from '../../coach/DemoHand'
import type { CustomResult } from '../../data/customSession'
import type { CustomExercise } from '../../data/storage'
import { HandTrackingPreview, HandTubesView } from '../../tracking'
import { CustomFeedback, useCustomTracking } from './customPractice'

const HOLD_SECONDS = 5 // same hold time as the built-in positions
const TARGET_REPS = 5
const ON_TARGET = 70 // match % needed to count as holding the pose
const RELEASED = 55 // match % you must drop below before the next rep can start

export interface CustomSessionProps {
  exercise: CustomExercise
  onComplete: (result: CustomResult) => void
  onExit: () => void
}

/** A guided session with one of the user's own exercises: hold the pose, relax, repeat. */
export function CustomSession({ exercise, onComplete, onExit }: CustomSessionProps) {
  const tracking = useCustomTracking(exercise)
  const [reps, setReps] = useState(0)
  const [progress, setProgress] = useState(0)
  const [phase, setPhase] = useState<'ready' | 'holding' | 'release'>('ready')

  const heldMs = useRef(0)
  const lastTick = useRef<number | null>(null)
  const phaseRef = useRef<'ready' | 'holding' | 'release'>('ready')
  const scores = useRef<number[]>([])
  const startedAt = useRef(Date.now())

  const { measured, overall } = tracking

  useEffect(() => {
    const now = performance.now()
    const dt = lastTick.current === null ? 0 : Math.min(400, now - lastTick.current)
    lastTick.current = now

    if (!measured) {
      // Pause (not reset) when the hand leaves the picture.
      return
    }
    if (overall >= 30) scores.current.push(overall)

    if (phaseRef.current === 'release') {
      if (overall < RELEASED) {
        phaseRef.current = 'ready'
        setPhase('ready')
      }
      return
    }
    if (overall >= ON_TARGET) {
      if (phaseRef.current !== 'holding') {
        phaseRef.current = 'holding'
        setPhase('holding')
      }
      heldMs.current += dt
      const p = Math.min(1, heldMs.current / (HOLD_SECONDS * 1000))
      setProgress(p)
      if (p >= 1) {
        heldMs.current = 0
        phaseRef.current = 'release'
        setPhase('release')
        setProgress(0)
        setReps((r) => r + 1)
      }
    } else if (phaseRef.current === 'holding') {
      // The pose broke: pause the timer rather than starting over.
      phaseRef.current = 'ready'
      setPhase('ready')
    }
  }, [measured, overall])

  const finish = () => {
    const s = scores.current
    onComplete({
      repetitions: reps,
      formScore: s.length ? Math.round(s.reduce((a, b) => a + b, 0) / s.length) : 0,
      durationSeconds: Math.round((Date.now() - startedAt.current) / 1000),
    })
  }

  const status =
    reps >= TARGET_REPS
      ? 'All repetitions done. Well done! You can finish now, or keep going.'
      : !measured
        ? 'Place one hand in view of the camera.'
        : phase === 'release'
          ? 'Nice. Relax your hand, then get ready for the next one.'
          : phase === 'holding'
            ? 'Hold it there…'
            : 'Match the demo hand to start the timer.'

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-teal-700">Your exercise</p>
          <h2 className="mt-1 text-2xl font-semibold text-teal-950">{exercise.name}</h2>
          <p className="mt-1 max-w-2xl text-base text-slate-700">{exercise.tip}</p>
        </div>
        <button
          type="button"
          className="rounded-xl bg-white px-4 py-3 text-base font-semibold text-teal-900 ring-1 ring-teal-700/30 hover:bg-teal-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
          onClick={onExit}
        >
          Exit
        </button>
      </div>

      <div className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-teal-900/5" aria-live="polite">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <p className="text-xl font-semibold text-teal-950">
            Repetition {Math.min(reps + 1, TARGET_REPS)} of {TARGET_REPS} · {reps} done
          </p>
          <p className="text-lg text-slate-700">{status}</p>
        </div>
        <div
          className="mt-3 h-4 overflow-hidden rounded-full bg-teal-100"
          role="progressbar"
          aria-label="Hold progress"
          aria-valuemin={0}
          aria-valuemax={HOLD_SECONDS}
          aria-valuenow={Math.round(progress * HOLD_SECONDS * 10) / 10}
        >
          <div className="h-full rounded-full bg-teal-700 transition-[width] duration-150" style={{ width: `${progress * 100}%` }} />
        </div>
        <p className="mt-1 text-base text-slate-600">
          Hold for {HOLD_SECONDS} seconds ({Math.round(progress * HOLD_SECONDS * 10) / 10}s)
        </p>
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-2">
        <HandTrackingPreview autoStart onFrame={tracking.onFrame} jointColors={tracking.jointColors} />
        <HandTubesView hand={tracking.liveHand} />
      </div>
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <CustomFeedback exercise={exercise} tracking={tracking} />
        <DemoHand custom={{ name: exercise.name, fingers: exercise.fingers, thumb: exercise.thumb, tip: exercise.tip }} />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white px-4 py-3 shadow-sm ring-1 ring-teal-900/5">
        <p className="text-sm text-slate-600">Movement guidance only. Stop if you feel pain.</p>
        <button
          type="button"
          className="rounded-xl bg-teal-800 px-5 py-3 text-lg font-bold text-white hover:bg-teal-900 focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
          onClick={finish}
        >
          Finish exercise
        </button>
      </div>
    </section>
  )
}
