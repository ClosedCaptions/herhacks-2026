import { isDemoMode } from './coach'

/** Find hand therapists and physiotherapy clinics near a city, via Nimble's WebRouter (server/webrouter_service). */

export const DEFAULT_CITY = 'Waterloo, Ontario'
const CITY_KEY = 'city'

export interface ClinicResult {
  title: string
  url: string
  snippet: string
}

export interface Attempt {
  provider: string
  ok: boolean
  note?: string
}

export interface ClinicsResponse {
  results: ClinicResult[]
  /** The WebRouter backend that answered. */
  provider: string
  attempts: Attempt[]
  /** True when these are the saved results, not a live search. */
  cached: boolean
  /** Set when the saved results are for a different city than the one asked for. */
  note?: string
}

export function getCity(): string {
  try {
    return localStorage.getItem(CITY_KEY) || DEFAULT_CITY
  } catch {
    return DEFAULT_CITY
  }
}

export function setCity(city: string): void {
  try {
    localStorage.setItem(CITY_KEY, city.trim() || DEFAULT_CITY)
  } catch {
    // ignore
  }
}

const isStr = (v: unknown): v is string => typeof v === 'string'

/** Accepts only http(s) links so a bad result can never become a javascript: link. */
function safeUrl(v: unknown): string | null {
  if (!isStr(v)) return null
  try {
    const u = new URL(v)
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : null
  } catch {
    return null
  }
}

function parse(data: any): ClinicsResponse | null {
  if (!data || !Array.isArray(data.results)) return null
  const results: ClinicResult[] = data.results
    .map((r: any) => ({ title: isStr(r?.title) ? r.title : '', url: safeUrl(r?.url), snippet: isStr(r?.snippet) ? r.snippet : '' }))
    .filter((r: any) => r.url && r.title)
    .slice(0, 5)
  const details: Attempt[] = Array.isArray(data.attempt_details)
    ? data.attempt_details.filter((a: any) => isStr(a?.provider)).map((a: any) => ({ provider: a.provider, ok: a.ok === true, note: isStr(a.note) ? a.note : undefined }))
    : Array.isArray(data.attempts)
      ? data.attempts.filter(isStr).map((p: string) => ({ provider: p, ok: true }))
      : []
  return {
    results,
    provider: isStr(data.provider) ? data.provider : 'none',
    attempts: details,
    cached: data.cached === true,
    note: isStr(data.note) ? data.note : undefined,
  }
}

async function getCached(city: string): Promise<ClinicsResponse> {
  try {
    const r = await fetch(`/api/clinics-cache?city=${encodeURIComponent(city)}`)
    const parsed = r.ok ? parse(await r.json()) : null
    if (parsed) return parsed
  } catch {
    // fall through
  }
  return { results: [], provider: 'none', attempts: [], cached: true }
}

/**
 * Demo mode returns the saved results straight away. Otherwise the local server runs a live search
 * (with provider fallback) and itself falls back to the saved file, so this never rejects.
 * `forceFail` skips the named providers, for showing the fallback chain in a demo.
 */
export async function findClinics(city: string, opts: { forceFail?: string } = {}): Promise<ClinicsResponse> {
  if (isDemoMode()) return getCached(city)
  try {
    const r = await fetch('/api/clinics', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ city, ...(opts.forceFail ? { force_fail: opts.forceFail } : {}) }),
      signal: AbortSignal.timeout(12_000),
    })
    const parsed = r.ok ? parse(await r.json()) : null
    if (parsed) return parsed
  } catch {
    // fall through to the saved results
  }
  return getCached(city)
}
