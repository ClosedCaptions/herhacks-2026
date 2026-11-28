import type { PositionResult, Session, Symptoms, TendonPosition } from '../shared/types'

const SESSIONS_KEY = 'handrehab:v1:sessions'
const GOAL_KEY = 'handrehab:v1:goal'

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
}

/** Oldest first. */
export function getSessions(): Session[] {
  return sortByDate(readAll())
}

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
  { position: 'STRAIGHT_FIST', base: -5, rom: [10, 85, 60] },
]

const DEMO_DAYS = 14

export function loadDemoData(): void {
  const rand = mulberry32(2026)
  const noise = (amp: number) => (rand() - 0.5) * 2 * amp
  const now = new Date()
  const demo: Session[] = []

  for (let i = 0; i < DEMO_DAYS; i++) {
    const t = i / (DEMO_DAYS - 1) // 0 = oldest, 1 = today
    const day = new Date(now)
    day.setDate(now.getDate() - (DEMO_DAYS - 1 - i))
    day.setHours(8 + Math.floor(rand() * 3), Math.floor(rand() * 60), 0, 0)
    if (day > now) day.setTime(now.getTime() - 60_000) // never in the future

    const before: Symptoms = {
      tingling: clamp(Math.round(7 - 4.4 * t + noise(0.6)), 0, 10),
      numbness: clamp(Math.round(6 - 3 * t + noise(0.9)), 0, 10),
      pain: clamp(Math.round(5 - 2.5 * t + noise(0.9)), 0, 10),
      wokeAtNight: t < 0.45 ? rand() < 0.7 : rand() < 0.1,
    }
    const after: Symptoms = {
      tingling: clamp(before.tingling - (rand() < 0.7 ? 1 : 0), 0, 10),
      numbness: clamp(before.numbness - (rand() < 0.5 ? 1 : 0), 0, 10),
      pain: clamp(before.pain - (rand() < 0.5 ? 1 : 0), 0, 10),
      wokeAtNight: before.wokeAtNight,
    }

    const positions: PositionResult[] = POSITIONS.map(({ position, base, rom }) => {
      const reps = clamp(Math.round(4 + 3 * t + noise(1)), 3, 8)
      return {
        position,
        repetitions: reps,
        durationSeconds: reps * 5,
        formScore: clamp(Math.round(58 + 30 * t + base + noise(6)), 35, 98),
        rangeOfMotion: {
          mcp: clamp(Math.round(rom[0] * (0.8 + 0.2 * t) + noise(3)), 0, 100),
          pip: clamp(Math.round(rom[1] * (0.8 + 0.2 * t) + noise(3)), 0, 110),
          dip: clamp(Math.round(rom[2] * (0.8 + 0.2 * t) + noise(3)), 0, 90),
        },
      }
    })

    const repetitions = positions.reduce((n, p) => n + p.repetitions, 0)
    const formScore = Math.round(positions.reduce((n, p) => n + p.formScore, 0) / positions.length)
    const hasGrip = i % 2 === 0

    demo.push({
      id: `demo-${day.toISOString().slice(0, 10)}`,
      completedAt: day.toISOString(),
      durationSeconds: positions.reduce((n, p) => n + p.durationSeconds, 0) + 30,
      repetitions,
      formScore,
      positions,
      symptomsBefore: before,
      symptomsAfter: after,
      ...(hasGrip
        ? {
            grip: {
              maximumKg: Math.round((15 + 6 * t + noise(0.8)) * 10) / 10,
              averageKg: Math.round((12 + 5 * t + noise(0.8)) * 10) / 10,
            },
          }
        : {}),
      source: 'demo' as const,
    })
  }

  // Replace earlier demo data but keep any real sessions.
  const real = readAll().filter((s) => s.source !== 'demo')
  write(SESSIONS_KEY, sortByDate([...real, ...demo]))
}
