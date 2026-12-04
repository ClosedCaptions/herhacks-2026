import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { MAX_RAW, NullDevice, SimulatedDevice, type BuzzPattern, type HardwareDevice, type HardwareMode, type HardwareStatus } from './device'
import { useArduinoWearable, type ArduinoWearableState } from './useArduinoWearable'

/** One shared sensor owner. A serial port can only be opened once, so every screen uses this connection. */
const MODE_KEY = 'handrehab:v1:sensor-mode'

function readSimulated(): boolean {
  try {
    return localStorage.getItem(MODE_KEY) === 'simulated'
  } catch {
    return false
  }
}

export interface HardwareContextValue {
  status: HardwareStatus
  mode: HardwareMode
  setMode: (mode: HardwareMode) => void
  reconnect: () => void
  stale: boolean
  connecting: boolean
  arduinoSupported: boolean
  /** Listen to normalized raw readings (0–1023). */
  subscribe: (listener: (raw: number) => void) => () => void
  buzz: (ms: number) => void
  pattern: (name: BuzzPattern) => void
  buzzing: boolean
  setSqueeze?: (held: boolean) => void
  wearable: ArduinoWearableState
  /** Set by the exercise screen; only a confidently incorrect pose turns on the LED. */
  setIncorrectForm: (wrong: boolean) => void
}

const HardwareContext = createContext<HardwareContextValue | null>(null)

export function HardwareProvider({ children }: { children: ReactNode }) {
  const [simulated, setSimulated] = useState(readSimulated)
  const [incorrectForm, setIncorrectForm] = useState(false)
  const [buzzing, setBuzzing] = useState(false)
  const wearable = useArduinoWearable({ incorrectForm })
  const arduinoOn = wearable.status === 'connected'
  const lastSource = useRef<'simulated' | 'arduino'>('simulated')
  const wearableRef = useRef(wearable)
  wearableRef.current = wearable
  const listeners = useRef(new Set<(raw: number) => void>())
  const deviceRef = useRef<HardwareDevice>(new NullDevice())
  const buzzTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const flash = useCallback((ms: number) => {
    setBuzzing(true)
    if (buzzTimer.current) clearTimeout(buzzTimer.current)
    buzzTimer.current = setTimeout(() => setBuzzing(false), Math.max(400, ms))
  }, [])

  useEffect(() => {
    if (!simulated) return
    const device = new SimulatedDevice(flash)
    deviceRef.current = device
    device.start((raw) => listeners.current.forEach((listener) => listener(raw)))
    return () => {
      device.stop()
      if (deviceRef.current === device) deviceRef.current = new NullDevice()
    }
  }, [simulated, flash])

  useEffect(() => {
    if (!arduinoOn || wearable.readingIsStale || !wearable.reading) return
    // The pinch flow uses 0–1023 internally; the JSON protocol supplies a percentage.
    const raw = Math.round((wearable.reading.pressurePercent / 100) * MAX_RAW)
    listeners.current.forEach((listener) => listener(raw))
  }, [arduinoOn, wearable.reading, wearable.readingIsStale])

  useEffect(() => () => {
    if (buzzTimer.current) clearTimeout(buzzTimer.current)
  }, [])

  const setMode = useCallback((nextMode: HardwareMode) => {
    const wantSimulated = nextMode === 'simulated'
    try {
      localStorage.setItem(MODE_KEY, wantSimulated ? 'simulated' : 'none')
    } catch {
      /* storage can be unavailable; the choice lasts until reload */
    }
    setSimulated(wantSimulated)
    if (nextMode === 'arduino') {
      lastSource.current = 'arduino'
      void wearableRef.current.connect()
    } else {
      if (wantSimulated) lastSource.current = 'simulated'
      void wearableRef.current.disconnect()
    }
  }, [])

  const reconnect = useCallback(() => {
    if (lastSource.current === 'arduino') void wearableRef.current.connect()
    else setMode('simulated')
  }, [setMode])

  const subscribe = useCallback((listener: (raw: number) => void) => {
    listeners.current.add(listener)
    return () => listeners.current.delete(listener)
  }, [])

  const buzz = useCallback((ms: number) => deviceRef.current.buzz(ms), [])
  const pattern = useCallback((name: BuzzPattern) => deviceRef.current.pattern(name), [])
  const setSqueeze = useCallback((held: boolean) => deviceRef.current.setSqueeze?.(held), [])

  const value = useMemo<HardwareContextValue>(() => {
    const status: HardwareStatus = arduinoOn ? 'connected' : simulated ? 'simulated' : 'none'
    const mode: HardwareMode = arduinoOn || wearable.status === 'connecting' ? 'arduino' : simulated ? 'simulated' : 'none'
    return {
      status,
      mode,
      setMode,
      reconnect,
      stale: arduinoOn && wearable.readingIsStale,
      connecting: wearable.status === 'connecting',
      arduinoSupported: wearable.supported,
      subscribe,
      buzz,
      pattern,
      buzzing,
      ...(status === 'simulated' ? { setSqueeze } : {}),
      wearable,
      setIncorrectForm,
    }
  }, [arduinoOn, simulated, wearable, setMode, reconnect, subscribe, buzz, pattern, buzzing, setSqueeze])

  return <HardwareContext.Provider value={value}>{children}</HardwareContext.Provider>
}

export function useHardware(): HardwareContextValue {
  const ctx = useContext(HardwareContext)
  if (!ctx) throw new Error('useHardware must be used inside <HardwareProvider>')
  return ctx
}

/** Bridges exercise form state to the shared wearable without opening a second serial port. */
export function useSharedWearable(incorrectForm: boolean): ArduinoWearableState {
  const { wearable, setIncorrectForm } = useHardware()
  useEffect(() => {
    setIncorrectForm(incorrectForm)
  }, [incorrectForm, setIncorrectForm])
  useEffect(() => () => setIncorrectForm(false), [setIncorrectForm])
  return wearable
}

export function SensorControl() {
  const { mode, setMode, buzzing, arduinoSupported, connecting } = useHardware()
  return (
    <div className="flex items-center gap-2">
      <span className={`text-lg transition-opacity ${buzzing ? 'opacity-100' : 'opacity-0'}`} role="status" aria-label={buzzing ? 'Sensor is buzzing' : undefined}>📳</span>
      <label className="flex items-center gap-2 text-sm font-semibold text-teal-900">
        Sensor
        <select className="rounded-lg bg-white px-2 py-1.5 text-sm font-medium text-slate-800 ring-1 ring-teal-900/20" value={mode} onChange={(event) => setMode(event.target.value as HardwareMode)}>
          <option value="none">None</option>
          <option value="simulated">Simulated</option>
          <option value="arduino" disabled={!arduinoSupported}>{connecting ? 'Connecting Arduino…' : arduinoSupported ? 'Connect Arduino' : 'Arduino (needs Chrome or Edge)'}</option>
        </select>
      </label>
    </div>
  )
}
