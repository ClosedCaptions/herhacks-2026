import { useRef, useState } from 'react'
import { Hand3DView, HandTrackingPreview, HandTubesView } from '../../tracking'
import { HoldTimer, PositionStabilizer, SequenceCounter, classifyHand, positionLabel } from '../../tracking'
import type { HandTrackingFrame, PositionClassification, TrackedHand } from '../../tracking'
import type { TendonPosition } from '../../shared/types'
import { SessionRecorder } from '../../data/sessionRecorder'
import { DemoHand } from '../../coach/DemoHand'

const POSITIONS: TendonPosition[] = ['STRAIGHT', 'HOOK', 'FULL_FIST', 'TABLETOP', 'STRAIGHT_FIST']
const POSITION_INSTRUCTIONS: Record<TendonPosition, string> = {
  STRAIGHT: 'Open your hand comfortably with all four fingers extended.',
  HOOK: 'Keep your knuckles straight and gently curl the finger joints.',
  FULL_FIST: 'Gently curl all four fingers toward your palm.',
  TABLETOP: 'Bend at the knuckles while keeping the middle and end joints straighter.',
  STRAIGHT_FIST: 'Keep your fingers straight and fold them together from the knuckles.',
}

export interface ExerciseProps {
  /** Receives the recorder holding form scores and angles per position. */
  onComplete: (recorder: SessionRecorder) => void
  onExit: () => void
  holdDurationMs?: number
  targetSequences?: number
}

export function Exercise({ onComplete, onExit, holdDurationMs = 2000, targetSequences = 1 }: ExerciseProps) {
  const [handsDetected, setHandsDetected] = useState(0)
  const [trackedHand, setTrackedHand] = useState<TrackedHand | null>(null)
  const [analysis, setAnalysis] = useState<PositionClassification | null>(null)
  const [targetIndex, setTargetIndex] = useState(0)
  const [holdProgress, setHoldProgress] = useState(0)
  const [repetitions, setRepetitions] = useState(0)
  const [completedSequences, setCompletedSequences] = useState(0)
  const [paused, setPaused] = useState(false)
  const [renderer, setRenderer] = useState<'tubes' | 'landmarks'>('tubes')
  const stabilizer = useRef(new PositionStabilizer(4))
  const holdTimer = useRef(new HoldTimer(holdDurationMs))
  const sequence = useRef(new SequenceCounter(POSITIONS))
  const recorder = useRef(new SessionRecorder())
  const lastFrameAt = useRef<number | null>(null)

  const target = POSITIONS[targetIndex]

  const handleFrame = (frame: HandTrackingFrame) => {
    setHandsDetected(frame.hands.length)
    const hand = frame.hands[0] ?? null
    setTrackedHand(hand)
    if (!hand || paused) {
      stabilizer.current.reset()
      holdTimer.current.reset()
      setAnalysis(null)
      setHoldProgress(0)
      return
    }

    const result = classifyHand(hand, target)
    const frameSeconds = lastFrameAt.current === null ? 0 : Math.min(0.2, Math.max(0, (frame.timestamp - lastFrameAt.current) / 1000))
    lastFrameAt.current = frame.timestamp
    // Log form for this position while the user is working on it (ignore frames far from the pose).
    if (result.score >= 30) recorder.current.sample(target, result.score, result.angles.fingers, frameSeconds)
    const stablePosition = stabilizer.current.update(result.position)
    const isCorrect = stablePosition === target && result.position === target && result.score >= 58
    const hold = holdTimer.current.update(frame.timestamp, isCorrect)
    setAnalysis(result)
    setHoldProgress(hold.progress)

    if (hold.completed) {
      const next = sequence.current.completeCurrent(target)
      if (next.advanced) {
        recorder.current.completeRep(target)
        holdTimer.current.reset()
        stabilizer.current.reset()
        setHoldProgress(0)
        setCompletedSequences(next.sequences)
        setRepetitions((value) => value + 1)
        setTargetIndex(next.index)
      }
    }
  }

  const togglePause = () => {
    holdTimer.current.reset()
    stabilizer.current.reset()
    setHoldProgress(0)
    setPaused((value) => !value)
  }

  const trackingLabel = !handsDetected ? 'Tracking lost' : paused ? 'Paused' : 'Tracking active'
  const trackingColour = !handsDetected ? 'bg-orange-400' : paused ? 'bg-amber-400' : 'bg-emerald-500'
  const detectedLabel = analysis ? positionLabel(analysis.position) : 'Unknown position'
  const feedback = analysis?.feedback ?? ['Place one hand in view to begin.']

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-teal-700">Guided hand exercise</p>
          <p className="mt-1 text-sm text-slate-600">{POSITION_INSTRUCTIONS[target]}</p>
        </div>
        <div className="flex gap-2">
          <button type="button" className="rounded-xl bg-white px-3 py-2 text-sm font-semibold text-teal-900 ring-1 ring-teal-700/30 hover:bg-teal-50" onClick={togglePause}>
            {paused ? 'Resume' : 'Pause'}
          </button>
          <button type="button" className="rounded-xl bg-white px-3 py-2 text-sm font-semibold text-teal-900 ring-1 ring-teal-700/30 hover:bg-teal-50" onClick={onExit}>Exit</button>
        </div>
      </div>

      <div className="grid items-start gap-4 xl:grid-cols-2">
        <HandTrackingPreview autoStart onFrame={handleFrame} jointColors={analysis?.jointColors} />
        {renderer === 'tubes' ? (
          <HandTubesView hand={trackedHand} onUseFallback={() => setRenderer('landmarks')} />
        ) : (
          <div className="space-y-2">
            <Hand3DView hand={trackedHand} />
            <button
              type="button"
              className="rounded-lg px-3 py-2 text-xs font-semibold text-teal-800 ring-1 ring-teal-700/25 hover:bg-teal-50"
              onClick={() => setRenderer('tubes')}
            >
              Return to digital hand
            </button>
          </div>
        )}
      </div>
      <DemoHand position={target} />
      <div className="grid gap-3 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-teal-900/5 md:grid-cols-[1.1fr_1fr_1.2fr]" aria-live="polite">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-slate-500">Target position</p>
          <p className="mt-1 text-lg font-semibold text-teal-950">{positionLabel(target)}</p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {POSITIONS.map((position, index) => <span key={position} className={`rounded-full px-2 py-1 text-[11px] font-semibold ${index === targetIndex ? 'bg-teal-800 text-white' : 'bg-teal-50 text-teal-800'}`}>{index + 1}. {position.replace('_', ' ')}</span>)}
          </div>
        </div>
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-slate-500">Live form</p>
          <p className="mt-1 text-sm font-semibold text-teal-950">{detectedLabel}</p>
          <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-teal-600 transition-[width]" style={{ width: `${holdProgress * 100}%` }} /></div>
          <p className="mt-1 text-xs text-slate-500">{Math.round(holdProgress * holdDurationMs / 1000 * 10) / 10}s / {holdDurationMs / 1000}s hold · {analysis ? `${analysis.score}% prototype score` : 'No score yet'}</p>
        </div>
        <div>
          <div className="flex items-center gap-2"><span className={`h-2.5 w-2.5 rounded-full ${trackingColour}`} /><p className="text-sm font-semibold text-teal-950">{trackingLabel}</p></div>
          <ul className="mt-2 space-y-1 text-xs text-slate-600">{feedback.map((item) => <li key={item}>• {item}</li>)}</ul>
          <p className="mt-2 text-[11px] text-slate-400">Repetitions {repetitions} · Sequence {Math.min(completedSequences + 1, targetSequences)} / {targetSequences}</p>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white px-4 py-3 shadow-sm ring-1 ring-teal-900/5">
        <p className="text-xs text-slate-500">Prototype movement guidance — not a clinical measurement. Stop if you feel pain.</p>
        <button type="button" className="rounded-xl bg-teal-800 px-4 py-2.5 text-sm font-bold text-white hover:bg-teal-900" onClick={() => onComplete(recorder.current)}>Finish exercise</button>
      </div>
    </section>
  )
}
