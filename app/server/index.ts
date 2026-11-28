import 'dotenv/config'
import { GoogleGenAI, Type } from '@google/genai'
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
async function generate(prompt: string, schema: object): Promise<Record<string, unknown>> {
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
          abortSignal: AbortSignal.timeout(i === 0 ? 3000 : 2500),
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

app.listen(port, () => {
  console.log(`HandRehab API listening on http://localhost:${port}`)
})
