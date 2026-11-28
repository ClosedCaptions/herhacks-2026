import type { PositionResult, Session, Symptoms, TendonPosition } from '../shared/types'

export const POSITIONS: TendonPosition[] = ['STRAIGHT', 'HOOK', 'FULL_FIST', 'TABLETOP', 'STRAIGHT_FIST']

export const TEMPLATE_CSV = [
  'date,exercise,reps,form_score,tingling,numbness,pain,woke_at_night,grip_kg',
  '2026-11-20,HOOK,5,62,6,5,4,yes,16.5',
  '2026-11-20,FULL_FIST,5,70,,,,,',
  '2026-11-22,HOOK,6,70,5,4,3,no,17.2',
  '2026-11-22,TABLETOP,5,66,,,,,',
  '2026-11-25,HOOK,6,81,3,3,2,no,18.0',
  '2026-11-25,STRAIGHT_FIST,6,77,,,,,',
].join('\n')

/** Parses CSV/TSV text (quotes, CRLF and BOM handled; delimiter detected from the header line). */
export function parseCsv(text: string): string[][] {
  const clean = text.replace(/^﻿/, '')
  const firstLine = clean.split(/\r?\n/, 1)[0] ?? ''
  const delimiter = [',', ';', '\t'].reduce((best, d) =>
    firstLine.split(d).length > firstLine.split(best).length ? d : best,
  )
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < clean.length; i++) {
    const c = clean[i]
    if (quoted) {
      if (c === '"' && clean[i + 1] === '"') {
        cell += '"'
        i++
      } else if (c === '"') quoted = false
      else cell += c
    } else if (c === '"') quoted = true
    else if (c === delimiter) {
      row.push(cell)
      cell = ''
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && clean[i + 1] === '\n') i++
      row.push(cell)
      cell = ''
      if (row.some((v) => v.trim() !== '')) rows.push(row)
      row = []
    } else cell += c
  }
  row.push(cell)
  if (row.some((v) => v.trim() !== '')) rows.push(row)
  return rows
}

const ALIASES: Record<string, string> = {
  day: 'date',
  position: 'exercise',
  repetitions: 'reps',
  form: 'form_score',
  score: 'form_score',
  woke: 'woke_at_night',
  woke_up: 'woke_at_night',
  grip: 'grip_kg',
  grip_max: 'grip_kg',
  grip_avg: 'grip_avg_kg',
}

const normHeader = (h: string) => {
  const k = h.trim().toLowerCase().replace(/[\s-]+/g, '_')
  return ALIASES[k] ?? k
}

function parseDate(value: string): Date | null {
  const v = value.trim()
  let y: number, m: number, d: number
  let match = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(v)
  if (match) [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])]
  else if ((match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(v))) [m, d, y] = [Number(match[1]), Number(match[2]), Number(match[3])]
  else return null
  const date = new Date(y, m - 1, d, 12, 0, 0)
  return date.getFullYear() === y && date.getMonth() === m - 1 && date.getDate() === d ? date : null
}

export function parseExercise(value: string): TendonPosition | null {
  const k = value.trim().toUpperCase().replace(/[\s-]+/g, '_')
  return (POSITIONS as string[]).includes(k) ? (k as TendonPosition) : null
}

const toBool = (v: string) => /^(y|yes|true|1)$/i.test(v.trim())
const num = (v: string | undefined) => (v === undefined || v.trim() === '' ? null : Number(v.trim()))

export interface ImportResult {
  sessions: Session[]
  errors: string[]
  rowCount: number
}

/** One session per date. Rows for the same date are merged. */
export function sessionsFromCsv(text: string): ImportResult {
  const rows = parseCsv(text)
  const errors: string[] = []
  if (rows.length < 2) return { sessions: [], errors: ['The file has no data rows.'], rowCount: 0 }

  const header = rows[0].map(normHeader)
  const col = (name: string) => header.indexOf(name)
  for (const need of ['date', 'exercise', 'form_score']) {
    if (col(need) < 0) return { sessions: [], errors: [`Missing required column "${need}".`], rowCount: 0 }
  }
  const cell = (r: string[], name: string) => (col(name) >= 0 ? r[col(name)] : undefined)

  interface Day {
    date: Date
    positions: Map<TendonPosition, { reps: number; forms: number[] }>
    symptoms?: Symptoms
    gripMax?: number
    gripAvg?: number
  }
  const days = new Map<string, Day>()
  let rowCount = 0

  rows.slice(1).forEach((r, idx) => {
    const line = idx + 2
    const date = parseDate(cell(r, 'date') ?? '')
    const position = parseExercise(cell(r, 'exercise') ?? '')
    const form = num(cell(r, 'form_score'))
    const reps = num(cell(r, 'reps')) ?? 5
    if (!date) return void errors.push(`Row ${line}: date not understood. Use YYYY-MM-DD or MM/DD/YYYY.`)
    if (date.getTime() > Date.now()) return void errors.push(`Row ${line}: date is in the future.`)
    if (!position) return void errors.push(`Row ${line}: exercise "${cell(r, 'exercise')}" is not one of ${POSITIONS.join(', ')}.`)
    if (form === null || !Number.isFinite(form) || form < 0 || form > 100) return void errors.push(`Row ${line}: form_score must be 0-100.`)
    if (!Number.isFinite(reps) || reps < 0 || reps > 200) return void errors.push(`Row ${line}: reps must be 0-200.`)

    const key = date.toISOString().slice(0, 10)
    const day: Day = days.get(key) ?? { date, positions: new Map() }
    const p = day.positions.get(position) ?? { reps: 0, forms: [] }
    p.reps += reps
    p.forms.push(form)
    day.positions.set(position, p)

    const t = num(cell(r, 'tingling'))
    const n = num(cell(r, 'numbness'))
    const pain = num(cell(r, 'pain'))
    if (!day.symptoms && [t, n, pain].every((v) => v !== null && Number.isFinite(v) && v >= 0 && v <= 10)) {
      day.symptoms = { tingling: Math.round(t!), numbness: Math.round(n!), pain: Math.round(pain!), wokeAtNight: toBool(cell(r, 'woke_at_night') ?? '') }
    } else if ([t, n, pain].some((v) => v !== null && (!Number.isFinite(v) || v < 0 || v > 10))) {
      errors.push(`Row ${line}: tingling, numbness and pain must be 0-10.`)
    }
    const g = num(cell(r, 'grip_kg'))
    if (g !== null && Number.isFinite(g) && g > 0) day.gripMax = day.gripMax === undefined ? g : Math.max(day.gripMax, g)
    const ga = num(cell(r, 'grip_avg_kg'))
    if (ga !== null && Number.isFinite(ga) && ga > 0) day.gripAvg = ga
    days.set(key, day)
    rowCount++
  })

  const sessions: Session[] = [...days.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, day]) => {
      const positions: PositionResult[] = [...day.positions.entries()].map(([position, v]) => ({
        position,
        repetitions: v.reps,
        durationSeconds: v.reps * 5,
        formScore: Math.round(v.forms.reduce((a, b) => a + b, 0) / v.forms.length),
        rangeOfMotion: { mcp: 0, pip: 0, dip: 0 },
      }))
      const session: Session = {
        id: `import-${key}`,
        completedAt: day.date.toISOString(),
        durationSeconds: positions.reduce((n, p) => n + p.durationSeconds, 0),
        repetitions: positions.reduce((n, p) => n + p.repetitions, 0),
        formScore: Math.round(positions.reduce((n, p) => n + p.formScore, 0) / positions.length),
        positions,
        source: 'actual',
      }
      if (day.symptoms) session.symptomsBefore = day.symptoms
      if (day.gripMax !== undefined) session.grip = { maximumKg: day.gripMax, ...(day.gripAvg !== undefined ? { averageKg: day.gripAvg } : {}) }
      return session
    })

  return { sessions, errors, rowCount }
}
