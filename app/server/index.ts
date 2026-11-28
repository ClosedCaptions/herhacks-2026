import 'dotenv/config'
import { GoogleGenAI, Type } from '@google/genai'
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

// The user's local spreadsheet: app/server/data/sessions.csv. Read on every request, so edits show up on reload.
const SHEET_PATH = fileURLToPath(new URL('./data/sessions.csv', import.meta.url))

app.get('/api/local-sheet', async (_req, res) => {
  try {
    const text = await readFile(SHEET_PATH, 'utf8')
    if (text.length > 2_000_000) return res.status(413).json({ error: 'file too large' })
    res.json({ exists: true, text })
  } catch {
    res.json({ exists: false })
  }
})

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

const poseSchema = {
  type: Type.OBJECT,
  properties: {
    mcp: { type: Type.INTEGER, description: 'Average bend of the big knuckles (finger base joints), degrees 0-110, 0 = straight' },
    pip: { type: Type.INTEGER, description: 'Average bend of the middle finger joints, degrees 0-120, 0 = straight' },
    dip: { type: Type.INTEGER, description: 'Average bend of the fingertip joints, degrees 0-90, 0 = straight' },
    confidence: { type: Type.NUMBER, description: '0 to 1: how clearly a hand pose is visible' },
    description: { type: Type.STRING, description: 'One plain sentence describing the hand pose, no medical jargon' },
    tip: { type: Type.STRING, description: 'One plain instruction for copying the pose' },
    tip_big_knuckles: { type: Type.STRING, description: 'Short instruction shown when the big knuckles are off target, e.g. "Keep the base of your fingers straight"' },
    tip_middle_joints: { type: Type.STRING, description: 'Short instruction shown when the middle joints are off target, e.g. "Curl the middle of your fingers a little more"' },
    tip_fingertip_joints: { type: Type.STRING, description: 'Short instruction shown when the fingertip joints are off target, e.g. "Curl your fingertips down"' },
  },
  required: ['mcp', 'pip', 'dip', 'confidence', 'description', 'tip', 'tip_big_knuckles', 'tip_middle_joints', 'tip_fingertip_joints'],
}

const POSE_PROMPT = (name: string) =>
  `The image shows a person's hand held in a hand-therapy exercise pose called "${name}". ` +
  'Estimate the AVERAGE bend of the four fingers (index to little finger, ignore the thumb) at three joints, in degrees where 0 is fully straight and larger means more bent: ' +
  'the big knuckles (where the fingers meet the hand), the middle joints, and the fingertip joints. ' +
  'For reference: a flat open hand is about 0/0/0, a full fist is about 85/95/65, a hook pose is about 10/85/55, and a tabletop pose is about 85/10/10. ' +
  'Use everyday words and avoid terms like MCP, PIP or DIP in the text fields. Do not diagnose or give medical advice. ' +
  'If no hand is clearly visible, set confidence below 0.3.'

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
    res.json({
      mcp: deg(out.mcp, 110),
      pip: deg(out.pip, 120),
      dip: deg(out.dip, 90),
      confidence: Math.min(1, Math.max(0, Number(out.confidence) || 0)),
      description: str(out.description),
      tip: str(out.tip),
      tip_big_knuckles: str(out.tip_big_knuckles),
      tip_middle_joints: str(out.tip_middle_joints),
      tip_fingertip_joints: str(out.tip_fingertip_joints),
    })
  } catch (err) {
    console.error('pose failed:', err instanceof Error ? err.message : err)
    res.status(502).json({ error: 'AI request failed' })
  }
})

app.listen(port, () => {
  console.log(`HandRehab API listening on http://localhost:${port}`)
})
