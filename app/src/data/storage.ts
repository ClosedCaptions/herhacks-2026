import type { PositionResult, Session, Symptoms, TendonPosition } from '../shared/types'

const SESSIONS_KEY = 'handrehab:v1:sessions'
const GOAL_KEY = 'handrehab:v1:goal'
const CHECKINS_KEY = 'handrehab:v1:checkins'
const CUSTOM_KEY = 'handrehab:v1:custom-exercises'

export interface Goal {
  sessions_per_day: number
  target_reps: number
}

export const DEFAULT_GOAL: Goal = { sessions_per_day: 1, target_reps: 25 }

function read<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : null
  } catch {
    return null
  }
}

function write(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // Storage full or unavailable (private mode); the app keeps working without persistence.
  }
}

function sortByDate(sessions: Session[]): Session[] {
  return [...sessions].sort((a, b) => a.completedAt.localeCompare(b.completedAt))
}

function readAll(): Session[] {
  const data = read<Session[]>(SESSIONS_KEY)
  return Array.isArray(data) ? data : []
}

export function saveSession(session: Session): void {
  const others = readAll().filter((s) => s.id !== session.id)
  write(SESSIONS_KEY, sortByDate([...others, session]))
  dropCheckInsCoveredBy(session)
}

/** Oldest first. */
export function getSessions(): Session[] {
  // Sessions saved before the pinch index existed hold a weight in kg, which cannot be compared. Drop that reading.
  return sortByDate(readAll()).map((s) =>
    s.grip && typeof s.grip.maximumIndex !== 'number' ? (({ grip: _old, ...rest }) => rest)(s) : s,
  )
}

// ---------- Stand-alone check-ins ----------
// A check-in is saved as soon as the user submits it, so it shows on the dashboard even if no
// exercise follows. When a session with the same answers is saved later, the duplicate is dropped.

export interface CheckInRecord {
  id: string
  recordedAt: string
  symptoms: Symptoms
}

export function getCheckIns(): CheckInRecord[] {
  const data = read<CheckInRecord[]>(CHECKINS_KEY)
  return (Array.isArray(data) ? [...data] : []).sort((a, b) => a.recordedAt.localeCompare(b.recordedAt))
}

/** `at` lets the user log a past day; it defaults to now. */
export function saveCheckIn(symptoms: Symptoms, at: Date = new Date()): void {
  const recordedAt = at.toISOString()
  write(CHECKINS_KEY, [...getCheckIns(), { id: `checkin-${recordedAt}-${Math.random().toString(36).slice(2, 6)}`, recordedAt, symptoms }])
}

const sameSymptoms = (a?: Symptoms, b?: Symptoms) =>
  !!a &&
  !!b &&
  a.tingling === b.tingling &&
  a.numbness === b.numbness &&
  a.pain === b.pain &&
  a.wokeAtNight === b.wokeAtNight

function dropCheckInsCoveredBy(session: Session): void {
  const end = new Date(session.completedAt).getTime()
  const kept = getCheckIns().filter((c) => {
    const age = end - new Date(c.recordedAt).getTime()
    const near = age >= -60_000 && age <= 3 * 60 * 60 * 1000
    return !(near && (sameSymptoms(c.symptoms, session.symptomsBefore) || sameSymptoms(c.symptoms, session.symptomsAfter)))
  })
  write(CHECKINS_KEY, kept)
}

// ---------- Custom exercises (made from a photo) ----------

export interface CustomRule {
  op: '<' | '>'
  value: number
}

export type FingerKey = 'index' | 'middle' | 'ring' | 'little'

export interface JointAngles {
  mcp: number
  pip: number
  dip: number
}

export interface JointRulesStored {
  mcp: CustomRule
  pip: CustomRule
  dip: CustomRule
}

export interface CustomExercise {
  id: string
  name: string
  createdAt: string
  /** Bend in degrees for each finger, as read from the photo and adjusted by the user (0 = straight). */
  fingers: Record<FingerKey, JointAngles>
  /** Thumb position: reach (about 1.0 out to the side, 0.3 across the palm) and tip bend in degrees. */
  thumb: { reach: number; ip: number }
  /** Target rules per finger, derived from the angles. */
  rules: Record<FingerKey, JointRulesStored>
  description: string
  tip: string
  jointTips: { mcp: string; pip: string; dip: string; thumb?: string }
  /** Small JPEG data URL (about 160 px) so the exercise is recognisable in the list. */
  thumbnail?: string
}

const FINGER_LIST: FingerKey[] = ['index', 'middle', 'ring', 'little']

/** Exercises saved before per-finger angles used one set of angles for all fingers. */
function upgrade(raw: any): CustomExercise {
  if (raw?.fingers) return { thumb: { reach: 0.65, ip: 0 }, ...raw } as CustomExercise
  const fingers = {} as Record<FingerKey, JointAngles>
  const rules = {} as Record<FingerKey, JointRulesStored>
  for (const f of FINGER_LIST) {
    fingers[f] = { ...raw.angles }
    rules[f] = { ...raw.rules }
  }
  const { angles: _angles, ...rest } = raw
  return { ...rest, thumb: { reach: 0.65, ip: 0 }, fingers, rules } as CustomExercise
}

export function getCustomExercises(): CustomExercise[] {
  const data = read<unknown[]>(CUSTOM_KEY)
  return Array.isArray(data) ? data.map(upgrade) : []
}

export function saveCustomExercise(exercise: CustomExercise): void {
  write(CUSTOM_KEY, [...getCustomExercises().filter((e) => e.id !== exercise.id), exercise])
}

export function deleteCustomExercise(id: string): void {
  write(CUSTOM_KEY, getCustomExercises().filter((e) => e.id !== id))
}

// ---------- Goal ----------

export function getGoal(): Goal {
  const g = read<Partial<Goal>>(GOAL_KEY)
  return {
    sessions_per_day: g?.sessions_per_day ?? DEFAULT_GOAL.sessions_per_day,
    target_reps: g?.target_reps ?? DEFAULT_GOAL.target_reps,
  }
}

export function setGoal(goal: Goal): void {
  write(GOAL_KEY, goal)
}

export function clearAll(): void {
  try {
    localStorage.removeItem(SESSIONS_KEY)
    localStorage.removeItem(GOAL_KEY)
    localStorage.removeItem(CHECKINS_KEY)
    localStorage.removeItem(CUSTOM_KEY)
  } catch {
    // ignore
  }
}

// ---------- Demo data ----------

/** Small deterministic PRNG so demo data looks the same every time. */
function mulberry32(seed: number) {
  let a = seed
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n))

const POSITIONS: { position: TendonPosition; base: number; rom: [number, number, number] }[] = [
  { position: 'STRAIGHT', base: 0, rom: [5, 5, 5] },
  { position: 'HOOK', base: -4, rom: [10, 75, 55] },
  { position: 'FULL_FIST', base: -2, rom: [80, 95, 65] },
  { position: 'TABLETOP', base: -3, rom: [80, 8, 8] },
  { position: 'STRAIGHT_FIST', base: -5, rom: [80, 90, 18] },
]

export type DemoScenario = 'improving' | 'plateau' | 'worsening' | 'grip_drop' | 'new_user' | 'no_checkins'

interface ScenarioDef {
  label: string
  description: string
  days: number
  /** false = no symptom check-ins at all. */
  symptoms: boolean
  noise: number
  // t runs from 0 (oldest day) to 1 (today).
  tingling: (t: number) => number
  numbness: (t: number) => number
  pain: (t: number) => number
  wake: (t: number) => number // probability 0-1
  form: (t: number) => number
  reps: (t: number) => number
  /** Strongest pinch index (0-100), or undefined for no pinch data that day. */
  grip?: (t: number, i: number) => number | undefined
}

export const DEMO_SCENARIOS: Record<DemoScenario, ScenarioDef> = {
  improving: {
    label: 'Improving (14 days)',
    description: 'Tingling 7 → 3, form 55 → 85, pinch strength on half the days.',
    days: 14,
    symptoms: true,
    noise: 0.6,
    tingling: (t) => 7 - 4.4 * t,
    numbness: (t) => 6 - 3 * t,
    pain: (t) => 5 - 2.5 * t,
    wake: (t) => (t < 0.45 ? 0.7 : 0.1),
    form: (t) => 58 + 30 * t,
    reps: (t) => 4 + 3 * t,
    grip: (t, i) => (i % 2 === 0 ? 46 + 18 * t : undefined),
  },
  plateau: {
    label: 'Plateau (stuck)',
    description: 'Symptoms and form flat for two weeks.',
    days: 14,
    symptoms: true,
    noise: 0.25,
    tingling: () => 5,
    numbness: () => 4,
    pain: () => 3,
    wake: () => 0.35,
    form: () => 70,
    reps: () => 5,
    grip: (_t, i) => (i % 3 === 0 ? 56 : undefined),
  },
  worsening: {
    label: 'Worsening (safety flag)',
    description: 'Numbness reaches 9, symptoms rise, pinch strength falls. Triggers the doctor card.',
    days: 14,
    symptoms: true,
    noise: 0.25,
    tingling: (t) => 3 + 5 * t,
    numbness: (t) => 3 + 6 * t,
    pain: (t) => 2 + 5 * t,
    wake: (t) => 0.2 + 0.7 * t,
    form: (t) => 80 - 20 * t,
    reps: (t) => 6 - 2 * t,
    grip: (t, i) => (i % 2 === 0 ? 73 - 29 * t : undefined),
  },
  grip_drop: {
    label: 'Pinch strength drop',
    description: 'Mild, stable symptoms, but pinch strength falls more than 25% from its best.',
    days: 14,
    symptoms: true,
    noise: 0.3,
    tingling: () => 3,
    numbness: () => 2,
    pain: () => 2,
    wake: () => 0.1,
    form: (t) => 72 + 8 * t,
    reps: () => 6,
    grip: (t, i) => (i % 2 === 0 ? 73 - 29 * t : undefined),
  },
  new_user: {
    label: 'New user (3 sessions)',
    description: 'Only three early sessions, no pinch data.',
    days: 3,
    symptoms: true,
    noise: 0.5,
    tingling: (t) => 6 - t,
    numbness: (t) => 5 - t,
    pain: (t) => 4 - t,
    wake: () => 0.6,
    form: (t) => 52 + 10 * t,
    reps: () => 4,
  },
  no_checkins: {
    label: 'No check-ins (skipped)',
    description: 'Sessions with no symptom data. Tests missing-data handling.',
    days: 10,
    symptoms: false,
    noise: 0.5,
    tingling: () => 0,
    numbness: () => 0,
    pain: () => 0,
    wake: () => 0,
    form: (t) => 60 + 20 * t,
    reps: (t) => 4 + 2 * t,
  },
}

export function loadDemoData(scenario: DemoScenario = 'improving'): void {
  const def = DEMO_SCENARIOS[scenario]
  const rand = mulberry32(2026 + Object.keys(DEMO_SCENARIOS).indexOf(scenario))
  const noise = (amp: number) => (rand() - 0.5) * 2 * amp
  const now = new Date()
  const demo: Session[] = []

  for (let i = 0; i < def.days; i++) {
    const t = def.days === 1 ? 1 : i / (def.days - 1)
    const day = new Date(now)
    day.setDate(now.getDate() - (def.days - 1 - i))
    day.setHours(8 + Math.floor(rand() * 3), Math.floor(rand() * 60), 0, 0)
    if (day > now) day.setTime(now.getTime() - 60_000) // never in the future

    const before: Symptoms | undefined = def.symptoms
      ? {
          tingling: clamp(Math.round(def.tingling(t) + noise(def.noise)), 0, 10),
          numbness: clamp(Math.round(def.numbness(t) + noise(def.noise)), 0, 10),
          pain: clamp(Math.round(def.pain(t) + noise(def.noise)), 0, 10),
          wokeAtNight: rand() < def.wake(t),
        }
      : undefined
    const after: Symptoms | undefined = before && {
      tingling: clamp(before.tingling - (rand() < 0.7 ? 1 : 0), 0, 10),
      numbness: clamp(before.numbness - (rand() < 0.5 ? 1 : 0), 0, 10),
      pain: clamp(before.pain - (rand() < 0.5 ? 1 : 0), 0, 10),
      wokeAtNight: before.wokeAtNight,
    }

    const positions: PositionResult[] = POSITIONS.map(({ position, base, rom }) => {
      const reps = clamp(Math.round(def.reps(t) + noise(1)), 2, 8)
      return {
        position,
        repetitions: reps,
        durationSeconds: reps * 5,
        formScore: clamp(Math.round(def.form(t) + base + noise(6)), 25, 98),
        rangeOfMotion: {
          mcp: clamp(Math.round(rom[0] * (0.8 + 0.2 * t) + noise(3)), 0, 100),
          pip: clamp(Math.round(rom[1] * (0.8 + 0.2 * t) + noise(3)), 0, 110),
          dip: clamp(Math.round(rom[2] * (0.8 + 0.2 * t) + noise(3)), 0, 90),
        },
      }
    })

    const session: Session = {
      id: `demo-${day.toISOString().slice(0, 10)}`,
      completedAt: day.toISOString(),
      durationSeconds: positions.reduce((n, p) => n + p.durationSeconds, 0) + 30,
      repetitions: positions.reduce((n, p) => n + p.repetitions, 0),
      formScore: Math.round(positions.reduce((n, p) => n + p.formScore, 0) / positions.length),
      positions,
      source: 'demo',
    }
    if (before) session.symptomsBefore = before
    if (after) session.symptomsAfter = after
    const gripMax = def.grip?.(t, i)
    if (gripMax !== undefined) {
      const m = Math.round((gripMax + noise(1.2)) * 10) / 10
      session.grip = { maximumIndex: m, averageIndex: Math.round(m * 0.82 * 10) / 10 }
    }
    demo.push(session)
  }

  // Replace earlier demo data but keep any real sessions and check-ins.
  const real = readAll().filter((s) => s.source !== 'demo')
  write(SESSIONS_KEY, sortByDate([...real, ...demo]))
}
