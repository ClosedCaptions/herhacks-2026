export interface DashboardProps {
  onStartSession?: () => void
}

export function Dashboard({ onStartSession }: DashboardProps) {
  return (
    <section className="rounded-3xl bg-white p-8 shadow-sm ring-1 ring-teal-900/5">
      <p className="text-sm font-semibold uppercase tracking-[0.18em] text-teal-700">Dashboard</p>
      <h2 className="mt-2 text-3xl font-semibold text-teal-950">Your movement practice</h2>
      <p className="mt-3 max-w-2xl text-slate-600">
        Progress charts and session history will be added after the shared session model is wired.
      </p>
      <button
        className="mt-6 rounded-xl bg-coral-500 bg-orange-500 px-5 py-3 font-semibold text-white"
        onClick={onStartSession}
      >
        Start a session
      </button>
    </section>
  )
}
