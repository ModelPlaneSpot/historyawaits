import { useEffect, useState } from 'react'
import type { Pledge } from '@/domain/schemas'
import { formatShortGameDate } from '@/simulation/gameDate'
import { portfolioTitle } from '@/simulation/sim/people'
import { possessiveOf } from './words'
import {
  activePacts, bankruptcyRisk, cabinetApproval, candidates, currencies, currencyOf, debtOf, forecast, GOALS, industry, industryParts, investors, leaderOf, livePacts, openInquiry, pledgeNow, pledgeProgress, pledgesOf, poll, ratings, regionalMonth, sentHome, succession, worries,
} from '@/simulation/sim/affairs'
import { living, nameOf } from '@/simulation/sim/order'
import { yearOf } from '@/simulation/sim/diary'
import { Btn, Card, Empty, Meter, Table } from './cards'
import { CountryPicker } from './common'
import { fmtCount, fmtUsd } from './format'
import { LineChart } from './LineChart'
import { monthly, NO_DATA, pair, pct, signed, tile, tone, useOrder, type TabProps } from './kit'

const MONTH = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const STATUS: Record<Pledge['status'], string> = { open: 'open', kept: 'kept', broken: 'broken' }

// ---------------------------------------------------------- government watch
export function CabinetTab({ state, entityId, setEntityId }: TabProps) {
  const order = useOrder()
  const a = state.sim?.affairs
  const me = state.playerEntityId
  const id = entityId ?? me
  const e = state.entities[id]
  if (!a || !e || !state.sim!.nations[id]) return NO_DATA
  const mine = id === me
  const l = ratings(state, id)
  const approval = cabinetApproval(state, id)
  const history = a.cabinet[id] ?? []
  const free = e.government.type === 'democracy' && e.parties.length > 1
  const polls = a.polls[id] ?? []
  const now = free ? poll(state, id, state.turn) : {}
  const party = (x: string) => e.parties.find((p) => p.id === x)?.name ?? 'Another party'
  const top = Object.entries(now).sort((p, q) => q[1] - p[1]).slice(0, 6)
  const promises = [...pledgesOf(state, id)].reverse()
  const kept = promises.filter((p) => p.status === 'kept').length
  const over = promises.filter((p) => p.status !== 'open').length
  const inquiry = openInquiry(state, id)
  const s = succession(state, id)
  const votes = [...a.regional].reverse().filter((x) => x.countryId === id)
  const others = e.parties.filter((p) => p.id !== e.government.rulingPartyId)
  const month = regionalMonth(id, yearOf(state.turn))
  return (
    <div className="hub-sys">
      <div className="hub-row"><CountryPicker state={state} value={id} onChange={setEntityId} includeDead={false} /></div>
      <div className="hub-tiles">{tile('Approval of the cabinet', approval == null ? 'none' : `${approval}%`, history.length > 6 ? `${approval! - history[history.length - 7] >= 0 ? '+' : ''}${approval! - history[history.length - 7]} in half a year` : undefined)}{tile('Best minister', l[0]?.person.name ?? 'none', l[0] ? l[0].title : undefined)}{tile('Promises kept', over ? `${kept} of ${over}` : 'none due yet', `${promises.length - over} open`)}{free && tile('Leads the polls', party(leaderOf(now) ?? ''), top[0] ? pct(top[0][1]) : undefined)}</div>
      <Card id="ministers" title={`Ministers of ${e.name}`} note="A rating rises when things in the ministry's field get better, and falls when they get worse. Very weak ministers of other governments are replaced. Each minister's record is on the Politics &amp; People page.">
        {!l.length ? <Empty text="No cabinet is known." /> : <Table head={['Minister', 'Rating', 'Measured by', 'When appointed', 'Now', ...(mine ? [''] : [])]} rows={l.map((x) => ({ key: x.portfolio, cells: [<><strong>{x.person.name}</strong><div className="hub-muted">{x.title}</div></>, <Meter key="m" label={x.word} value={x.score} />, x.field, x.then, x.now, ...(mine ? [<span key="b" className="hub-row"><Btn label="Replace" onClick={() => order(`dismiss the ${x.portfolio === 'defense' ? 'defence' : x.portfolio} minister`)} />{!inquiry && <Btn label="Investigate" onClick={() => order(`investigate the ${x.portfolio === 'defense' ? 'defence' : x.portfolio} minister`)} />}</span>] : [])] }))} />}
        {history.length > 2 && <LineChart title="Approval of the cabinet, %" series={[{ id: 'c', label: 'Cabinet', points: monthly(state.turn, history) }]} formatX={formatShortGameDate} formatY={(v) => `${Math.round(v)}%`} height={150} />}
      </Card>
      <Card id="promises" title={`Promises of ${mine ? 'our' : `${possessiveOf(e.name)}`} government`} note="Voters remember what was promised. A kept promise raises approval, a broken one lowers it.">
        {!promises.length && <Empty text="No promises on record." />}
        {promises.length > 0 && <Table head={['Promise', 'Start', 'Now', 'Goal', 'Progress', 'By', 'State']} num={[1, 2, 3]} rows={promises.slice(0, 14).map((p) => { const g = GOALS[p.goal]; return { key: p.id, cells: [g.label, g.text(p.start), g.text(pledgeNow(state, p)), g.text(p.target), <Meter key="m" label="" value={pledgeProgress(state, p)} word={`${pledgeProgress(state, p)}%`} />, formatShortGameDate(p.dueTurn), <span key="s" className={p.status === 'kept' ? 'num up' : p.status === 'broken' ? 'num down' : 'hub-muted'}>{STATUS[p.status]}</span>] } })} />}
        {mine && <div className="hub-row">{([['Lower unemployment', 'promise to lower unemployment'], ['Lower prices', 'promise to lower inflation'], ['More growth', 'promise more growth'], ['Better hospitals', 'promise better hospitals'], ['Better schools', 'promise better schools'], ['Less corruption', 'promise to fight corruption'], ['Less debt', 'promise to reduce the debt']] as const).map(([x, t]) => <Btn key={x} label={x} onClick={() => order(t)} />)}</div>}
      </Card>
      {free && <Card id="polls" title="Opinion polls" note={`If people voted today. What worries them most: ${worries(state, id).slice(0, 3).map((x) => `${x.label.toLowerCase()} (${x.pct}%)`).join(', ')}.`}>
        {top.map(([p, v]) => <Meter key={p} label={party(p)} value={v} word={pct(v)} />)}
        {polls.length > 2 && <LineChart title="Polls of the last year, %" series={top.map(([p]) => ({ id: p, label: party(p).replace(/^.*\(([^)]+)\)$/, '$1'), points: polls.filter((x) => x.shares[p] != null).map((x) => ({ x: x.turn, y: x.shares[p] })) }))} formatX={formatShortGameDate} formatY={(v) => `${Math.round(v)}%`} />}
      </Card>}
      <div className="hub-cols hub-cols-wide">
        {free && <Card id="regional" title="Regional elections" note={`A part of the regions votes every year, this year in ${MONTH[month - 1]}.`}>
          {!votes.length && <Empty text="None held yet." />}
          {votes.slice(0, 4).map((v) => <details key={v.id} className="vote-row"><summary>{formatShortGameDate(v.turn)}: {v.results.length} {v.results.length === 1 ? 'region' : 'regions'}, governing parties {v.gains > 0 ? `gained ${v.gains}` : v.gains < 0 ? `lost ${-v.gains}` : 'held their ground'}</summary>{v.results.map((x) => pair(state.regions[x.regionId]?.name ?? x.regionId, `${party(x.partyId)}${x.before && x.before !== x.partyId ? ' (new)' : ''}`))}</details>)}
        </Card>}
        {free && <Card id="pacts" title="Party alliances" note="Parties that run together win more seats and govern together.">
          {!a.pacts.some((x) => x.countryId === id) && <Empty text="No parties have joined forces." />}
          {[...a.pacts].reverse().filter((x) => x.countryId === id).slice(0, 5).map((x) => pair(x.kind === 'merger' ? `${x.b} merged into ${x.a}` : `${x.a} with ${x.b}`, x.kind === 'merger' ? formatShortGameDate(x.turn) : x.over ? 'ended' : 'runs together'))}
          {mine && !livePacts(state, me).length && <div className="hub-row">{others.slice(0, 4).map((p) => <Btn key={p.id} label={`Join forces with ${p.name}`} onClick={() => order(`form an electoral alliance with ${p.name}`)} />)}</div>}
        </Card>}
        <Card id="inquiries" title="Investigations of ministers">
          {!a.inquiries.some((x) => x.countryId === id) && <Empty text="None." />}
          {[...a.inquiries].reverse().filter((x) => x.countryId === id).slice(0, 6).map((x) => pair(`${x.name}, ${portfolioTitle(id, x.portfolio)}: ${x.what}`, x.status === 'open' ? `result by ${formatShortGameDate(x.dueTurn)}` : x.status === 'guilty' ? 'found guilty' : 'cleared'))}
        </Card>
        {s && <Card id="succession" title="Who comes next" note={s.how}>
          {s.leader && pair(s.leader.title, `${s.leader.name}, ${s.age}`)}
          {pair('Prepared successor', s.next?.name ?? 'nobody')}
          {mine && !s.how.startsWith('The heir') && <div className="hub-row">{candidates(state, me).filter((x) => x.id !== s.next?.id).slice(0, 3).map((x) => <Btn key={x.id} label={`Choose ${x.name}`} onClick={() => order(`name ${x.name} as successor`)} />)}</div>}
        </Card>}
      </div>
    </div>
  )
}

// ------------------------------------------------------------- economy watch
/** Public debt that keeps counting while you look at it. */
function DebtClock({ usd, perSecond }: { usd: number; perSecond: number }) {
  const [n, setN] = useState(0)
  useEffect(() => { const t = setInterval(() => setN((x) => x + 1), 250); return () => clearInterval(t) }, [])
  return <div className="debt-clock" aria-label="Public debt">${Math.round(usd + perSecond * n * 0.25).toLocaleString('en-US')}</div>
}
export function MoneyTab({ state, entityId, setEntityId }: TabProps) {
  const order = useOrder()
  const a = state.sim?.affairs
  const me = state.playerEntityId
  const id = entityId ?? me
  const e = state.entities[id]
  const n = state.sim?.nations[id]
  if (!a || !e || !n) return NO_DATA
  const d = debtOf(state, id)
  const inv = n.investment
  const flows = investors(state).sort((x, y) => y.inFlow - x.inFlow)
  const r = bankruptcyRisk(state, id)
  const risks = Object.values(state.entities).filter((x) => living(state, x.id) && state.sim!.nations[x.id] && x.economy.gdpUsd > 1e10).map((x) => ({ id: x.id, r: bankruptcyRisk(state, x.id) })).sort((x, y) => y.r.score - x.r.score).slice(0, 10)
  const i = industry(state, id)
  const f = a.forecasts[id] ?? forecast(state, id)
  const past = a.scored[id]
  const c = currencyOf(state, id)
  const big = currencies(state).slice(0, 14)
  const pacts = activePacts(state, id)
  const moves = [...a.moves].reverse()
  const sum = Math.max(1, (inv?.from ?? []).reduce((x, y) => x + y[1], 0))
  return (
    <div className="hub-sys">
      <div className="hub-row"><CountryPicker state={state} value={id} onChange={setEntityId} includeDead={false} /></div>
      <Card id="debt" title={`Debt clock: ${e.name}`}>
        <DebtClock key={`${id}|${state.turn}`} usd={d.usd} perSecond={d.perSecond} />
        <div className="hub-tiles">{tile('Per person', fmtUsd(d.perHead))}{tile('Share of GDP', pct(d.pct, 0))}{tile(d.perSecond >= 0 ? 'Grows every second by' : 'Shrinks every second by', fmtUsd(Math.abs(d.perSecond)))}{tile('Interest a year', fmtUsd(d.interestUsd))}</div>
      </Card>
      <div className="hub-cols hub-cols-wide">
        <Card id="fdi" title={`Who invests in ${e.name}`} note={inv ? `${fmtUsd(inv.inFlow)} a year comes in, ${fmtUsd(inv.outFlow)} goes abroad.` : undefined}>
          {!inv?.from.length ? <Empty text="The first figures come after a month." /> : <><div className="hub-subtitle">Coming from</div>{inv.from.slice(0, 6).map(([k, v]) => <Meter key={k} label={nameOf(state, k)} value={(v / sum) * 100} word={fmtUsd(v)} />)}<div className="hub-subtitle">Its companies invest in</div>{inv.to.slice(0, 5).map(([k, v]) => pair(nameOf(state, k), fmtUsd(v)))}</>}
        </Card>
        <Card id="risk" title={`Risk of bankruptcy: ${e.name}`} note={r.why.length ? `What counts: ${r.why.join('; ')}.` : 'Nothing points to trouble.'}>
          <Meter label="Risk" value={r.score} word={`${r.score} · ${r.word}`} />
          <div className="hub-subtitle">Most at risk in the world</div>
          {risks.map((x) => <Meter key={x.id} label={nameOf(state, x.id)} value={x.r.score} hint={x.r.why.join('; ')} />)}
        </Card>
        <Card id="forecast" title={`Forecast for the coming year: ${e.name}`} note={a.forecasts[id] ? `Published ${formatShortGameDate(f.turn)}, for ${formatShortGameDate(f.dueTurn)}.` : 'An estimate from the figures of today.'}>
          {pair('Growth', signed(f.growth))}{pair('Inflation', pct(f.inflation))}{pair('Unemployment', pct(f.jobless))}{pair('GDP', fmtUsd(f.gdpUsd))}
          {past && <><div className="hub-subtitle">How good was the last one?</div><Table head={['', 'Forecast', 'Reality']} num={[1, 2]} rows={[{ key: 'g', cells: ['Growth', pct(past.forecast.growth), pct(past.growth)] }, { key: 'i', cells: ['Inflation', pct(past.forecast.inflation), pct(past.inflation)] }, { key: 'u', cells: ['Unemployment', pct(past.forecast.jobless), pct(past.jobless)] }]} /></>}
        </Card>
        <Card id="industry" title={`Industrial production: ${e.name}`} note={`${fmtUsd(i.usd)} a year${i.yearPct == null ? '' : `, ${signed(i.yearPct)} in a year`}.`}>
          {(() => { const l = industryParts(state, id).slice(0, 7); const max = Math.max(1, l[0]?.usd ?? 1); return l.map((x) => <Meter key={x.label} label={x.label} value={(x.usd / max) * 100} word={fmtUsd(x.usd)} />) })()}
        </Card>
      </div>
      <Card id="currency" title={`Strength of currencies${c ? `: ${c.name}` : ''}`} note={c ? `${c.code === 'USD' ? 'All other currencies are measured against the dollar.' : `${signed(c.yearPct)} against the dollar in a year. Measured by prices, it is ${Math.abs(c.realPct) < 3 ? 'about right' : c.realPct > 0 ? 'expensive' : 'cheap'}.`}` : undefined}>
        {c && c.history.length > 2 && c.code !== 'USD' && <LineChart title="Value against the dollar (start of the campaign = 100)" zeroBased={false} series={[{ id: c.code, label: c.code, points: monthly(state.turn, c.history.map((x) => 100 / x)) }]} formatX={formatShortGameDate} formatY={(v) => v.toFixed(1)} height={150} />}
        <Table head={['Currency', 'Led by', 'Against the dollar, one year', 'Price level']} num={[2]} rows={big.filter((x) => x.code !== 'USD').map((x) => ({ key: x.code, mine: x.code === c?.code, cells: [`${x.name} (${x.code})`, nameOf(state, x.id), <span key="y" className={tone(x.yearPct)}>{signed(x.yearPct)}</span>, Math.abs(x.realPct) < 3 ? 'about right' : x.realPct > 0 ? `${x.realPct.toFixed(0)}% expensive` : `${Math.abs(x.realPct).toFixed(0)}% cheap`] }))} />
      </Card>
      <div className="hub-cols hub-cols-wide">
        <Card id="fdi-world" title="Largest foreign investment"><Table me={id} head={['Country', 'Comes in', 'Goes out', 'From']} num={[1, 2]} rows={flows.slice(0, 10).map((x) => ({ key: x.id, cells: [nameOf(state, x.id), fmtUsd(x.inFlow), fmtUsd(x.outFlow), x.from[0] ? nameOf(state, x.from[0][0]) : ''] }))} /></Card>
        <Card id="moves" title="Companies that moved" note="Calm, growth and low taxes attract headquarters; unrest and high taxes drive them away.">
          {!moves.length && <Empty text="No large company has moved yet." />}
          {moves.slice(0, 10).map((x) => pair(`${formatShortGameDate(x.turn)}: ${x.name}`, `${nameOf(state, x.fromId)} to ${nameOf(state, x.toId)}`, x.why))}
        </Card>
        <Card id="labour" title={`Labour agreements: ${e.name}`} note="Workers from abroad fill jobs here; those abroad send money home.">
          {!pacts.length && <Empty text="None at the moment." />}
          {pacts.map((x) => pair(`${fmtCount(x.workers)} from ${nameOf(state, x.fromId)} to ${nameOf(state, x.toId)}: ${x.sector}`, `${fmtUsd(sentHome(state, x))} a year home`, `until ${formatShortGameDate(x.untilTurn)}`))}
          {id !== me && <Btn label={`Labour agreement with ${e.name}`} onClick={() => order(`sign a labour agreement with ${e.name}`)} />}
        </Card>
      </div>
    </div>
  )
}
