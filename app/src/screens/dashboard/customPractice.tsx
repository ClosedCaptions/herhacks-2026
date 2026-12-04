import { useRef, useState } from 'react'
import { flexionAngles } from '../../coach/fingerAngles'
import {
  FINGER_KEYS,
  FINGER_NAMES,
  JOINT_NAMES,
  STATUS_TEXT,
  aimText,
  checkFingers,
  checkThumb,
  directionText,
  thumbState,
  type ThumbPose,
} from '../../coach/thresholds'
import type { CustomExercise, FingerKey, JointAngles } from '../../data/storage'
import { HAND_LANDMARK, angleDegrees, calculateFingerAngles, distance3D } from '../../tracking'
import type { HandPoint, HandTrackingFrame, TrackedHand } from '../../tracking'

/** Shared by the Dashboard's "Practice with camera" and the guided custom-exercise session. */

export const CLOSE_BAND = 15

type Fingers = Record<FingerKey, JointAngles>
type Measured = { fingers: Fingers; thumb: ThumbPose }

/** Thumb reach (tip to little-finger base over palm length, as in the thresholds sheet) and tip bend. */
function measureThumb(lm: HandPoint[]): ThumbPose {
  const palm = distance3D(lm[HAND_LANDMARK.WRIST], lm[HAND_LANDMARK.MIDDLE_MCP]) || 1
  const reach = distance3D(lm[HAND_LANDMARK.THUMB_TIP], lm[HAND_LANDMARK.PINKY_MCP]) / palm
  const ip = Math.max(0, 180 - angleDegrees(lm[HAND_LANDMARK.THUMB_MCP], lm[HAND_LANDMARK.THUMB_IP], lm[HAND_LANDMARK.THUMB_TIP]))
  return { reach, ip }
}

export function useCustomTracking(exercise: CustomExercise) {
  const [measured, setMeasured] = useState<Measured | null>(null)
  const [liveHand, setLiveHand] = useState<TrackedHand | null>(null)
  const smooth = useRef<Measured | null>(null)
  const lastUpdate = useRef(0)

  const onFrame = (frame: HandTrackingFrame) => {
    setLiveHand(frame.hands[0] ?? null) // every frame, so the 3D hand moves smoothly
    const now = performance.now()
    if (now - lastUpdate.current < 150) return
    lastUpdate.current = now
    const hand = frame.hands[0]
    if (!hand) {
      smooth.current = null
      return setMeasured(null)
    }
    const lm = hand.worldLandmarks.length === 21 ? hand.worldLandmarks : hand.landmarks
    const a = calculateFingerAngles(lm)
    const bends = flexionAngles(lm)
    if (!a.valid || !bends) return setMeasured(null)
    const next = {} as Fingers
    for (const f of FINGER_KEYS) {
      const prev = smooth.current?.fingers[f]
      const v = bends[f]
      next[f] = prev ? { mcp: prev.mcp * 0.5 + v.mcp * 0.5, pip: prev.pip * 0.5 + v.pip * 0.5, dip: prev.dip * 0.5 + v.dip * 0.5 } : v
    }
    const rawThumb = measureThumb(lm)
    const pt = smooth.current?.thumb
    const thumb = pt ? { reach: pt.reach * 0.5 + rawThumb.reach * 0.5, ip: pt.ip * 0.5 + rawThumb.ip * 0.5 } : rawThumb
    smooth.current = { fingers: next, thumb }
    setMeasured({ fingers: next, thumb })
  }

  const check = measured ? checkFingers(exercise.rules, measured.fingers, CLOSE_BAND) : null
  const thumbCheck = measured ? checkThumb(exercise.thumb, measured.thumb, CLOSE_BAND) : null
  /** Overall match, 0-100: the four fingers and the thumb count equally. */
  const overall = check && thumbCheck ? Math.round((check.matchScore * 4 + thumbCheck.matchScore) / 5) : 0

  // Colour each tracked joint on the camera view: green = on target, amber = close, coral = off.
  const jointColors: Record<number, string> = {}
  if (check) {
    const COLORS = { ok: '#2eae75', close: '#d49322', off: '#e0533d' }
    const START: Record<FingerKey, number> = { index: 5, middle: 9, ring: 13, little: 17 }
    for (const fc of check.fingers) fc.joints.forEach((j, i) => (jointColors[START[fc.finger] + i] = COLORS[j.status]))
  }

  return { measured, liveHand, check, thumbCheck, overall, jointColors, onFrame }
}

export type CustomTracking = ReturnType<typeof useCustomTracking>

/** Match percentage plus a plain-language status for each finger and the thumb. */
export function CustomFeedback({ exercise, tracking }: { exercise: CustomExercise; tracking: CustomTracking }) {
  const { check, thumbCheck, overall } = tracking
  return (
    <div aria-live="polite" className="rounded-2xl bg-white p-4 ring-1 ring-teal-900/10">
      {!check ? (
        <p className="text-lg text-slate-700">Hold one hand in view of the camera to get feedback.</p>
      ) : (
        <>
          <p className="text-xl font-semibold text-teal-950">Match: {overall}%</p>
          <ul className="mt-3 space-y-2">
            {check.fingers.map((fc) => {
              const off = fc.joints.filter((j) => j.status !== 'ok')
              const worst = fc.joints.some((j) => j.status === 'off') ? 'off' : off.length ? 'close' : 'ok'
              const st = STATUS_TEXT[worst]
              return (
                <li key={fc.finger} className={`rounded-xl p-3 text-base ${st.cls}`}>
                  <span className="block font-semibold">
                    {st.icon} {FINGER_NAMES[fc.finger]}: {st.label}
                  </span>
                  {off.map((j) => {
                    const dir = directionText(j.value, j.rule)
                    return (
                      <span key={j.joint} className="block">
                        {JOINT_NAMES[j.joint].name}: {Math.round(j.value)}° bend{dir && ` (${dir.toLowerCase()})`} · {aimText(j.rule)}
                        {exercise.jointTips[j.joint] && <strong> · {exercise.jointTips[j.joint]}</strong>}
                      </span>
                    )
                  })}
                </li>
              )
            })}
            {thumbCheck && <ThumbRow target={exercise.thumb} check={thumbCheck} tip={exercise.jointTips.thumb} />}
          </ul>
        </>
      )}
    </div>
  )
}

function ThumbRow({ target, check, tip }: { target: ThumbPose; check: ReturnType<typeof checkThumb>; tip?: string }) {
  const off = check.reach.status !== 'ok' || check.ip.status !== 'ok'
  const worst = check.reach.status === 'off' || check.ip.status === 'off' ? 'off' : off ? 'close' : 'ok'
  const st = STATUS_TEXT[worst]
  const now: ThumbPose = { reach: check.reach.value, ip: check.ip.value }
  const dir = directionText(check.ip.value, check.ip.rule)
  return (
    <li className={`rounded-xl p-3 text-base ${st.cls}`}>
      <span className="block font-semibold">
        {st.icon} Thumb: {st.label}
      </span>
      {check.reach.status !== 'ok' && (
        <span className="block">
          Position: yours is {thumbState({ ...now, ip: 0 })} · aim: {thumbState({ ...target, ip: 0 })}
        </span>
      )}
      {check.ip.status !== 'ok' && (
        <span className="block">
          Thumb tip: {Math.round(check.ip.value)}° bend{dir && ` (${dir.toLowerCase()})`} · {aimText(check.ip.rule)}
        </span>
      )}
      {off && tip && <strong className="block">{tip}</strong>}
    </li>
  )
}
