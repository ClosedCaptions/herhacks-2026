import 'dotenv/config'
import { GoogleGenAI, Type } from '@google/genai'
import { spawn, type ChildProcess } from 'node:child_process'
import { lookup } from 'node:dns/promises'
import { existsSync } from 'node:fs'
import { isIP } from 'node:net'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import express from 'express'

const app = express()
const port = Number(process.env.PORT ?? 8787)
// Tried in order. 3.8-flash was often overloaded or very slow (up to 38 s), so prefer faster models.
const MODELS = [process.env.GEMINI_MODEL, 'gemini-3.5-flash-lite', 'gemini-3.6-flash'].filter(
  (m, i, all): m is string => !!m && all.indexOf(m) === i,
)
const apiKey = process.env.GEMINI_API_KEY?.trim()
const ai = apiKey ? new GoogleGenAI({ apiKey }) : null

if (!ai) console.warn('GEMINI_API_KEY is not set in app/.env. AI endpoints will return 503 (the app falls back to templates).')

app.use(express.json({ limit: '1mb' }))

const SYSTEM_PROMPT =
  'You are a supportive hand-therapy exercise coach for people managing carpal tunnel syndrome. ' +
  'You are not a doctor and never diagnose or recommend medication. Use only the data provided. ' +
  'Be brief, warm and specific.'

const coachSchema = {
  type: Type.OBJECT,
  properties: {
    summary: { type: Type.STRING, description: 'One sentence about this session.' },
    win: { type: Type.STRING, description: 'One specific thing that went well, with numbers from the data.' },
    focus_next: { type: Type.STRING, description: 'One specific thing to focus on next session.' },
    symptom_trend: { type: Type.STRING, description: 'One sentence on the symptom trend, or that none was recorded.' },
    encouragement: { type: Type.STRING, description: 'One short warm closing sentence.' },
  },
  required: ['summary', 'win', 'focus_next', 'symptom_trend', 'encouragement'],
}

const weeklySchema = {
  type: Type.OBJECT,
  properties: {
    headline: { type: Type.STRING, description: 'Short headline for the week.' },
    trends: { type: Type.ARRAY, items: { type: Type.STRING }, description: '2 to 5 short trend statements with numbers.' },
    focus_next_week: { type: Type.STRING, description: 'One specific focus for next week.' },
  },
  required: ['headline', 'trends', 'focus_next_week'],
}

/** Try each model in turn with a short timeout; the client gives up after 5 s. */
async function generate(
  prompt: string | { role: 'user'; parts: object[] }[],
  schema: object,
  timeoutMs = 3000,
): Promise<Record<string, unknown>> {
  if (!ai) throw new Error('no-api-key')
  let lastError: unknown
  for (const [i, model] of MODELS.entries()) {
    try {
      const response = await ai.models.generateContent({
        model,
        contents: prompt,
        config: {
          systemInstruction: SYSTEM_PROMPT,
          responseMimeType: 'application/json',
          responseSchema: schema,
          temperature: 0.4,
          abortSignal: AbortSignal.timeout(i === 0 ? timeoutMs : timeoutMs - 500),
        },
      })
      return JSON.parse(response.text ?? '{}')
    } catch (err) {
      lastError = err
      console.warn(`model ${model} failed: ${(err instanceof Error ? err.message : String(err)).slice(0, 120)}`)
    }
  }
  throw lastError
}

/** Strip a session down to the fields the coach needs. */
function compact(s: any) {
  return {
    date: s?.completedAt,
    reps: s?.repetitions,
    form: s?.formScore,
    positions: Array.isArray(s?.positions)
      ? s.positions.map((p: any) => ({ position: p.position, reps: p.repetitions, form: p.formScore }))
      : [],
    symptoms_before: s?.symptomsBefore ?? null,
    symptoms_after: s?.symptomsAfter ?? null,
    grip_kg: s?.grip ?? null,
  }
}

const isSession = (s: unknown): boolean => !!s && typeof s === 'object' && typeof (s as any).formScore === 'number'

// Angle thresholds spreadsheet (the source of truth for the per-position angle check).
const THRESHOLDS_PATH = fileURLToPath(new URL('./data/CTS exercise angle thresholds - Exercises.csv', import.meta.url))

app.get('/api/thresholds', async (_req, res) => {
  try {
    res.json({ exists: true, text: await readFile(THRESHOLDS_PATH, 'utf8') })
  } catch {
    res.json({ exists: false })
  }
})

app.get('/api/health', (_request, response) => {
  response.json({ ok: true, service: 'handrehab-api', ai: !!ai })
})

app.post('/api/coach', async (req, res) => {
  const { latest, history } = req.body ?? {}
  if (!isSession(latest)) return res.status(400).json({ error: 'latest session required' })
  if (!ai) return res.status(503).json({ error: 'AI not configured' })
  const past = (Array.isArray(history) ? history : []).filter(isSession).slice(-14).map(compact)
  try {
    const out = await generate(
      `Write feedback for the user's session that just finished.\n` +
        `Latest session: ${JSON.stringify(compact(latest))}\n` +
        `Earlier sessions (oldest first): ${JSON.stringify(past)}`,
      coachSchema,
    )
    res.json({ ...out, source: 'gemini' })
  } catch (err) {
    console.error('coach failed:', err instanceof Error ? err.message : err)
    res.status(502).json({ error: 'AI request failed' })
  }
})

const evalSchema = {
  type: Type.OBJECT,
  properties: {
    headline: { type: Type.STRING, description: 'One short sentence rating how this exercise is going.' },
    details: { type: Type.ARRAY, items: { type: Type.STRING }, description: '2 to 4 short findings with numbers from the data.' },
    next_step: { type: Type.STRING, description: 'One specific, gentle suggestion for next time.' },
  },
  required: ['headline', 'details', 'next_step'],
}

app.post('/api/evaluate', async (req, res) => {
  const { exercise, points } = req.body ?? {}
  if (typeof exercise !== 'string' || !Array.isArray(points) || !points.length) return res.status(400).json({ error: 'exercise and points required' })
  if (!ai) return res.status(503).json({ error: 'AI not configured' })
  const clean = points
    .slice(-60)
    .filter((p: any) => p && typeof p.form === 'number')
    .map((p: any) => ({ date: String(p.date).slice(0, 10), form_score: p.form, reps: p.reps }))
  try {
    const out = await generate(
      `Evaluate how the user is doing on this exercise: ${exercise.slice(0, 60)}.
` +
        `Form scores run 0 to 100 (higher is better). Results, oldest first: ${JSON.stringify(clean)}`,
      evalSchema,
    )
    res.json(out)
  } catch (err) {
    console.error('evaluate failed:', err instanceof Error ? err.message : err)
    res.status(502).json({ error: 'AI request failed' })
  }
})

app.post('/api/weekly', async (req, res) => {
  const { sessions } = req.body ?? {}
  if (!Array.isArray(sessions) || !sessions.length) return res.status(400).json({ error: 'sessions required' })
  if (!ai) return res.status(503).json({ error: 'AI not configured' })
  try {
    const out = await generate(
      `Summarise the user's most recent week of exercise and compare it with the week before.\n` +
        `Sessions (oldest first): ${JSON.stringify(sessions.filter(isSession).slice(-28).map(compact))}`,
      weeklySchema,
    )
    res.json({ ...out, source: 'gemini' })
  } catch (err) {
    console.error('weekly failed:', err instanceof Error ? err.message : err)
    res.status(502).json({ error: 'AI request failed' })
  }
})

const voiceSchema = {
  type: Type.OBJECT,
  properties: {
    tingling: { type: Type.INTEGER, description: '0 (none) to 10 (worst)' },
    numbness: { type: Type.INTEGER, description: '0 (none) to 10 (worst)' },
    pain: { type: Type.INTEGER, description: '0 (none) to 10 (worst)' },
    woke_at_night: { type: Type.BOOLEAN, description: 'Whether symptoms woke the speaker last night' },
    notes: { type: Type.STRING, description: 'One short sentence summarising what the speaker said' },
    date: { type: Type.STRING, description: 'The day the speaker is describing, as YYYY-MM-DD. Empty string if no day was mentioned.' },
    confidence: { type: Type.NUMBER, description: '0 to 1: how sure you are that the numbers reflect what was said' },
  },
  required: ['tingling', 'numbness', 'pain', 'woke_at_night', 'notes', 'date', 'confidence'],
}

const voicePrompt = (today: string, weekday: string) =>
  `Today is ${weekday}, ${today}. ` +
  'The attached audio is a person describing how their hands feel today (carpal tunnel symptoms). ' +
  'Extract tingling, numbness and pain as whole numbers from 0 (none) to 10 (worst), and whether symptoms woke them last night. ' +
  'Use only what they actually said. If a symptom was not mentioned, use 0 for it and lower your confidence. ' +
  'If the speaker says which day they are describing (for example "yesterday", "two days ago", "last Monday", "on the 5th"), return that day as YYYY-MM-DD, never a future date; if they do not mention a day, return an empty string for date. ' +
  'If the audio is silent, unclear or unrelated, set confidence below 0.3. Do not diagnose or give advice.'

/** Accept a YYYY-MM-DD no later than today and no more than 60 days back; otherwise ''. */
function validPastDate(value: unknown, today: string): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return ''
  const t = new Date(`${today}T12:00:00`).getTime()
  const d = new Date(`${value}T12:00:00`).getTime()
  if (!Number.isFinite(d) || d > t || t - d > 60 * 86_400_000) return ''
  return value
}

// Raw audio body (webm/ogg/mp4). Never stored; only forwarded to Gemini.
app.post('/api/checkin-voice', express.raw({ type: () => true, limit: '8mb' }), async (req, res) => {
  const audio = req.body
  if (!Buffer.isBuffer(audio) || audio.length < 500) return res.status(400).json({ error: 'audio required' })
  if (!ai) return res.status(503).json({ error: 'AI not configured' })
  const mimeType = (req.headers['content-type'] ?? 'audio/webm').split(';')[0].trim() || 'audio/webm'
  const header = String(req.headers['x-today'] ?? '')
  const today = /^\d{4}-\d{2}-\d{2}$/.test(header) ? header : new Date().toISOString().slice(0, 10)
  const weekday = new Date(`${today}T12:00:00`).toLocaleDateString('en-US', { weekday: 'long' })
  try {
    const out = await generate(
      [{ role: 'user', parts: [{ text: voicePrompt(today, weekday) }, { inlineData: { mimeType, data: audio.toString('base64') } }] }],
      voiceSchema,
      9000,
    )
    const n = (v: unknown) => Math.min(10, Math.max(0, Math.round(Number(v) || 0)))
    res.json({
      tingling: n(out.tingling),
      numbness: n(out.numbness),
      pain: n(out.pain),
      woke_at_night: out.woke_at_night === true,
      date: validPastDate(out.date, today),
      notes: typeof out.notes === 'string' ? out.notes : '',
      confidence: Math.min(1, Math.max(0, Number(out.confidence) || 0)),
    })
  } catch (err) {
    console.error('voice failed:', err instanceof Error ? err.message : err)
    res.status(502).json({ error: 'AI request failed' })
  }
})

const jointAnglesSchema = {
  type: Type.OBJECT,
  properties: {
    mcp: { type: Type.INTEGER, description: 'Bend of the big knuckle (where the finger meets the hand), degrees 0-110, 0 = straight' },
    pip: { type: Type.INTEGER, description: 'Bend of the middle joint, degrees 0-120, 0 = straight' },
    dip: { type: Type.INTEGER, description: 'Bend of the fingertip joint, degrees 0-90, 0 = straight' },
  },
  required: ['mcp', 'pip', 'dip'],
}

const poseSchema = {
  type: Type.OBJECT,
  properties: {
    fingers: {
      type: Type.OBJECT,
      properties: {
        index: jointAnglesSchema,
        middle: jointAnglesSchema,
        ring: jointAnglesSchema,
        little: jointAnglesSchema,
      },
      required: ['index', 'middle', 'ring', 'little'],
    },
    thumb: {
      type: Type.OBJECT,
      properties: {
        position: { type: Type.STRING, enum: ['out_to_side', 'beside_hand', 'across_palm'], description: 'Where the thumb is: pointing out to the side, resting beside the index finger, or folded across the palm / over the fingers' },
        bend: { type: Type.INTEGER, description: 'Bend of the thumb tip joint, degrees 0-90, 0 = straight' },
      },
      required: ['position', 'bend'],
    },
    confidence: { type: Type.NUMBER, description: '0 to 1: how clearly a hand pose is visible' },
    description: { type: Type.STRING, description: 'One plain sentence describing the hand pose, naming which fingers are straight or curled, no medical jargon' },
    tip: { type: Type.STRING, description: 'One plain instruction for copying the pose' },
    tip_big_knuckles: { type: Type.STRING, description: 'Short instruction shown when the big knuckles are off target, e.g. "Keep the base of your fingers straight"' },
    tip_middle_joints: { type: Type.STRING, description: 'Short instruction shown when the middle joints are off target, e.g. "Curl the middle of your fingers a little more"' },
    tip_fingertip_joints: { type: Type.STRING, description: 'Short instruction shown when the fingertip joints are off target, e.g. "Curl your fingertips down"' },
    tip_thumb: { type: Type.STRING, description: 'Short instruction shown when the thumb is off target, e.g. "Tuck your thumb across your palm"' },
  },
  required: ['fingers', 'thumb', 'confidence', 'description', 'tip', 'tip_big_knuckles', 'tip_middle_joints', 'tip_fingertip_joints', 'tip_thumb'],
}

const POSE_PROMPT = (name: string) =>
  `The image shows a person's hand held in a hand-therapy exercise pose called "${name}". ` +
  'Look at EACH of the four fingers separately (index, middle, ring, little; ignore the thumb) and estimate how much each one bends at three joints, ' +
  'in degrees where 0 is fully straight and larger means more bent: the big knuckle (where the finger meets the hand), the middle joint, and the fingertip joint. ' +
  'Also describe the thumb: where it is (out to the side, beside the hand, or folded across the palm) and how much its tip joint bends. ' +
  'Fingers can be different from each other. Do NOT average them. For example, a V or peace sign has the index and middle fingers straight (0/0/0) and the ring and little fingers curled into the palm (about 85/95/65). ' +
  'A flat open hand is 0/0/0 on every finger, a full fist is about 85/95/65 on every finger, a hook pose is about 10/85/55, and a tabletop pose is about 85/10/10. ' +
  'Judge the fingers from what you see, not from the pose name. Use everyday words and avoid terms like MCP, PIP or DIP in the text fields. ' +
  'Do not diagnose or give medical advice. If no hand is clearly visible, set confidence below 0.3.'

// Raw image body (jpeg/png/webp). Forwarded to Gemini, never stored.
app.post('/api/pose-from-image', express.raw({ type: () => true, limit: '6mb' }), async (req, res) => {
  const image = req.body
  if (!Buffer.isBuffer(image) || image.length < 500) return res.status(400).json({ error: 'image required' })
  const mimeType = (req.headers['content-type'] ?? '').split(';')[0].trim()
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(mimeType)) return res.status(415).json({ error: 'use a jpeg, png or webp image' })
  if (!ai) return res.status(503).json({ error: 'AI not configured' })
  let rawName = String(req.headers['x-exercise-name'] ?? '')
  try {
    rawName = decodeURIComponent(rawName)
  } catch {
    // keep the raw header
  }
  const name = rawName.replace(/[^\p{L}\p{N} _.-]/gu, '').slice(0, 60) || 'custom pose'
  try {
    const out = await generate(
      [{ role: 'user', parts: [{ text: POSE_PROMPT(name) }, { inlineData: { mimeType, data: image.toString('base64') } }] }],
      poseSchema,
      11000,
    )
    const deg = (v: unknown, max: number) => Math.min(max, Math.max(0, Math.round(Number(v) || 0)))
    const str = (v: unknown) => (typeof v === 'string' ? v.slice(0, 300) : '')
    const joints = (v: unknown) => {
      const j = (v ?? {}) as Record<string, unknown>
      return { mcp: deg(j.mcp, 110), pip: deg(j.pip, 120), dip: deg(j.dip, 90) }
    }
    const f = (out.fingers ?? {}) as Record<string, unknown>
    // Thumb reach is the thumb-tip to little-finger-base distance divided by palm length (as in the thresholds sheet).
    const t = (out.thumb ?? {}) as Record<string, unknown>
    const reach = t.position === 'out_to_side' ? 1.0 : t.position === 'across_palm' ? 0.3 : 0.65
    const thumbOut = { reach, ip: deg(t.bend, 90) }
    res.json({
      fingers: { index: joints(f.index), middle: joints(f.middle), ring: joints(f.ring), little: joints(f.little) },
      confidence: Math.min(1, Math.max(0, Number(out.confidence) || 0)),
      description: str(out.description),
      tip: str(out.tip),
      tip_big_knuckles: str(out.tip_big_knuckles),
      tip_middle_joints: str(out.tip_middle_joints),
      tip_fingertip_joints: str(out.tip_fingertip_joints),
      tip_thumb: str(out.tip_thumb),
      thumb: thumbOut,
    })
  } catch (err) {
    console.error('pose failed:', err instanceof Error ? err.message : err)
    res.status(502).json({ error: 'AI request failed' })
  }
})

// ---------- Find care near me: Nimble WebRouter (Python service on :8788) ----------

const WR_DIR = fileURLToPath(new URL('./webrouter_service/', import.meta.url))
const WR_PORT = Number(process.env.WEBROUTER_PORT ?? 8788)
const WR_URL = `http://127.0.0.1:${WR_PORT}`
let wrProcess: ChildProcess | null = null

function startWebRouter() {
  const venvPython = process.platform === 'win32' ? `${WR_DIR}.venv/Scripts/python.exe` : `${WR_DIR}.venv/bin/python3`
  const candidates = existsSync(venvPython) ? [venvPython] : process.platform === 'win32' ? ['py', 'python'] : ['python3', 'python']
  const warn = (why: string) =>
    console.warn(`[webrouter] ${why} Find-care will use saved results. Setup: see server/webrouter_service/README.md`)
  const tryStart = (i: number) => {
    if (i >= candidates.length) return warn('Python was not found.')
    const args = candidates[i] === 'py' ? ['-3.11', 'service.py'] : ['service.py']
    const child = spawn(candidates[i], args, { cwd: WR_DIR, env: { ...process.env, PYTHONUNBUFFERED: '1', PYTHONIOENCODING: 'utf-8', WEBROUTER_WATCH_STDIN: '1' } })
    child.stdin.on('error', () => undefined)
    child.on('error', () => tryStart(i + 1)) // e.g. ENOENT: try the next candidate
    child.stdout.on('data', (d) => String(d).split(/\r?\n/).filter(Boolean).forEach((l) => console.log(`[webrouter] ${l}`)))
    child.stderr.on('data', (d) => String(d).split(/\r?\n/).filter(Boolean).forEach((l) => console.log(`[webrouter] ${l}`)))
    child.on('exit', (code) => {
      if (wrProcess === child) wrProcess = null
      if (code) warn(`The service stopped (exit ${code}). Did you run pip install -r requirements.txt in the venv?`)
    })
    wrProcess = child
  }
  if (!existsSync(`${WR_DIR}service.py`)) return warn('service.py is missing.')
  tryStart(0)
}

function stopWebRouter() {
  wrProcess?.kill()
  wrProcess = null
}
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(sig, () => (stopWebRouter(), process.exit(0)))
process.on('exit', stopWebRouter)

const cacheSlug = (city: string) => city.split(',')[0].trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'waterloo'

/** Saved results for the city, or the Waterloo demo file (flagged so the UI can say so). */
async function readClinicCache(city: string): Promise<Record<string, unknown>> {
  for (const [name, sameCity] of [[cacheSlug(city), true], ['waterloo', false]] as const) {
    try {
      const data = JSON.parse(await readFile(`${WR_DIR}cache/${name}.json`, 'utf8'))
      return {
        ...data,
        cached: true,
        requested_city: city,
        ...(sameCity ? {} : { note: `No saved results for ${city}; showing saved results for ${data.city ?? 'Waterloo, Ontario'}.` }),
      }
    } catch {
      // try the next file
    }
  }
  return { results: [], provider: 'none', attempts: [], attempt_details: [], cached: true, city }
}

const cleanCity = (v: unknown) => (typeof v === 'string' ? v.replace(/[^\p{L}\p{N} ,.'-]/gu, '').trim().slice(0, 80) : '') || 'Waterloo, Ontario'

app.get('/api/clinics-cache', async (req, res) => {
  res.json(await readClinicCache(cleanCity(req.query.city)))
})

app.post('/api/clinics', async (req, res) => {
  const city = cleanCity(req.body?.city)
  const forceFail = typeof req.body?.force_fail === 'string' ? req.body.force_fail.replace(/[^a-z0-9,-]/gi, '').slice(0, 80) : ''
  try {
    const url = `${WR_URL}/clinics?city=${encodeURIComponent(city)}${forceFail ? `&force_fail=${encodeURIComponent(forceFail)}` : ''}`
    const r = await fetch(url, { signal: AbortSignal.timeout(9500) })
    if (!r.ok) throw new Error(`HTTP ${r.status}`)
    res.json(await r.json())
  } catch {
    // Service down, slow or not installed: serve the saved file.
    res.json(await readClinicCache(city))
  }
})

// ---------- Exercise images: find online (WebRouter) and a safe proxy for cropping ----------

interface FoundImage {
  image_url: string
  page_url: string
  title: string
  /** Small preview, when the source gives one (Google does). */
  thumbnail?: string
}

// Google Images through Google's official Programmable Search (Custom Search JSON API, image mode).
// Needs GOOGLE_API_KEY and GOOGLE_CSE_ID in app/.env. Without them the WebRouter finder below is used.
const GOOGLE_CSE_URL = process.env.GOOGLE_CSE_URL ?? 'https://www.googleapis.com/customsearch/v1'

async function googleTopImages(q: string): Promise<FoundImage[] | null> {
  const key = process.env.GOOGLE_API_KEY?.trim()
  const cx = process.env.GOOGLE_CSE_ID?.trim()
  if (!key || !cx) return null
  try {
    const url = `${GOOGLE_CSE_URL}?${new URLSearchParams({ key, cx, q, searchType: 'image', num: '10', safe: 'active' })}`
    const r = await fetch(url, { signal: AbortSignal.timeout(8000) })
    if (!r.ok) {
      console.warn(`[google images] HTTP ${r.status}; using the WebRouter finder instead`)
      return null
    }
    const data = (await r.json()) as { items?: { link?: string; title?: string; mime?: string; image?: { contextLink?: string; thumbnailLink?: string } }[] }
    const isHttp = (u?: string): u is string => typeof u === 'string' && /^https?:\/\//i.test(u)
    return (data.items ?? [])
      .filter((i) => isHttp(i.link) && (!i.mime || /^image\/(jpeg|png|webp)$/.test(i.mime)))
      .slice(0, 9)
      .map((i) => ({
        image_url: i.link!,
        page_url: isHttp(i.image?.contextLink) ? i.image!.contextLink! : i.link!,
        title: i.title ?? '',
        ...(isHttp(i.image?.thumbnailLink) ? { thumbnail: i.image!.thumbnailLink } : {}),
      }))
  } catch (err) {
    console.warn('[google images] failed:', err instanceof Error ? err.message : err)
    return null
  }
}

const imageRankSchema = {
  type: Type.OBJECT,
  properties: {
    ratings: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          index: { type: Type.INTEGER, description: 'The image number as given' },
          shows_hand_exercise: { type: Type.BOOLEAN, description: 'A human hand or hands clearly demonstrating a hand, finger or wrist exercise or pose' },
          hand_is_main_subject: { type: Type.BOOLEAN, description: 'The hand fills most of the picture (a close-up), not a small part of a full-body figure' },
          has_watermark_or_branding: { type: Type.BOOLEAN, description: 'A visible watermark, website name, logo or advert overlay' },
          matches_exercise: { type: Type.BOOLEAN, description: 'Shows this specific exercise' },
          score: { type: Type.INTEGER, description: '0 to 10: clear, well lit, hand fully visible, little text overlay' },
        },
        required: ['index', 'shows_hand_exercise', 'hand_is_main_subject', 'has_watermark_or_branding', 'matches_exercise', 'score'],
      },
    },
  },
  required: ['ratings'],
}

/** Gemini looks at the candidate pictures and keeps only real, clear demonstrations of the exercise. */
async function pickGoodImages(exercise: string, candidates: FoundImage[]): Promise<FoundImage[] | null> {
  if (!ai) return null
  const downloaded = (
    await Promise.all(
      candidates.slice(0, 14).map(async (c) => {
        try {
          const { type, buf } = await fetchPublicImage(c.image_url, 3000)
          return buf.length >= 6_000 && buf.length <= 1_200_000 ? { c, type, buf } : null
        } catch {
          return null
        }
      }),
    )
  )
    .filter((x): x is { c: FoundImage; type: string; buf: Buffer } => x !== null)
    .slice(0, 10)
  if (!downloaded.length) return null

  const parts: object[] = [
    {
      text:
        `You choose pictures for a hand-therapy exercise app. The exercise is: "${exercise}". ` +
        'For each numbered image decide: does it clearly show a real human hand or hands demonstrating a hand, finger or wrist exercise or pose (a photo or a clear illustration)? ' +
        'Reject logos, banners, icons, faces, full-body figures (a whole person standing or a muscle diagram), text-only graphics, product adverts, equipment-only shots and unrelated stock photos. ' +
        'The hand should be the main subject, as a close-up. Flag any watermark, website name or branding. ' +
        'Also say whether it matches this specific exercise, and give a quality score from 0 to 10 (clear, well lit, hand fully visible, plain background, little text).',
    },
  ]
  downloaded.forEach((d, i) => {
    parts.push({ text: `Image ${i}:` }, { inlineData: { mimeType: d.type, data: d.buf.toString('base64') } })
  })
  try {
    const out = await generate([{ role: 'user', parts }], imageRankSchema, 8000)
    const ratings = (Array.isArray((out as any).ratings) ? (out as any).ratings : []) as {
      index: number
      shows_hand_exercise: boolean
      hand_is_main_subject: boolean
      has_watermark_or_branding: boolean
      matches_exercise: boolean
      score: number
    }[]
    const good = ratings
      .filter((r) => Number.isInteger(r.index) && downloaded[r.index] && r.shows_hand_exercise === true && r.hand_is_main_subject === true && r.has_watermark_or_branding !== true && Number(r.score) >= 6)
      .sort((x, y) => Number(y.matches_exercise) - Number(x.matches_exercise) || y.score - x.score)
    return good.slice(0, 9).map((r) => downloaded[r.index].c)
  } catch (err) {
    console.warn('image check failed:', err instanceof Error ? err.message.slice(0, 120) : err)
    return null
  }
}

app.post('/api/exercise-images', async (req, res) => {
  const q = typeof req.body?.q === 'string' ? req.body.q.replace(/[^\p{L}\p{N} .,'-]/gu, ' ').trim().slice(0, 80) : ''
  if (!q) return res.status(400).json({ error: 'q required' })
  const forceFail = typeof req.body?.force_fail === 'string' ? req.body.force_fail.replace(/[^a-z0-9,-]/gi, '').slice(0, 80) : ''
  // Top Google Images results, in Google's order, when a key is configured.
  const google = await googleTopImages(q)
  if (google?.length) return res.json({ images: google, provider: 'google', attempts: [], attempt_details: [], checked: false })
  try {
    const r = await fetch(`${WR_URL}/exercise-images?q=${encodeURIComponent(q)}${forceFail ? `&force_fail=${encodeURIComponent(forceFail)}` : ''}`, {
      signal: AbortSignal.timeout(12000),
    })
    if (!r.ok) throw new Error(`HTTP ${r.status}`)
    const found = (await r.json()) as { images?: FoundImage[] } & Record<string, unknown>
    const candidates = Array.isArray(found.images) ? found.images : []
    const checked = await pickGoodImages(q.replace(/ hand exercise$/i, ''), candidates)
    // If the check could not run (no key, timeout), fall back to the best-scored candidates.
    res.json({ ...found, images: checked ?? candidates.slice(0, 9), checked: checked !== null })
  } catch {
    res.json({ images: [], provider: 'none', attempts: [], attempt_details: [], error: 'The image search is not available right now.' })
  }
})

/** True for addresses that must never be fetched on the user's behalf (loopback, private, link-local). */
function isPrivateAddress(ip: string): boolean {
  if (isIP(ip) === 6) {
    const v = ip.toLowerCase()
    if (v === '::1' || v === '::' || v.startsWith('fe80') || v.startsWith('fc') || v.startsWith('fd')) return true
    const mapped = v.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/)
    return mapped ? isPrivateAddress(mapped[1]) : false
  }
  const [a, b] = ip.split('.').map(Number)
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224
}

async function assertPublicUrl(raw: string): Promise<URL> {
  const url = new URL(raw)
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('bad protocol')
  const addresses = isIP(url.hostname) ? [{ address: url.hostname }] : await lookup(url.hostname, { all: true })
  if (!addresses.length || addresses.some((a) => isPrivateAddress(a.address))) throw new Error('blocked address')
  return url
}

const MAX_IMAGE_BYTES = 6_000_000

/** Downloads a public image (http/https only, every redirect re-checked). Throws on anything unsafe or unsupported. */
async function fetchPublicImage(raw: string, timeoutMs = 9000): Promise<{ type: string; buf: Buffer }> {
  let url = await assertPublicUrl(raw)
  let response: Response | null = null
  for (let hop = 0; hop < 4; hop++) {
    response = await fetch(url, {
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; HandRehab/1.0)', Accept: 'image/*' },
    })
    const next = response.headers.get('location')
    if (response.status >= 300 && response.status < 400 && next) {
      url = await assertPublicUrl(new URL(next, url).toString())
      continue
    }
    break
  }
  if (!response || !response.ok) throw new Error('image unavailable')
  const type = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
  if (!/^image\/(jpeg|png|webp|gif)$/.test(type)) throw new Error('not a supported image')
  const buf = Buffer.from(await response.arrayBuffer())
  if (buf.length > MAX_IMAGE_BYTES) throw new Error('image too large')
  return { type, buf }
}

// Same-origin copy of a web image, so the browser can crop it on a canvas without CORS problems.
app.get('/api/image-proxy', async (req, res) => {
  try {
    const { type, buf } = await fetchPublicImage(String(req.query.url ?? ''))
    res.setHeader('Content-Type', type)
    res.setHeader('Cache-Control', 'private, max-age=3600')
    res.send(buf)
  } catch {
    res.status(400).json({ error: 'could not fetch that image' })
  }
})

app.listen(port, () => {
  console.log(`HandRehab API listening on http://localhost:${port}`)
  startWebRouter()
})
