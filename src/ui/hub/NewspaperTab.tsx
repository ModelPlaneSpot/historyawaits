import { useState } from 'react'
import type { Article, Masthead, WorldState } from '@/domain/schemas'
import { useGameStore } from '@/state/gameStore'
import { formatGameDate } from '@/simulation/gameDate'
import { PAPERS } from '@/simulation/sim/newspaper'

interface TabProps {
  state: WorldState
  entityId: string | null
  setEntityId: (id: string | null) => void
}

const ORDER: Masthead[] = ['world', 'defense', 'markets', 'regional', 'science']
const SECTION: Record<Masthead, string> = { world: 'World', defense: 'Defence', markets: 'Markets', regional: 'Regional', science: 'Science' }

/** The turn's newspaper (sim/newspaper.ts): one edition per turn. */
export function NewspaperTab({ state }: TabProps) {
  const editions = [...(state.sim?.editions ?? [])].reverse()
  const [idx, setIdx] = useState(0)
  const [open, setOpen] = useState<string | null>(null)
  const select = useGameStore((s) => s.selectEntity)
  const focusOn = useGameStore((s) => s.focusOn)
  const close = useGameStore((s) => s.closeHub)
  const ed = editions[Math.min(idx, editions.length - 1)]
  if (!ed) return <div className="hub-empty">No edition yet. The first paper is printed when you end your first turn.</div>
  const lead = ed.articles[0]
  const show = (id: string) => {
    close()
    select(id)
    focusOn({ entityId: id, regionId: null })
  }
  const countries = (a: Article) => (
    <span className="np-countries">
      {a.entityIds.filter((id) => state.entities[id]).map((id) => (
        <button key={id} className="hub-chip" onClick={() => show(id)}>
          <span className={`fi fi-${state.entities[id].flagCode}`} /> {state.entities[id].name}
        </button>
      ))}
    </span>
  )
  const body = (a: Article) => (
    <div className="np-body">
      <p><strong>What happened.</strong> {a.lede}</p>
      <p><strong>Background.</strong> {a.background}</p>
      <p><strong>Why.</strong> {a.why}</p>
      <p><strong>Reactions.</strong> {a.reactions}</p>
      {a.economic && <p><strong>Economy.</strong> {a.economic}</p>}
      {a.political && <p><strong>Politics.</strong> {a.political}</p>}
      <p><strong>Outlook.</strong> {a.outlook}</p>
      {countries(a)}
    </div>
  )
  return (
    <div className="hub-sys np">
      <div className="hub-row">
        <button className="hub-btn" disabled={idx >= editions.length - 1} onClick={() => setIdx(idx + 1)}>‹ Older</button>
        <span className="np-date">Edition of {formatGameDate(ed.turn)} · covering {formatGameDate(ed.fromTurn)} – {formatGameDate(ed.turn)}</span>
        <button className="hub-btn" disabled={idx === 0} onClick={() => setIdx(idx - 1)}>Newer ›</button>
      </div>
      {lead && (
        <article className="np-lead">
          <div className="np-paper">{lead.paper}</div>
          <h2>{lead.headline}</h2>
          {body(lead)}
        </article>
      )}
      {ORDER.map((m) => {
        const list = ed.articles.slice(1).filter((a) => a.masthead === m)
        if (!list.length) return null
        return (
          <section key={m} className="hub-card np-section">
            <div className="hub-card-title">{SECTION[m]} · <span className="hub-muted">{m === 'regional' ? list[0].paper : PAPERS[m]}</span></div>
            {list.map((a) => (
              <div key={a.id} className="np-item">
                <button className="np-headline" onClick={() => setOpen(open === a.id ? null : a.id)}>
                  <span>{a.headline}</span>
                  <span className="hub-muted">{formatGameDate(a.turn)}</span>
                </button>
                {open === a.id ? body(a) : <div className="hub-muted">{a.lede}</div>}
              </div>
            ))}
          </section>
        )
      })}
    </div>
  )
}
