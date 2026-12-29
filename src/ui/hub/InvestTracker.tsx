import type { WorldState } from '@/domain/schemas'
import { formatShortGameDate } from '@/simulation/gameDate'
import { dominantInvestors, fdiOf, holdingsOf, investorTable, ownersOf } from '@/simulation/sim/fdiWorld'
import { opinionOf } from '@/simulation/sim/negotiation'
import { Card, Empty, Meter, Table } from './cards'
import { CountryChip, CountryPicker } from './common'
import { fmtUsd } from './format'
import { pct, signed, tile, tone, type TabProps } from './kit'

const name = (s: WorldState, id: string) => s.entities[id]?.name ?? id
const countries = (k: number) => `${k} ${k === 1 ? 'country' : 'countries'}`
const change = (g: number) => (Math.abs(g) < 0.05 ? 'steady' : signed(g))
const Flag = ({ s, id }: { s: WorldState; id: string }) => <span className={`fi fi-${s.entities[id]?.flagCode ?? 'xx'}`} />

/** The world's foreign investment: who owns what where, the largest flows,
 *  and where economic influence is shifting. */
export function InvestTrackerTab({ state, entityId, setEntityId }: TabProps) {
  const w = fdiOf(state)
  const me = state.playerEntityId
  const id = entityId ?? me
  if (!w) return <div className="hub-empty">The investment record begins at the end of the first month.</div>
  const table = investorTable(state)
  const world = Object.values(state.sim!.nations).reduce((a, n) => a + (n.investment?.outFlow ?? 0), 0)
  const mostIn = Object.entries(state.sim!.nations).filter(([k]) => state.entities[k]).sort((a, b) => (b[1].investment?.inFlow ?? 0) - (a[1].investment?.inFlow ?? 0))[0]
  const [byLeads, nextLeads] = [...table].sort((a, b) => b.leads - a.leads)
  // A trend needs half a year of record.
  const months = table[0]?.months ?? 0
  const rising = months >= 6 ? table.filter((x) => x.growth != null && x.usd > 5e10).sort((a, b) => b.growth! - a.growth!)[0] : undefined
  const second = table.find((x) => x.id !== table[0]?.id && x.id !== byLeads?.id)
  const owners = ownersOf(state, id)
  const holdings = holdingsOf(state, id)
  const rivals = owners.filter((o) => opinionOf(state, id, o.id) < -20)
  const rivalShare = rivals.reduce((a, o) => a + o.share, 0)
  const e = state.entities[id]
  // At most three per investor, so the list shows more than one country's reach.
  const per = new Map<string, number>()
  const dominant = dominantInvestors(state, 60).filter((x) => { const k = per.get(x.investor) ?? 0; per.set(x.investor, k + 1); return k < 3 }).slice(0, 10)
  const n = state.sim!.nations[id]
  return (
    <div className="hub-sys fdi">
      <section className="hub-card">
        <div className="hub-tiles">
          {tile('Invested abroad, world', fmtUsd(world), 'new, a year')}
          {table[0] && tile('Largest investor', name(state, table[0].id), `${fmtUsd(table[0].usd)} owned abroad`)}
          {byLeads && tile('Largest investor in most countries', name(state, byLeads.id), `${countries(byLeads.leads)}${nextLeads?.leads ? `; next ${name(state, nextLeads.id)}, ${nextLeads.leads}` : ''}`)}
          {second && tile('Next largest', name(state, second.id), `${fmtUsd(second.usd)} owned abroad`)}
          {mostIn && tile('Most money arriving', name(state, mostIn[0]), `${fmtUsd(mostIn[1].investment?.inFlow ?? 0)} a year`)}
          {rising && tile('Holdings growing fastest', name(state, rising.id), `${change(rising.growth!)} in ${rising.months < 12 ? `${rising.months} months` : 'a year'}`)}
        </div>
        <p className="hub-muted wo-note">Plants, firms and property owned across borders, as recorded since the campaign began. Holdings wear down by about 3% a year unless new money comes in, so a country whose firms stop investing slowly loses its place.</p>
      </section>

      <div className="hub-cols hub-cols-wide">
        <Card id="investors" title="The world's investors" note="What each country's firms own abroad, how that changed, in how many countries it is the largest foreign owner, and in how many it owns anything large.">
          {!table.length ? <Empty text="Known after the first month." /> : (
            <Table head={['Country', 'Owns abroad', months >= 12 ? 'Past year' : `Past ${months} ${months === 1 ? 'month' : 'months'}`, 'Top investor in', 'Present in']} num={[1, 2, 3, 4]} me={me} rows={table.slice(0, 15).map((x) => ({ key: x.id, cells: [
              <button key="c" className="fdi-pick" onClick={() => setEntityId(x.id)}><Flag s={state} id={x.id} /> {name(state, x.id)}</button>,
              fmtUsd(x.usd),
              x.growth == null ? <span key="g" className="hub-muted">new</span> : <span key="g" className={Math.abs(x.growth) < 0.05 ? 'hub-muted' : tone(x.growth)}>{change(x.growth)}</span>,
              x.leads || '-',
              x.hosts,
            ] }))} />
          )}
        </Card>
        <Card id="flows" title="Largest flows this year" note="New investment a year between two countries, and what it means for the country receiving it.">
          {!w.flows.length ? <Empty text="Known after the first month." /> : (
            <Table head={['From', 'To', 'A year', 'Of its GDP']} num={[2, 3]} me={me} rows={w.flows.slice(0, 14).map(([a, b, usd]) => ({ key: `${a}|${b}`, mine: a === me || b === me, cells: [
              <span key="a"><Flag s={state} id={a} /> {name(state, a)}</span>,
              <span key="b"><Flag s={state} id={b} /> {name(state, b)}</span>,
              fmtUsd(usd),
              pct((usd / Math.max(1, state.entities[b]?.economy.gdpUsd ?? 1)) * 100, 2),
            ] }))} />
          )}
        </Card>
      </div>

      <div className="hub-cols hub-cols-wide">
        <Card id="dominant" title="Where one investor dominates" note="Countries where a single foreign country owns at least 30% of all foreign investment: its firms are among the largest employers and its views carry weight.">
          {dominant.map((x) => <Meter key={x.host} label={`${name(state, x.investor)} in ${name(state, x.host)}`} value={x.share * 100} word={`${Math.round(x.share * 100)}% · ${fmtUsd(x.usd)}`} />)}
          {!dominantInvestors(state, 1).length && <Empty text="No country depends that much on one investor." />}
        </Card>
        <Card id="shifts" title="Changes of the largest investor" note="When another country's firms come to own more in a country than the former largest investor.">
          {!w.shifts.length ? <Empty text="No change yet. The record shows each one as it happens." /> : (
            <ul className="fdi-shifts">
              {[...w.shifts].reverse().slice(0, 12).map((x, i) => (
                <li key={i}><span className="hub-muted">{formatShortGameDate(x.turn)}</span> <strong>{name(state, x.hostId)}</strong>: {name(state, x.toId)} overtakes {name(state, x.fromId)}</li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <section className="hub-card" data-card="country">
        <div className="hub-row">
          <div className="hub-card-title">Look up a country</div>
          <CountryPicker state={state} value={id} onChange={(v) => setEntityId(v ?? me)} includeDead={false} />
          {id !== me && <button className="hub-btn" onClick={() => setEntityId(me)}>Back to us</button>}
        </div>
        {e && n?.investment && (
          <div className="hub-tiles">
            {tile('Foreign-owned here', fmtUsd(n.investment.inStock), `${pct((n.investment.inStock / Math.max(1, e.economy.gdpUsd)) * 100, 0)} of GDP`)}
            {tile('Owned abroad', fmtUsd(holdings.reduce((a, x) => a + x.usd, 0)))}
            {tile('From countries at odds with it', owners.length ? pct(rivalShare * 100, 0) : '-', rivals.length ? rivals.slice(0, 3).map((r) => name(state, r.id)).join(', ') : 'none')}
          </div>
        )}
        <div className="hub-cols hub-cols-wide">
          <div>
            <div className="hub-subtitle">Who owns {e ? e.name : id}'s foreign investment</div>
            {!owners.length ? <Empty text="No large foreign holdings." /> : owners.slice(0, 8).map((o) => <Meter key={o.id} label={name(state, o.id)} value={o.share * 100} word={`${Math.round(o.share * 100)}% · ${fmtUsd(o.usd)}`} />)}
          </div>
          <div>
            <div className="hub-subtitle">Where {e ? e.name : id}'s firms own the most</div>
            {!holdings.length ? <Empty text="Its firms own little abroad." /> : holdings.slice(0, 8).map((o) => <Meter key={o.id} label={name(state, o.id)} value={o.share * 100} word={`${Math.round(o.share * 100)}% · ${fmtUsd(o.usd)}`} />)}
          </div>
        </div>
        {e && <div className="hub-row"><CountryChip state={state} id={id} label={`Show ${e.name} on the map`} /></div>}
      </section>
    </div>
  )
}
