import { useEffect, useRef, useState } from 'react'

export interface ImageCropperProps {
  /** Same-origin or blob/data URL (a cross-site URL would block the canvas). */
  src: string
  /** Tried once if `src` fails to load (for example a smaller preview). */
  fallbackSrc?: string
  onCancel: () => void
  /** Square JPEG data URL. */
  onDone: (dataUrl: string) => void
}

const OUTPUT = 400 // output size in pixels
const NUDGE = 24 // pixels per arrow-button press

const btn =
  'rounded-2xl bg-white px-5 py-3 text-xl font-bold text-teal-900 ring-2 ring-teal-700/40 hover:bg-teal-50 focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-teal-700 disabled:opacity-40'

/** Square crop: drag the picture or use the buttons, and zoom with the slider. */
export function ImageCropper({ src, fallbackSrc, onCancel, onDone }: ImageCropperProps) {
  const [current, setCurrent] = useState(src)
  const [size, setSize] = useState(320) // viewport side in CSS pixels
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null)
  const [failed, setFailed] = useState(false)
  const [zoom, setZoom] = useState(1)
  const [pos, setPos] = useState({ x: 0, y: 0 })
  const imgRef = useRef<HTMLImageElement>(null)
  const frameRef = useRef<HTMLDivElement>(null)
  const drag = useRef<{ px: number; py: number; x: number; y: number } | null>(null)

  // Fit the viewport to the dialog width.
  useEffect(() => {
    const fit = () => setSize(Math.max(220, Math.min(360, Math.floor((frameRef.current?.parentElement?.clientWidth ?? 360) - 8))))
    fit()
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [])

  const cover = natural ? Math.max(size / natural.w, size / natural.h) : 1
  const scale = cover * zoom
  const drawW = natural ? natural.w * scale : size
  const drawH = natural ? natural.h * scale : size

  /** Keep the picture covering the whole viewport. */
  const clamp = (x: number, y: number) => ({
    x: Math.min(0, Math.max(size - drawW, x)),
    y: Math.min(0, Math.max(size - drawH, y)),
  })

  // Centre the picture when it loads, and keep it covered when the zoom or size changes.
  useEffect(() => {
    if (!natural) return
    setPos((p) => {
      const first = p.x === 0 && p.y === 0
      return clamp(first ? (size - drawW) / 2 : p.x, first ? (size - drawH) / 2 : p.y)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [natural, zoom, size])

  const move = (dx: number, dy: number) => setPos((p) => clamp(p.x + dx, p.y + dy))

  function done() {
    const img = imgRef.current
    if (!img || !natural) return
    const canvas = document.createElement('canvas')
    canvas.width = OUTPUT
    canvas.height = OUTPUT
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, OUTPUT, OUTPUT)
    const sx = -pos.x / scale
    const sy = -pos.y / scale
    const sw = size / scale
    ctx.drawImage(img, sx, sy, sw, sw, 0, 0, OUTPUT, OUTPUT)
    try {
      onDone(canvas.toDataURL('image/jpeg', 0.85))
    } catch {
      setFailed(true)
    }
  }

  return (
    <div>
      <p className="text-lg text-slate-700">Drag the picture, or use the arrow buttons, to choose the square that will be shown. Use the slider to zoom.</p>

      <div className="mt-4 flex justify-center">
        <div
          ref={frameRef}
          tabIndex={0}
          role="img"
          aria-label="Crop area. Use the arrow keys to move the picture."
          className="relative touch-none overflow-hidden rounded-2xl bg-slate-200 ring-4 ring-teal-700/50 focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
          style={{ width: size, height: size, cursor: 'grab' }}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId)
            drag.current = { px: e.clientX, py: e.clientY, x: pos.x, y: pos.y }
          }}
          onPointerMove={(e) => {
            if (drag.current) setPos(clamp(drag.current.x + e.clientX - drag.current.px, drag.current.y + e.clientY - drag.current.py))
          }}
          onPointerUp={() => (drag.current = null)}
          onPointerCancel={() => (drag.current = null)}
          onKeyDown={(e) => {
            const d: Record<string, [number, number]> = { ArrowLeft: [NUDGE, 0], ArrowRight: [-NUDGE, 0], ArrowUp: [0, NUDGE], ArrowDown: [0, -NUDGE] }
            if (d[e.key]) {
              e.preventDefault()
              move(...d[e.key])
            }
          }}
        >
          <img
            ref={imgRef}
            src={current}
            alt=""
            draggable={false}
            onLoad={(e) => setNatural({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
            onError={() => {
              if (fallbackSrc && current !== fallbackSrc) {
                setNatural(null)
                setCurrent(fallbackSrc)
              } else setFailed(true)
            }}
            className="pointer-events-none absolute left-0 top-0 max-w-none select-none"
            style={{ width: drawW, height: drawH, transform: `translate(${pos.x}px, ${pos.y}px)` }}
          />
        </div>
      </div>

      {failed && <p className="mt-3 text-center text-lg font-medium text-orange-900">That picture could not be opened. Please choose another one.</p>}

      <div className="mt-4 flex flex-wrap items-center justify-center gap-3" role="group" aria-label="Move the picture">
        <button type="button" className={btn} aria-label="Move picture left" onClick={() => move(NUDGE, 0)}>
          ◀
        </button>
        <button type="button" className={btn} aria-label="Move picture up" onClick={() => move(0, NUDGE)}>
          ▲
        </button>
        <button type="button" className={btn} aria-label="Move picture down" onClick={() => move(0, -NUDGE)}>
          ▼
        </button>
        <button type="button" className={btn} aria-label="Move picture right" onClick={() => move(-NUDGE, 0)}>
          ▶
        </button>
      </div>

      <div className="mt-4 flex items-center gap-3">
        <button type="button" className={btn} aria-label="Zoom out" onClick={() => setZoom((z) => Math.max(1, Math.round((z - 0.25) * 100) / 100))}>
          −
        </button>
        <input
          type="range"
          min={1}
          max={4}
          step={0.05}
          value={zoom}
          onChange={(e) => setZoom(Number(e.target.value))}
          aria-label="Zoom"
          className="h-10 w-full cursor-pointer accent-teal-700"
        />
        <button type="button" className={btn} aria-label="Zoom in" onClick={() => setZoom((z) => Math.min(4, Math.round((z + 0.25) * 100) / 100))}>
          +
        </button>
      </div>

      <div className="mt-6 flex flex-wrap justify-end gap-3">
        <button type="button" className={btn} onClick={onCancel}>
          Back
        </button>
        <button
          type="button"
          disabled={!natural || failed}
          className="rounded-2xl bg-teal-800 px-6 py-3 text-xl font-bold text-white hover:bg-teal-900 focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-teal-700 disabled:opacity-40"
          onClick={done}
        >
          Use this picture
        </button>
      </div>
    </div>
  )
}
