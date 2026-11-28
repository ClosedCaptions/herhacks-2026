import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { MAX_RAW, NullDevice, SimulatedDevice, type BuzzPattern, type HardwareDevice, type HardwareMode, type HardwareStatus } from './device'
import { useArduinoWearable, type ArduinoWearableState } from './useArduinoWearable'

const MODE_KEY = 'handrehab:v1:sensor-mode'

function readMode(): HardwareMode {
  try {
    const m = localStorage.getItem(MODE_KEY)
    return m === 'simulated' ? 'simulated' : 'none'
  } catch {
    return 'none'
  }
}

export interface HardwareContextValue {
  status: HardwareStatus
  mode: HardwareMode
  setMode: (mode: HardwareMode) => void
  /** Listen to raw readings (0-1023). Returns a function that stops listening. */
  subscribe: (listener: (raw: number) => void) => () => void
  buzz: (ms: number) => void
  pattern: (name: BuzzPattern) => void
  /** True for a moment after a buzz, so the screen can flash the 📳 icon. */
  buzzing: boolean
  /** Only the simulated sensor has a virtual squeeze. */
  setSqueeze?: (held: boolean) => void
  /** Shared optional Web Serial wearable connection used by exercise and pinch flows. */
  wearable: ArduinoWearableState
}

const HardwareContext = createContext<HardwareContextValue | null>(null)

export function HardwareProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<HardwareMode>(readMode)
  const [buzzing, setBuzzing] = useState(false)
  const wearable = useArduinoWearable()
  const listeners = useRef(new Set<(raw: number) => void>())
  const deviceRef = useRef<HardwareDevice>(new NullDevice())
  const buzzTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const flash = useCallback((ms: number) => {
    setBuzzing(true)
    if (buzzTimer.current) clearTimeout(buzzTimer.current)
    buzzTimer.current = setTimeout(() => setBuzzing(false), Math.max(400, ms))
  }, [])

  useEffect(() => {
    const device: HardwareDevice = mode === 'simulated' && wearable.status !== 'connected' ? new SimulatedDevice(flash) : new NullDevice()
    deviceRef.current = device
    device.start((raw) => listeners.current.forEach((l) => l(raw)))
    return () => {
      device.stop()
      if (deviceRef.current === device) deviceRef.current = new NullDevice()
    }
  }, [mode, flash, wearable.status])

  useEffect(() => {
    if (wearable.status !== 'connected' || wearable.readingIsStale || !wearable.reading) return
    // The provider's existing pinch exercise expects the normalized 0–1023
    // scale. The final JSON protocol supplies a percentage regardless of the
    // board's native ADC resolution.
    const raw = Math.round((wearable.reading.pressurePercent / 100) * MAX_RAW)
    listeners.current.forEach((listener) => listener(raw))
  }, [wearable.reading, wearable.readingIsStale, wearable.status])

  useEffect(() => () => {
    if (buzzTimer.current) clearTimeout(buzzTimer.current)
  }, [])

  const setMode = useCallback((m: HardwareMode) => {
    if (m === 'arduino') {
      setModeState('arduino')
      void wearable.connect()
      return
    }
    void wearable.disconnect()
    const next: HardwareMode = m === 'simulated' ? 'simulated' : 'none'
    try {
      localStorage.setItem(MODE_KEY, next)
    } catch {
      /* storage can be unavailable; the choice then lasts until the page reloads */
    }
    setModeState(next)
  }, [wearable.connect, wearable.disconnect])

  const subscribe = useCallback((listener: (raw: number) => void) => {
    listeners.current.add(listener)
    return () => {
      listeners.current.delete(listener)
    }
  }, [])

  const buzz = useCallback((ms: number) => deviceRef.current.buzz(ms), [])
  const pattern = useCallback((name: BuzzPattern) => deviceRef.current.pattern(name), [])
  const setSqueeze = useCallback((held: boolean) => deviceRef.current.setSqueeze?.(held), [])

  const value = useMemo<HardwareContextValue>(
    () => ({
      status: wearable.status === 'connected' ? 'connected' : mode === 'simulated' ? 'simulated' : 'none',
      mode,
      setMode,
      subscribe,
      buzz,
      pattern,
      buzzing,
      wearable,
      ...(mode === 'simulated' ? { setSqueeze } : {}),
    }),
    [mode, setMode, subscribe, buzz, pattern, buzzing, setSqueeze, wearable],
  )

  return <HardwareContext.Provider value={value}>{children}</HardwareContext.Provider>
}

export function useHardware(): HardwareContextValue {
  const ctx = useContext(HardwareContext)
  if (!ctx) throw new Error('useHardware must be used inside <HardwareProvider>')
  return ctx
}

/** The settings control for no sensor, the simulator, or the optional Arduino wearable. */
export function SensorControl() {
  const { mode, setMode, buzzing } = useHardware()
  return (
    <div className="flex items-center gap-2">
      <span
        className={`text-lg transition-opacity ${buzzing ? 'opacity-100' : 'opacity-0'}`}
        role="status"
        aria-label={buzzing ? 'Sensor is buzzing' : undefined}
      >
        📳
      </span>
      <label className="flex items-center gap-2 text-sm font-semibold text-teal-900">
        Sensor
        <select
          className="rounded-lg bg-white px-2 py-1.5 text-sm font-medium text-slate-800 ring-1 ring-teal-900/20"
          value={mode}
          onChange={(e) => setMode(e.target.value as HardwareMode)}
        >
          <option value="none">None</option>
          <option value="simulated">Simulated</option>
          <option value="arduino">Arduino USB</option>
        </select>
      </label>
    </div>
  )
}
