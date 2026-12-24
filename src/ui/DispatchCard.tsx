import { useState, type ReactNode } from 'react'

export interface DispatchView {
  headline: string
  dateline: string
  paragraphs: string[]
}

/** An order's main response: a short news article (headline, dateline,
 *  paragraphs) written from the simulation's record of what happened. The
 *  exact figures behind it sit one click away. */
export function DispatchCard({ dispatch, status, figures, defaultFiguresOpen = false }: { dispatch: DispatchView; status: 'executed' | 'refused' | 'invalid'; figures?: ReactNode; defaultFiguresOpen?: boolean }) {
  const [open, setOpen] = useState(defaultFiguresOpen)
  return (
    <article className={`dispatch ${status}`}>
      <h4 className="dispatch-headline">{dispatch.headline}</h4>
      {dispatch.paragraphs.map((p, i) => (
        <p key={i} className="dispatch-paragraph">
          {i === 0 && <span className="dispatch-dateline">{dispatch.dateline} — </span>}
          {p}
        </p>
      ))}
      {figures && (
        <>
          <button className="link-button dispatch-toggle" onClick={() => setOpen(!open)} aria-expanded={open}>
            {open ? 'Hide the figures' : 'Show the figures'}
          </button>
          {open && <div className="dispatch-figures">{figures}</div>}
        </>
      )}
    </article>
  )
}
