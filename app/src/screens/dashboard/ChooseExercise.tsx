import { FINGER_KEYS, FINGER_NAMES, fingerState } from '../../coach/thresholds'
import type { CustomExercise } from '../../data/storage'

export interface ChooseExerciseProps {
  exercises: CustomExercise[]
  onStandard: () => void
  onCustom: (exercise: CustomExercise) => void
  /** Shown only while a sensor is connected or simulated. */
  onPinch?: () => void
}

const card =
  'flex w-full items-center gap-4 rounded-2xl bg-teal-50 p-4 text-left ring-2 ring-teal-700/30 hover:bg-teal-100 focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-teal-700'

/** Shown before a new session when the user has saved exercises of their own. */
export function ChooseExercise({ exercises, onStandard, onCustom, onPinch }: ChooseExerciseProps) {
  return (
    <section className="rounded-3xl bg-white p-6 shadow-sm ring-1 ring-teal-900/5 sm:p-10">
      <p className="text-base font-semibold uppercase tracking-[0.18em] text-teal-800">New session</p>
      <h2 className="mt-2 text-3xl font-semibold text-teal-950">What would you like to practise?</h2>

      <ul className="mt-6 space-y-4">
        <li>
          <button type="button" className={card} onClick={onStandard}>
            <span className="flex h-20 w-20 shrink-0 items-center justify-center rounded-xl bg-teal-800 text-3xl text-white" aria-hidden="true">
              ✋
            </span>
            <span>
              <span className="block text-2xl font-semibold text-teal-950">Standard tendon gliding</span>
              <span className="block text-lg text-slate-700">The five-position sequence: straight, hook, full fist, tabletop and straight fist.</span>
            </span>
          </button>
        </li>
        {onPinch && (
          <li>
            <button type="button" className={card} onClick={onPinch}>
              <span className="flex h-20 w-20 shrink-0 items-center justify-center rounded-xl bg-orange-100 text-3xl" aria-hidden="true">
                🤏
              </span>
              <span>
                <span className="block text-2xl font-semibold text-teal-950">Pinch strength</span>
                <span className="block text-lg text-slate-700">Pinch the sensor between your thumb and index finger, and hold in the green zone. Needs a sensor.</span>
              </span>
            </button>
          </li>
        )}
        {exercises.map((ex) => (
          <li key={ex.id}>
            <button type="button" className={card} onClick={() => onCustom(ex)}>
              {ex.thumbnail ? (
                <img src={ex.thumbnail} alt="" className="h-20 w-20 shrink-0 rounded-xl object-cover" />
              ) : (
                <span className="flex h-20 w-20 shrink-0 items-center justify-center rounded-xl bg-orange-100 text-3xl" aria-hidden="true">
                  ✌
                </span>
              )}
              <span>
                <span className="block text-2xl font-semibold text-teal-950">{ex.name}</span>
                <span className="block text-lg text-slate-700">{ex.description}</span>
                <span className="mt-1 block text-base text-teal-900">
                  {FINGER_KEYS.map((f) => `${FINGER_NAMES[f].replace(' finger', '')}: ${fingerState(ex.fingers[f])}`).join(' · ')}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
