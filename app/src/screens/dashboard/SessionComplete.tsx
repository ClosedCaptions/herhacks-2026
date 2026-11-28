import { useEffect, useState } from 'react'
import { getCoachFeedback, getSafetyFlag, positionLabel } from '../../coach/coach'
import {
  DEFAULT_THRESHOLDS,
  JOINT_NAMES,
  STATUS_TEXT,
  aimText,
  checkPosition,
  directionText,
  hasAngles,
  loadThresholds,
  type JointCheck,
  type Thresholds,
} from '../../coach/thresholds'
import { customExerciseId } from '../../data/customSession'
import { isPinchSession } from '../../data/pinchSession'
import { FindCare } from './FindCare'
import { getCustomExercises, getSessions } from '../../data/storage'
import type { CoachFeedback, Session, Symptoms } from '../../shared/types'

export interface SessionCompleteProps {
  session: Session
  /** Opens the Find care tab. */
  onFindCare?: () => void
}

function summaryText(joints: JointCheck[]): string {
  const bad = joints.filter((j) => j.status !== 'ok')
  if (!bad.length) return 'All parts of your fingers were in the right position.'
  const names = bad.map((j) => JOINT_NAMES[j.joint].name.toLowerCase())
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
  return `Most to work on: ${list}.`
}

const SYMPTOM_ROWS: { key: 'tingling' | 'numbness' | 'pain'; label: string }[] = [
  { key: 'tingling', label: 'Tingling' },
  { key: 'numbness', label: 'Numbness' },
  { key: 'pain', label: 'Pain' },
]

function SymptomChange({ before, after }: { before?: Symptoms; after?: Symptoms }) {
  if (!before && !after) {
    return <p className="text-lg text-slate-700">No symptom check-in was recorded for this session.</p>
  }
  return (
    <ul className="grid gap-3 sm:grid-cols-3">
      {SYMPTOM_ROWS.map(({ key, label }) => (
        <li key={key} className="rounded-2xl bg-teal-50 p-4 text-lg text-teal-950">
          <span className="block font-semibold">{label}</span>
          {before && after ? `${before[key]} → ${after[key]}` : `${(before ?? after)![key]} / 10`}
        </li>
      ))}
    </ul>
  )
}

export function SessionComplete({ session, onFindCare }: SessionCompleteProps) {
  const [feedback, setFeedback] = useState<CoachFeedback | null>(null)
  const [thresholds, setThresholds] = useState<Thresholds>(DEFAULT_THRESHOLDS)

  useEffect(() => {
    let cancelled = false
    loadThresholds().then((t) => !cancelled && setThresholds(t))
    return () => {
      cancelled = true
    }
  }, [])

  // Include this session even if it has not been saved yet.
  const saved = getSessions()
  const all = saved.some((s) => s.id === session.id) ? saved : [...saved, session]
  const safety = getSafetyFlag(all)

  useEffect(() => {
    let cancelled = false
    getCoachFeedback(session, all)
      .then((f) => !cancelled && setFeedback(f))
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.id])

  const positions = session.positions ?? []
  const customId = customExerciseId(session.id)
  const customName = customId ? getCustomExercises().find((e) => e.id === customId)?.name ?? 'Your own exercise' : null

  return (
    <section className="space-y-6">
      <div className="rounded-3xl bg-white p-6 shadow-sm ring-1 ring-teal-900/5 sm:p-10">
        <p className="text-base font-semibold uppercase tracking-[0.18em] text-teal-800">Complete</p>
        <h2 className="mt-2 text-3xl font-semibold text-teal-950">Session complete. Well done!</h2>
        <p className="mt-3 text-xl text-slate-800">
          {session.repetitions} repetitions · overall form {Math.round(session.formScore)}/100
        </p>
        {session.grip && (
          <p className="mt-1 text-lg text-slate-700">
            Pinch: strongest {session.grip.maximumIndex.toFixed(1)}
            {session.grip.averageIndex != null && ` · average ${session.grip.averageIndex.toFixed(1)}`}
          </p>
        )}

        {isPinchSession(session.id) ? (
          <>
            <h3 className="mt-8 text-xl font-semibold text-teal-950">Pinch strength</h3>
            <p className="mt-2 text-lg text-slate-800">
              You held the green zone for {Math.round(session.formScore)}% of your pinching time, over {session.repetitions} repetitions.
              Compare sessions using the same sensor setup.
            </p>
          </>
        ) : customName ? (
          <>
            <h3 className="mt-8 text-xl font-semibold text-teal-950">Your exercise: {customName}</h3>
            <p className="mt-2 text-lg text-slate-800">
              Your hand matched the target pose by {Math.round(session.formScore)}% on average
              {session.repetitions ? `, over ${session.repetitions} held repetition${session.repetitions === 1 ? '' : 's'}.` : '.'}
            </p>
          </>
        ) : (
          <>
        <h3 className="mt-8 text-xl font-semibold text-teal-950">How each position went</h3>
        <p className="mt-1 text-base text-slate-700">
          The form score (0–100) shows how closely your hand matched each position. Below it, we check how much each
          part of your fingers bent. 0° means perfectly straight, and a bigger number means more bend.
        </p>
        {positions.length ? (
          <ul className="mt-3 space-y-3">
            {positions.map((p) => (
              <li key={p.position} className="rounded-2xl bg-teal-50 p-4">
                <div className="flex items-baseline justify-between gap-4 text-lg text-teal-950">
                  <span className="font-semibold">{positionLabel(p.position)}</span>
                  <span>
                    {p.repetitions} {p.repetitions === 1 ? "repetition" : "repetitions"} · form score {Math.round(p.formScore)}
                  </span>
                </div>
                <div
                  className="mt-2 h-3 overflow-hidden rounded-full bg-teal-200"
                  role="img"
                  aria-label={`Form score ${Math.round(p.formScore)} out of 100`}
                >
                  <div className="h-full rounded-full bg-teal-700" style={{ width: `${Math.min(100, Math.max(0, p.formScore))}%` }} />
                </div>
                {hasAngles(p.rangeOfMotion) &&
                  (() => {
                    const check = checkPosition(thresholds, p.position, p.rangeOfMotion)
                    return (
                      <div className="mt-3">
                        <p className="text-base font-semibold text-teal-950">
                          Hand position accuracy: {check.matchScore}%
                        </p>
                        <p className="text-base text-slate-700">{summaryText(check.joints)}</p>
                        <ul className="mt-2 grid gap-2 sm:grid-cols-3">
                          {check.joints.map((j) => {
                            const st = STATUS_TEXT[j.status]
                            const dir = directionText(j.value, j.rule)
                            return (
                              <li key={j.joint} className={`rounded-xl p-3 text-base ${st.cls}`}>
                                <span className="block font-semibold">
                                  {st.icon} {JOINT_NAMES[j.joint].name}: {st.label}
                                </span>
                                <span className="block text-sm opacity-90">{JOINT_NAMES[j.joint].where}</span>
                                <span className="mt-1 block">
                                  Yours: {Math.round(j.value)}° bend{dir && ` (${dir.toLowerCase()})`}
                                </span>
                                <span className="block">{aimText(j.rule)}</span>
                              </li>
                            )
                          })}
                        </ul>
                        {check.cue && <p className="mt-2 text-base text-slate-800">Tip: {check.cue}.</p>}
                      </div>
                    )
                  })()}
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-3 text-lg text-slate-700">No position details were recorded.</p>
        )}

          </>
        )}

        <h3 className="mt-8 text-xl font-semibold text-teal-950">How you felt (before → after)</h3>
        <div className="mt-3">
          <SymptomChange before={session.symptomsBefore} after={session.symptomsAfter} />
        </div>
      </div>

      <div className="rounded-3xl bg-white p-6 shadow-sm ring-1 ring-teal-900/5 sm:p-10" aria-live="polite">
        <h3 className="flex flex-wrap items-center gap-3 text-xl font-semibold text-teal-950">
          Your coach says
          {feedback?.source === 'gemini' && (
            <span className="rounded-full bg-teal-100 px-3 py-1 text-base font-medium text-teal-900">✨ AI coach</span>
          )}
        </h3>
        {feedback ? (
          <div className="mt-3 space-y-3 text-lg text-slate-800">
            <p>{feedback.summary}</p>
            <p>
              <strong className="text-teal-900">Win: </strong>
              {feedback.win}
            </p>
            <p>
              <strong className="text-teal-900">Focus next: </strong>
              {feedback.focus_next}
            </p>
            <p>
              <strong className="text-teal-900">Symptoms: </strong>
              {feedback.symptom_trend}
            </p>
            <p className="font-medium text-teal-900">{feedback.encouragement}</p>
          </div>
        ) : (
          <p className="mt-3 text-lg text-slate-600">Preparing your feedback…</p>
        )}
      </div>

      {safety && (
        <div role="note" className="rounded-3xl border-2 border-orange-400 bg-orange-50 p-6 sm:p-8">
          <h3 className="text-xl font-semibold text-orange-900">Worth a conversation with a professional</h3>
          <p className="mt-2 text-lg text-orange-950">{safety}</p>
          {onFindCare ? (
            <button
              type="button"
              className="mt-4 rounded-2xl bg-orange-700 px-6 py-4 text-lg font-semibold text-white hover:bg-orange-800 focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
              onClick={onFindCare}
            >
              Find care near me
            </button>
          ) : (
            <FindCare compact />
          )}
        </div>
      )}

      <p className="px-2 text-base text-slate-600">
        This app offers general exercise guidance only. It is not medical advice and cannot diagnose or treat any
        condition. Talk to a doctor or hand therapist about your symptoms.
      </p>
    </section>
  )
}
