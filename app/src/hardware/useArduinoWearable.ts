import { useCallback, useEffect, useRef, useState } from 'react'

export const ARDUINO_BAUD_RATE = 115200
// Arduino UNO analogRead() returns a 10-bit value from 0 to 1023.
// The final JSON protocol carries pressurePercent, so this fallback is only
// for older UNO sketches that emit one raw pressure number per line.
export const ARDUINO_ADC_RAW_MAX = 1023
const READING_STALE_AFTER_MS = 1500

export interface ArduinoReading {
  protocol?: 'json' | 'pressure-only'
  mpuConnected: boolean
  pitch: number | null
  roll: number | null
  pressureRaw: number
  pressurePercent: number
  led: boolean
  timestamp: number
}

export type WearableStatus = 'unsupported' | 'disconnected' | 'connecting' | 'connected' | 'error'

interface SerialReader {
  read(): Promise<{ value?: Uint8Array; done: boolean }>
  cancel(): Promise<void>
  releaseLock(): void
}

interface SerialWriter {
  write(data: Uint8Array): Promise<void>
  releaseLock(): void
}

interface SerialPortLike {
  readable: ReadableStream<Uint8Array> | null
  writable: WritableStream<Uint8Array> | null
  open(options: { baudRate: number }): Promise<void>
  close(): Promise<void>
}

interface SerialApi {
  requestPort(): Promise<SerialPortLike>
}

function serialApi(): SerialApi | undefined {
  if (typeof navigator === 'undefined') return undefined
  return (navigator as Navigator & { serial?: SerialApi }).serial
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Unknown wearable connection error.'
}

export function isArduinoReading(value: unknown): value is ArduinoReading {
  if (!value || typeof value !== 'object') return false
  const reading = value as Partial<ArduinoReading>
  const pressurePercent = reading.pressurePercent
  const validMpuValues = reading.mpuConnected === false
    ? reading.pitch === null && reading.roll === null
    : reading.mpuConnected === true && Number.isFinite(reading.pitch) && Number.isFinite(reading.roll)
  return reading.mpuConnected !== undefined
    && validMpuValues
    && Number.isFinite(reading.pressureRaw)
    && typeof pressurePercent === 'number'
    && Number.isFinite(pressurePercent)
    && pressurePercent >= 0
    && pressurePercent <= 100
    && typeof reading.led === 'boolean'
    && Number.isFinite(reading.timestamp)
}

/**
 * Accept the documented JSON protocol and the current pressure-only prototype
 * firmware, which emits one Arduino UNO ADC integer per line (for example `437\n`).
 */
export function parseArduinoLine(line: string, receivedAt = Date.now()): ArduinoReading | null {
  const trimmed = line.trim()
  if (!trimmed) return null

  try {
    const parsed: unknown = JSON.parse(trimmed)
    if (isArduinoReading(parsed)) return { ...parsed, protocol: 'json' }
  } catch {
    // The pressure-only firmware is not JSON; try its numeric line format below.
  }

  const pressureRaw = Number(trimmed)
  if (!Number.isFinite(pressureRaw) || pressureRaw < 0 || pressureRaw > ARDUINO_ADC_RAW_MAX) return null
  return {
    protocol: 'pressure-only',
    mpuConnected: false,
    pitch: null,
    roll: null,
    pressureRaw,
    pressurePercent: Math.min(100, Math.max(0, (pressureRaw / ARDUINO_ADC_RAW_MAX) * 100)),
    led: false,
    timestamp: receivedAt,
  }
}

export interface ArduinoWearableState {
  status: WearableStatus
  supported: boolean
  reading: ArduinoReading | null
  readingIsStale: boolean
  lastReadingAt: number | null
  malformedMessages: number
  lastError: string | null
  connect: () => Promise<void>
  disconnect: () => Promise<void>
  setLed: (enabled: boolean) => Promise<void>
}

export function useArduinoWearable({ incorrectForm = false }: { incorrectForm?: boolean } = {}): ArduinoWearableState {
  const supported = typeof navigator !== 'undefined' && Boolean(serialApi())
  const [status, setStatus] = useState<WearableStatus>(supported ? 'disconnected' : 'unsupported')
  const [reading, setReading] = useState<ArduinoReading | null>(null)
  const [lastReadingAt, setLastReadingAt] = useState<number | null>(null)
  const [clock, setClock] = useState(() => Date.now())
  const [malformedMessages, setMalformedMessages] = useState(0)
  const [lastError, setLastError] = useState<string | null>(null)
  const portRef = useRef<SerialPortLike | null>(null)
  const readerRef = useRef<SerialReader | null>(null)
  const writerRef = useRef<SerialWriter | null>(null)
  const stopRequestedRef = useRef(false)
  const generationRef = useRef(0)
  const ledStateRef = useRef<boolean | null>(null)
  const writeChainRef = useRef(Promise.resolve())

  const setLed = useCallback((enabled: boolean): Promise<void> => {
    if (ledStateRef.current === enabled) return writeChainRef.current
    ledStateRef.current = enabled
    writeChainRef.current = writeChainRef.current.then(async () => {
      const writer = writerRef.current
      if (!writer) return
      await writer.write(new TextEncoder().encode(enabled ? '1' : '0'))
    }).catch((error: unknown) => {
      setLastError(`LED command failed: ${errorMessage(error)}`)
    })
    return writeChainRef.current
  }, [])

  const disconnect = useCallback(async () => {
    stopRequestedRef.current = true
    generationRef.current += 1
    await setLed(false)
    const reader = readerRef.current
    readerRef.current = null
    if (reader) {
      try { await reader.cancel() } catch { /* reader may already be closed */ }
      try { reader.releaseLock() } catch { /* lock may already be released */ }
    }
    const writer = writerRef.current
    writerRef.current = null
    if (writer) {
      try { writer.releaseLock() } catch { /* lock may already be released */ }
    }
    const port = portRef.current
    portRef.current = null
    if (port) {
      try { await port.close() } catch { /* disconnect is best effort */ }
    }
    ledStateRef.current = null
    setReading(null)
    setLastReadingAt(null)
    setStatus(supported ? 'disconnected' : 'unsupported')
  }, [setLed, supported])

  const readLoop = useCallback(async (port: SerialPortLike, generation: number) => {
    let reader: SerialReader | null = null
    const decoder = new TextDecoder()
    let buffer = ''
    try {
      if (!port.readable) throw new Error('The selected serial port has no readable stream.')
      reader = port.readable.getReader() as unknown as SerialReader
      readerRef.current = reader
      while (!stopRequestedRef.current && generationRef.current === generation) {
        const { value, done } = await reader.read()
        if (done) break
        if (!value) continue
        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split(/\r?\n/)
        buffer = lines.pop() ?? ''
        for (const line of lines) {
          const trimmed = line.trim()
          if (!trimmed) continue
          try {
            const parsed = parseArduinoLine(trimmed)
            if (!parsed) throw new Error('Message failed the wearable schema check.')
            setReading(parsed)
            setLastReadingAt(Date.now())
            setLastError(null)
          } catch (error: unknown) {
            setMalformedMessages((count) => count + 1)
            setLastError(`Malformed wearable message: ${errorMessage(error)}`)
          }
        }
      }
    } catch (error: unknown) {
      if (!stopRequestedRef.current && generationRef.current === generation) {
        setLastError(`Wearable disconnected: ${errorMessage(error)}`)
        setStatus('error')
      }
    } finally {
      if (readerRef.current === reader) readerRef.current = null
      if (reader) {
        try { reader.releaseLock() } catch { /* lock may already be released */ }
      }
      if (!stopRequestedRef.current && generationRef.current === generation) {
        portRef.current = null
        const writer = writerRef.current
        writerRef.current = null
        if (writer) {
          try { writer.releaseLock() } catch { /* lock may already be released */ }
        }
        try { await port.close() } catch { /* port may already be disconnected */ }
        setStatus('error')
      }
    }
  }, [])

  const connect = useCallback(async () => {
    const serial = serialApi()
    if (!serial) {
      setStatus('unsupported')
      setLastError('Web Serial is unavailable in this browser or context.')
      return
    }
    await disconnect()
    setStatus('connecting')
    setLastError(null)
    try {
      const port = await serial.requestPort()
      await port.open({ baudRate: ARDUINO_BAUD_RATE })
      portRef.current = port
      if (port.writable) writerRef.current = port.writable.getWriter() as unknown as SerialWriter
      stopRequestedRef.current = false
      generationRef.current += 1
      const generation = generationRef.current
      ledStateRef.current = null
      setStatus('connected')
      void readLoop(port, generation).catch((error: unknown) => {
        setLastError(`Wearable read failed: ${errorMessage(error)}`)
        setStatus('error')
      })
    } catch (error: unknown) {
      stopRequestedRef.current = true
      const port = portRef.current
      portRef.current = null
      if (port) {
        try { await port.close() } catch { /* port may not have opened */ }
      }
      setStatus('disconnected')
      setLastError(errorMessage(error) === 'The user aborted a request.' ? null : errorMessage(error))
    }
  }, [disconnect, readLoop])

  useEffect(() => {
    const interval = window.setInterval(() => setClock(Date.now()), 500)
    return () => window.clearInterval(interval)
  }, [])

  useEffect(() => {
    if (status === 'connected') void setLed(incorrectForm)
  }, [incorrectForm, setLed, status])

  useEffect(() => () => { void disconnect() }, [disconnect])

  const readingIsStale = status !== 'connected' || lastReadingAt === null || clock - lastReadingAt > READING_STALE_AFTER_MS
  return { status, supported, reading, readingIsStale, lastReadingAt, malformedMessages, lastError, connect, disconnect, setLed }
}
