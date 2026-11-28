import { isDemoMode } from '../../coach/coach'
import type { Symptoms } from '../../shared/types'

export const MAX_RECORD_SECONDS = 15
const REQUEST_TIMEOUT_MS = 20_000
export const MIN_CONFIDENCE = 0.6

export interface VoiceResult {
  symptoms: Symptoms
  notes: string
  /** YYYY-MM-DD the user mentioned, or '' if none. */
  date: string
  confidence: number
}

function localToday(): string {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export function voiceSupported(): boolean {
  return typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia
}

export interface Recorder {
  /** Stop early; the promise from `done` resolves with the audio. */
  stop(): void
  done: Promise<Blob>
}

/** Records up to 15 s of microphone audio as webm. Rejects if the microphone is unavailable. */
export async function startRecording(): Promise<Recorder> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
  const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : 'audio/webm'
  const recorder = new MediaRecorder(stream, { mimeType })
  const chunks: Blob[] = []
  recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data)

  let stopped = false
  const finish = () => {
    if (stopped) return
    stopped = true
    clearTimeout(limit)
    if (recorder.state !== 'inactive') recorder.stop()
  }
  const limit = setTimeout(finish, MAX_RECORD_SECONDS * 1000)

  const done = new Promise<Blob>((resolve, reject) => {
    recorder.onstop = () => {
      stream.getTracks().forEach((t) => t.stop())
      resolve(new Blob(chunks, { type: 'audio/webm' }))
    }
    recorder.onerror = () => {
      stream.getTracks().forEach((t) => t.stop())
      reject(new Error('recording failed'))
    }
  })
  recorder.start()
  return { stop: finish, done }
}

/** Sends the audio to the server (which forwards it to Gemini). Returns null on any failure. */
export async function readVoiceCheckIn(audio: Blob): Promise<VoiceResult | null> {
  if (isDemoMode()) {
    return {
      symptoms: { tingling: 4, numbness: 3, pain: 2, wokeAtNight: true },
      notes: 'Sample result (demo mode): some tingling, mild numbness, woke once last night.',
      date: '',
      confidence: 0.9,
    }
  }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  try {
    const res = await fetch('/api/checkin-voice', {
      method: 'POST',
      headers: { 'Content-Type': audio.type || 'audio/webm', 'X-Today': localToday() },
      body: audio,
      signal: controller.signal,
    })
    if (!res.ok) return null
    const d = await res.json()
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(10, Math.max(0, Math.round(v))) : null)
    const tingling = num(d.tingling)
    const numbness = num(d.numbness)
    const pain = num(d.pain)
    if (tingling === null || numbness === null || pain === null || typeof d.confidence !== 'number') return null
    return {
      symptoms: { tingling, numbness, pain, wokeAtNight: d.woke_at_night === true },
      notes: typeof d.notes === 'string' ? d.notes : '',
      date: typeof d.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d.date) ? d.date : '',
      confidence: d.confidence,
    }
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}
