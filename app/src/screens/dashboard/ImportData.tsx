import { useCallback, useEffect, useRef, useState } from 'react'
import { evaluateExercise, positionLabel, type Evaluation, type ExerciseChoice } from '../../coach/coach'
import { POSITIONS, sessionsFromCsv, type ImportResult } from '../../data/csv'
import { replaceImported } from '../../data/storage'
import type { Session } from '../../shared/types'

export interface ImportDataProps {
  sessions: Session[]
  onImported: () => void
}

const bigBtn =
  'rounded-2xl px-6 py-4 text-lg font-semibold focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-teal-700'

const SHEET_PATH = 'app/server/data/sessions.csv'

type SheetStatus =
  | { kind: 'loading' }
  | { kind: 'missing' }
  | { kind: 'error'; message: string }
  | { kind: 'loaded'; result: ImportResult; at: Date }

export function ImportData({ sessions, onImported }: ImportDataProps) {
  const [status, setStatus] = useState<SheetStatus>({ kind: 'loading' })

  const [choice, setChoice] = useState<ExerciseChoice>('ALL')
  const [evaluation, setEvaluation] = useState<Evaluation | null>(null)
  const [evaluating, setEvaluating] = useState(false)
  const evalToken = useRef(0)

  // Drop a stale evaluation when the data or the chosen exercise changes.
  useEffect(() => {
    evalToken.current++
    setEvaluation(null)
    setEvaluating(false)
  }, [choice, sessions])

  const onImportedRef = useRef(onImported)
  onImportedRef.current = onImported

  /** Reads the local CSV (through the dev server) and makes stored imports match it. */
  const loadSheet = useCallback(async () => {
    setStatus({ kind: 'loading' })
    try {
      const res = await fetch('/api/local-sheet')
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = (await res.json()) as { exists: boolean; text?: string }
      if (!data.exists || typeof data.text !== 'string') {
        replaceImported([])
        onImportedRef.current()
        return setStatus({ kind: 'missing' })
      }
      const result = sessionsFromCsv(data.text)
      replaceImported(result.sessions)
      onImportedRef.current()
      setStatus({ kind: 'loaded', result, at: new Date() })
    } catch {
      setStatus({ kind: 'error', message: 'Could not reach the local server. Make sure npm run dev is running.' })
    }
  }, [])

  useEffect(() => {
    void loadSheet()
  }, [loadSheet])

  async function evaluate() {
    const token = ++evalToken.current
    setEvaluating(true)
    const e = await evaluateExercise(sessions, choice)
    if (token === evalToken.current) {
      setEvaluation(e)
      setEvaluating(false)
    }
  }

  const exercises = POSITIONS.filter((p) => sessions.some((s) => s.positions.some((x) => x.position === p)))

  return (
    <section className="space-y-8 rounded-3xl bg-white p-6 shadow-sm ring-1 ring-teal-900/5 sm:p-8">
      <div>
        <h3 className="text-2xl font-semibold text-teal-950">Your spreadsheet</h3>
        <p className="mt-1 text-lg text-slate-700">
          The app reads a CSV file stored on this computer. Nothing is uploaded. Save your sheet as <code>{SHEET_PATH}</code>{' '}
          and reload.
        </p>
        <p className="mt-2 text-base text-slate-700">
          Columns: <code>date</code>, <code>exercise</code> ({POSITIONS.join(', ')}), <code>form_score</code> (0–100). Optional:{' '}
          <code>reps</code>, <code>tingling</code>, <code>numbness</code>, <code>pain</code> (0–10), <code>woke_at_night</code>{' '}
          (yes/no), <code>grip_kg</code>. Dates as YYYY-MM-DD or MM/DD/YYYY. See <code>app/server/data/sessions.example.csv</code>.
        </p>

        <div aria-live="polite" className="mt-4 space-y-3 text-lg">
          {status.kind === 'loading' && <p className="text-slate-700">Reading your file…</p>}
          {status.kind === 'missing' && (
            <p className="rounded-2xl bg-orange-50 p-4 text-orange-950">
              No file found yet. Copy <code>sessions.example.csv</code> to <code>sessions.csv</code> in <code>app/server/data/</code>,
              put your data in it, then press Reload.
            </p>
          )}
          {status.kind === 'error' && <p className="rounded-2xl bg-orange-50 p-4 text-orange-950">{status.message}</p>}
          {status.kind === 'loaded' && (
            <div className="rounded-2xl bg-teal-50 p-4 text-teal-950">
              <p className="font-semibold">
                ✓ Loaded {status.result.sessions.length} session{status.result.sessions.length === 1 ? '' : 's'} from{' '}
                {status.result.rowCount} row{status.result.rowCount === 1 ? '' : 's'}
                {status.result.errors.length > 0 &&
                  `, ${status.result.errors.length} problem${status.result.errors.length === 1 ? '' : 's'} skipped`}
                .
              </p>
              {status.result.errors.length > 0 && (
                <ul className="mt-2 list-disc pl-6 text-base text-orange-950">
                  {status.result.errors.slice(0, 8).map((e) => (
                    <li key={e}>{e}</li>
                  ))}
                  {status.result.errors.length > 8 && <li>…and {status.result.errors.length - 8} more.</li>}
                </ul>
              )}
            </div>
          )}
        </div>

        <button
          type="button"
          className={`${bigBtn} mt-4 bg-white text-teal-900 ring-2 ring-teal-700/40 hover:bg-teal-50`}
          onClick={() => void loadSheet()}
        >
          Reload from file
        </button>
      </div>

      {sessions.length > 0 && (
        <div>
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
        </div>
      )}
    </section>
  )
}
