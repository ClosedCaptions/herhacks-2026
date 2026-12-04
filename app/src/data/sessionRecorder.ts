import type { GripReading, PositionResult, RangeOfMotion, Session, Symptoms, TendonPosition } from '../shared/types'
import { saveSession } from './storage'

/** Same shape as AngleAnalysis.fingers from the tracking code: flexion in degrees, null when not tracked. */
type FingerAngles = Record<string, { mcp: number | null; pip: number | null; dip: number | null }>

interface Tally {
  scores: number[]
  mcp: number[]
  pip: number[]
  dip: number[]
  reps: number
  holdSeconds: number
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0)

/**
 * Collects the results of one exercise session so they can be logged.
 *
 *   const rec = useRef(new SessionRecorder())
 *   rec.current.sample(target, result.score, result.angles.fingers, frameSeconds)   // every frame in the target position
 *   rec.current.completeRep(target)                                                  // each time a hold completes
 *   const session = rec.current.build({ symptomsBefore, symptomsAfter })             // at the end
 *   saveSession(session)
 */
export class SessionRecorder {
  private readonly startedAt = Date.now()
  private readonly tallies = new Map<TendonPosition, Tally>()

  private tally(position: TendonPosition): Tally {
    let t = this.tallies.get(position)
    if (!t) {
      t = { scores: [], mcp: [], pip: [], dip: [], reps: 0, holdSeconds: 0 }
      this.tallies.set(position, t)
    }
    return t
  }

  /** Record one frame while the user is in (or working toward) `position`. `score` is 0-100. */
  sample(position: TendonPosition, score: number, fingers?: FingerAngles, frameSeconds = 0): void {
    if (!Number.isFinite(score)) return
    const t = this.tally(position)
    t.scores.push(Math.max(0, Math.min(100, score)))
    t.holdSeconds += frameSeconds
    for (const f of Object.values(fingers ?? {})) {
      if (f.mcp != null) t.mcp.push(f.mcp)
      if (f.pip != null) t.pip.push(f.pip)
      if (f.dip != null) t.dip.push(f.dip)
    }
  }

  completeRep(position: TendonPosition): void {
    this.tally(position).reps++
  }

  get repetitions(): number {
    return [...this.tallies.values()].reduce((n, t) => n + t.reps, 0)
  }

  /** Builds the Session. Positions with no frames recorded are left out. */
  build(extra: { symptomsBefore?: Symptoms | null; symptomsAfter?: Symptoms | null; grip?: GripReading | null } = {}): Session {
    const positions: PositionResult[] = [...this.tallies.entries()]
      .filter(([, t]) => t.scores.length > 0)
      .map(([position, t]) => {
        const rangeOfMotion: RangeOfMotion = {
          mcp: Math.round(mean(t.mcp)),
          pip: Math.round(mean(t.pip)),
          dip: Math.round(mean(t.dip)),
        }
        return {
          position,
          repetitions: t.reps,
          durationSeconds: Math.round(t.holdSeconds),
          formScore: Math.round(mean(t.scores)),
          rangeOfMotion,
        }
      })

    const session: Session = {
      id: `session-${this.startedAt}`,
      completedAt: new Date().toISOString(),
      durationSeconds: Math.round((Date.now() - this.startedAt) / 1000),
      repetitions: positions.reduce((n, p) => n + p.repetitions, 0),
      formScore: positions.length ? Math.round(mean(positions.map((p) => p.formScore))) : 0,
      positions,
      source: 'actual',
    }
    if (extra.symptomsBefore) session.symptomsBefore = extra.symptomsBefore
    if (extra.symptomsAfter) session.symptomsAfter = extra.symptomsAfter
    if (extra.grip) session.grip = extra.grip
    return session
  }

  /** Build and save in one step. Returns the saved session. */
  save(extra: Parameters<SessionRecorder['build']>[0] = {}): Session {
    const session = this.build(extra)
    saveSession(session)
    return session
  }
}
