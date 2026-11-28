import { useState } from 'react'
import { CheckIn } from './screens/checkin/CheckIn'
import { Dashboard } from './screens/dashboard/Dashboard'
import { Exercise } from './screens/exercise/Exercise'
import { SessionComplete } from './screens/dashboard/SessionComplete'
import { ChooseExercise } from './screens/dashboard/ChooseExercise'
import { FindCarePage } from './screens/dashboard/FindCarePage'
import { CustomSession } from './screens/dashboard/CustomSession'
import { buildCustomSession, type CustomResult } from './data/customSession'
import { getCustomExercises, saveSession, type CustomExercise } from './data/storage'
import type { SessionRecorder } from './data/sessionRecorder'
import type { Session, Symptoms } from './shared/types'

type Screen = 'dashboard' | 'care' | 'choose' | 'pre-checkin' | 'exercise' | 'post-checkin' | 'complete'

function createSession(symptomsBefore: Symptoms | null, symptomsAfter: Symptoms | null): Session {
  return {
    id: `session-${Date.now()}`,
    completedAt: new Date().toISOString(),
    durationSeconds: 0,
    repetitions: 0,
    formScore: 0,
    positions: [],
    ...(symptomsBefore ? { symptomsBefore } : {}),
    ...(symptomsAfter ? { symptomsAfter } : {}),
    source: 'actual',
  }
}

function App() {
  const [screen, setScreen] = useState<Screen>('dashboard')
  const [symptomsBefore, setSymptomsBefore] = useState<Symptoms | null>(null)
  const [completedSession, setCompletedSession] = useState<Session | null>(null)
  const [recorder, setRecorder] = useState<SessionRecorder | null>(null)
  const [customExercise, setCustomExercise] = useState<CustomExercise | null>(null)
  const [customResult, setCustomResult] = useState<CustomResult | null>(null)

  const startSession = () => {
    setCustomExercise(null)
    setCustomResult(null)
    // Offer a choice only when the user has saved exercises of their own.
    setScreen(getCustomExercises().length ? 'choose' : 'pre-checkin')
  }
  const submitPreCheckIn = (symptoms: Symptoms | null) => {
    setSymptomsBefore(symptoms)
    setScreen('exercise')
  }
  const finishCustom = (result: CustomResult) => {
    setCustomResult(result)
    setScreen('post-checkin')
  }
  const finishExercise = (finished: SessionRecorder) => {
    setRecorder(finished)
    setScreen('post-checkin')
  }
  const submitPostCheckIn = (symptomsAfter: Symptoms | null) => {
    // Log the real results (form score and angles per position). Skip saving an empty session.
    const session =
      customExercise && customResult
        ? buildCustomSession(customExercise, customResult, symptomsBefore, symptomsAfter)
        : recorder
          ? recorder.build({ symptomsBefore, symptomsAfter })
          : createSession(symptomsBefore, symptomsAfter)
    if (session.positions.length || (customExercise && customResult && (customResult.repetitions > 0 || customResult.formScore > 0))) saveSession(session)
    setCompletedSession(session)
    setScreen('complete')
  }

  return (
    <div className="min-h-screen bg-[#f5fbfa]">
      <header className="border-b border-teal-900/10 bg-white/80">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-5">
          <div>
            <p className="text-xl font-bold tracking-tight text-teal-950">HandRehab</p>
            <p className="text-sm text-slate-500">A gentle movement practice companion</p>
          </div>
          <nav className="flex gap-2" aria-label="Primary navigation">
            <button
              className="rounded-lg px-4 py-2 text-sm font-semibold text-teal-800 hover:bg-teal-50"
              onClick={() => setScreen('dashboard')}
            >
              Dashboard
            </button>
            <button
              className="rounded-lg px-4 py-2 text-sm font-semibold text-teal-800 hover:bg-teal-50"
              onClick={startSession}
            >
              Check in
            </button>
            <button
              className="rounded-lg px-4 py-2 text-sm font-semibold text-teal-800 hover:bg-teal-50"
              onClick={() => setScreen('care')}
            >
              Find care
            </button>
          </nav>
        </div>
      </header>
      <main className={`mx-auto max-w-6xl px-6 ${screen === 'exercise' ? 'py-6' : 'py-12'}`}>
        {screen !== 'exercise' && <div className="mb-10 max-w-2xl">
          <p className="text-sm font-semibold uppercase tracking-[0.2em] text-orange-600">HandRehab</p>
          <h1 className="mt-3 text-4xl font-semibold tracking-tight text-teal-950 sm:text-5xl">
            Build a steady, comfortable practice.
          </h1>
        </div>}
        {screen === 'dashboard' && <Dashboard onStartSession={startSession} onFindCare={() => setScreen('care')} />}
        {screen === 'care' && <FindCarePage />}
        {screen === 'choose' && (
          <ChooseExercise
            exercises={getCustomExercises()}
            onStandard={() => {
              setCustomExercise(null)
              setScreen('pre-checkin')
            }}
            onCustom={(exercise) => {
              setCustomExercise(exercise)
              setScreen('pre-checkin')
            }}
          />
        )}
        {screen === 'pre-checkin' && <CheckIn title="Before you begin" onSubmit={submitPreCheckIn} />}
        {screen === 'exercise' &&
          (customExercise ? (
            <CustomSession exercise={customExercise} onComplete={finishCustom} onExit={() => setScreen('dashboard')} />
          ) : (
            <Exercise onComplete={finishExercise} onExit={() => setScreen('dashboard')} />
          ))}
        {screen === 'post-checkin' && <CheckIn title="How does your hand feel now?" onSubmit={submitPostCheckIn} />}
        {screen === 'complete' && completedSession && (
          <SessionComplete session={completedSession} onFindCare={() => setScreen('care')} />
        )}
      </main>
    </div>
  )
}

export default App
