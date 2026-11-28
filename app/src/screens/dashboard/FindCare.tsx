import { useEffect, useState } from 'react'
import { DEFAULT_CITY, findClinics, getCity, setCity, type ClinicsResponse } from '../../coach/clinics'

export interface FindCareProps {
  /** Smaller layout for use inside the safety card: just the button and the results. */
  compact?: boolean
}

const btn =
  'rounded-2xl px-6 py-4 text-lg font-semibold focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-teal-700'

const PROVIDER_LABELS: Record<string, string> = {
  nimble: 'Nimble',
  'exa-mcp': 'Exa',
  'you-mcp': 'You.com',
  'parallel-mcp': 'Parallel',
  tavily: 'Tavily',
}
const label = (p: string) => PROVIDER_LABELS[p] ?? p

/** "Find care near me": nearby hand therapists and physiotherapy clinics. */
export function FindCare({ compact = false }: FindCareProps) {
  const [city, setCityState] = useState(getCity)
  const [busy, setBusy] = useState(false)
  const [data, setData] = useState<ClinicsResponse | null>(null)
  const [simulated, setSimulated] = useState(false)
  // Developer-only controls appear after pressing the ` key.
  const [dev, setDev] = useState(false)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null
      if (e.key === '`' && !(el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) setDev((d) => !d)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  async function search(forceFail?: string) {
    const c = city.trim() || DEFAULT_CITY
    setCity(c)
    setBusy(true)
    setSimulated(!!forceFail)
    setData(await findClinics(c, { forceFail }))
    setBusy(false)
  }

  const trace = data && data.attempts.length ? data.attempts : []

  return (
    <div className={compact ? 'mt-4' : ''}>
      {!compact && (
        <>
          <h3 className="text-2xl font-semibold text-teal-950">Find care near me</h3>
          <p className="mt-1 text-lg text-slate-700">Find hand therapists and physiotherapy clinics that treat carpal tunnel and wrist problems.</p>
        </>
      )}
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <div>
          <label htmlFor={`city-${compact ? 'c' : 'd'}`} className="block text-base font-semibold text-teal-950">
            City
          </label>
          <input
            id={`city-${compact ? 'c' : 'd'}`}
            value={city}
            maxLength={80}
            onChange={(e) => setCityState(e.target.value)}
            onBlur={() => setCity(city)}
            placeholder={DEFAULT_CITY}
            className="mt-1 h-14 w-64 max-w-full rounded-xl bg-white px-4 text-lg text-teal-950 ring-2 ring-teal-700/40 focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
          />
        </div>
        <button type="button" disabled={busy} className={`${btn} bg-orange-700 text-white hover:bg-orange-800 disabled:opacity-60`} onClick={() => void search()}>
          {busy ? 'Searching…' : 'Find care near me'}
        </button>
        {dev && (
          <button
            type="button"
            disabled={busy}
            className={`${btn} bg-white text-slate-800 ring-2 ring-slate-500 hover:bg-slate-100 disabled:opacity-60`}
            onClick={() => void search('nimble')}
          >
            Simulate provider failure
          </button>
        )}
      </div>
      <p className="mt-2 text-base text-slate-600">Only a city is used, never your exact location.</p>

      <div aria-live="polite">
        {data && (
          <div className="mt-4 rounded-2xl bg-teal-50 p-4 text-teal-950">
            {data.results.length ? (
              <ul className="space-y-3">
                {data.results.map((r) => (
                  <li key={r.url}>
                    <a href={r.url} target="_blank" rel="noopener noreferrer" className="text-lg font-semibold text-teal-900 underline underline-offset-2 hover:text-teal-700">
                      {r.title}
                    </a>
                    {r.snippet && <p className="text-base text-slate-700">{r.snippet}</p>}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-lg">No clinics could be found right now. Try again, or ask your doctor for a referral.</p>
            )}
            {data.note && <p className="mt-3 text-base font-medium text-orange-900">{data.note}</p>}
            {data.results.length > 0 && (
              <p className="mt-3 text-sm text-slate-600">
                Found via Nimble WebRouter → {label(data.provider)}
                {data.cached ? ' (saved results)' : ''}
              </p>
            )}
            {(dev || trace.length > 1) && trace.length > 0 && (
              <p className="mt-1 text-sm font-medium text-slate-700" aria-label="Providers tried, in order">
                {simulated && 'Simulated failure: '}
                {trace.map((a) => `${label(a.provider)} ${a.ok ? '✓' : '✗'}`).join(' → ')}
              </p>
            )}
            <p className="mt-3 text-sm text-slate-600">
              Listings come from a web search; check that a clinic treats hand conditions before booking.
            </p>
          </div>
        )}
      </div>
    </div>
  )
}
