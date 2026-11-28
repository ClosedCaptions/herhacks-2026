import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Hand3DView, HandTrackingPreview } from '../../tracking'
import { HoldTimer, PositionStabilizer, SequenceCounter, classifyHand, createCapturedReferenceHand, createReferenceHand, normalizeCapturedReferencePose, positionLabel } from '../../tracking'
import type { HandTrackingFrame, Handedness, PositionClassification, TrackedHand } from '../../tracking'
import type { TendonPosition } from '../../shared/types'
import type { ReferencePosePoint } from '../../tracking/referencePoses'
import { SessionRecorder } from '../../data/sessionRecorder'
import { ArduinoWearablePanel } from '../../hardware'
import { useHardware } from '../../hardware/HardwareProvider'

const POSITIONS: TendonPosition[] = ['STRAIGHT', 'HOOK', 'FULL_FIST', 'TABLETOP', 'STRAIGHT_FIST']
const POSITION_INSTRUCTIONS: Record<TendonPosition, string> = {
  STRAIGHT: 'Open your hand comfortably with all four fingers extended.',
  HOOK: 'Keep your knuckles straight and gently curl the finger joints.',
  FULL_FIST: 'Gently curl all four fingers toward your palm.',
  TABLETOP: 'Bend at the knuckles while keeping the middle and end joints straighter.',
  STRAIGHT_FIST: 'Keep your fingers straight and fold them together from the knuckles.',
}

const DEBUG_FINGERS = ['index', 'middle', 'ring', 'little'] as const
const CAPTURE_STORAGE_KEY = 'handrehab.reference-poses.v1'
type CapturedPoses = Partial<Record<TendonPosition, ReferencePosePoint[]>>

function readCapturedPoses(): CapturedPoses {
  if (typeof window === 'undefined') return {}
  try {
    const parsed = JSON.parse(window.localStorage.getItem(CAPTURE_STORAGE_KEY) ?? '{}') as { poses?: CapturedPoses }
    if (!parsed.poses) return {}
    return Object.fromEntries(POSITIONS.filter((position) => Array.isArray(parsed.poses?.[position]) && parsed.poses?.[position]?.length === 21).map((position) => [position, parsed.poses?.[position]])) as CapturedPoses
  } catch {
    return {}
  }
}

interface HoldDebugState {
  detected: TendonPosition | 'UNKNOWN'
  similarity: number
  trackingValid: boolean
  eligible: boolean
  blockedReason: string
  elapsedMs: number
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
  const [positionHolds, setPositionHolds] = useState(0)
  const [repetitions, setRepetitions] = useState(0)
  const [completedSequences, setCompletedSequences] = useState(0)
  const [paused, setPaused] = useState(false)
  const [handedness, setHandedness] = useState<Handedness>('Right')
  const [replayToken, setReplayToken] = useState(0)
  const [capturedPoses, setCapturedPoses] = useState<CapturedPoses>(readCapturedPoses)
  const [holdDebug, setHoldDebug] = useState<HoldDebugState>({ detected: 'UNKNOWN', similarity: 0, trackingValid: false, eligible: false, blockedReason: 'Place one hand in view.', elapsedMs: 0 })
  const poseTestMode = typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('poseTest')
  const debugAngleMode = typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('debugAngles')
  const poseCaptureMode = typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('poseCapture')
  const targetStabilizer = useRef(new PositionStabilizer(4))
  const holdTimer = useRef(new HoldTimer(holdDurationMs))
  const sequence = useRef(new SequenceCounter(POSITIONS))
  const lastFrameTimestamp = useRef(0)
  const trackedHandRef = useRef<TrackedHand | null>(null)
  const capturedPosesRef = useRef<CapturedPoses>(capturedPoses)
  const recorder = useRef(new SessionRecorder())
  const lastFrameAt = useRef<number | null>(null)

  const target = POSITIONS[targetIndex]
  capturedPosesRef.current = capturedPoses
  const referenceHand = useMemo(() => {
    const captured = capturedPoses[target]
    return captured ? createCapturedReferenceHand(captured, handedness) : createReferenceHand(target, handedness)
  }, [capturedPoses, target, handedness])
  const replayFrom = useMemo(() => {
    const captured = capturedPoses.STRAIGHT
    return captured ? createCapturedReferenceHand(captured, handedness) : createReferenceHand('STRAIGHT', handedness)
  }, [capturedPoses, handedness])
  const { wearable } = useHardware()
  // Follow the same eligibility gate used by the hold timer. The detected
  // label is informative and can disagree with a target-fit score; it must
  // not keep the physical LED latched on by itself.
  // Do not light the wearable while the first few frames are stabilizing or
  // while no reliable pose has been classified. Only a meaningful, incorrect
  // pose should trigger physical feedback.
  const incorrectForm = holdDebug.trackingValid && holdDebug.detected !== 'UNKNOWN' && !holdDebug.eligible

  useEffect(() => {
    if (wearable.status === 'connected') void wearable.setLed(incorrectForm)
  }, [incorrectForm, wearable.setLed, wearable.status])

  const capturePose = useCallback((position: TendonPosition) => {
    const normalized = trackedHandRef.current ? normalizeCapturedReferencePose(trackedHandRef.current) : null
    if (!normalized) return false
    const next = { ...capturedPosesRef.current, [position]: normalized }
    capturedPosesRef.current = next
    setCapturedPoses(next)
    try {
      window.localStorage.setItem(CAPTURE_STORAGE_KEY, JSON.stringify({ version: 1, coordinateSystem: 'canonical-palm', poses: next }))
    } catch {
      // Export remains available even when localStorage is unavailable.
    }
    return true
  }, [])

  const exportCapturedPoses = useCallback(() => {
    const payload = JSON.stringify({ version: 1, coordinateSystem: 'canonical-palm', capturedAt: new Date().toISOString(), poses: capturedPosesRef.current }, null, 2)
    const url = URL.createObjectURL(new Blob([payload], { type: 'application/json' }))
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = 'handrehab-reference-poses.json'
    anchor.click()
    URL.revokeObjectURL(url)
  }, [])

  useEffect(() => {
    if (!poseCaptureMode) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return
      if (event.shiftKey && event.key.toLowerCase() === 'c') {
        event.preventDefault()
        capturePose(target)
      } else if (event.shiftKey && event.key.toLowerCase() === 'e') {
        event.preventDefault()
        exportCapturedPoses()
      } else if (!event.shiftKey && /^[1-5]$/.test(event.key)) {
        selectTestPose(Number(event.key) - 1)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [capturePose, exportCapturedPoses, poseCaptureMode, target])

  const handleFrame = (frame: HandTrackingFrame) => {
    setHandsDetected(frame.hands.length)
    const hand = frame.hands[0] ?? null
    trackedHandRef.current = hand
    setTrackedHand(hand)
    if (hand && hand.handedness !== 'Unknown') setHandedness(hand.handedness)
    if (!hand || paused) {
      targetStabilizer.current.reset()
      holdTimer.current.reset()
      lastFrameAt.current = null
      setAnalysis(null)
      setHoldProgress(0)
      setHoldDebug({ detected: 'UNKNOWN', similarity: 0, trackingValid: Boolean(hand), eligible: false, blockedReason: paused ? 'Exercise is paused.' : 'Tracking lost — place one hand in view.', elapsedMs: 0 })
      return
    }

    // Keep recognition independent from the selected target. Passing the
    // target into classifyHand asks for a target-fit score, but it must not
    // overwrite the actual detected position shown to the patient.
    const detected = classifyHand(hand)
    const targetFit = classifyHand(hand, target)
    const result: PositionClassification = {
      ...targetFit,
      position: detected.position,
      confidence: detected.confidence,
      angles: detected.angles,
      feedback: targetFit.feedback,
      jointColors: targetFit.jointColors,
    }
    const targetCandidate = targetFit.position === target ? target : 'UNKNOWN'
    const stableTarget = targetStabilizer.current.update(targetCandidate)
    const isCorrect = stableTarget === target && targetFit.score >= 58
    const timestamp = Number.isFinite(frame.timestamp) && frame.timestamp > lastFrameTimestamp.current
      ? frame.timestamp
      : performance.now()
    lastFrameTimestamp.current = timestamp
    const frameSeconds = lastFrameAt.current === null ? 0 : Math.min(0.2, Math.max(0, (timestamp - lastFrameAt.current) / 1000))
    lastFrameAt.current = timestamp
    if (targetFit.score >= 30) recorder.current.sample(target, targetFit.score, targetFit.angles.fingers, frameSeconds)
    const hold = holdTimer.current.update(timestamp, isCorrect)
    const blockedReason = !targetFit.angles.valid
      ? 'Joint angles are not valid yet.'
      : targetFit.score < 58
        ? `Target similarity is ${targetFit.score}% (needs 58%).`
        : targetFit.position !== target
          ? `Detected ${positionLabel(detected.position).toLowerCase()}, not ${positionLabel(target).toLowerCase()}.`
          : stableTarget !== target
            ? 'Waiting for the target pose to be stable.'
            : 'Hold active.'
    setAnalysis(result)
    setHoldProgress(hold.progress)
    setHoldDebug({ detected: detected.position, similarity: targetFit.score, trackingValid: true, eligible: isCorrect, blockedReason, elapsedMs: hold.elapsedMs })

    if (hold.completed) {
      const next = sequence.current.completeCurrent(target)
      if (next.advanced) {
        recorder.current.completeRep(target)
        holdTimer.current.reset()
        targetStabilizer.current.reset()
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
    targetStabilizer.current.reset()
    lastFrameAt.current = null
    setHoldProgress(0)
    setPaused((value) => !value)
  }

  const selectTestPose = (index: number) => {
    holdTimer.current.reset()
    targetStabilizer.current.reset()
    setHoldProgress(0)
    setAnalysis(null)
    setTargetIndex(index)
  }

  const handleExit = async () => {
    await wearable.setLed(false)
    onExit()
  }

  const handleFinish = async () => {
    await wearable.setLed(false)
    onComplete(recorder.current)
  }

  const trackingLabel = !handsDetected ? 'Tracking lost' : paused ? 'Paused' : 'Tracking active'
  const trackingColour = !handsDetected ? 'bg-orange-400' : paused ? 'bg-amber-400' : 'bg-emerald-500'
  const detectedLabel = analysis ? positionLabel(analysis.position) : 'Unknown position'
  const feedback = analysis?.feedback ?? ['Place one hand in view to begin.']
  const holdLabel = `${Math.round(holdProgress * holdDurationMs / 1000 * 10) / 10}s / ${holdDurationMs / 1000}s`

  return (
    <section className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2 text-xs font-bold uppercase tracking-[0.18em] text-teal-700">
            <span>Guided exercise</span><span className="text-teal-900/25">·</span><span>{handedness} hand</span><span className="rounded-full bg-teal-100 px-2 py-1 tracking-normal">Exercise {targetIndex + 1} of 5</span>
          </div>
          <h2 className="mt-1 text-2xl font-semibold tracking-tight text-teal-950">{positionLabel(target)}</h2>
          <p className="mt-1 text-sm text-slate-600">{POSITION_INSTRUCTIONS[target]}</p>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" className="rounded-xl bg-white px-3 py-2 text-sm font-semibold text-teal-900 ring-1 ring-teal-700/30 hover:bg-teal-50" onClick={togglePause}>{paused ? 'Resume' : 'Pause'}</button>
          <button type="button" className="rounded-xl bg-white px-3 py-2 text-sm font-semibold text-teal-900 ring-1 ring-teal-700/30 hover:bg-teal-50" onClick={() => void handleExit()}>Exit</button>
        </div>
      </header>

      {poseTestMode && <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-dashed border-orange-300 bg-orange-50 px-4 py-3 text-sm" aria-label="Temporary pose test controls"><span className="font-semibold text-orange-900">Pose test mode</span>{POSITIONS.map((position, index) => <button key={position} type="button" className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold ${index === targetIndex ? 'bg-orange-600 text-white' : 'bg-white text-orange-900 ring-1 ring-orange-300'}`} onClick={() => selectTestPose(index)}>{index + 1}. {position.replace('_', ' ')}</button>)}</div>}

      {poseCaptureMode && <div className="rounded-2xl border border-dashed border-teal-300 bg-teal-50 px-4 py-3 text-sm text-teal-950" aria-label="Developer reference pose capture"><div className="flex flex-wrap items-center justify-between gap-3"><div><p className="font-semibold">Developer pose capture</p><p className="mt-1 text-xs text-slate-600">Select a position, make it naturally, then capture the live 21-landmark hand. Captures are normalized to the wrist/MCP palm frame and saved locally.</p></div><div className="flex flex-wrap gap-2"><button type="button" className="rounded-lg bg-teal-800 px-3 py-2 text-xs font-bold text-white disabled:cursor-not-allowed disabled:opacity-40" disabled={!trackedHand} onClick={() => capturePose(target)}>Capture {positionLabel(target)} <span className="font-normal opacity-80">(Shift+C)</span></button><button type="button" className="rounded-lg bg-white px-3 py-2 text-xs font-bold text-teal-900 ring-1 ring-teal-700/25 disabled:cursor-not-allowed disabled:opacity-40" disabled={!Object.keys(capturedPoses).length} onClick={exportCapturedPoses}>Export JSON <span className="font-normal opacity-70">(Shift+E)</span></button></div></div><div className="mt-3 flex flex-wrap gap-2">{POSITIONS.map((position, index) => <button key={position} type="button" className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold ${index === targetIndex ? 'bg-teal-800 text-white' : 'bg-white text-teal-900 ring-1 ring-teal-700/20'}`} onClick={() => selectTestPose(index)}>{index + 1}. {position.replace('_', ' ')}{capturedPoses[position] ? ' ✓' : ''}</button>)}</div></div>}

      {debugAngleMode && <div className="overflow-x-auto rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-4 text-xs text-slate-700" aria-label="Temporary joint angle debugging"><p className="font-semibold text-slate-900">Tracking debug</p><div className="mt-2 grid gap-1 sm:grid-cols-2 lg:grid-cols-4"><span>Target: <strong>{positionLabel(target)}</strong></span><span>Detected: <strong>{positionLabel(holdDebug.detected)}</strong></span><span>Similarity: <strong>{holdDebug.similarity}%</strong></span><span>Tracking valid: <strong>{holdDebug.trackingValid ? 'yes' : 'no'}</strong></span><span>Hold eligible: <strong>{holdDebug.eligible ? 'yes' : 'no'}</strong></span><span>Elapsed: <strong>{Math.round(holdDebug.elapsedMs)} ms</strong></span><span className="sm:col-span-2">Timer: <strong>{holdDebug.blockedReason}</strong></span></div><p className="mt-3 font-semibold text-slate-900">Angles · included/raw → flexion</p><p className="mt-1 text-slate-500">MediaPipe world landmarks: 0° flexion is a straight joint; 180° is fully folded. MCP uses wrist → MCP → PIP, PIP uses MCP → PIP → DIP, DIP uses PIP → DIP → tip.</p><table className="mt-3 min-w-full text-left"><thead><tr className="border-b border-slate-200"><th className="py-1 pr-4">Finger</th><th className="py-1 pr-4">MCP</th><th className="py-1 pr-4">PIP</th><th className="py-1">DIP</th></tr></thead><tbody>{DEBUG_FINGERS.map((finger) => { const angles = analysis?.angles.fingers[finger]; const format = (value: number | null | undefined) => value == null ? '—' : `${Math.round(180 - value)}° → ${Math.round(value)}°`; return <tr key={finger} className="border-b border-slate-100"><th className="py-1 pr-4 capitalize">{finger}</th><td className="py-1 pr-4">{format(angles?.mcp)}</td><td className="py-1 pr-4">{format(angles?.pip)}</td><td className="py-1">{format(angles?.dip)}</td></tr> })}</tbody></table></div>}

      <ArduinoWearablePanel wearable={wearable} />

      <div className="grid items-stretch gap-4 xl:grid-cols-3">
        <HandTrackingPreview autoStart onFrame={handleFrame} jointColors={analysis?.jointColors} />
        <Hand3DView hand={trackedHand} variant="live" jointColors={analysis?.jointColors} />
        <Hand3DView hand={referenceHand} variant="reference" fitKey={`${target}-${capturedPoses[target] ? 'captured' : 'generated'}`} replayToken={replayToken} replayFrom={replayFrom} onReplay={() => setReplayToken((value) => value + 1)} />
      </div>

      <div className="grid gap-4 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-teal-900/5 lg:grid-cols-[0.7fr_1.25fr_1.6fr]" aria-live="polite">
        <div className="rounded-xl bg-teal-50 p-4"><p className="text-xs font-bold uppercase tracking-[0.16em] text-teal-700">Form score</p><p className="mt-1 text-4xl font-semibold tracking-tight text-teal-950">{analysis ? `${analysis.score}%` : '—'}</p><p className="mt-1 text-xs text-slate-500">Prototype guidance score</p></div>
        <div className="p-1"><div className="flex items-center justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-[0.16em] text-slate-500">Hold progress</p><p className="mt-1 text-lg font-semibold text-teal-950">{holdLabel}</p></div><span className="text-sm font-semibold text-teal-800">{detectedLabel}</span></div><div className="mt-3 h-3 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-teal-600 transition-[width]" style={{ width: `${holdProgress * 100}%` }} /></div><p className="mt-2 text-xs text-slate-500">Hold only advances while the target position is stable and tracking is active.</p></div>
        <div className="border-t border-teal-900/10 pt-3 lg:border-l lg:border-t-0 lg:pl-5 lg:pt-1"><div className="flex items-center gap-2"><span className={`h-2.5 w-2.5 rounded-full ${trackingColour}`} /><p className="font-semibold text-teal-950">{trackingLabel}</p></div><ul className="mt-2 space-y-1 text-sm text-slate-600">{feedback.map((item) => <li key={item}>• {item}</li>)}</ul><p className="mt-3 text-xs text-slate-500">Repetitions {repetitions} · Position holds {positionHolds} · Sequence {Math.min(completedSequences + 1, targetSequences)} / {targetSequences}</p></div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white px-4 py-3 shadow-sm ring-1 ring-teal-900/5">
        <div className="flex flex-wrap gap-1.5" aria-label="Exercise progress">
          {POSITIONS.map((position, index) => <span key={position} className={`rounded-full px-2.5 py-1.5 text-xs font-semibold ${index === targetIndex ? 'bg-teal-800 text-white' : index < targetIndex ? 'bg-teal-100 text-teal-800' : 'bg-slate-100 text-slate-500'}`}>{index + 1}. {position.replace('_', ' ')}</span>)}
        </div>
        <button type="button" className="rounded-xl bg-teal-800 px-4 py-2.5 text-sm font-bold text-white hover:bg-teal-900" onClick={() => void handleFinish()}>Finish exercise</button>
      </div>
      <p className="text-center text-xs text-slate-500">Prototype movement guidance — not a clinical measurement. Stop if you feel pain.</p>
    </section>
  )
}
