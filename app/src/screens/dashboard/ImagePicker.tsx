import { useEffect, useRef, useState } from 'react'
import { setCustomImage } from '../../data/customImages'
import { ImageCropper } from './ImageCropper'
import { Modal } from './Modal'

export interface ImagePickerProps {
  exerciseId: string
  exerciseName: string
  onClose: () => void
  /** Called after the cropped picture has been saved. */
  onSaved: () => void
}

interface Found {
  image_url: string
  page_url: string
  title: string
  thumbnail?: string
}

interface SearchState {
  status: 'loading' | 'done' | 'error'
  images: Found[]
  provider?: string
  checked?: boolean
}

const proxy = (url: string) => `/api/image-proxy?url=${encodeURIComponent(url)}`
const PROVIDERS: Record<string, string> = { google: 'Google Images', nimble: 'Nimble', 'exa-mcp': 'Exa', 'you-mcp': 'You.com', 'parallel-mcp': 'Parallel', tavily: 'Tavily' }

const tabBtn = (active: boolean) =>
  `rounded-2xl px-5 py-3 text-lg font-semibold ring-2 focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-teal-700 ${
    active ? 'bg-teal-800 text-white ring-teal-800' : 'bg-white text-teal-900 ring-teal-700/40 hover:bg-teal-50'
  }`

/** Choose a picture for an exercise: find one online (Nimble WebRouter) or upload one, then crop it. */
export function ImagePicker({ exerciseId, exerciseName, onClose, onSaved }: ImagePickerProps) {
  const [tab, setTab] = useState<'online' | 'upload'>('online')
  const [search, setSearch] = useState<SearchState>({ status: 'loading', images: [] })
  const [cropSrc, setCropSrc] = useState<string | null>(null)
  const [cropFallback, setCropFallback] = useState<string | undefined>()
  const [message, setMessage] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)
  const blobUrl = useRef<string | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    fetch('/api/exercise-images', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ q: `${exerciseName} hand exercise` }),
      signal: controller.signal,
    })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('bad status'))))
      .then((d) => {
        const images: Found[] = (Array.isArray(d.images) ? d.images : [])
          .filter((i: any) => typeof i?.image_url === 'string' && /^https?:\/\//.test(i.image_url))
          .slice(0, 12)
        setSearch({ status: 'done', images, provider: typeof d.provider === 'string' ? d.provider : undefined, checked: d.checked === true })
      })
      .catch(() => {
        if (!controller.signal.aborted) setSearch({ status: 'error', images: [] })
      })
    return () => controller.abort()
  }, [exerciseName])

  useEffect(
    () => () => {
      if (blobUrl.current) URL.revokeObjectURL(blobUrl.current)
    },
    [],
  )

  function chooseFile(f: File | undefined) {
    setMessage('')
    if (!f) return
    if (!/^image\/(jpeg|png|webp|gif)$/.test(f.type)) return setMessage('Please choose a JPEG, PNG, WebP or GIF picture.')
    if (f.size > 12_000_000) return setMessage('That picture is too large (limit 12 MB).')
    if (blobUrl.current) URL.revokeObjectURL(blobUrl.current)
    blobUrl.current = URL.createObjectURL(f)
    setCropSrc(blobUrl.current)
  }

  function save(dataUrl: string) {
    if (!setCustomImage(exerciseId, dataUrl)) {
      setCropSrc(null)
      return setMessage('Your browser could not store the picture (storage may be full).')
    }
    onSaved()
    onClose()
  }

  return (
    <Modal title={cropSrc ? `Crop the picture for ${exerciseName}` : `Choose a picture for ${exerciseName}`} onClose={onClose}>
      {cropSrc ? (
        <ImageCropper src={cropSrc} fallbackSrc={cropFallback} onCancel={() => setCropSrc(null)} onDone={save} />
      ) : (
        <>
          <div role="tablist" aria-label="Where to get the picture" className="flex flex-wrap gap-3">
            <button role="tab" id="tab-online" aria-selected={tab === 'online'} aria-controls="panel-online" type="button" className={tabBtn(tab === 'online')} onClick={() => setTab('online')}>
              Find online
            </button>
            <button role="tab" id="tab-upload" aria-selected={tab === 'upload'} aria-controls="panel-upload" type="button" className={tabBtn(tab === 'upload')} onClick={() => setTab('upload')}>
              Upload
            </button>
          </div>

          {tab === 'online' ? (
            <div role="tabpanel" id="panel-online" aria-labelledby="tab-online" className="mt-5">
              {search.status === 'loading' && <p className="text-lg text-slate-700">Searching for pictures. This can take up to 10 seconds…</p>}
              {search.status === 'error' && <p className="text-lg text-orange-900">The picture search is not available right now. You can upload a picture instead.</p>}
              {search.status === 'done' && !search.images.length && (
                <p className="text-lg text-slate-700">No pictures were found. You can upload one instead.</p>
              )}
              {search.images.length > 0 && (
                <>
                  <p className="text-lg text-slate-700">Tap a picture to crop it.</p>
                  <ul className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
                    {search.images.map((img) => (
                      <li key={img.image_url}>
                        <button
                          type="button"
                          onClick={() => {
                            setCropFallback(img.thumbnail ? proxy(img.thumbnail) : undefined)
                            setCropSrc(proxy(img.image_url))
                          }}
                          className="block w-full overflow-hidden rounded-2xl bg-slate-100 ring-2 ring-teal-700/30 hover:ring-4 hover:ring-teal-700 focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
                          aria-label={`Use this picture: ${img.title}`}
                        >
                          <img src={proxy(img.thumbnail ?? img.image_url)} alt="" loading="lazy" className="aspect-square w-full object-cover" />
                        </button>
                      </li>
                    ))}
                  </ul>
                  <p className="mt-3 text-sm text-slate-600">
                    {search.provider === 'google'
                      ? 'Top results from Google Images. '
                      : `Found via Nimble WebRouter → ${PROVIDERS[search.provider ?? ''] ?? search.provider ?? 'web search'}. AI keeps only clear pictures of a hand, so there may be just a few. Not what you want? Use the Upload tab. `}
                    Pictures belong to their websites; use ones you are allowed to use.
                  </p>
                </>
              )}
            </div>
          ) : (
            <div role="tabpanel" id="panel-upload" aria-labelledby="tab-upload" className="mt-5">
              <p className="text-lg text-slate-700">Choose a picture from this device. You will crop it next.</p>
              <button
                type="button"
                className="mt-3 rounded-2xl bg-teal-800 px-6 py-4 text-xl font-bold text-white hover:bg-teal-900 focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
                onClick={() => fileRef.current?.click()}
              >
                Choose a picture
              </button>
              <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp,image/gif" className="sr-only" aria-label="Choose a picture file" onChange={(e) => chooseFile(e.target.files?.[0])} />
            </div>
          )}
          <p aria-live="polite" className="mt-3 text-lg font-medium text-orange-900">
            {message}
          </p>
        </>
      )}
    </Modal>
  )
}
