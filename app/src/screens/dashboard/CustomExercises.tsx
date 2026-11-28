import { useRef, useState } from 'react'
import { DemoHand } from '../../coach/DemoHand'
import { flexionAngles } from '../../coach/fingerAngles'
import { isDemoMode } from '../../coach/coach'
import {
  FINGER_KEYS,
  FINGER_NAMES,
  JOINT_NAMES,
  STATUS_TEXT,
  THUMB_PRESETS,
  aimText,
  checkFingers,
  checkThumb,
  directionText,
  fingerState,
  ruleFromAngle,
  thumbState,
  type JointName,
  type ThumbPose,
} from '../../coach/thresholds'
import {
  deleteCustomExercise,
  getCustomExercises,
  saveCustomExercise,
  type CustomExercise,
  type FingerKey,
  type JointAngles,
} from '../../data/storage'
import { HAND_LANDMARK, HandTrackingPreview, HandTubesView, angleDegrees, calculateFingerAngles, distance3D } from '../../tracking'
import type { HandPoint, TrackedHand } from '../../tracking'
import type { HandTrackingFrame } from '../../tracking'

const JOINTS: JointName[] = ['mcp', 'pip', 'dip']
const CLOSE_BAND = 15
const MAX_SIDE = 1024
const MIN_CONFIDENCE = 0.4

const bigBtn =
  'rounded-2xl px-5 py-3 text-lg font-semibold focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-teal-700'
const primary = `${bigBtn} bg-teal-800 text-white hover:bg-teal-900 disabled:opacity-60`
const secondary = `${bigBtn} bg-white text-teal-900 ring-2 ring-teal-700/40 hover:bg-teal-50`

type Fingers = Record<FingerKey, JointAngles>

interface PoseRead {
  fingers: Fingers
  thumb: ThumbPose
  confidence: number
  description: string
  tip: string
  jointTips: { mcp: string; pip: string; dip: string; thumb: string }
}

const same = (a: JointAngles): Fingers => ({ index: { ...a }, middle: { ...a }, ring: { ...a }, little: { ...a } })

const DEMO_POSE: PoseRead = {
  fingers: { ...same({ mcp: 85, pip: 95, dip: 65 }), index: { mcp: 0, pip: 0, dip: 0 }, middle: { mcp: 0, pip: 0, dip: 0 } },
  thumb: { reach: 0.3, ip: 30 },
  confidence: 0.9,
  description: 'The index and middle fingers point straight up while the ring and little fingers are curled into the palm.',
  tip: 'Hold your index and middle fingers straight and curl the other two into your palm.',
  jointTips: {
    mcp: 'Keep the base of your fingers where the picture shows.',
    pip: 'Curl or straighten the middle of your fingers to match.',
    dip: 'Match the tip of each finger to the picture.',
    thumb: 'Tuck your thumb across your palm.',
  },
}

const PRESETS: { label: string; angles: JointAngles }[] = [
  { label: 'Straight', angles: { mcp: 0, pip: 0, dip: 0 } },
  { label: 'Hook', angles: { mcp: 10, pip: 85, dip: 55 } },
  { label: 'Tabletop', angles: { mcp: 85, pip: 10, dip: 10 } },
  { label: 'Curled', angles: { mcp: 85, pip: 95, dip: 65 } },
]

/** Resizes the photo for upload and makes a small thumbnail. */
async function prepareImage(file: File): Promise<{ blob: Blob; thumbnail: string }> {
  const bitmap = await createImageBitmap(file)
  const draw = (max: number, type: string, quality: number) => {
    const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    return { canvas, url: canvas.toDataURL(type, quality) }
  }
  const thumbnail = draw(160, 'image/jpeg', 0.7).url
  const { canvas } = draw(MAX_SIDE, 'image/jpeg', 0.85)
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85))
  bitmap.close()
  if (!blob) throw new Error('image')
  return { blob, thumbnail }
}

async function readPose(blob: Blob, name: string): Promise<PoseRead | { error: string }> {
  if (isDemoMode()) return DEMO_POSE
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 25_000)
  try {
    const res = await fetch('/api/pose-from-image', {
      method: 'POST',
      headers: { 'Content-Type': 'image/jpeg', 'X-Exercise-Name': encodeURIComponent(name) },
      body: blob,
      signal: controller.signal,
    })
    if (res.status === 503) return { error: 'The AI helper is not set up. Add GEMINI_API_KEY to app/.env and restart.' }
    if (!res.ok) return { error: 'The AI helper could not read that picture. Please try again.' }
    const d = await res.json()
    const joints = (v: any): JointAngles | null =>
      v && [v.mcp, v.pip, v.dip].every((n: unknown) => typeof n === 'number') ? { mcp: v.mcp, pip: v.pip, dip: v.dip } : null
    const f = { index: joints(d.fingers?.index), middle: joints(d.fingers?.middle), ring: joints(d.fingers?.ring), little: joints(d.fingers?.little) }
    if (!f.index || !f.middle || !f.ring || !f.little || typeof d.confidence !== 'number') {
      return { error: 'The AI helper gave an unexpected answer. Please try again.' }
    }
    const s = (v: unknown) => (typeof v === 'string' ? v : '')
    return {
      fingers: f as Fingers,
      thumb: {
        reach: typeof d.thumb?.reach === 'number' ? d.thumb.reach : 0.65,
        ip: typeof d.thumb?.ip === 'number' ? d.thumb.ip : 0,
      },
      confidence: d.confidence,
      description: s(d.description),
      tip: s(d.tip),
      jointTips: { mcp: s(d.tip_big_knuckles), pip: s(d.tip_middle_joints), dip: s(d.tip_fingertip_joints), thumb: s(d.tip_thumb) },
    }
  } catch {
    return { error: 'That took too long or the connection failed. Please try again.' }
  } finally {
    clearTimeout(timer)
  }
}

function rulesFor(fingers: Fingers): CustomExercise['rules'] {
  const rule = (a: JointAngles) => ({ mcp: ruleFromAngle(a.mcp), pip: ruleFromAngle(a.pip), dip: ruleFromAngle(a.dip) })
  return { index: rule(fingers.index), middle: rule(fingers.middle), ring: rule(fingers.ring), little: rule(fingers.little) }
}

function Stepper({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-2xl bg-teal-50 p-3">
      <span className="text-lg font-semibold text-teal-950">{label}</span>
      <span className="flex items-center gap-2">
        <button type="button" className={`${secondary} !px-4 !py-2`} aria-label={`Bend ${label} less`} onClick={() => onChange(Math.max(0, value - 5))}>
          −
        </button>
        <span className="w-16 text-center text-xl font-bold text-teal-950">{value}°</span>
        <button type="button" className={`${secondary} !px-4 !py-2`} aria-label={`Bend ${label} more`} onClick={() => onChange(Math.min(120, value + 5))}>
          +
        </button>
      </span>
    </div>
  )
}

type Measured = { fingers: Fingers; thumb: ThumbPose }

/** Thumb reach (tip to little-finger base over palm length, as in the thresholds sheet) and tip bend. */
function measureThumb(lm: HandPoint[]): ThumbPose {
  const palm = distance3D(lm[HAND_LANDMARK.WRIST], lm[HAND_LANDMARK.MIDDLE_MCP]) || 1
  const reach = distance3D(lm[HAND_LANDMARK.THUMB_TIP], lm[HAND_LANDMARK.PINKY_MCP]) / palm
  const ip = Math.max(0, 180 - angleDegrees(lm[HAND_LANDMARK.THUMB_MCP], lm[HAND_LANDMARK.THUMB_IP], lm[HAND_LANDMARK.THUMB_TIP]))
  return { reach, ip }
}

/** Live check of the user's hand against a custom exercise, finger by finger. */
function Practice({ exercise }: { exercise: CustomExercise }) {
  const [measured, setMeasured] = useState<Measured | null>(null)
  const [liveHand, setLiveHand] = useState<TrackedHand | null>(null)
  const smooth = useRef<Measured | null>(null)
  const lastUpdate = useRef(0)

  const onFrame = (frame: HandTrackingFrame) => {
    setLiveHand(frame.hands[0] ?? null) // every frame, so the 3D hand moves smoothly
    const now = performance.now()
    if (now - lastUpdate.current < 150) return
    lastUpdate.current = now
    const hand = frame.hands[0]
    if (!hand) {
      smooth.current = null
      return setMeasured(null)
    }
    const lm = hand.worldLandmarks.length === 21 ? hand.worldLandmarks : hand.landmarks
    const a = calculateFingerAngles(lm)
    const bends = flexionAngles(lm)
    if (!a.valid || !bends) return setMeasured(null)
    const next = {} as Fingers
    for (const f of FINGER_KEYS) {
      const prev = smooth.current?.fingers[f]
      const v = bends[f]
      next[f] = prev ? { mcp: prev.mcp * 0.5 + v.mcp * 0.5, pip: prev.pip * 0.5 + v.pip * 0.5, dip: prev.dip * 0.5 + v.dip * 0.5 } : v
    }
    const rawThumb = measureThumb(lm)
    const pt = smooth.current?.thumb
    const thumb = pt ? { reach: pt.reach * 0.5 + rawThumb.reach * 0.5, ip: pt.ip * 0.5 + rawThumb.ip * 0.5 } : rawThumb
    smooth.current = { fingers: next, thumb }
    setMeasured({ fingers: next, thumb })
  }

  const check = measured ? checkFingers(exercise.rules, measured.fingers, CLOSE_BAND) : null
  const thumbCheck = measured ? checkThumb(exercise.thumb, measured.thumb, CLOSE_BAND) : null
  const overall = check && thumbCheck ? Math.round((check.matchScore * 4 + thumbCheck.matchScore) / 5) : 0

  // Colour each tracked joint on the camera view: green = on target, amber = close, coral = off.
  const jointColors: Record<number, string> = {}
  if (check) {
    const COLORS = { ok: '#2eae75', close: '#d49322', off: '#e0533d' }
    const START: Record<FingerKey, number> = { index: 5, middle: 9, ring: 13, little: 17 }
    for (const fc of check.fingers) fc.joints.forEach((j, i) => (jointColors[START[fc.finger] + i] = COLORS[j.status]))
  }

  return (
    <div className="mt-4 space-y-4">
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <HandTrackingPreview autoStart onFrame={onFrame} jointColors={jointColors} />
        <HandTubesView hand={liveHand} />
      </div>
      <div className="grid items-start gap-4 lg:grid-cols-2">
      <div aria-live="polite" className="rounded-2xl bg-white p-4 ring-1 ring-teal-900/10">
        {!check ? (
          <p className="text-lg text-slate-700">Hold one hand in view of the camera to get feedback.</p>
        ) : (
          <>
            <p className="text-xl font-semibold text-teal-950">Match: {overall}%</p>
            <ul className="mt-3 space-y-2">
              {check.fingers.map((fc) => {
                const off = fc.joints.filter((j) => j.status !== 'ok')
                const worst = fc.joints.some((j) => j.status === 'off') ? 'off' : off.length ? 'close' : 'ok'
                const st = STATUS_TEXT[worst]
                return (
                  <li key={fc.finger} className={`rounded-xl p-3 text-base ${st.cls}`}>
                    <span className="block font-semibold">
                      {st.icon} {FINGER_NAMES[fc.finger]}: {st.label}
                    </span>
                    {off.map((j) => {
                      const dir = directionText(j.value, j.rule)
                      return (
                        <span key={j.joint} className="block">
                          {JOINT_NAMES[j.joint].name}: {Math.round(j.value)}° bend{dir && ` (${dir.toLowerCase()})`} · {aimText(j.rule)}
                          {exercise.jointTips[j.joint] && <strong> · {exercise.jointTips[j.joint]}</strong>}
                        </span>
                      )
                    })}
                  </li>
                )
              })}
              {thumbCheck && measured && (
                <ThumbRow target={exercise.thumb} check={thumbCheck} tip={exercise.jointTips.thumb} />
              )}
            </ul>
          </>
        )}
      </div>
      <DemoHand custom={{ name: exercise.name, fingers: exercise.fingers, thumb: exercise.thumb, tip: exercise.tip }} />
      </div>
    </div>
  )
}

function ThumbRow({ target, check, tip }: { target: ThumbPose; check: ReturnType<typeof checkThumb>; tip?: string }) {
  const off = check.reach.status !== 'ok' || check.ip.status !== 'ok'
  const worst = check.reach.status === 'off' || check.ip.status === 'off' ? 'off' : off ? 'close' : 'ok'
  const st = STATUS_TEXT[worst]
  const now: ThumbPose = { reach: check.reach.value, ip: check.ip.value }
  return (
    <li className={`rounded-xl p-3 text-base ${st.cls}`}>
      <span className="block font-semibold">
        {st.icon} Thumb: {st.label}
      </span>
      {check.reach.status !== 'ok' && (
        <span className="block">
          Position: yours is {thumbState({ ...now, ip: 0 })} · aim: {thumbState({ ...target, ip: 0 })}
        </span>
      )}
      {check.ip.status !== 'ok' && (
        <span className="block">
          Thumb tip: {Math.round(check.ip.value)}° bend{directionText(check.ip.value, check.ip.rule) && ` (${directionText(check.ip.value, check.ip.rule).toLowerCase()})`} · {aimText(check.ip.rule)}
        </span>
      )}
      {off && tip && <strong className="block">{tip}</strong>}
    </li>
  )
}

export function CustomExercises() {
  const [saved, setSaved] = useState<CustomExercise[]>(() => getCustomExercises())
  const [name, setName] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [previewUrl, setPreviewUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [pose, setPose] = useState<PoseRead | null>(null)
  const [fingers, setFingers] = useState<Fingers>(same({ mcp: 0, pip: 0, dip: 0 }))
  const [thumb, setThumb] = useState<ThumbPose>({ reach: 0.65, ip: 0 })
  const [thumbnail, setThumbnail] = useState('')
  const [open, setOpen] = useState<{ id: string; mode: 'demo' | 'practice' } | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  function chooseFile(f: File | undefined) {
    setPose(null)
    setMessage('')
    if (previewUrl) URL.revokeObjectURL(previewUrl)
    if (!f) {
      setFile(null)
      return setPreviewUrl('')
    }
    if (!/^image\/(jpeg|png|webp)$/.test(f.type)) {
      setFile(null)
      setPreviewUrl('')
      return setMessage('Please choose a JPEG, PNG or WebP picture.')
    }
    if (f.size > 12_000_000) {
      setFile(null)
      setPreviewUrl('')
      return setMessage('That picture is too large (limit 12 MB).')
    }
    setFile(f)
    setPreviewUrl(URL.createObjectURL(f))
  }

  async function analyze() {
    if (!file) return setMessage('Choose a picture first.')
    if (!name.trim()) return setMessage('Give the exercise a name first.')
    setBusy(true)
    setMessage('')
    setPose(null)
    try {
      const { blob, thumbnail: thumb } = await prepareImage(file)
      const result = await readPose(blob, name.trim())
      if ('error' in result) return setMessage(result.error)
      if (result.confidence < MIN_CONFIDENCE) {
        return setMessage("I couldn't see a clear hand in that picture. Try a well-lit photo of one hand against a plain background.")
      }
      setPose(result)
      setFingers(result.fingers)
      setThumb(result.thumb)
      setThumbnail(thumb)
    } catch {
      setMessage('That picture could not be opened. Try a different file.')
    } finally {
      setBusy(false)
    }
  }

  function save() {
    if (!pose) return
    const exercise: CustomExercise = {
      id: `custom-${Date.now()}`,
      name: name.trim(),
      createdAt: new Date().toISOString(),
      fingers,
      thumb,
      rules: rulesFor(fingers),
      description: pose.description,
      tip: pose.tip || pose.description,
      jointTips: pose.jointTips,
      thumbnail,
    }
    saveCustomExercise(exercise)
    setSaved(getCustomExercises())
    setPose(null)
    setName('')
    setFile(null)
    if (previewUrl) URL.revokeObjectURL(previewUrl)
    setPreviewUrl('')
    if (inputRef.current) inputRef.current.value = ''
    setMessage(`Saved "${exercise.name}".`)
    setOpen({ id: exercise.id, mode: 'demo' })
  }

  return (
    <section className="space-y-6 rounded-3xl bg-white p-6 shadow-sm ring-1 ring-teal-900/5 sm:p-8">
      <div>
        <h3 className="text-2xl font-semibold text-teal-950">My own exercises</h3>
        <p className="mt-1 text-lg text-slate-700">
          Add a photo of a hand pose, such as one your therapist showed you. The AI reads how each finger bends, builds a
          3D demo hand and sets angle targets with tips.
        </p>

        <div className="mt-5 grid gap-4 sm:grid-cols-[1fr_auto] sm:items-end">
          <div>
            <label htmlFor="custom-name" className="text-lg font-semibold text-teal-950">
              Exercise name
            </label>
            <input
              id="custom-name"
              value={name}
              maxLength={60}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Claw stretch"
              className="mt-1 h-14 w-full rounded-xl bg-white px-4 text-lg text-teal-950 ring-2 ring-teal-700/40 focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
            />
          </div>
          <div>
            <button type="button" className={secondary} onClick={() => inputRef.current?.click()}>
              {file ? 'Change picture' : 'Choose a picture'}
            </button>
            <input
              ref={inputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="sr-only"
              aria-label="Choose a picture of the hand pose"
              onChange={(e) => chooseFile(e.target.files?.[0])}
            />
          </div>
        </div>

        {previewUrl && (
          <div className="mt-4 flex flex-wrap items-center gap-4">
            <img src={previewUrl} alt="Your chosen hand pose" className="h-40 w-40 rounded-2xl object-cover ring-1 ring-teal-900/10" />
            <button type="button" className={primary} disabled={busy} onClick={analyze}>
              {busy ? 'Reading the picture…' : 'Analyze with AI'}
            </button>
          </div>
        )}

        <p className="mt-3 text-base text-slate-700">
          Your picture is sent to Google Gemini to read the pose. Only a small thumbnail is kept on this device.
        </p>
        <p aria-live="polite" className="mt-2 text-lg font-medium text-orange-900">
          {message}
        </p>

        {pose && (
          <div className="mt-5 space-y-4 rounded-2xl bg-teal-50/60 p-4">
            <p className="text-lg text-teal-950">
              <strong>What I see: </strong>
              {pose.description || 'A hand pose.'}
            </p>
            <p className="text-base text-slate-700">The AI's reading is an estimate. Check each finger below and change it until the demo hand matches your picture.</p>
            <div className="grid gap-4 lg:grid-cols-2">
              <div className="space-y-3">
                {FINGER_KEYS.map((f) => (
                  <div key={f} className="rounded-2xl bg-teal-50 p-3">
                    <p className="text-lg font-semibold text-teal-950">
                      {FINGER_NAMES[f]}: <span className="font-medium">{fingerState(fingers[f])}</span>
                    </p>
                    <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label={`Set ${FINGER_NAMES[f]}`}>
                      {PRESETS.map((p) => (
                        <button
                          key={p.label}
                          type="button"
                          className={`${secondary} !px-3 !py-2 !text-base`}
                          onClick={() => setFingers((cur) => ({ ...cur, [f]: { ...p.angles } }))}
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>
                    <details className="mt-2">
                      <summary className="cursor-pointer text-base font-semibold text-teal-900">Fine-tune</summary>
                      <div className="mt-2 space-y-2">
                        {JOINTS.map((j) => (
                          <Stepper
                            key={j}
                            label={JOINT_NAMES[j].name}
                            value={fingers[f][j]}
                            onChange={(v) => setFingers((cur) => ({ ...cur, [f]: { ...cur[f], [j]: v } }))}
                          />
                        ))}
                        <ul className="text-base text-teal-950">
                          {JOINTS.map((j) => (
                            <li key={j}>
                              {JOINT_NAMES[j].name}: {aimText(ruleFromAngle(fingers[f][j])).replace('Aim: ', '')}
                            </li>
                          ))}
                        </ul>
                      </div>
                    </details>
                  </div>
                ))}
                <div className="rounded-2xl bg-teal-50 p-3">
                  <p className="text-lg font-semibold text-teal-950">
                    Thumb: <span className="font-medium">{thumbState(thumb)}</span>
                  </p>
                  <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Set thumb position">
                    {THUMB_PRESETS.map((p) => (
                      <button key={p.label} type="button" className={`${secondary} !px-3 !py-2 !text-base`} onClick={() => setThumb({ ...p.pose })}>
                        {p.label}
                      </button>
                    ))}
                  </div>
                  <div className="mt-2">
                    <Stepper label="Thumb tip bend" value={Math.round(thumb.ip)} onChange={(v) => setThumb((t) => ({ ...t, ip: v }))} />
                  </div>
                </div>
                <button type="button" className={primary} onClick={save}>
                  Save this exercise
                </button>
              </div>
              <DemoHand custom={{ name: name.trim() || 'Your pose', fingers, thumb, tip: pose.tip || pose.description }} />
            </div>
          </div>
        )}
      </div>

      {saved.length > 0 && (
        <div>
          <h4 className="text-xl font-semibold text-teal-950">Saved exercises</h4>
          <ul className="mt-3 space-y-4">
            {saved.map((ex) => {
              const mode = open?.id === ex.id ? open.mode : null
              return (
                <li key={ex.id} className="rounded-2xl bg-teal-50/60 p-4">
                  <div className="flex flex-wrap items-center gap-4">
                    {ex.thumbnail && <img src={ex.thumbnail} alt="" className="h-20 w-20 rounded-xl object-cover" />}
                    <div className="min-w-0 flex-1">
                      <p className="text-xl font-semibold text-teal-950">{ex.name}</p>
                      <p className="text-base text-slate-700">{ex.description}</p>
                      <p className="mt-1 text-base text-teal-950">
                        {FINGER_KEYS.map((f) => `${FINGER_NAMES[f].replace(' finger', '')}: ${fingerState(ex.fingers[f])}`) + ` · Thumb: ${thumbState(ex.thumb)}`}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button type="button" className={secondary} aria-pressed={mode === 'demo'} onClick={() => setOpen(mode === 'demo' ? null : { id: ex.id, mode: 'demo' })}>
                        3D demo
                      </button>
                      <button type="button" className={secondary} aria-pressed={mode === 'practice'} onClick={() => setOpen(mode === 'practice' ? null : { id: ex.id, mode: 'practice' })}>
                        Practice with camera
                      </button>
                      <button
                        type="button"
                        className={`${secondary} !text-orange-900`}
                        onClick={() => {
                          if (!window.confirm(`Delete "${ex.name}"?`)) return
                          deleteCustomExercise(ex.id)
                          setSaved(getCustomExercises())
                          if (open?.id === ex.id) setOpen(null)
                        }}
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                  {mode === 'demo' && (
                    <div className="mt-4">
                      <DemoHand custom={{ name: ex.name, fingers: ex.fingers, thumb: ex.thumb, tip: ex.tip }} />
                    </div>
                  )}
                  {mode === 'practice' && <Practice exercise={ex} />}
                </li>
              )
            })}
          </ul>
        </div>
      )}
    </section>
  )
}
