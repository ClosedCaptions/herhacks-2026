import type { Session } from '../../shared/types'

export interface SessionCompleteProps {
  session: Session
}

export function SessionComplete({ session }: SessionCompleteProps) {
  return (
    <section className="rounded-3xl bg-white p-8 shadow-sm ring-1 ring-teal-900/5">
      <p className="text-sm font-semibold uppercase tracking-[0.18em] text-teal-700">Complete</p>
      <h2 className="mt-2 text-3xl font-semibold text-teal-950">Session complete</h2>
      <p className="mt-3 text-slate-600">
        {session.repetitions} repetitions recorded. Detailed results will be added in Phase 4.
      </p>
    </section>
  )
}
