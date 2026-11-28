import { useEffect, useRef, useState } from 'react'
import { saveCheckIn } from '../../data/storage'
import type { Symptoms } from '../../shared/types'
import {
  MAX_RECORD_SECONDS,
  MIN_CONFIDENCE,
  readVoiceCheckIn,
  startRecording,
  voiceSupported,
  type Recorder,
} from './voice'

export interface CheckInProps {
  title: string
  onSubmit: (symptoms: Symptoms | null) => void
}

type SliderKey = 'tingling' | 'numbness' | 'pain'

const SLIDERS: { key: SliderKey; label: string; hint: string }[] = [
  { key: 'tingling', label: 'Tingling', hint: 'Pins and needles in your fingers' },
  { key: 'numbness', label: 'Numbness', hint: 'Fingers feel dull or "asleep"' },
  { key: 'pain', label: 'Pain', hint: 'Aching or sharp pain in hand or wrist' },
]

const pad = (n: number) => String(n).padStart(2, '0')
const toInputDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const daysAgo = (n: number) => {
  const d = new Date()
  d.setDate(d.getDate() - n)
  return toInputDate(d)
}

/** Today keeps the current time; a past day is recorded at midday. */
function dateFromInput(value: string): Date {
  const now = new Date()
  if (!value || value >= toInputDate(now)) return now
  const [y, m, d] = value.split('-').map(Number)
  return new Date(y, m - 1, d, 12, 0, 0)
}

const DATE_CHOICES = [
  { label: 'Today', days: 0 },
  { label: 'Yesterday', days: 1 },
  { label: '2 days ago', days: 2 },
]

function describe(value: number): string {
  if (value === 0) return 'None'
  if (value <= 3) return 'Mild'
  if (value <= 6) return 'Moderate'
  if (value <= 8) return 'Strong'
  return 'Severe'
}

const stepButton =
  'flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-teal-50 text-3xl font-bold text-teal-900 ring-2 ring-teal-700/30 hover:bg-teal-100 focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-teal-700 active:bg-teal-200 disabled:opacity-40'

const sliderClasses =
  'h-14 w-full cursor-pointer appearance-none rounded-full bg-transparent focus-visible:outline-4 focus-visible:outline-offset-4 focus-visible:outline-teal-700 ' +
  '[&::-webkit-slider-runnable-track]:h-5 [&::-webkit-slider-runnable-track]:rounded-full [&::-webkit-slider-runnable-track]:bg-teal-200 ' +
  '[&::-webkit-slider-thumb]:-mt-4.5 [&::-webkit-slider-thumb]:h-13 [&::-webkit-slider-thumb]:w-13 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-4 [&::-webkit-slider-thumb]:border-white [&::-webkit-slider-thumb]:bg-teal-700 [&::-webkit-slider-thumb]:shadow-lg ' +
  '[&::-moz-range-track]:h-5 [&::-moz-range-track]:rounded-full [&::-moz-range-track]:bg-teal-200 ' +
  '[&::-moz-range-thumb]:h-12 [&::-moz-range-thumb]:w-12 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-4 [&::-moz-range-thumb]:border-white [&::-moz-range-thumb]:bg-teal-700'

export function CheckIn({ title, onSubmit }: CheckInProps) {
  const [values, setValues] = useState<Record<SliderKey, number>>({ tingling: 0, numbness: 0, pain: 0 })
  const [wokeAtNight, setWokeAtNight] = useState<boolean | null>(null)

  const [dateValue, setDateValue] = useState(() => toInputDate(new Date()))
  const [voice, setVoice] = useState<'idle' | 'recording' | 'processing'>('idle')
  const [secondsLeft, setSecondsLeft] = useState(MAX_RECORD_SECONDS)
  const [voiceMessage, setVoiceMessage] = useState('')
  const recorderRef = useRef<Recorder | null>(null)
  const tickRef = useRef<number | undefined>(undefined)

  useEffect(
    () => () => {
      window.clearInterval(tickRef.current)
      recorderRef.current?.stop()
    },
    [],
  )

  const startVoice = async () => {
    setVoiceMessage('')
    try {
      const rec = await startRecording()
      recorderRef.current = rec
      setVoice('recording')
      setSecondsLeft(MAX_RECORD_SECONDS)
      tickRef.current = window.setInterval(() => setSecondsLeft((n) => Math.max(0, n - 1)), 1000)
      const audio = await rec.done
      window.clearInterval(tickRef.current)
      recorderRef.current = null
      setVoice('processing')
      const result = await readVoiceCheckIn(audio)
      setVoice('idle')
      if (result && result.confidence >= MIN_CONFIDENCE) {
        setValues({ tingling: result.symptoms.tingling, numbness: result.symptoms.numbness, pain: result.symptoms.pain })
        setWokeAtNight(result.symptoms.wokeAtNight)
        if (result.date && result.date <= toInputDate(new Date())) setDateValue(result.date)
        setVoiceMessage(`Here is what I heard${result.notes ? `: "${result.notes}"` : ''}. Please check the day and sliders below and change anything that is not right.`)
      } else {
        setVoiceMessage("Sorry, I couldn't catch that clearly. Please use the sliders below instead.")
      }
    } catch {
      window.clearInterval(tickRef.current)
      recorderRef.current = null
      setVoice('idle')
      setVoiceMessage('I could not use the microphone. Please use the sliders below instead.')
    }
  }

  const set = (key: SliderKey, v: number) =>
    setValues((prev) => ({ ...prev, [key]: Math.min(10, Math.max(0, v)) }))

  return (
    <section className="rounded-3xl bg-white p-6 shadow-sm ring-1 ring-teal-900/5 sm:p-10">
      <p className="text-base font-semibold uppercase tracking-[0.18em] text-teal-800">Check-in</p>
      <h2 className="mt-2 text-3xl font-semibold text-teal-950">{title}</h2>
      <p className="mt-3 text-lg text-slate-700">
        Rate how your hand feels right now, from 0 (nothing) to 10 (worst). Tap − / + or drag the slider.
      </p>

      {voiceSupported() && (
        <div className="mt-6 rounded-2xl bg-orange-50 p-5">
          {voice === 'recording' ? (
            <button
              type="button"
              onClick={() => recorderRef.current?.stop()}
              className="h-20 w-full rounded-2xl bg-orange-700 px-6 text-2xl font-bold text-white hover:bg-orange-800 focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
            >
              ⏹ Listening… tap to finish ({secondsLeft}s)
            </button>
          ) : (
            <button
              type="button"
              onClick={startVoice}
              disabled={voice === 'processing'}
              className="h-20 w-full rounded-2xl bg-white px-6 text-2xl font-bold text-orange-900 ring-2 ring-orange-700 hover:bg-orange-100 focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-teal-700 disabled:opacity-60"
            >
              {voice === 'processing' ? 'Reading your answer…' : '🎤 Tell me how your hands feel'}
            </button>
          )}
          <p className="mt-3 text-base text-slate-700">
            Say a few words, for example: "tingling about a 5, numbness mild, no pain, and my hand woke me last
            night." Up to {MAX_RECORD_SECONDS} seconds. Your recording is sent to Google Gemini to read the numbers
            and is not saved by this app.
          </p>
          <p className="mt-2 text-lg font-medium text-orange-950" role="status" aria-live="polite">
            {voiceMessage}
          </p>
        </div>
      )}

      <fieldset className="mt-6 rounded-2xl bg-teal-50/60 p-5">
        <legend className="px-1 text-2xl font-semibold text-teal-950">Which day is this for?</legend>
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          {DATE_CHOICES.map(({ label, days }) => {
            const value = daysAgo(days)
            const selected = dateValue === value
            return (
              <button
                key={label}
                type="button"
                aria-pressed={selected}
                onClick={() => setDateValue(value)}
                className={`h-16 rounded-2xl text-xl font-bold ring-2 focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-teal-700 ${
                  selected ? 'bg-teal-800 text-white ring-teal-800' : 'bg-white text-teal-950 ring-teal-700/40 hover:bg-teal-100'
                }`}
              >
                {selected ? '✓ ' : ''}
                {label}
              </button>
            )
          })}
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <label htmlFor="checkin-date" className="text-lg font-medium text-teal-950">
            Or pick another date:
          </label>
          <input
            id="checkin-date"
            type="date"
            max={toInputDate(new Date())}
            value={dateValue}
            onChange={(e) => e.target.value && setDateValue(e.target.value)}
            className="h-14 rounded-xl bg-white px-4 text-lg text-teal-950 ring-2 ring-teal-700/40 focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
          />
        </div>
      </fieldset>

      <div className="mt-8 space-y-8">
        {SLIDERS.map(({ key, label, hint }) => {
          const v = values[key]
          return (
            <div key={key} className="rounded-2xl bg-teal-50/60 p-5">
              <div className="flex items-baseline justify-between gap-4">
                <label htmlFor={`slider-${key}`} className="text-2xl font-semibold text-teal-950">
                  {label}
                </label>
                <p className="text-2xl font-bold text-teal-900" aria-hidden="true">
                  {v} <span className="text-lg font-medium text-slate-700">· {describe(v)}</span>
                </p>
              </div>
              <p className="mt-1 text-base text-slate-700">{hint}</p>
              <div className="mt-4 flex items-center gap-4">
                <button
                  type="button"
                  className={stepButton}
                  onClick={() => set(key, v - 1)}
                  disabled={v === 0}
                  aria-label={`Decrease ${label}`}
                >
                  −
                </button>
                <input
                  id={`slider-${key}`}
                  type="range"
                  min={0}
                  max={10}
                  step={1}
                  value={v}
                  onChange={(e) => set(key, Number(e.target.value))}
                  aria-valuetext={`${v} out of 10, ${describe(v)}`}
                  className={sliderClasses}
                />
                <button
                  type="button"
                  className={stepButton}
                  onClick={() => set(key, v + 1)}
                  disabled={v === 10}
                  aria-label={`Increase ${label}`}
                >
                  +
                </button>
              </div>
              <div className="mt-1 flex justify-between px-1 text-base text-slate-600" aria-hidden="true">
                <span>0 None</span>
                <span>10 Worst</span>
              </div>
            </div>
          )
        })}

        <fieldset className="rounded-2xl bg-teal-50/60 p-5">
          <legend className="px-1 text-2xl font-semibold text-teal-950">
            Did symptoms wake you last night?
          </legend>
          <div className="mt-3 grid grid-cols-2 gap-4">
            {[
              { label: 'Yes', value: true },
              { label: 'No', value: false },
            ].map(({ label, value }) => {
              const selected = wokeAtNight === value
              return (
                <button
                  key={label}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setWokeAtNight(value)}
                  className={`h-20 rounded-2xl text-2xl font-bold ring-2 focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-teal-700 ${
                    selected
                      ? 'bg-teal-800 text-white ring-teal-800'
                      : 'bg-white text-teal-950 ring-teal-700/40 hover:bg-teal-100'
                  }`}
                >
                  {selected ? '✓ ' : ''}
                  {label}
                </button>
              )
            })}
          </div>
        </fieldset>
      </div>

      <div className="mt-8 flex flex-col gap-4 sm:flex-row">
        <button
          type="button"
          className="h-20 flex-1 rounded-2xl bg-teal-800 px-6 text-2xl font-bold text-white hover:bg-teal-900 focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
          onClick={() => {
            const symptoms: Symptoms = { ...values, wokeAtNight: wokeAtNight ?? false }
            saveCheckIn(symptoms, dateFromInput(dateValue)) // shows on the dashboard right away
            onSubmit(symptoms)
          }}
        >
          Continue
        </button>
        <button
          type="button"
          className="h-20 rounded-2xl bg-white px-8 text-xl font-semibold text-slate-800 ring-2 ring-slate-400 hover:bg-slate-100 focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
          onClick={() => onSubmit(null)}
        >
          Skip for now
        </button>
      </div>
    </section>
  )
}
