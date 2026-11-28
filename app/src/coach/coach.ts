import type { CoachFeedback, Session, Symptoms, TendonPosition } from '../shared/types'

export interface WeeklySummary {
  headline: string
  trends: string[]
  focus_next_week: string
  source: 'gemini' | 'template'
}

export const SAFETY_MESSAGE = 'These changes are worth discussing with a doctor or hand therapist.'

const LABELS: Record<TendonPosition, string> = {
  STRAIGHT: 'Straight',
  HOOK: 'Hook',
  FULL_FIST: 'Full fist',
  TABLETOP: 'Tabletop',
  STRAIGHT_FIST: 'Straight fist',
}

export function positionLabel(p: TendonPosition): string {
  return LABELS[p] ?? p
}

// ---------- helpers ----------

const byDate = (a: Session, b: Session) => a.completedAt.localeCompare(b.completedAt)
const avg = (xs: number[]) => (xs.length ? xs.reduce((n, x) => n + x, 0) / xs.length : 0)
const r = (n: number) => Math.round(n)

/** The symptom reading that represents a session: the check-in before, else after. */
function reading(s: Session): Symptoms | undefined {
  return s.symptomsBefore ?? s.symptomsAfter
}

const total = (s: Symptoms) => s.tingling + s.numbness + s.pain

function positionScore(s: Session, p: TendonPosition): number | undefined {
  return s.positions.find((x) => x.position === p)?.formScore
}

function previousSessions(latest: Session, history: Session[]): Session[] {
  return history.filter((s) => s.id !== latest.id && s.completedAt <= latest.completedAt).sort(byDate)
}

// ---------- per-session feedback ----------

const AI_TIMEOUT_MS = 5000
const DEMO_KEY = 'demoMode'

/** Demo mode: saved sample AI answers, no network. Toggle from the console: toggleDemoMode() */
export function isDemoMode(): boolean {
  try {
    return localStorage.getItem(DEMO_KEY) === 'true'
  } catch {
    return false
  }
}

export function toggleDemoMode(): boolean {
  const next = !isDemoMode()
  try {
    localStorage.setItem(DEMO_KEY, String(next))
  } catch {
    // ignore
  }
  console.info(`Demo mode ${next ? 'ON (saved AI responses, no network)' : 'OFF (live AI with template fallback)'}`)
  return next
}

if (typeof window !== 'undefined') {
  ;(window as unknown as { toggleDemoMode: typeof toggleDemoMode }).toggleDemoMode = toggleDemoMode
}

const SAMPLE_FEEDBACK: CoachFeedback = {
  summary: 'A steady session: you moved through all five positions with good control.',
  win: 'Your Hook and Full fist positions looked smoother than your earlier sessions. Nice work!',
  focus_next: 'Slow down on the Tabletop position and let your fingers straighten fully before holding.',
  symptom_trend: 'Your tingling has been easing over the past couple of weeks, which is encouraging.',
  encouragement: 'Consistency is paying off. Keep this gentle rhythm going!',
  source: 'gemini',
}

const SAMPLE_WEEKLY: WeeklySummary = {
  headline: 'A strong, consistent week',
  trends: [
    'You practised on most days this week.',
    'Your form scores climbed compared with last week.',
    'Tingling and numbness are trending down.',
  ],
  focus_next_week: 'Keep practising daily and take extra care with your weakest position.',
  source: 'gemini',
}

async function postJson(path: string, body: unknown): Promise<unknown> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), AI_TIMEOUT_MS)
  try {
    const res = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return await res.json()
  } finally {
    clearTimeout(timer)
  }
}

const isStr = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0

function validFeedback(d: any): d is CoachFeedback {
  return d && ['summary', 'win', 'focus_next', 'symptom_trend', 'encouragement'].every((k) => isStr(d[k]))
}

function validWeekly(d: any): d is WeeklySummary {
  return d && isStr(d.headline) && isStr(d.focus_next_week) && Array.isArray(d.trends) && d.trends.every(isStr)
}

export async function getCoachFeedback(latest: Session, history: Session[]): Promise<CoachFeedback> {
  if (isDemoMode()) return SAMPLE_FEEDBACK
  try {
    const data = await postJson('/api/coach', { latest, history })
    if (validFeedback(data)) return { ...data, source: 'gemini' }
  } catch {
    // fall through to template
  }
  return templateFeedback(latest, history)
}

export function templateFeedback(latest: Session, history: Session[]): CoachFeedback {
  const prev = previousSessions(latest, history)
  const last = prev[prev.length - 1]

  // Position changes vs the previous session.
  const changes = latest.positions
    .map((p) => {
      const before = last ? positionScore(last, p.position) : undefined
      return { position: p.position, now: p.formScore, before }
    })
    .filter((c): c is { position: TendonPosition; now: number; before: number } => c.before !== undefined)
  const best = [...changes].sort((a, b) => b.now - b.before - (a.now - a.before))[0]

  const weakest = [...latest.positions].sort((a, b) => a.formScore - b.formScore)[0]
  const strongest = [...latest.positions].sort((a, b) => b.formScore - a.formScore)[0]

  const summary = last
    ? `${latest.repetitions} reps with an overall form score of ${r(latest.formScore)} (last session: ${r(last.formScore)}).`
    : `${latest.repetitions} reps with an overall form score of ${r(latest.formScore)}. Great first step!`

  let win: string
  if (best && best.now > best.before) {
    win = `${positionLabel(best.position)} form: ${r(best.before)} → ${r(best.now)}. Nice work!`
  } else if (strongest) {
    win = `${positionLabel(strongest.position)} was your steadiest position at ${r(strongest.formScore)}. Nice work!`
  } else {
    win = 'You showed up and finished your session. That counts!'
  }

  const focus_next = weakest
    ? `Next time, go slowly on ${positionLabel(weakest.position)} (form ${r(weakest.formScore)}) and let each movement finish fully.`
    : 'Keep your movements slow and comfortable.'

  return {
    summary,
    win,
    focus_next,
    symptom_trend: symptomLine(latest, prev),
    encouragement: encouragement(latest, last),
    source: 'template',
  }
}

function symptomLine(latest: Session, prev: Session[]): string {
  const now = reading(latest)
  const after = latest.symptomsAfter
  const parts: string[] = []

  if (latest.symptomsBefore && after) {
    const d = total(after) - total(latest.symptomsBefore)
    if (d < 0) parts.push('Your symptoms felt a little better after this session.')
    else if (d > 0) parts.push('Your symptoms felt slightly stronger after this session. Rest and go gently.')
    else parts.push('Your symptoms felt about the same after this session.')
  }

  const earlier = prev.map(reading).filter((s): s is Symptoms => !!s)
  if (now && earlier.length >= 2) {
    const first = earlier[0]
    if (first.tingling !== now.tingling) {
      parts.push(
        `Tingling: ${first.tingling} → ${now.tingling} since you started${now.tingling < first.tingling ? '.' : '. Keep an eye on it.'}`,
      )
    }
  }

  if (!parts.length) {
    return now || after
      ? 'Keep logging check-ins and trends will show up here.'
      : 'No symptom check-in this time. Add one next session to track trends.'
  }
  return parts.join(' ')
}

function encouragement(latest: Session, last?: Session): string {
  if (last && latest.formScore > last.formScore) return 'Your form is improving. Steady practice is paying off.'
  if (latest.formScore >= 80) return 'Excellent control. Keep this gentle, steady rhythm going.'
  return 'Every consistent session is a meaningful step. See you next time!'
}

// ---------- safety (code only, never AI) ----------

export function getSafetyFlag(sessions: Session[]): string | null {
  const sorted = [...sessions].sort(byDate)
  const withSymptoms = sorted.map(reading).filter((s): s is Symptoms => !!s)

  // 1. Numbness >= 8 on 2 sessions in a row.
  const lastTwo = withSymptoms.slice(-2)
  if (lastTwo.length === 2 && lastTwo.every((s) => s.numbness >= 8)) return SAFETY_MESSAGE

  // 2. Overall symptoms worse at each of the last 3 sessions.
  const lastThree = withSymptoms.slice(-3)
  if (lastThree.length === 3) {
    const [a, b, c] = lastThree.map(total)
    if (a < b && b < c) return SAFETY_MESSAGE
  }

  // 3. Latest pinch strength more than 25% below the best ever.
  const grips = sorted.filter((s) => s.grip && s.grip.maximumIndex > 0)
  if (grips.length >= 2) {
    const best = Math.max(...grips.map((s) => s.grip!.maximumIndex))
    const latest = grips[grips.length - 1].grip!.maximumIndex
    if (latest < best * 0.75) return SAFETY_MESSAGE
  }

  return null
}

// ---------- weekly summary ----------

const DAY = 24 * 60 * 60 * 1000

/** Instant template summary (synchronous). */
export function getWeeklySummary(sessions: Session[]): WeeklySummary {
  return templateWeekly(sessions)
}

/** AI summary with template fallback. */
export async function getWeeklySummaryAI(sessions: Session[]): Promise<WeeklySummary> {
  if (!sessions.length) return templateWeekly(sessions)
  if (isDemoMode()) return SAMPLE_WEEKLY
  try {
    const data = await postJson('/api/weekly', { sessions })
    if (validWeekly(data)) return { headline: data.headline, trends: data.trends, focus_next_week: data.focus_next_week, source: 'gemini' }
  } catch {
    // fall through to template
  }
  return templateWeekly(sessions)
}

export function templateWeekly(sessions: Session[]): WeeklySummary {
  const sorted = [...sessions].sort(byDate)
  if (!sorted.length) {
    return {
      headline: 'No sessions yet',
      trends: ['Complete a session to start seeing your weekly summary.'],
      focus_next_week: 'Aim for a short, gentle session each day.',
      source: 'template',
    }
  }

  // Calendar-day windows: the last 7 days (including the latest session's day) vs the 7 before.
  const dayNum = (iso: string) => {
    const d = new Date(iso)
    return Math.floor(new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() / DAY)
  }
  const endDay = dayNum(sorted[sorted.length - 1].completedAt)
  const week = sorted.filter((s) => endDay - dayNum(s.completedAt) < 7)
  const before = sorted.filter((s) => {
    const age = endDay - dayNum(s.completedAt)
    return age >= 7 && age < 14
  })

  const days = new Set(week.map((s) => s.completedAt.slice(0, 10))).size
  const headline = `${week.length} session${week.length === 1 ? '' : 's'} on ${days} day${days === 1 ? '' : 's'} this week`

  const trends: string[] = []

  const wForm = avg(week.map((s) => s.formScore))
  if (before.length) {
    const bForm = avg(before.map((s) => s.formScore))
    trends.push(`Average form score: ${r(bForm)} → ${r(wForm)}.`)
  } else {
    trends.push(`Average form score: ${r(wForm)}.`)
  }

  const symptomNames = ['tingling', 'numbness', 'pain'] as const
  const wRead = week.map(reading).filter((s): s is Symptoms => !!s)
  const bRead = before.map(reading).filter((s): s is Symptoms => !!s)
  if (wRead.length && bRead.length) {
    for (const k of symptomNames) {
      const b = avg(bRead.map((s) => s[k]))
      const w = avg(wRead.map((s) => s[k]))
      if (Math.abs(w - b) >= 0.5) {
        trends.push(`${k[0].toUpperCase()}${k.slice(1)}: ${b.toFixed(1)} → ${w.toFixed(1)} (${w < b ? 'improving' : 'higher'}).`)
      }
    }
  } else if (wRead.length >= 2) {
    const a = wRead[0]
    const z = wRead[wRead.length - 1]
    if (a.tingling !== z.tingling) trends.push(`Tingling: ${a.tingling} → ${z.tingling} over the week.`)
  }

  const nightWakes = week.filter((s) => reading(s)?.wokeAtNight).length
  if (week.some((s) => reading(s))) {
    trends.push(
      nightWakes === 0
        ? 'Symptoms did not wake you at night.'
        : `Symptoms woke you on ${nightWakes} night${nightWakes === 1 ? '' : 's'}.`,
    )
  }

  const gW = week.filter((s) => s.grip).map((s) => s.grip!.maximumIndex)
  const gB = before.filter((s) => s.grip).map((s) => s.grip!.maximumIndex)
  if (gW.length && gB.length) {
    trends.push(`Pinch strength: ${avg(gB).toFixed(1)} → ${avg(gW).toFixed(1)} (index 0–100).`)
  } else if (gW.length) {
    trends.push(`Average strongest pinch: ${avg(gW).toFixed(1)} (index 0–100).`)
  }

  // Focus: weakest position this week, else consistency.
  const perPos = new Map<TendonPosition, number[]>()
  for (const s of week) for (const p of s.positions) perPos.set(p.position, [...(perPos.get(p.position) ?? []), p.formScore])
  const weakest = [...perPos.entries()].map(([p, xs]) => [p, avg(xs)] as const).sort((a, b) => a[1] - b[1])[0]
  const focus_next_week = weakest
    ? `Give extra care to ${positionLabel(weakest[0])} (average form ${r(weakest[1])}).${days < 5 ? ' Try to practice on more days.' : ''}`
    : 'Aim for a short, gentle session each day.'

  return { headline, trends, focus_next_week, source: 'template' }
}

// ---------- Exercise evaluation (pick an exercise, get an evaluation) ----------

export interface Evaluation {
  headline: string
  details: string[]
  next_step: string
  source: 'gemini' | 'template'
}

export type ExerciseChoice = TendonPosition | 'ALL'

interface Point {
  date: string
  form: number
  reps: number
}

function pointsFor(sessions: Session[], choice: ExerciseChoice): Point[] {
  return [...sessions].sort(byDate).flatMap((s) => {
    if (choice === 'ALL') return s.positions.length ? [{ date: s.completedAt.slice(0, 10), form: s.formScore, reps: s.repetitions }] : []
    const p = s.positions.find((x) => x.position === choice)
    return p ? [{ date: s.completedAt.slice(0, 10), form: p.formScore, reps: p.repetitions }] : []
  })
}

function level(form: number): string {
  if (form >= 80) return 'strong'
  if (form >= 60) return 'developing'
  return 'needs more practice'
}

export function templateEvaluation(sessions: Session[], choice: ExerciseChoice): Evaluation {
  const name = choice === 'ALL' ? 'All exercises' : positionLabel(choice)
  const pts = pointsFor(sessions, choice)
  if (!pts.length) {
    return {
      headline: `${name}: no data yet`,
      details: ['There are no results for this exercise yet.'],
      next_step: 'Import a spreadsheet or complete a session to get an evaluation.',
      source: 'template',
    }
  }
  const first = pts[0]
  const last = pts[pts.length - 1]
  const best = Math.max(...pts.map((p) => p.form))
  const edge = Math.min(3, Math.floor(pts.length / 2)) || 1
  const early = avg(pts.slice(0, edge).map((p) => p.form))
  const late = avg(pts.slice(-edge).map((p) => p.form))
  const change = late - early

  const details = [
    `${pts.length} session${pts.length === 1 ? '' : 's'}, ${first.date} to ${last.date}.`,
    `Form score: ${r(first.form)} → ${r(last.form)} (best ${r(best)}, average ${r(avg(pts.map((p) => p.form)))}).`,
    `Average reps per session: ${avg(pts.map((p) => p.reps)).toFixed(1)}.`,
  ]
  if (pts.length >= 2) {
    details.push(
      change >= 3
        ? `Trend: improving, about +${r(change)} points.`
        : change <= -3
          ? `Trend: slipping, about ${r(change)} points.`
          : 'Trend: holding steady.',
    )
  }

  if (choice === 'ALL') {
    const per = POSITION_LIST.map((p) => ({ p, pts: pointsFor(sessions, p) })).filter((x) => x.pts.length)
    if (per.length > 1) {
      const scored = per.map((x) => ({ p: x.p, f: x.pts[x.pts.length - 1].form })).sort((a, b) => b.f - a.f)
      details.push(`Strongest: ${positionLabel(scored[0].p)} (${r(scored[0].f)}). Weakest: ${positionLabel(scored[scored.length - 1].p)} (${r(scored[scored.length - 1].f)}).`)
    }
  }

  const next_step =
    last.form >= 80
      ? 'Your form is strong. Keep the slow, steady rhythm and add a rep only if it feels comfortable.'
      : last.form >= 60
        ? 'Your form is developing. Slow down and let each movement finish fully before holding.'
        : 'This one needs more practice. Go slowly, keep it comfortable, and stop if anything hurts.'

  return { headline: `${name}: ${level(last.form)}`, details, next_step, source: 'template' }
}

const POSITION_LIST: TendonPosition[] = ['STRAIGHT', 'HOOK', 'FULL_FIST', 'TABLETOP', 'STRAIGHT_FIST']

export async function evaluateExercise(sessions: Session[], choice: ExerciseChoice): Promise<Evaluation> {
  const fallback = templateEvaluation(sessions, choice)
  const points = pointsFor(sessions, choice)
  if (!points.length || isDemoMode()) return fallback
  try {
    const data: any = await postJson('/api/evaluate', {
      exercise: choice === 'ALL' ? 'all five exercises combined' : positionLabel(choice),
      points,
    })
    if (data && isStr(data.headline) && isStr(data.next_step) && Array.isArray(data.details) && data.details.every(isStr)) {
      return { headline: data.headline, details: data.details, next_step: data.next_step, source: 'gemini' }
    }
  } catch {
    // fall through to template
  }
  return fallback
}
