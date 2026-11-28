/**
 * The hardware connection point. Screens never talk to a sensor directly: they use a HardwareDevice
 * (through useHardware() in HardwareProvider.tsx). A real Arduino device can be added later by
 * implementing this same interface; nothing else needs to change.
 *
 * Readings are raw values from 0 to 1023, like an Arduino analogRead.
 */

export type HardwareStatus = 'none' | 'simulated' | 'connected'
export type HardwareMode = 'none' | 'simulated' | 'arduino'
export type BuzzPattern = 'HOLD_START' | 'SUCCESS' | 'ERROR'

export const MAX_RAW = 1023

export interface HardwareDevice {
  readonly status: HardwareStatus
  /** Start delivering readings. */
  start(onReading: (raw: number) => void): void
  /** Stop delivering readings and release anything held. */
  stop(): void
  /** Buzz the device (a vibration motor, on the real hardware). */
  buzz(ms: number): void
  /** Play a named buzz pattern. */
  pattern(name: BuzzPattern): void
  /** Simulated device only: hold the virtual squeeze down or let it go. */
  setSqueeze?(held: boolean): void
}

/** The default: no sensor. Does nothing. */
export class NullDevice implements HardwareDevice {
  readonly status = 'none' as const
  start(): void {}
  stop(): void {}
  buzz(): void {}
  pattern(): void {}
}

const PATTERN_MS: Record<BuzzPattern, number> = { HOLD_START: 150, SUCCESS: 450, ERROR: 700 }

/**
 * A virtual sensor for demos. While the G key (or the on-screen squeeze button) is held, the reading
 * ramps from 0 up to 800 over 1.5 s. When released it ramps back down the same way.
 */
export class SimulatedDevice implements HardwareDevice {
  readonly status = 'simulated' as const
  static readonly PEAK = 800
  static readonly RAMP_SECONDS = 1.5
  private static readonly TICK_MS = 50

  private value = 0
  private held = false
  private timer: ReturnType<typeof setInterval> | null = null
  private onReading: ((raw: number) => void) | null = null

  constructor(private readonly onBuzz: (ms: number) => void = () => {}) {}

  private readonly keyDown = (e: KeyboardEvent) => {
    if (e.repeat || e.key.toLowerCase() !== 'g') return
    const el = e.target as HTMLElement | null
    if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return
    this.held = true
  }
  private readonly keyUp = (e: KeyboardEvent) => {
    if (e.key.toLowerCase() === 'g') this.held = false
  }
  private readonly release = () => {
    this.held = false
  }

  start(onReading: (raw: number) => void): void {
    this.stop()
    this.onReading = onReading
    window.addEventListener('keydown', this.keyDown)
    window.addEventListener('keyup', this.keyUp)
    window.addEventListener('blur', this.release)
    const perSecond = SimulatedDevice.PEAK / SimulatedDevice.RAMP_SECONDS
    let last = Date.now()
    this.timer = setInterval(() => {
      // Ramp by real elapsed time, so timer drift does not change how fast the reading rises.
      const now = Date.now()
      const step = perSecond * Math.min(0.25, (now - last) / 1000)
      last = now
      this.value = this.held ? Math.min(SimulatedDevice.PEAK, this.value + step) : Math.max(0, this.value - step)
      // A little noise, like a real sensor, but never while fully relaxed.
      const noisy = this.value > 0 ? this.value + (Math.random() - 0.5) * 12 : 0
      this.onReading?.(Math.round(Math.min(MAX_RAW, Math.max(0, noisy))))
    }, SimulatedDevice.TICK_MS)
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    this.onReading = null
    this.held = false
    this.value = 0
    window.removeEventListener('keydown', this.keyDown)
    window.removeEventListener('keyup', this.keyUp)
    window.removeEventListener('blur', this.release)
  }

  buzz(ms: number): void {
    this.onBuzz(ms)
  }

  pattern(name: BuzzPattern): void {
    this.onBuzz(PATTERN_MS[name])
  }

  setSqueeze(held: boolean): void {
    this.held = held
  }
}
