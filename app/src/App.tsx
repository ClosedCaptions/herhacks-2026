import { useState } from 'react'
import { CheckIn } from './screens/checkin/CheckIn'
import { Dashboard } from './screens/dashboard/Dashboard'
import { Exercise } from './screens/exercise/Exercise'
import { SessionComplete } from './screens/dashboard/SessionComplete'
import { saveSession } from './data/storage'
import type { SessionRecorder } from './data/sessionRecorder'
import type { Session, Symptoms } from './shared/types'

type Screen = 'dashboard' | 'pre-checkin' | 'exercise' | 'post-checkin' | 'complete'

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

  const startSession = () => setScreen('pre-checkin')
  const submitPreCheckIn = (symptoms: Symptoms | null) => {
    setSymptomsBefore(symptoms)
    setScreen('exercise')
  }
  const finishExercise = (finished: SessionRecorder) => {
    setRecorder(finished)
    setScreen('post-checkin')
  }
  const submitPostCheckIn = (symptomsAfter: Symptoms | null) => {
    // Log the real results (form score and angles per position). Skip saving an empty session.
    const session = recorder ? recorder.build({ symptomsBefore, symptomsAfter }) : createSession(symptomsBefore, symptomsAfter)
    if (session.positions.length) saveSession(session)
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
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-6 py-12">
        <div className="mb-10 max-w-2xl">
          <p className="text-sm font-semibold uppercase tracking-[0.2em] text-orange-600">HandRehab</p>
          <h1 className="mt-3 text-4xl font-semibold tracking-tight text-teal-950 sm:text-5xl">
            Build a steady, comfortable practice.
          </h1>
        </div>
        {screen === 'dashboard' && <Dashboard onStartSession={startSession} />}
        {screen === 'pre-checkin' && <CheckIn title="Before you begin" onSubmit={submitPreCheckIn} />}
        {screen === 'exercise' && <Exercise onComplete={finishExercise} onExit={() => setScreen('dashboard')} />}
        {screen === 'post-checkin' && <CheckIn title="How does your hand feel now?" onSubmit={submitPostCheckIn} />}
        {screen === 'complete' && completedSession && (
          <SessionComplete session={completedSession} />
        )}
      </main>
    </div>
  )
}

export default App
