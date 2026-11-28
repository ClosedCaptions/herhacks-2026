import type { TendonPosition } from '../shared/types'

export class PositionStabilizer {
  private candidate: TendonPosition | 'UNKNOWN' = 'UNKNOWN'
  private consecutive = 0
  private stable: TendonPosition | 'UNKNOWN' = 'UNKNOWN'

  constructor(private readonly requiredFrames = 4) {}

  update(position: TendonPosition | 'UNKNOWN'): TendonPosition | 'UNKNOWN' {
    if (position === this.candidate) this.consecutive += 1
    else {
      this.candidate = position
      this.consecutive = 1
    }
    if (this.consecutive >= this.requiredFrames) this.stable = this.candidate
    return this.stable
  }

  reset(): void {
    this.candidate = 'UNKNOWN'
    this.consecutive = 0
    this.stable = 'UNKNOWN'
  }
}
