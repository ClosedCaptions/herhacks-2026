import { useMemo, useRef, useState } from 'react'
import { Hand3DView, HandTrackingPreview, HandTubesView, RiggedHandView } from '../../tracking'
import { HoldTimer, PositionStabilizer, SequenceCounter, classifyHand, createReferenceHand, positionLabel } from '../../tracking'
import type { HandTrackingFrame, Handedness, PositionClassification, TrackedHand } from '../../tracking'
import type { TendonPosition } from '../../shared/types'

const POSITIONS: TendonPosition[] = ['STRAIGHT', 'HOOK', 'FULL_FIST', 'TABLETOP', 'STRAIGHT_FIST']
const POSITION_INSTRUCTIONS: Record<TendonPosition, string> = {
  STRAIGHT: 'Open your hand comfortably with all four fingers extended.',
  HOOK: 'Keep your knuckles straight and gently curl the finger joints.',
  FULL_FIST: 'Gently curl all four fingers toward your palm.',
  TABLETOP: 'Bend at the knuckles while keeping the middle and end joints straighter.',
  STRAIGHT_FIST: 'Keep your fingers straight and fold them together from the knuckles.',
}

export interface ExerciseProps {
  onComplete: () => void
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
  const [positionHolds, setPositionHolds] = useState(0)
  const [repetitions, setRepetitions] = useState(0)
  const [completedSequences, setCompletedSequences] = useState(0)
  const [paused, setPaused] = useState(false)
  const [handedness, setHandedness] = useState<Handedness>('Right')
  const [ghostMode, setGhostMode] = useState(false)
  const [replayToken, setReplayToken] = useState(0)
  const [renderer, setRenderer] = useState<'rigged' | 'tubes' | 'landmarks'>('rigged')
  const stabilizer = useRef(new PositionStabilizer(4))
  const holdTimer = useRef(new HoldTimer(holdDurationMs))
  const sequence = useRef(new SequenceCounter(POSITIONS))

  const target = POSITIONS[targetIndex]
  const referenceHand = useMemo(() => createReferenceHand(target, handedness), [target, handedness])
  const replayFrom = useMemo(() => createReferenceHand('STRAIGHT', handedness), [handedness])

  const handleFrame = (frame: HandTrackingFrame) => {
    setHandsDetected(frame.hands.length)
    const hand = frame.hands[0] ?? null
    setTrackedHand(hand)
    if (hand && hand.handedness !== 'Unknown') setHandedness(hand.handedness)
    if (!hand || paused) {
      stabilizer.current.reset()
      holdTimer.current.reset()
      setAnalysis(null)
      setHoldProgress(0)
      return
    }

    const result = classifyHand(hand, target)
    const stablePosition = stabilizer.current.update(result.position)
    const isCorrect = stablePosition === target && result.position === target && result.score >= 58
    const hold = holdTimer.current.update(frame.timestamp, isCorrect)
    setAnalysis(result)
    setHoldProgress(hold.progress)

    if (hold.completed) {
      const next = sequence.current.completeCurrent(target)
      if (next.advanced) {
        holdTimer.current.reset()
        stabilizer.current.reset()
        setHoldProgress(0)
        setCompletedSequences(next.sequences)
        setPositionHolds((value) => value + 1)
        if (next.completedSequence) setRepetitions(next.sequences)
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
  const holdLabel = `${Math.round(holdProgress * holdDurationMs / 1000 * 10) / 10}s / ${holdDurationMs / 1000}s`

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-teal-700">Guided hand exercise · {handedness} hand</p>
          <h2 className="mt-1 text-2xl font-semibold tracking-tight text-teal-950">{positionLabel(target)}</h2>
          <p className="mt-1 text-sm text-slate-600">{POSITION_INSTRUCTIONS[target]}</p>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <div className="flex items-center gap-3 rounded-xl bg-teal-50 px-3 py-2 text-teal-900"><span><span className="block text-[10px] font-bold uppercase tracking-[0.12em] text-teal-700">Form score</span><strong className="text-lg leading-none">{analysis ? `${analysis.score}%` : '—'}</strong></span><span className="h-7 w-px bg-teal-700/15" /><span><span className="block text-[10px] font-bold uppercase tracking-[0.12em] text-teal-700">Hold</span><strong className="text-lg leading-none">{holdLabel}</strong></span></div>
          <label className="flex items-center gap-2 rounded-xl bg-white px-3 py-2 text-xs font-semibold text-teal-900 ring-1 ring-teal-700/20"><input type="checkbox" checked={ghostMode} onChange={(event) => setGhostMode(event.target.checked)} /> Ghost guide</label>
          <button type="button" className="rounded-xl bg-white px-3 py-2 text-sm font-semibold text-teal-900 ring-1 ring-teal-700/30 hover:bg-teal-50" onClick={togglePause}>
            {paused ? 'Resume' : 'Pause'}
          </button>
          <button type="button" className="rounded-xl bg-white px-3 py-2 text-sm font-semibold text-teal-900 ring-1 ring-teal-700/30 hover:bg-teal-50" onClick={onExit}>Exit</button>
        </div>
      </div>

      <div className="grid items-stretch gap-3 xl:grid-cols-3">
        <HandTrackingPreview autoStart onFrame={handleFrame} jointColors={analysis?.jointColors} />
        {renderer === 'rigged' ? (
          <RiggedHandView hand={trackedHand} ghostHand={ghostMode ? referenceHand : null} variant="live" onUseFallback={() => setRenderer('tubes')} onError={() => setRenderer('tubes')} />
        ) : renderer === 'tubes' ? (
          <HandTubesView hand={trackedHand} ghostHand={ghostMode ? referenceHand : null} jointColors={analysis?.jointColors} onUseFallback={() => setRenderer('landmarks')} />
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
        {renderer === 'rigged' ? (
          <RiggedHandView hand={referenceHand} variant="reference" replayToken={replayToken} replayFrom={replayFrom} onReplay={() => setReplayToken((value) => value + 1)} onUseFallback={() => setRenderer('tubes')} onError={() => setRenderer('tubes')} />
        ) : (
          <HandTubesView hand={referenceHand} variant="reference" replayToken={replayToken} replayFrom={replayFrom} onReplay={() => setReplayToken((value) => value + 1)} />
        )}
      </div>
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
          <p className="mt-2 text-[11px] text-slate-400">Repetitions {repetitions} · Position holds {positionHolds} · Sequence {Math.min(completedSequences + 1, targetSequences)} / {targetSequences}</p>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white px-4 py-3 shadow-sm ring-1 ring-teal-900/5">
        <p className="text-xs text-slate-500">Prototype movement guidance — not a clinical measurement. Stop if you feel pain.</p>
        <button type="button" className="rounded-xl bg-teal-800 px-4 py-2.5 text-sm font-bold text-white hover:bg-teal-900" onClick={onComplete}>Finish exercise</button>
      </div>
    </section>
  )
}
