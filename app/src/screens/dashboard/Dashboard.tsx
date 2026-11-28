import { useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { getSafetyFlag, getWeeklySummary, getWeeklySummaryAI, positionLabel, type WeeklySummary } from '../../coach/coach'
import { customExerciseId } from '../../data/customSession'
import { DEMO_SCENARIOS, clearAll, getCheckIns, getCustomExercises, getSessions, loadDemoData, type DemoScenario } from '../../data/storage'
import type { Session, Symptoms, TendonPosition } from '../../shared/types'
import { CustomExercises } from './CustomExercises'
import { EvaluateExercise } from './EvaluateExercise'
import { MyRoutineCard, RoutineBuilder } from './RoutineBuilder'

export interface DashboardProps {
  onStartSession?: () => void
  /** Opens the Find care tab. */
  onFindCare?: () => void
}

const TEAL = '#0f766e'
const CORAL = '#e0533d'
const INDIGO = '#4f46e5'
const AMBER = '#b7791f'
const SLATE = '#475569'
const GRID = '#cbd5d1'

// Extra line colours for the user's own exercises, assigned in the order they appear.
const CUSTOM_COLORS = ['#be185d', '#0369a1', '#4d7c0f', '#7c3aed', '#b45309']

const POSITION_ORDER: TendonPosition[] = ['STRAIGHT', 'HOOK', 'FULL_FIST', 'TABLETOP', 'STRAIGHT_FIST']
const POSITION_COLORS: Record<TendonPosition, string> = {
  STRAIGHT: TEAL,
  HOOK: CORAL,
  FULL_FIST: INDIGO,
  TABLETOP: AMBER,
  STRAIGHT_FIST: SLATE,
}

const axisTick = { fontSize: 16, fill: '#334155' }
const tooltipStyle = { fontSize: 16, borderRadius: 12, border: '1px solid #99b5b0' }
const legendStyle = { fontSize: 16, paddingTop: 8 }

const reading = (s: Session): Symptoms | undefined => s.symptomsBefore ?? s.symptomsAfter

function dateLabel(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`

/** Consecutive days with a session, ending today (or yesterday if today has none yet). */
function computeStreak(sessions: Session[]): number {
  const days = new Set(sessions.map((s) => dayKey(new Date(s.completedAt))))
  const cursor = new Date()
  if (!days.has(dayKey(cursor))) cursor.setDate(cursor.getDate() - 1)
  let streak = 0
  while (days.has(dayKey(cursor))) {
    streak++
    cursor.setDate(cursor.getDate() - 1)
  }
  return streak
}

function Card({ title, children, note }: { title: string; children: ReactNode; note?: string }) {
  return (
    <section className="rounded-3xl bg-white p-6 shadow-sm ring-1 ring-teal-900/5 sm:p-8">
      <h3 className="text-2xl font-semibold text-teal-950">{title}</h3>
      {note && <p className="mt-1 text-base text-slate-700">{note}</p>}
      <div className="mt-4">{children}</div>
    </section>
  )
}

function DataTable({ head, rows }: { head: string[]; rows: (string | number)[][] }) {
  return (
    <details className="mt-3 text-base text-slate-800">
      <summary className="cursor-pointer py-2 font-semibold text-teal-900">View as table</summary>
      <div className="max-h-72 overflow-auto">
        <table className="w-full text-left">
          <thead>
            <tr>
              {head.map((h) => (
                <th key={h} className="border-b border-slate-300 px-2 py-1">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={i}>
                {row.map((c, j) => (
                  <td key={j} className="border-b border-slate-100 px-2 py-1">
                    {c}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  )
}

export function Dashboard({ onStartSession, onFindCare }: DashboardProps) {
  const [sessions, setSessions] = useState<Session[]>(() => getSessions())
  const [checkIns, setCheckIns] = useState(() => getCheckIns())
  const [scenario, setScenario] = useState<DemoScenario>('improving')
  const [confirmClear, setConfirmClear] = useState(false)
  const [builderOpen, setBuilderOpen] = useState(false)
  const [routineVersion, setRoutineVersion] = useState(0)

  const refresh = () => {
    setSessions(getSessions())
    setCheckIns(getCheckIns())
  }
  const loadScenario = () => {
    loadDemoData(scenario)
    refresh()
  }

  // Session readings and stand-alone check-ins, in time order.
  const symptomData = useMemo(() => {
    const points = [
      ...sessions.flatMap((s) => {
        const r = reading(s)
        return r ? [{ at: s.completedAt, r }] : []
      }),
      ...checkIns.map((c) => ({ at: c.recordedAt, r: c.symptoms })),
    ].sort((a, b) => a.at.localeCompare(b.at))
    return points.map(({ at, r }) => ({ date: dateLabel(at), Tingling: r.tingling, Numbness: r.numbness, Pain: r.pain }))
  }, [sessions, checkIns])

  // Form score per built-in position, plus one line per exercise the user made themselves.
  const { formData, customLines } = useMemo(() => {
    const names = new Map(getCustomExercises().map((e) => [e.id, e.name]))
    const lines: string[] = []
    const data = sessions.map((s) => {
      const row: Record<string, string | number | undefined> = { date: dateLabel(s.completedAt) }
      for (const p of s.positions) row[positionLabel(p.position)] = Math.round(p.formScore)
      const customId = customExerciseId(s.id)
      if (customId) {
        const line = `Own: ${names.get(customId) ?? 'your exercise'}`
        if (!lines.includes(line)) lines.push(line)
        row[line] = Math.round(s.formScore)
      }
      return row
    })
    return { formData: data, customLines: lines }
  }, [sessions])

  const gripData = useMemo(
    () =>
      sessions
        .filter((s) => s.grip)
        .map((s) => ({ date: dateLabel(s.completedAt), Max: s.grip!.maximumKg, Average: s.grip!.averageKg })),
    [sessions],
  )

  const templateWeekly = useMemo(() => getWeeklySummary(sessions), [sessions])
  const [aiWeekly, setAiWeekly] = useState<WeeklySummary | null>(null)
  useEffect(() => {
    let cancelled = false
    setAiWeekly(null)
    getWeeklySummaryAI(sessions)
      .then((w) => !cancelled && w.source === 'gemini' && setAiWeekly(w))
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [sessions])
  const weekly = aiWeekly ?? templateWeekly
  const safety = useMemo(() => getSafetyFlag(sessions), [sessions])
  const streak = useMemo(() => computeStreak(sessions), [sessions])
  const latest: Session | undefined = sessions[sessions.length - 1]

  const primaryBtn =
    'rounded-2xl px-6 py-4 text-xl font-bold text-white focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-teal-700'
  const secondaryBtn =
    'rounded-2xl bg-white px-6 py-4 text-lg font-semibold text-teal-900 ring-2 ring-teal-700/40 hover:bg-teal-50 focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-teal-700'

  const demoLoader = (
    <div className="flex flex-wrap items-center justify-center gap-3">
      <label className="sr-only" htmlFor="demo-scenario">
        Demo scenario
      </label>
      <select
        id="demo-scenario"
        value={scenario}
        onChange={(e) => setScenario(e.target.value as DemoScenario)}
        className="rounded-2xl bg-white px-4 py-4 text-lg font-semibold text-teal-900 ring-2 ring-teal-700/40 focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
        title={DEMO_SCENARIOS[scenario].description}
      >
        {(Object.keys(DEMO_SCENARIOS) as DemoScenario[]).map((k) => (
          <option key={k} value={k}>
            {DEMO_SCENARIOS[k].label}
          </option>
        ))}
      </select>
      <button className={secondaryBtn} onClick={loadScenario}>
        Load demo data
      </button>
    </div>
  )

  if (!sessions.length && !checkIns.length) {
    return (
      <div className="space-y-6">
      <section className="rounded-3xl bg-white p-8 text-center shadow-sm ring-1 ring-teal-900/5 sm:p-12">
        <p className="text-base font-semibold uppercase tracking-[0.18em] text-teal-800">Dashboard</p>
        <h2 className="mt-2 text-3xl font-semibold text-teal-950">No sessions yet</h2>
        <p className="mx-auto mt-3 max-w-xl text-xl text-slate-700">
          Complete your first tendon-gliding session and your progress will appear here. Or load sample data to
          see how the dashboard works.
        </p>
        <div className="mt-8 flex flex-col justify-center gap-4 sm:flex-row">
          <button className={`${primaryBtn} bg-orange-700 hover:bg-orange-800`} onClick={onStartSession}>
            Start a session
          </button>
          <button className={secondaryBtn} onClick={() => setBuilderOpen(true)}>
            Build my routine
          </button>
          {demoLoader}
        </div>
      </section>
      <MyRoutineCard version={routineVersion} onEdit={() => setBuilderOpen(true)} />
      <EvaluateExercise sessions={sessions} />
      {builderOpen && (
        <RoutineBuilder
          onClose={() => {
            setBuilderOpen(false)
            setRoutineVersion((v) => v + 1)
          }}
        />
      )}
      <CustomExercises />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-base font-semibold uppercase tracking-[0.18em] text-teal-800">Dashboard</p>
          <h2 className="text-3xl font-semibold text-teal-950">Your movement practice</h2>
        </div>
        <div className="flex flex-wrap gap-3">
          <button className={`${primaryBtn} bg-orange-700 hover:bg-orange-800`} onClick={onStartSession}>
            Start a session
          </button>
          <button className={secondaryBtn} onClick={() => setBuilderOpen(true)}>
            Build my routine
          </button>
          {demoLoader}
          {confirmClear ? (
            <button
              className={`${secondaryBtn} !text-orange-900 !ring-orange-700`}
              onClick={() => {
                clearAll()
                setConfirmClear(false)
                refresh()
              }}
              onBlur={() => setConfirmClear(false)}
            >
              Tap again to erase all data
            </button>
          ) : (
            <button className={secondaryBtn} onClick={() => setConfirmClear(true)}>
              Clear data
            </button>
          )}
        </div>
      </div>

      {safety && (
        <div role="note" className="rounded-3xl border-2 border-orange-400 bg-orange-50 p-6">
          <h3 className="text-xl font-semibold text-orange-900">Worth a conversation with a professional</h3>
          <p className="mt-1 text-lg text-orange-950">{safety}</p>
          {onFindCare && (
            <button
              type="button"
              className="mt-4 rounded-2xl bg-orange-700 px-6 py-4 text-lg font-semibold text-white hover:bg-orange-800 focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
              onClick={onFindCare}
            >
              Find care near me
            </button>
          )}
        </div>
      )}

      {latest && (
        <>
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-3xl bg-teal-800 p-6 text-white">
          <p className="text-lg">Current streak</p>
          <p className="text-5xl font-bold">
            {streak} <span className="text-2xl font-semibold">{streak === 1 ? 'day' : 'days'}</span>
          </p>
        </div>
        <div className="rounded-3xl bg-white p-6 ring-1 ring-teal-900/10">
          <p className="text-lg text-slate-700">Total sessions</p>
          <p className="text-5xl font-bold text-teal-950">{sessions.length}</p>
        </div>
        <div className="rounded-3xl bg-white p-6 ring-1 ring-teal-900/10">
          <p className="text-lg text-slate-700">Latest form score</p>
          <p className="text-5xl font-bold text-teal-950">
            {latest && Math.round(latest.formScore)}
            <span className="text-2xl font-semibold text-slate-600"> /100</span>
          </p>
        </div>
      </div>

      <Card title="This week" note={weekly.source === 'gemini' ? '✨ AI coach' : undefined}>
        <p className="text-xl font-semibold text-teal-900">{weekly.headline}</p>
        <ul className="mt-3 list-disc space-y-1 pl-6 text-lg text-slate-800">
          {weekly.trends.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
        <p className="mt-4 rounded-2xl bg-orange-50 p-4 text-lg text-orange-950">
          <strong>Focus next week: </strong>
          {weekly.focus_next_week}
        </p>
      </Card>

        </>
      )}

      <Card title="Symptoms over time" note="Lower is better (0 = none, 10 = worst), from your check-ins.">
        {symptomData.length ? (
          <>
            <div className="h-80 w-full" role="img" aria-label="Line chart of tingling, numbness and pain over time">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={symptomData} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
                  <CartesianGrid stroke={GRID} strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="date" tick={axisTick} minTickGap={24} />
                  <YAxis domain={[0, 10]} tick={axisTick} width={40} />
                  <Tooltip contentStyle={tooltipStyle} />
                  <Legend wrapperStyle={legendStyle} />
                  <Line type="monotone" dataKey="Tingling" stroke={TEAL} strokeWidth={3} dot={{ r: 4 }} />
                  <Line type="monotone" dataKey="Numbness" stroke={CORAL} strokeWidth={3} strokeDasharray="8 4" dot={{ r: 4 }} />
                  <Line type="monotone" dataKey="Pain" stroke={INDIGO} strokeWidth={3} strokeDasharray="2 4" dot={{ r: 4 }} />
                </LineChart>
              </ResponsiveContainer>
            </div>
            <DataTable
              head={['Date', 'Tingling', 'Numbness', 'Pain']}
              rows={symptomData.map((d) => [d.date, d.Tingling, d.Numbness, d.Pain])}
            />
          </>
        ) : (
          <p className="text-lg text-slate-700">No symptom check-ins recorded yet.</p>
        )}
      </Card>

      {latest && (
        <>
      <Card title="Form score by position" note="Higher is better (0–100). Your own exercises appear as dashed lines.">
        <div className="h-96 w-full" role="img" aria-label="Line chart of form score for each hand position and each of your own exercises over time">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={formData} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
              <CartesianGrid stroke={GRID} strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="date" tick={axisTick} minTickGap={24} />
              <YAxis domain={[0, 100]} tick={axisTick} width={48} />
              <Tooltip contentStyle={tooltipStyle} />
              <Legend wrapperStyle={legendStyle} />
              {POSITION_ORDER.map((p) => (
                <Line
                  key={p}
                  type="monotone"
                  dataKey={positionLabel(p)}
                  stroke={POSITION_COLORS[p]}
                  strokeWidth={3}
                  dot={{ r: 3 }}
                  connectNulls
                />
              ))}
              {customLines.map((line, i) => (
                <Line
                  key={line}
                  type="monotone"
                  dataKey={line}
                  stroke={CUSTOM_COLORS[i % CUSTOM_COLORS.length]}
                  strokeWidth={3}
                  strokeDasharray="8 4"
                  dot={{ r: 4 }}
                  connectNulls
                />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </div>
        <DataTable
          head={['Date', ...POSITION_ORDER.map(positionLabel), ...customLines]}
          rows={formData.map((d) => [
            d.date as string,
            ...POSITION_ORDER.map((p) => d[positionLabel(p)] ?? '–'),
            ...customLines.map((l) => d[l] ?? '–'),
          ])}
        />
      </Card>

      {gripData.length > 0 && (
        <Card title="Grip strength" note="Measured with your grip sensor, in kg.">
          <div className="h-80 w-full" role="img" aria-label="Line chart of grip strength over time">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={gripData} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
                <CartesianGrid stroke={GRID} strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="date" tick={axisTick} minTickGap={24} />
                <YAxis tick={axisTick} width={48} domain={['auto', 'auto']} />
                <Tooltip contentStyle={tooltipStyle} />
                <Legend wrapperStyle={legendStyle} />
                <Line type="monotone" dataKey="Max" stroke={TEAL} strokeWidth={3} dot={{ r: 4 }} />
                <Line type="monotone" dataKey="Average" stroke={CORAL} strokeWidth={3} strokeDasharray="8 4" dot={{ r: 4 }} connectNulls />
              </LineChart>
            </ResponsiveContainer>
          </div>
          <DataTable
            head={['Date', 'Max (kg)', 'Average (kg)']}
            rows={gripData.map((d) => [d.date, d.Max, d.Average ?? '–'])}
          />
        </Card>
      )}

        </>
      )}

      <MyRoutineCard version={routineVersion} onEdit={() => setBuilderOpen(true)} />
      <EvaluateExercise sessions={sessions} />
      {builderOpen && (
        <RoutineBuilder
          onClose={() => {
            setBuilderOpen(false)
            setRoutineVersion((v) => v + 1)
          }}
        />
      )}
      <CustomExercises />

      <p className="px-2 text-base text-slate-600">
        General exercise guidance only. Not medical advice. Talk to a doctor or hand therapist about your symptoms.
      </p>
    </div>
  )
}
