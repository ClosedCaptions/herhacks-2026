import { memo, useEffect, useRef, useState } from 'react'
import { DemoHand } from '../../coach/DemoHand'
import { MAX_RAW } from '../../hardware/device'
import { useHardware } from '../../hardware/HardwareProvider'
import { ArduinoWearablePanel } from '../../hardware'
import type { PinchResult } from '../../data/pinchSession'

/**
 * Thumb–index pinch strength. Carpal tunnel weakens the thumb and index finger first, so a pinch
 * measures the muscles that are affected. The sensor is used only through useHardware().
 */

const REPS = 5
const HOLD_MS = 3000
const REST_MS = 3000
const CALIBRATE_MS = 4000
const MIN_CALIBRATION_RAW = 100
const ZONE_LOW = 50
const ZONE_HIGH = 70
const RELAXED_BELOW = 15
const EMA_ALPHA = 0.3
const TICK_MS = 50 // about 20 updates a second

type Stage = 'setup' | 'calibrate' | 'exercise'
type CalPhase = 'intro' | 'running' | 'low'
type RepPhase = 'pinch' | 'relax' | 'rest'

interface View {
  stage: Stage
  cal: CalPhase
  calLeftMs: number
  pct: number
  rep: number
  phase: RepPhase
  holdMs: number
  restMs: number
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n))
const lerp = (a: number, b: number, t: number) => a + (b - a) * t

/**
 * Hand pose for a pinch of strength p (0 relaxed … 1 full pinch).
 *
 * A pinch is not a hook: the index finger stays mostly extended and only
 * closes enough for the thumb tip to meet it. The other fingers remain softly
 * flexed for support. `thumbTouch` is consumed by DemoHand's forward-
 * kinematic thumb path, so the contact point moves continuously with sensor
 * pressure instead of jumping between two poses.
 */
function pinchPose(p: number) {
  const a = (mcp: number, pip: number, dip: number) => ({ mcp: Math.round(mcp), pip: Math.round(pip), dip: Math.round(dip) })
  return {
    fingers: {
      // Keep the index recognizable as the pinch finger. The thumb does the
      // majority of the closing motion; bending the index like a hook made
      // the demo disagree with the physical pinch being measured.
      index: a(lerp(4, 22, p), lerp(6, 28, p), lerp(3, 16, p)),
      middle: a(lerp(10, 18, p), lerp(14, 22, p), lerp(8, 12, p)),
      ring: a(lerp(14, 22, p), lerp(18, 26, p), lerp(10, 14, p)),
      little: a(lerp(18, 26, p), lerp(22, 30, p), lerp(12, 16, p)),
    },
    // DemoHand moves the thumb onto the index fingertip as touch goes from 0
    // to 1. A slightly open starting reach keeps the thumb visible at rest.
    thumb: { reach: 0.7, ip: lerp(0, 12, p) },
    touch: Math.round(p * 100) / 100,
  }
}

const PinchHand = memo(function PinchHand({ pct }: { pct: number }) {
  const progress = clamp(pct / 100, 0, 1)
  const pose = pinchPose(progress)
  return <DemoHand fixed={{ cam: [-3.4, 1.5, 2.8] }} custom={{ name: progress > 0.08 ? 'Pinching now' : 'Relaxed hand', fingers: pose.fingers, thumb: pose.thumb, thumbTouch: pose.touch, tip: progress > 0.08 ? 'The thumb and index finger move together with your pressure.' : 'Pinch the sensor gently between your thumb and index finger.' }} />
})

function Gauge({ pct }: { pct: number }) {
  const shown = clamp(pct, 0, 100)
  const label = pct < ZONE_LOW ? 'Too soft' : pct <= ZONE_HIGH ? 'In the zone' : 'Too hard'
  return (
    <div className="flex items-end gap-6">
      <div className="relative h-80 w-24 overflow-hidden rounded-2xl bg-slate-200 ring-1 ring-slate-300" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)} aria-label="Pinch strength as a percent of your maximum">
        <div className="absolute inset-x-0 bottom-0 bg-slate-300" style={{ height: `${ZONE_LOW}%` }} />
        <div className="absolute inset-x-0 bg-green-500/80" style={{ bottom: `${ZONE_LOW}%`, height: `${ZONE_HIGH - ZONE_LOW}%` }} />
        <div className="absolute inset-x-0 bg-orange-400/80" style={{ bottom: `${ZONE_HIGH}%`, height: `${100 - ZONE_HIGH}%` }} />
        <div className="absolute inset-x-0 h-1.5 -translate-y-1/2 bg-teal-950 shadow" style={{ bottom: `${shown}%` }} />
        <span className="absolute bottom-[50%] right-1 text-xs font-bold text-slate-700">50</span>
        <span className="absolute bottom-[70%] right-1 text-xs font-bold text-slate-700">70</span>
      </div>
      <div>
        <p className="text-6xl font-bold tabular-nums text-teal-950">{Math.round(pct)}%</p>
        <p className="mt-1 text-xl font-semibold text-slate-800">{label}</p>
        <p className="mt-1 text-sm text-slate-600">of your maximum pinch</p>
      </div>
    </div>
  )
}

function HoldTimer({ holdMs }: { holdMs: number }) {
  const r = 52
  const c = 2 * Math.PI * r
  const left = Math.max(0, Math.ceil((HOLD_MS - holdMs) / 1000))
  return (
    <div className="relative h-32 w-32" role="timer" aria-label={`${left} seconds of hold left`}>
      <svg viewBox="0 0 120 120" className="h-32 w-32 -rotate-90">
        <circle cx="60" cy="60" r={r} fill="none" stroke="#e2e8f0" strokeWidth="10" />
        <circle cx="60" cy="60" r={r} fill="none" stroke="#15803d" strokeWidth="10" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - clamp(holdMs / HOLD_MS, 0, 1))} />
      </svg>
      <span className="absolute inset-0 flex flex-col items-center justify-center text-teal-950">
        <span className="text-3xl font-bold tabular-nums">{left}</span>
        <span className="text-xs font-semibold uppercase tracking-wide text-slate-600">sec hold</span>
      </span>
    </div>
  )
}

const bigBtn =
  'rounded-xl px-6 py-4 text-xl font-semibold text-white focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-teal-700'

export interface PinchProps {
  onComplete: (result: PinchResult) => void
  onExit: () => void
}

export function Pinch({ onComplete, onExit }: PinchProps) {
  const hw = useHardware()
  // 'connected' means the sensor is there and sending readings. A real sensor that goes quiet counts as disconnected.
  const hasSensor = hw.status !== 'none'
  const connected = hasSensor && !hw.stale

  const [view, setView] = useState<View>({ stage: 'setup', cal: 'intro', calLeftMs: CALIBRATE_MS, pct: 0, rep: 1, phase: 'pinch', holdMs: 0, restMs: 0 })

  // Everything the 20 fps loop changes lives in one ref, so a re-render never loses a rep.
  const s = useRef({
    stage: 'setup' as Stage,
    cal: 'intro' as CalPhase,
    calElapsed: 0,
    calMax: 0,
    smooth: 0,
    haveReading: false,
    max: 0,
    rep: 1,
    phase: 'pinch' as RepPhase,
    holdMs: 0,
    holdStarted: false,
    restMs: 0,
    zoneSum: 0,
    zoneN: 0,
    zoneMs: 0,
    activeMs: 0,
    startedAt: 0,
    last: 0,
    finished: false,
  })
  const connectedRef = useRef(connected)
  connectedRef.current = connected
  const hwRef = useRef(hw)
  hwRef.current = hw
  const onCompleteRef = useRef(onComplete)
  onCompleteRef.current = onComplete

  // Smooth the raw sensor reading with an exponential moving average.
  const { subscribe } = hw
  useEffect(
    () =>
      subscribe((raw) => {
        const st = s.current
        const v = clamp(raw, 0, MAX_RAW)
        st.smooth = st.haveReading ? EMA_ALPHA * v + (1 - EMA_ALPHA) * st.smooth : v
        st.haveReading = true
      }),
    [subscribe],
  )

  useEffect(() => {
    s.current.last = performance.now()
    const timer = setInterval(() => {
      const st = s.current
      const now = performance.now()
      const dt = Math.min(200, now - st.last)
      st.last = now
      if (!connectedRef.current) {
        st.haveReading = false // start fresh after a reconnect
        return
      }

      if (st.stage === 'calibrate' && st.cal === 'running') {
        st.calMax = Math.max(st.calMax, st.smooth)
        st.calElapsed += dt
        if (st.calElapsed >= CALIBRATE_MS) {
          if (st.calMax < MIN_CALIBRATION_RAW) {
            st.cal = 'low'
          } else {
            st.max = st.calMax
            st.stage = 'exercise'
            st.startedAt = Date.now()
          }
        }
      } else if (st.stage === 'exercise' && !st.finished) {
        const pct = (st.smooth / st.max) * 100
        if (st.phase === 'pinch') {
          st.activeMs += dt
          if (pct >= ZONE_LOW && pct <= ZONE_HIGH) {
            if (!st.holdStarted) {
              st.holdStarted = true
              hwRef.current.pattern('HOLD_START')
            }
            st.holdMs += dt
            st.zoneMs += dt
            st.zoneSum += st.smooth
            st.zoneN += 1
            if (st.holdMs >= HOLD_MS) {
              hwRef.current.pattern('SUCCESS')
              st.phase = 'relax'
            }
          }
        } else if (st.phase === 'relax') {
          if (pct < RELAXED_BELOW) {
            st.phase = 'rest'
            st.restMs = 0
          }
        } else {
          st.restMs += dt
          if (st.restMs >= REST_MS) {
            if (st.rep >= REPS) {
              st.finished = true
              const index = (raw: number) => Math.round((raw / MAX_RAW) * 1000) / 10
              onCompleteRef.current({
                maximumIndex: index(st.max),
                averageIndex: st.zoneN ? index(st.zoneSum / st.zoneN) : undefined,
                repetitions: REPS,
                accuracy: st.activeMs ? Math.round((st.zoneMs / st.activeMs) * 100) : 0,
                durationSeconds: Math.round((Date.now() - st.startedAt) / 1000),
              })
            } else {
              st.rep += 1
              st.phase = 'pinch'
              st.holdMs = 0
              st.holdStarted = false
            }
          }
        }
      }

      setView({
        stage: st.stage,
        cal: st.cal,
        calLeftMs: Math.max(0, CALIBRATE_MS - st.calElapsed),
        pct: st.max ? (st.smooth / st.max) * 100 : (st.smooth / MAX_RAW) * 100,
        rep: st.rep,
        phase: st.phase,
        holdMs: st.holdMs,
        restMs: st.restMs,
      })
    }, TICK_MS)
    return () => clearInterval(timer)
  }, [])

  const startCalibration = () => {
    const st = s.current
    st.stage = 'calibrate'
    st.cal = 'running'
    st.calElapsed = 0
    st.calMax = 0
  }

  const card = 'rounded-3xl bg-white p-6 shadow-sm ring-1 ring-teal-900/5 sm:p-10'
  const exit = (
    <button type="button" className="text-lg font-semibold text-teal-800 underline underline-offset-4" onClick={onExit}>
      Stop and go back
    </button>
  )

  // a) No sensor yet.
  if (!hasSensor && view.stage === 'setup') {
    return (
      <section className={card}>
        <ArduinoWearablePanel wearable={hw.wearable} />
        <p className="text-base font-semibold uppercase tracking-[0.18em] text-teal-800">Pinch strength</p>
        <h2 className="mt-2 text-3xl font-semibold text-teal-950">Connect a sensor first</h2>
        <p className="mt-3 max-w-2xl text-xl text-slate-800">
          This exercise reads the optional handheld pinch sensor. Plug in your Arduino and click “Connect Arduino”, or use the simulated sensor for a software-only demo.
        </p>
        <div className="mt-6 flex flex-wrap items-center gap-6">
          <button
            type="button"
            className={`${bigBtn} bg-teal-800 hover:bg-teal-900 disabled:opacity-40`}
            disabled={!hw.arduinoSupported || hw.connecting}
            onClick={() => hw.setMode('arduino')}
          >
            {hw.connecting ? 'Connecting…' : 'Connect Arduino'}
          </button>
          <button type="button" className={`${bigBtn} bg-slate-600 hover:bg-slate-700`} onClick={() => hw.setMode('simulated')}>
            Use simulated sensor
          </button>
          {!hw.arduinoSupported && <p className="w-full text-base text-slate-700">Connecting an Arduino needs Chrome or Edge.</p>}
          {exit}
        </div>
      </section>
    )
  }

  // The sensor went away part-way through.
  if (!connected && view.stage !== 'setup') {
    return (
      <section className={card} role="alert">
        <ArduinoWearablePanel wearable={hw.wearable} />
        <h2 className="text-3xl font-semibold text-teal-950">The sensor was disconnected</h2>
        <p className="mt-3 max-w-2xl text-xl text-slate-800">
          Your exercise is paused. Reconnect the sensor to carry on from where you were.
        </p>
        <div className="mt-6 flex flex-wrap items-center gap-6">
          <button type="button" className={`${bigBtn} bg-teal-800 hover:bg-teal-900`} onClick={hw.reconnect}>
            Reconnect
          </button>
          {exit}
        </div>
      </section>
    )
  }

  const squeezeButton = hw.setSqueeze && (
    <button
      type="button"
      className="select-none rounded-xl bg-orange-700 px-6 py-4 text-lg font-semibold text-white active:bg-orange-800"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId)
        hw.setSqueeze?.(true)
      }}
      onPointerUp={() => hw.setSqueeze?.(false)}
      onPointerCancel={() => hw.setSqueeze?.(false)}
      onKeyDown={(e) => (e.key === ' ' || e.key === 'Enter') && hw.setSqueeze?.(true)}
      onKeyUp={(e) => (e.key === ' ' || e.key === 'Enter') && hw.setSqueeze?.(false)}
    >
      Hold to squeeze (or hold the G key)
    </button>
  )

  // b) Setup instructions.
  if (view.stage === 'setup') {
    return (
      <section className={card}>
        <ArduinoWearablePanel wearable={hw.wearable} />
        <p className="text-base font-semibold uppercase tracking-[0.18em] text-teal-800">Pinch strength</p>
        <h2 className="mt-2 text-3xl font-semibold text-teal-950">Get ready</h2>
        <ul className="mt-5 max-w-2xl space-y-4 text-2xl text-slate-900">
          <li>Rest your forearm on the table, thumb on top. Keep your wrist straight.</li>
          <li>Hold the sensor between the tip of your thumb and the tip of your index finger, like picking up a coin.</li>
          <li className="font-semibold text-orange-700">Stop if you feel tingling, numbness or pain.</li>
        </ul>
        <div className="mt-8 flex flex-wrap items-center gap-6">
          <button type="button" className={`${bigBtn} bg-orange-700 hover:bg-orange-800`} onClick={startCalibration}>
            I’m ready
          </button>
          {exit}
        </div>
      </section>
    )
  }

  // c) Calibration.
  if (view.stage === 'calibrate') {
    const low = view.cal === 'low'
    return (
      <section className={card}>
        <ArduinoWearablePanel wearable={hw.wearable} />
        <p className="text-base font-semibold uppercase tracking-[0.18em] text-teal-800">Step 1 of 2 · Find your maximum</p>
        <h2 className="mt-2 text-3xl font-semibold text-teal-950">
          Pinch as hard as is comfortable — not as hard as possible — and hold for 2 seconds.
        </h2>
        {low ? (
          <p className="mt-4 text-xl font-semibold text-orange-700" role="alert">
            The sensor didn’t feel much — check your hold.
          </p>
        ) : (
          <p className="mt-4 text-4xl font-bold tabular-nums text-teal-950" aria-live="polite">
            {Math.ceil(view.calLeftMs / 1000)} s
          </p>
        )}
        <div className="mt-6 grid items-start gap-8 lg:grid-cols-2">
          <Gauge pct={view.pct} />
          <PinchHand pct={100} />
        </div>
        <div className="mt-6 flex flex-wrap items-center gap-6">
          {low && (
            <button type="button" className={`${bigBtn} bg-orange-700 hover:bg-orange-800`} onClick={startCalibration}>
              Try again
            </button>
          )}
          {squeezeButton}
          {exit}
        </div>
      </section>
    )
  }

  // d) The five reps.
  const inZone = view.pct >= ZONE_LOW && view.pct <= ZONE_HIGH
  let cue = 'Pinch slowly into the green zone'
  if (view.phase === 'pinch') {
    if (view.pct >= ZONE_LOW && view.pct <= ZONE_HIGH) cue = 'Hold it there'
    else if (view.pct > ZONE_HIGH) cue = 'A little softer'
    else if (view.holdMs > 0 || view.pct >= RELAXED_BELOW + 15) cue = 'A little harder'
  } else if (view.phase === 'relax') {
    cue = 'Relax slowly'
  } else {
    cue = `Rest · next rep in ${Math.max(1, Math.ceil((REST_MS - view.restMs) / 1000))}`
  }

  return (
    <section className={card}>
      <ArduinoWearablePanel wearable={hw.wearable} />
      <div className="flex flex-wrap items-center justify-between gap-4">
        <p className="text-base font-semibold uppercase tracking-[0.18em] text-teal-800">Step 2 of 2 · Pinch strength</p>
        <p className="text-2xl font-bold text-teal-950">
          Rep {view.rep} of {REPS}
        </p>
      </div>
      <p className={`mt-3 text-3xl font-semibold ${view.phase === 'pinch' && !inZone && view.holdMs > 0 ? 'text-orange-700' : 'text-teal-950'}`} aria-live="polite">
        {cue}
      </p>
      <div className="mt-6 grid items-center gap-8 lg:grid-cols-[auto_auto_1fr]">
        <Gauge pct={view.pct} />
        <HoldTimer holdMs={view.phase === 'pinch' ? view.holdMs : HOLD_MS} />
        <PinchHand pct={100} />
      </div>
      <div className="mt-6 flex flex-wrap items-center gap-6">
        {squeezeButton}
        <p className="text-base font-semibold text-orange-700">Stop if you feel tingling, numbness or pain.</p>
        {exit}
      </div>
    </section>
  )
}
