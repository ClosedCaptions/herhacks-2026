import { useState } from 'react'
import { getCustomImage } from '../../data/customImages'
// Swap this one import for `EXERCISES` from '../../exercises/catalog' once that file exists.
import { EXERCISE_LIST as EXERCISES, trackedByLabel, type ExerciseInfo } from '../../data/exerciseList'
import { getRoutine, planUrl, setRoutine } from '../../data/routine'
import { ImagePicker } from './ImagePicker'
import { Modal } from './Modal'

const bigBtn =
  'rounded-2xl px-5 py-3 text-lg font-semibold focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-teal-700 disabled:opacity-40'
const secondary = `${bigBtn} bg-white text-teal-900 ring-2 ring-teal-700/40 hover:bg-teal-50`

const byId = (id: string): ExerciseInfo | undefined => EXERCISES.find((e) => e.id === id)

function Picture({ exercise, size = 'h-20 w-20' }: { exercise: ExerciseInfo; size?: string }) {
  const src = getCustomImage(exercise.id) ?? exercise.images[0]
  return src ? (
    <img src={src} alt="" className={`${size} shrink-0 rounded-xl bg-slate-100 object-cover`} />
  ) : (
    <span className={`${size} flex shrink-0 items-center justify-center rounded-xl bg-teal-100 text-3xl`} aria-hidden="true">
      ✋
    </span>
  )
}

export function startRoutine(ids: string[]) {
  window.location.assign(planUrl(ids))
}

/** Dashboard card showing the saved routine. */
export function MyRoutineCard({ version, onEdit }: { version: number; onEdit: () => void }) {
  const ids = getRoutine().filter((id) => byId(id))
  void version // re-read after the builder closes
  if (!ids.length) return null
  return (
    <section className="rounded-3xl bg-white p-6 shadow-sm ring-1 ring-teal-900/5 sm:p-8">
      <h3 className="text-2xl font-semibold text-teal-950">My routine</h3>
      <ol className="mt-4 space-y-3">
        {ids.map((id, i) => {
          const ex = byId(id)!
          return (
            <li key={id} className="flex items-center gap-4 rounded-2xl bg-teal-50 p-3">
              <span className="w-7 text-center text-xl font-bold text-teal-900">{i + 1}</span>
              <Picture exercise={ex} size="h-14 w-14" />
              <span className="text-lg font-semibold text-teal-950">{ex.name}</span>
            </li>
          )
        })}
      </ol>
      <div className="mt-4 flex flex-wrap gap-3">
        <button type="button" className={`${bigBtn} bg-orange-700 text-white hover:bg-orange-800`} onClick={() => startRoutine(ids)}>
          Start routine
        </button>
        <button type="button" className={secondary} onClick={onEdit}>
          Edit routine
        </button>
      </div>
    </section>
  )
}

/** Choose exercises, put them in order, pick pictures, and start. Opens as a dialog. */
export function RoutineBuilder({ onClose }: { onClose: () => void }) {
  const [routine, setRoutineState] = useState<string[]>(() => getRoutine().filter((id) => byId(id)))
  const [pickerFor, setPickerFor] = useState<ExerciseInfo | null>(null)
  const [, setImageVersion] = useState(0) // bump to re-read pictures

  const update = (next: string[]) => {
    setRoutineState(next)
    setRoutine(next)
  }
  const toggle = (id: string) => update(routine.includes(id) ? routine.filter((x) => x !== id) : [...routine, id])
  const move = (i: number, d: -1 | 1) => {
    const j = i + d
    if (j < 0 || j >= routine.length) return
    const next = [...routine]
    ;[next[i], next[j]] = [next[j], next[i]]
    update(next)
  }

  return (
    <>
      <Modal title="Build my routine" onClose={onClose} wide>
        <h3 className="text-xl font-semibold text-teal-950">1. Choose exercises</h3>
        <ul className="mt-3 space-y-3">
          {EXERCISES.map((ex) => {
            const checked = routine.includes(ex.id)
            return (
              <li key={ex.id}>
                <label className={`flex cursor-pointer items-center gap-4 rounded-2xl p-3 ring-2 ${checked ? 'bg-teal-50 ring-teal-700' : 'bg-white ring-teal-700/20 hover:bg-teal-50/60'}`}>
                  <input type="checkbox" checked={checked} onChange={() => toggle(ex.id)} className="h-8 w-8 shrink-0 cursor-pointer accent-teal-700" />
                  <Picture exercise={ex} />
                  <span className="min-w-0">
                    <span className="block text-xl font-semibold text-teal-950">{ex.name}</span>
                    <span className="block text-base text-slate-700">{ex.description}</span>
                    <span className="mt-1 inline-block rounded-full bg-teal-100 px-3 py-0.5 text-sm font-medium text-teal-900">{trackedByLabel(ex.trackedBy)}</span>
                  </span>
                </label>
              </li>
            )
          })}
        </ul>

        <h3 className="mt-8 text-xl font-semibold text-teal-950">2. My routine</h3>
        {routine.length === 0 ? (
          <p className="mt-2 text-lg text-slate-700">Tick the exercises above to add them here.</p>
        ) : (
          <ol className="mt-3 space-y-3">
            {routine.map((id, i) => {
              const ex = byId(id)!
              return (
                <li key={id} className="flex flex-wrap items-center gap-3 rounded-2xl bg-teal-50 p-3">
                  <span className="w-8 text-center text-2xl font-bold text-teal-900">{i + 1}</span>
                  <Picture exercise={ex} size="h-16 w-16" />
                  <span className="min-w-0 flex-1 text-lg font-semibold text-teal-950">{ex.name}</span>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" className={`${secondary} !px-5 !text-2xl`} aria-label={`Move ${ex.name} up`} disabled={i === 0} onClick={() => move(i, -1)}>
                      ▲
                    </button>
                    <button type="button" className={`${secondary} !px-5 !text-2xl`} aria-label={`Move ${ex.name} down`} disabled={i === routine.length - 1} onClick={() => move(i, 1)}>
                      ▼
                    </button>
                    <button type="button" className={secondary} onClick={() => setPickerFor(ex)}>
                      Choose image
                    </button>
                  </div>
                </li>
              )
            })}
          </ol>
        )}

        <div className="mt-6 flex flex-wrap justify-end gap-3">
          <button type="button" className={secondary} onClick={onClose}>
            Done
          </button>
          <button
            type="button"
            disabled={!routine.length}
            className={`${bigBtn} bg-orange-700 text-xl font-bold text-white hover:bg-orange-800`}
            onClick={() => startRoutine(routine)}
          >
            Start routine
          </button>
        </div>
      </Modal>

      {pickerFor && (
        <ImagePicker
          exerciseId={pickerFor.id}
          exerciseName={pickerFor.name}
          onClose={() => setPickerFor(null)}
          onSaved={() => setImageVersion((v) => v + 1)}
        />
      )}
    </>
  )
}
