import type { TendonPosition } from '../shared/types'

export interface HoldUpdate {
  progress: number
  completed: boolean
  elapsedMs: number
}

export class HoldTimer {
  private startedAt: number | null = null
  private completed = false
  private lastNow: number | null = null

  constructor(readonly durationMs = 2000) {}

  update(now: number, condition: boolean, paused = false): HoldUpdate {
    if (!Number.isFinite(now) || (this.lastNow != null && now < this.lastNow)) {
      this.reset()
      return { progress: 0, completed: false, elapsedMs: 0 }
    }
    this.lastNow = now
    if (!condition || paused) {
      this.startedAt = null
      this.completed = false
      return { progress: 0, completed: false, elapsedMs: 0 }
    }
    if (this.startedAt == null) this.startedAt = now
    const elapsedMs = Math.max(0, now - this.startedAt)
    const progress = Math.min(1, Math.max(0, elapsedMs / this.durationMs))
    const completed = progress >= 1 && !this.completed
    this.completed = this.completed || completed
    return { progress, completed, elapsedMs }
  }

  reset(): void {
    this.startedAt = null
    this.completed = false
    this.lastNow = null
  }
}

export class SequenceCounter {
  private index = 0
  private sequences = 0

  constructor(readonly positions: TendonPosition[]) {}

  completeCurrent(position: TendonPosition): { advanced: boolean; completedSequence: boolean; index: number; sequences: number } {
    if (position !== this.positions[this.index]) return { advanced: false, completedSequence: false, index: this.index, sequences: this.sequences }
    const completedSequence = this.index === this.positions.length - 1
    if (completedSequence) {
      this.sequences += 1
      this.index = 0
    } else this.index += 1
    return { advanced: true, completedSequence, index: this.index, sequences: this.sequences }
  }

  get current(): TendonPosition {
    return this.positions[this.index]
  }

  get completedSequences(): number {
    return this.sequences
  }
}
