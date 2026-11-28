import { FindCare } from './FindCare'

/** The "Find care" tab. */
export function FindCarePage() {
  return (
    <section className="rounded-3xl bg-white p-6 shadow-sm ring-1 ring-teal-900/5 sm:p-10">
      <p className="text-base font-semibold uppercase tracking-[0.18em] text-teal-800">Find care</p>
      <FindCare />
    </section>
  )
}
