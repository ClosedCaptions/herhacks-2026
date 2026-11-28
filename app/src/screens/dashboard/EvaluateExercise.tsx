import { useEffect, useRef, useState } from 'react'
import { evaluateExercise, positionLabel, type Evaluation, type ExerciseChoice } from '../../coach/coach'
import { POSITIONS } from '../../data/csv'
import type { Session } from '../../shared/types'

export interface EvaluateExerciseProps {
  sessions: Session[]
}

const bigBtn =
  'rounded-2xl px-6 py-4 text-lg font-semibold focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-teal-700'

/** Pick one of the built-in exercises (or all) and get feedback on how it is going. */
export function EvaluateExercise({ sessions }: EvaluateExerciseProps) {
  const [choice, setChoice] = useState<ExerciseChoice>('ALL')
  const [evaluation, setEvaluation] = useState<Evaluation | null>(null)
  const [evaluating, setEvaluating] = useState(false)
  const token = useRef(0)

  // Drop a stale evaluation when the data or the chosen exercise changes.
  useEffect(() => {
    token.current++
    setEvaluation(null)
    setEvaluating(false)
  }, [choice, sessions])

  async function evaluate() {
    const mine = ++token.current
    setEvaluating(true)
    const result = await evaluateExercise(sessions, choice)
    if (mine === token.current) {
      setEvaluation(result)
      setEvaluating(false)
    }
  }

  if (!sessions.length) return null
  const exercises = POSITIONS.filter((p) => sessions.some((s) => s.positions.some((x) => x.position === p)))

  return (
    <section className="rounded-3xl bg-white p-6 shadow-sm ring-1 ring-teal-900/5 sm:p-8">
      <h3 className="text-2xl font-semibold text-teal-950">Evaluate an exercise</h3>
      <p className="mt-1 text-lg text-slate-700">Choose an exercise and get feedback on how it is going.</p>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <label htmlFor="eval-exercise" className="sr-only">
          Exercise
        </label>
        <select
          id="eval-exercise"
          value={choice}
          onChange={(e) => setChoice(e.target.value as ExerciseChoice)}
          className="rounded-2xl bg-white px-4 py-4 text-lg font-semibold text-teal-900 ring-2 ring-teal-700/40 focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
        >
          <option value="ALL">All exercises</option>
          {exercises.map((p) => (
            <option key={p} value={p}>
              {positionLabel(p)}
            </option>
          ))}
        </select>
        <button
          type="button"
          disabled={evaluating}
          className={`${bigBtn} bg-orange-700 text-white hover:bg-orange-800 disabled:opacity-60`}
          onClick={evaluate}
        >
          {evaluating ? 'Evaluating…' : 'Evaluate me'}
        </button>
      </div>

      <div aria-live="polite">
        {evaluation && (
          <div className="mt-5 rounded-2xl bg-teal-50 p-5 text-lg text-teal-950">
            <p className="flex flex-wrap items-center gap-3 text-xl font-semibold">
              {evaluation.headline}
              {evaluation.source === 'gemini' && (
                <span className="rounded-full bg-white px-3 py-1 text-base font-medium text-teal-900">✨ AI coach</span>
              )}
            </p>
            <ul className="mt-3 list-disc space-y-1 pl-6">
              {evaluation.details.map((d) => (
                <li key={d}>{d}</li>
              ))}
            </ul>
            <p className="mt-4 rounded-xl bg-white p-4">
              <strong>Next step: </strong>
              {evaluation.next_step}
            </p>
          </div>
        )}
      </div>
    </section>
  )
}
