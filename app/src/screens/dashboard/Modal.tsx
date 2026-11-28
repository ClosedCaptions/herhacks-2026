import { useEffect, useRef, type ReactNode } from 'react'

// Dialogs can be nested (the image picker opens over the routine builder); only the top one reacts to keys.
const openDialogs: object[] = []

export interface ModalProps {
  title: string
  onClose: () => void
  children: ReactNode
  /** Wider dialog for lists. */
  wide?: boolean
}

/** Accessible dialog: Esc closes, focus moves inside and returns afterwards, the page behind does not scroll. */
export function Modal({ title, onClose, children, wide = false }: ModalProps) {
  const ref = useRef<HTMLDivElement>(null)
  const closeRef = useRef(onClose)
  closeRef.current = onClose

  useEffect(() => {
    const token = {}
    openDialogs.push(token)
    const previous = document.activeElement as HTMLElement | null
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    ref.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (openDialogs[openDialogs.length - 1] !== token) return
      if (e.key === 'Escape') {
        e.stopPropagation()
        closeRef.current()
      }
      if (e.key === 'Tab' && ref.current) {
        // Keep Tab inside the dialog.
        const items = ref.current.querySelectorAll<HTMLElement>('button:not([disabled]), [href], input:not([disabled]), select, [tabindex]:not([tabindex="-1"])')
        if (!items.length) return
        const first = items[0]
        const last = items[items.length - 1]
        if (e.shiftKey && document.activeElement === first) (e.preventDefault(), last.focus())
        else if (!e.shiftKey && document.activeElement === last) (e.preventDefault(), first.focus())
      }
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      openDialogs.splice(openDialogs.indexOf(token), 1)
      document.body.style.overflow = overflow
      previous?.focus?.()
    }
  }, [])

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/60 p-3 sm:p-8" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className={`w-full ${wide ? 'max-w-4xl' : 'max-w-xl'} rounded-3xl bg-white p-5 shadow-xl outline-none sm:p-8`}
      >
        <div className="flex items-start justify-between gap-4">
          <h2 className="text-2xl font-semibold text-teal-950 sm:text-3xl">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            className="shrink-0 rounded-2xl bg-white px-5 py-3 text-lg font-semibold text-teal-900 ring-2 ring-teal-700/40 hover:bg-teal-50 focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
          >
            Close
          </button>
        </div>
        <div className="mt-5">{children}</div>
      </div>
    </div>
  )
}
