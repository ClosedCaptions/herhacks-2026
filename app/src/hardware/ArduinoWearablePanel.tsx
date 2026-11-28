import type { ArduinoWearableState } from './useArduinoWearable'

export function ArduinoWearablePanel({ wearable }: { wearable: ArduinoWearableState }) {
  const { status, supported, reading, readingIsStale } = wearable
  const freshReading = reading && !readingIsStale ? reading : null
  const mpuConnected = freshReading?.mpuConnected === true
  const pressure = freshReading && Number.isFinite(freshReading.pressurePercent) ? freshReading.pressurePercent : null
  const ledLabel = freshReading ? freshReading.led ? 'On · adjustment needed' : 'Off · form acceptable' : '—'
  const statusLabel = status === 'connected' ? 'Connected' : status === 'connecting' ? 'Connecting…' : status === 'error' ? 'Connection error' : 'Disconnected'
  const mpuLabel = status !== 'connected' ? 'Waiting for Arduino' : readingIsStale ? 'No recent reading' : mpuConnected ? 'Connected' : 'Unavailable'
  const pressureOnlyFirmware = freshReading?.protocol === 'pressure-only'

  return (
    <section className="rounded-2xl bg-white px-4 py-3 shadow-sm ring-1 ring-teal-900/5" aria-label="Optional Arduino wearable">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2"><span className={`h-2.5 w-2.5 rounded-full ${status === 'connected' ? 'bg-emerald-500' : status === 'connecting' ? 'bg-amber-400' : 'bg-slate-300'}`} /><p className="text-sm font-semibold text-teal-950">Optional wearable</p><span className="text-xs text-slate-500">{statusLabel}</span></div>
          <p className="mt-1 text-xs text-slate-500">Arduino USB serial · 115200 baud · not required for exercise completion</p>
        </div>
        {status === 'connected' ? <button type="button" onClick={() => void wearable.disconnect()} className="rounded-lg bg-white px-3 py-1.5 text-xs font-bold text-teal-900 ring-1 ring-teal-700/25 hover:bg-teal-50">Disconnect</button> : <button type="button" onClick={() => void wearable.connect()} disabled={!supported || status === 'connecting'} className="rounded-lg bg-teal-800 px-3 py-1.5 text-xs font-bold text-white hover:bg-teal-900 disabled:cursor-not-allowed disabled:opacity-40">{status === 'connecting' ? 'Connecting…' : 'Connect wearable'}</button>}
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-4">
        <div><p className="text-[10px] font-bold uppercase tracking-[0.14em] text-slate-500">MPU6050</p><p className="mt-1 text-xs font-semibold text-teal-950">{mpuLabel}</p></div>
        <div><p className="text-[10px] font-bold uppercase tracking-[0.14em] text-slate-500">Orientation</p><p className="mt-1 text-xs text-teal-950">Pitch {freshReading && mpuConnected && freshReading.pitch !== null ? `${freshReading.pitch.toFixed(1)}°` : '—'} · Roll {freshReading && mpuConnected && freshReading.roll !== null ? `${freshReading.roll.toFixed(1)}°` : '—'}</p></div>
        <div><div className="flex items-center justify-between"><p className="text-[10px] font-bold uppercase tracking-[0.14em] text-slate-500">Pinch Pressure</p><span className="text-xs font-semibold text-teal-950">{pressure === null ? '—' : `${pressure.toFixed(0)}%`}</span></div><div className="mt-1.5 h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-teal-500 transition-[width]" style={{ width: `${pressure ?? 0}%` }} /></div><p className="mt-1 text-[11px] text-slate-600">Gently pinch the sensor between your thumb and index finger.</p></div>
        <div><p className="text-[10px] font-bold uppercase tracking-[0.14em] text-slate-500">Form LED</p><p className="mt-1 text-xs font-semibold text-teal-950">{ledLabel}</p></div>
      </div>
      {(wearable.lastError || wearable.malformedMessages > 0) && <p className="mt-2 text-[11px] text-amber-700">{wearable.lastError ?? `${wearable.malformedMessages} malformed message${wearable.malformedMessages === 1 ? '' : 's'} ignored.`}</p>}
      {pressureOnlyFirmware && <p className="mt-2 text-[11px] text-amber-700">Pressure-only firmware detected. This device is not sending MPU6050 telemetry, and its motor/BUZZ protocol cannot be controlled as a Form LED by this web interface.</p>}
      <p className="mt-2 text-[10px] text-slate-400">Pitch/roll are sensor orientation, not wrist angles. Pinch pressure is an uncalibrated demonstration, not a clinical grip-strength measurement.</p>
    </section>
  )
}
