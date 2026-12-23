import { useEffect, useRef, useState, type ReactNode } from 'react'

export interface TopBarAction {
  label: ReactNode
  onClick: () => void
  className?: string
}

/** On narrow windows the secondary top-bar actions collapse into this menu
 *  (CSS decides which form is shown -- see .topbar-inline / .topbar-more),
 *  so every control stays reachable at any width. */
export function TopBarMore({ actions }: { actions: TopBarAction[] }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', close)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', close)
    }
  }, [open])

  return (
    <div className="topbar-more" ref={ref}>
      <button aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        More ▾
      </button>
      {open && (
        <div className="topbar-menu" role="menu">
          {actions.map((a, i) => (
            <button
              key={i}
              role="menuitem"
              className={a.className}
              onClick={() => {
                setOpen(false)
                a.onClick()
              }}
            >
              {a.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
