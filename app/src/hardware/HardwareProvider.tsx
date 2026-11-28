import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { NullDevice, SimulatedDevice, type BuzzPattern, type HardwareDevice, type HardwareMode, type HardwareStatus } from './device'
import { useArduinoWearable, type ArduinoWearableState } from './useArduinoWearable'

/**
 * One place that owns the sensor for the whole app.
 *  - "Simulated": a virtual sensor (SimulatedDevice).
 *  - "Arduino": the real wearable, through the teammate's useArduinoWearable hook (Web Serial).
 * A serial port can only be opened once, so every screen shares this one connection.
 */

const MODE_KEY = 'handrehab:v1:sensor-mode'

function readSimulated(): boolean {
  try {
    return localStorage.getItem(MODE_KEY) === 'simulated'
  } catch {
    return false
  }
}

export interface HardwareContextValue {
  /** 'none', 'simulated' or 'connected' (a real Arduino). */
  status: HardwareStatus
  /** What the Sensor menu shows. */
  mode: HardwareMode
  setMode: (mode: HardwareMode) => void
  /** Try the last-used sensor again (must be called from a click, because the browser asks for the USB port). */
  reconnect: () => void
  /** The real sensor is connected but has stopped sending readings. */
  stale: boolean
  /** A real Arduino connection is being set up. */
  connecting: boolean
  /** Web Serial (Chrome or Edge) is available for the real Arduino. */
  arduinoSupported: boolean
  /** Listen to raw readings (0-1023). Returns a function that stops listening. */
  subscribe: (listener: (raw: number) => void) => () => void
  buzz: (ms: number) => void
  pattern: (name: BuzzPattern) => void
  /** True for a moment after a buzz, so the screen can flash the 📳 icon. */
  buzzing: boolean
  /** Only the simulated sensor has a virtual squeeze. */
  setSqueeze?: (held: boolean) => void
  /** The shared Arduino connection, for screens that show it (the Exercise screen's wearable panel). */
  wearable: ArduinoWearableState
  /** The Exercise screen asks for the LED to be on while the form is wrong. */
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

  const listeners = useRef(new Set<(raw: number) => void>())
  const deviceRef = useRef<HardwareDevice>(new NullDevice())
  const buzzTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const wearableRef = useRef(wearable)
  wearableRef.current = wearable

  const flash = useCallback((ms: number) => {
    setBuzzing(true)
    if (buzzTimer.current) clearTimeout(buzzTimer.current)
    buzzTimer.current = setTimeout(() => setBuzzing(false), Math.max(400, ms))
  }, [])

  // The simulated sensor runs only while it is selected.
  useEffect(() => {
    if (!simulated) return
    const device = new SimulatedDevice(flash)
    deviceRef.current = device
    device.start((raw) => listeners.current.forEach((l) => l(raw)))
    return () => {
      device.stop()
      if (deviceRef.current === device) deviceRef.current = new NullDevice()
    }
  }, [simulated, flash])

  // Real readings: pressurePercent is 0-100, so scale it to the 0-1023 range the app uses.
  const reading = wearable.reading
  useEffect(() => {
    if (!arduinoOn || !reading) return
    const raw = Math.round(Math.min(100, Math.max(0, reading.pressurePercent)) * 10.23)
    listeners.current.forEach((l) => l(raw))
  }, [arduinoOn, reading])

  useEffect(() => () => {
    if (buzzTimer.current) clearTimeout(buzzTimer.current)
  }, [])

  const setMode = useCallback((m: HardwareMode) => {
    const wantSimulated = m === 'simulated'
    try {
      localStorage.setItem(MODE_KEY, wantSimulated ? 'simulated' : 'none')
    } catch {
      /* storage can be unavailable; the choice then lasts until the page reloads */
    }
    setSimulated(wantSimulated)
    if (m === 'arduino') {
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
    return () => {
      listeners.current.delete(listener)
    }
  }, [])

  const buzz = useCallback(
    (ms: number) => {
      if (wearableRef.current.status === 'connected') {
        // The wearable has an LED, not a buzzer: flash it instead.
        void wearableRef.current.setLed(true)
        flash(ms)
        setTimeout(() => void wearableRef.current.setLed(false), ms)
      } else deviceRef.current.buzz(ms)
    },
    [flash],
  )
  const pattern = useCallback(
    (name: BuzzPattern) => {
      if (wearableRef.current.status === 'connected') buzz(name === 'SUCCESS' ? 450 : 200)
      else deviceRef.current.pattern(name)
    },
    [buzz],
  )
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

/**
 * The shared Arduino connection for the Exercise screen. While the screen is open it tells the provider
 * whether the form is wrong, and the provider lights the LED.
 */
export function useSharedWearable(incorrectForm: boolean): ArduinoWearableState {
  const { wearable, setIncorrectForm } = useHardware()
  useEffect(() => {
    setIncorrectForm(incorrectForm)
  }, [incorrectForm, setIncorrectForm])
  useEffect(() => () => setIncorrectForm(false), [setIncorrectForm])
  return wearable
}

/** The settings control: None / Simulated / Connect Arduino. Also flashes 📳 on a buzz. */
export function SensorControl() {
  const { mode, setMode, buzzing, arduinoSupported, connecting } = useHardware()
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
          <option value="arduino" disabled={!arduinoSupported}>
            {connecting ? 'Connecting Arduino…' : arduinoSupported ? 'Connect Arduino' : 'Arduino (needs Chrome or Edge)'}
          </option>
        </select>
      </label>
    </div>
  )
}
