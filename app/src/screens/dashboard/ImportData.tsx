import { useEffect, useRef, useState } from 'react'
import { evaluateExercise, positionLabel, type Evaluation, type ExerciseChoice } from '../../coach/coach'
import { POSITIONS, TEMPLATE_CSV, sessionsFromCsv, type ImportResult } from '../../data/csv'
import { saveSession } from '../../data/storage'
import type { Session } from '../../shared/types'

export interface ImportDataProps {
  sessions: Session[]
  onImported: () => void
}

const MAX_FILE_BYTES = 2_000_000

const bigBtn =
  'rounded-2xl px-6 py-4 text-lg font-semibold focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-teal-700'

function downloadTemplate() {
  const url = URL.createObjectURL(new Blob([TEMPLATE_CSV], { type: 'text/csv' }))
  const a = document.createElement('a')
  a.href = url
  a.download = 'handrehab-template.csv'
  a.click()
  URL.revokeObjectURL(url)
}

export function ImportData({ sessions, onImported }: ImportDataProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [fileName, setFileName] = useState('')
  const [result, setResult] = useState<ImportResult | null>(null)
  const [readError, setReadError] = useState('')
  const [dragging, setDragging] = useState(false)
  const [done, setDone] = useState('')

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

  async function readFile(file: File | undefined) {
    setDone('')
    setResult(null)
    setReadError('')
    if (!file) return
    if (file.size > MAX_FILE_BYTES) return setReadError('That file is too large (limit 2 MB).')
    if (/\.xlsx?$/i.test(file.name)) {
      return setReadError('Excel files are not supported. In Excel or Sheets choose File → Save/Download as → CSV, then try again.')
    }
    try {
      setFileName(file.name)
      setResult(sessionsFromCsv(await file.text()))
    } catch {
      setReadError('Could not read that file.')
    }
  }

  function doImport() {
    if (!result?.sessions.length) return
    result.sessions.forEach(saveSession)
    setDone(`Imported ${result.sessions.length} session${result.sessions.length === 1 ? '' : 's'}.`)
    setResult(null)
    setFileName('')
    if (inputRef.current) inputRef.current.value = ''
    onImported()
  }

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
        <h3 className="text-2xl font-semibold text-teal-950">Import your spreadsheet</h3>
        <p className="mt-1 text-lg text-slate-700">
          Bring in past results from Excel or Google Sheets saved as <strong>CSV</strong>. One row per exercise per day.
        </p>
        <p className="mt-2 text-base text-slate-700">
          Columns: <code>date</code>, <code>exercise</code> ({POSITIONS.join(', ')}), <code>form_score</code> (0–100). Optional:{' '}
          <code>reps</code>, <code>tingling</code>, <code>numbness</code>, <code>pain</code> (0–10), <code>woke_at_night</code>{' '}
          (yes/no), <code>grip_kg</code>. Dates as YYYY-MM-DD or MM/DD/YYYY.
        </p>

        <div
          onDragOver={(e) => {
            e.preventDefault()
            setDragging(true)
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault()
            setDragging(false)
            void readFile(e.dataTransfer.files[0])
          }}
          className={`mt-5 rounded-2xl border-2 border-dashed p-6 text-center ${dragging ? 'border-teal-700 bg-teal-50' : 'border-teal-700/40'}`}
        >
          <p className="text-lg text-slate-800">Drop a CSV file here, or</p>
          <div className="mt-3 flex flex-wrap justify-center gap-3">
            <button type="button" className={`${bigBtn} bg-teal-800 text-white hover:bg-teal-900`} onClick={() => inputRef.current?.click()}>
              Choose a file
            </button>
            <button type="button" className={`${bigBtn} bg-white text-teal-900 ring-2 ring-teal-700/40 hover:bg-teal-50`} onClick={downloadTemplate}>
              Download a template
            </button>
          </div>
          <input
            ref={inputRef}
            type="file"
            accept=".csv,.tsv,.txt,text/csv"
            className="sr-only"
            aria-label="Choose a CSV file to import"
            onChange={(e) => void readFile(e.target.files?.[0])}
          />
        </div>

        <div aria-live="polite" className="mt-4 space-y-3 text-lg">
          {readError && <p className="rounded-2xl bg-orange-50 p-4 text-orange-950">{readError}</p>}
          {done && <p className="rounded-2xl bg-teal-50 p-4 font-semibold text-teal-900">✓ {done}</p>}
          {result && (
            <div className="rounded-2xl bg-teal-50 p-4 text-teal-950">
              <p className="font-semibold">
                {fileName}: {result.sessions.length} session{result.sessions.length === 1 ? '' : 's'} from {result.rowCount} valid row
                {result.rowCount === 1 ? '' : 's'}
                {result.errors.length > 0 && `, ${result.errors.length} problem${result.errors.length === 1 ? '' : 's'}`}.
              </p>
              {result.errors.length > 0 && (
                <ul className="mt-2 list-disc pl-6 text-base text-orange-950">
                  {result.errors.slice(0, 8).map((e) => (
                    <li key={e}>{e}</li>
                  ))}
                  {result.errors.length > 8 && <li>…and {result.errors.length - 8} more.</li>}
                </ul>
              )}
              {result.sessions.length > 0 && (
                <button type="button" className={`${bigBtn} mt-4 bg-orange-700 text-white hover:bg-orange-800`} onClick={doImport}>
                  Import {result.sessions.length} session{result.sessions.length === 1 ? '' : 's'}
                </button>
              )}
            </div>
          )}
        </div>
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
