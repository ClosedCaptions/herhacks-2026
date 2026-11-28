import type { Symptoms } from '../../shared/types'

export interface CheckInProps {
  title: string
  onSubmit: (symptoms: Symptoms | null) => void
}

export function CheckIn({ title, onSubmit }: CheckInProps) {
  return (
    <section className="rounded-3xl bg-white p-8 shadow-sm ring-1 ring-teal-900/5">
      <p className="text-sm font-semibold uppercase tracking-[0.18em] text-teal-700">Check-in</p>
      <h2 className="mt-2 text-2xl font-semibold text-teal-950">{title}</h2>
      <p className="mt-3 text-slate-600">Symptom controls will be added in the check-in phase.</p>
      <button
        className="mt-6 rounded-xl bg-teal-800 px-5 py-3 font-semibold text-white"
        onClick={() => onSubmit({ tingling: 0, numbness: 0, pain: 0, wokeAtNight: false })}
      >
        Continue placeholder
      </button>
    </section>
  )
}
