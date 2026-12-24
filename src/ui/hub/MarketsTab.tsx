import { useMemo, useState } from 'react'
import type { Good, WorldState } from '@/domain/schemas'
import { GOODS } from '@/domain/schemas'
import { GOOD_INFO, GOOD_INDEX, realPrice } from '@/simulation/sim/goods'
import { formatShortGameDate } from '@/simulation/gameDate'
import { fmtUsd } from './format'
import { CountryChip, CountryPicker } from './common'
import { LineChart } from './LineChart'

const KIND_GROUPS: { label: string; kinds: string[] }[] = [
  { label: 'Energy', kinds: ['energy'] },
  { label: 'Metals & minerals', kinds: ['metal', 'industrial'] },
  { label: 'Food & farming', kinds: ['agri'] },
  { label: 'Manufactured goods', kinds: ['manufactured'] },
]

/** Price per unit, as text, at a price index. */
const priceText = (g: Good, idx: number) => `${realPrice(g, idx)}${GOOD_INFO[g].unit === 'index' ? '' : ` ${GOOD_INFO[g].unit.replace('$', '')}`}`

/** Turn of each monthly price point (the last one is the latest month end). */
function historyTurns(state: WorldState, len: number): number[] {
  const last = state.sim?.lastMonthTurn ?? state.turn
  return Array.from({ length: len }, (_, i) => Math.max(0, last - (len - 1 - i) * 10))
}

function Sparkline({ values }: { values: number[] }) {
  if (values.length < 2) return <span className="hub-spark-empty">—</span>
  const w = 72
  const h = 20
  const min = Math.min(...values)
  const max = Math.max(...values)
  const pts = values.map((v, i) => `${((i / (values.length - 1)) * w).toFixed(1)},${(h - 2 - ((v - min) / Math.max(1e-6, max - min)) * (h - 4)).toFixed(1)}`)
  return (
    <svg className="hub-spark" width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden>
      <polyline points={pts.join(' ')} fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinejoin="round" />
    </svg>
  )
}

function change(values: number[], back: number): number | null {
  if (values.length < 2) return null
  const from = values[Math.max(0, values.length - 1 - back)]
  return from > 0 ? (values[values.length - 1] / from - 1) * 100 : null
}

const pctText = (v: number | null) => (v == null ? '—' : `${v > 0 ? '▲ +' : v < 0 ? '▼ ' : ''}${v.toFixed(1)}%`)

/** World commodity markets, the trade of every country, and the player's
 *  own trade position. Every figure is read from the simulation. */
export function MarketsTab({ state, entityId, setEntityId }: { state: WorldState; entityId: string | null; setEntityId: (id: string | null) => void }) {
  const [good, setGood] = useState<Good>('oil')
  const sim = state.sim
  const nationId = entityId ?? state.playerEntityId
  const rows = useMemo(
    () =>
      GOODS.map((g) => {
        const m = sim?.markets[g]
        const h = m?.history ?? [1]
        let short = 0
        for (const n of Object.values(sim?.nations ?? {})) short += n.trade.shortage[GOOD_INDEX[g]]
        return { g, m, h, m1: change(h, 1), y1: change(h, 12), short: m && m.demand > 0 ? (short / m.demand) * 100 : 0 }
      }),
    [sim],
  )
  if (!sim) return <div className="hub-empty">Markets start with the first month of play.</div>

  const m = sim.markets[good]
  const gi = GOOD_INDEX[good]
  const info = GOOD_INFO[good]
  const traders = Object.entries(sim.nations).filter(([id]) => state.entities[id])
  const exporters = traders
    .map(([id, n]) => ({ id, v: n.trade.exports[gi] }))
    .filter((x) => x.v > 0.01)
    .sort((a, b) => b.v - a.v)
    .slice(0, 8)
  const importers = traders
    .map(([id, n]) => ({ id, v: n.trade.imports[gi] }))
    .filter((x) => x.v > 0.01)
    .sort((a, b) => b.v - a.v)
    .slice(0, 8)
  const short = traders
    .map(([id, n]) => ({ id, v: n.trade.cons[gi] > 0 ? n.trade.shortage[gi] / n.trade.cons[gi] : 0 }))
    .filter((x) => x.v > 0.03)
    .sort((a, b) => b.v - a.v)
    .slice(0, 6)
  const turns = historyTurns(state, m.history.length)
  const disruptions = sim.disruptions.filter((d) => d.goods.includes(good))
  const n = sim.nations[nationId]
  const e = state.entities[nationId]

  return (
    <div className="hub-markets">
      <section className="hub-card">
        <div className="hub-card-title">World commodity prices</div>
        <div className="hub-table-wrap">
          <table className="hub-table hub-goods">
            <thead>
              <tr>
                <th>Good</th>
                <th className="num">Price</th>
                <th className="num">1 month</th>
                <th className="num">12 months</th>
                <th>5 years</th>
                <th className="num">Unmet demand</th>
              </tr>
            </thead>
            <tbody>
              {KIND_GROUPS.map((grp) => [
                <tr key={grp.label} className="hub-group-row">
                  <td colSpan={6}>{grp.label}</td>
                </tr>,
                ...rows
                  .filter((r) => grp.kinds.includes(GOOD_INFO[r.g].kind))
                  .map((r) => (
                    <tr key={r.g} className={r.g === good ? 'on' : ''} onClick={() => setGood(r.g)}>
                      <td>{GOOD_INFO[r.g].label}</td>
                      <td className="num">{priceText(r.g, r.m?.price ?? 1)}</td>
                      <td className="num">{pctText(r.m1)}</td>
                      <td className="num">{pctText(r.y1)}</td>
                      <td>
                        <Sparkline values={r.h} />
                      </td>
                      <td className="num">{r.short >= 0.5 ? `${r.short.toFixed(1)}%` : '—'}</td>
                    </tr>
                  )),
              ])}
            </tbody>
          </table>
        </div>
      </section>

      <section className="hub-card">
        <div className="hub-card-title">
          {info.label}: {priceText(good, m.price)}
          <span className="hub-muted"> · world supply {fmtUsd(m.supply * 1e9 * m.price)} a year at today's price</span>
        </div>
        <LineChart
          title={`${info.label} price`}
          series={[{ id: good, label: info.label, points: m.history.map((y, i) => ({ x: turns[i], y: info.basePrice * y })) }]}
          formatX={(x) => formatShortGameDate(x)}
          formatY={(y) => (info.unit === 'index' ? y.toFixed(0) : `$${y >= 1000 ? Math.round(y).toLocaleString() : y.toFixed(y < 20 ? 2 : 0)}`)}
          height={180}
          zeroBased={false}
        />
        {disruptions.length > 0 && (
          <div className="hub-alert">
            <strong>Supply disruptions</strong>
            {disruptions.map((d) => (
              <div key={d.id}>
                {d.cause} — {Math.round(d.severity * 100)}% of {d.sourceId ? `${state.entities[d.sourceId]?.name ?? d.sourceId}'s` : 'world'} output, until {formatShortGameDate(d.untilTurn)}
              </div>
            ))}
          </div>
        )}
        <div className="hub-cols">
          <div>
            <div className="hub-subtitle">Largest exporters</div>
            {exporters.map((x) => (
              <div key={x.id} className="hub-pair">
                <CountryChip state={state} id={x.id} />
                <span>{fmtUsd(x.v * 1e9 * m.price)}</span>
              </div>
            ))}
          </div>
          <div>
            <div className="hub-subtitle">Largest importers</div>
            {importers.map((x) => (
              <div key={x.id} className="hub-pair">
                <CountryChip state={state} id={x.id} />
                <span>{fmtUsd(x.v * 1e9 * m.price)}</span>
              </div>
            ))}
          </div>
          <div>
            <div className="hub-subtitle">Shortages</div>
            {short.length === 0 && <div className="hub-muted">None</div>}
            {short.map((x) => (
              <div key={x.id} className="hub-pair">
                <CountryChip state={state} id={x.id} />
                <span>{Math.round(x.v * 100)}% unmet</span>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="hub-card">
        <div className="hub-card-title hub-row">
          <span>Trade of</span>
          <CountryPicker state={state} value={nationId} onChange={(id) => setEntityId(id)} includeDead={false} />
        </div>
        {n && e ? <NationTrade state={state} id={nationId} /> : <div className="hub-empty">No trade data.</div>}
      </section>
    </div>
  )
}

function NationTrade({ state, id }: { state: WorldState; id: string }) {
  const sim = state.sim!
  const n = sim.nations[id]
  const t = n.trade
  const e = state.entities[id]
  const val = (arr: number[]) => GOODS.map((g) => ({ g, usd: arr[GOOD_INDEX[g]] * sim.markets[g].price * 1e9 })).filter((x) => x.usd > 5e8).sort((a, b) => b.usd - a.usd)
  const exp = val(t.exports).slice(0, 6)
  const imp = val(t.imports).slice(0, 6)
  const shortages = GOODS.map((g) => ({ g, v: t.cons[GOOD_INDEX[g]] > 0 ? t.shortage[GOOD_INDEX[g]] / t.cons[GOOD_INDEX[g]] : 0 })).filter((x) => x.v > 0.02)
  const reserves = GOODS.map((g) => ({ g, usd: t.reserves[GOOD_INDEX[g]] * sim.markets[g].price * 1e9, months: t.cons[GOOD_INDEX[g]] > 0 ? (t.reserves[GOOD_INDEX[g]] / t.cons[GOOD_INDEX[g]]) * 12 : 0 })).filter((x) => x.usd > 1e8)
  const bal = t.exportsUsd - t.importsUsd
  const bilateral = Object.entries(t.tariffsOn)
  return (
    <div className="hub-trade">
      <div className="hub-tiles">
        <div className="hub-tile">
          <div className="hub-tile-label">Exports</div>
          <div className="hub-tile-value">{fmtUsd(t.exportsUsd)}</div>
        </div>
        <div className="hub-tile">
          <div className="hub-tile-label">Imports</div>
          <div className="hub-tile-value">{fmtUsd(t.importsUsd)}</div>
        </div>
        <div className="hub-tile">
          <div className="hub-tile-label">Trade balance</div>
          <div className="hub-tile-value">{bal >= 0 ? '+' : '−'}{fmtUsd(Math.abs(bal))}</div>
        </div>
        <div className="hub-tile">
          <div className="hub-tile-label">Import tariff</div>
          <div className="hub-tile-value">{t.tariffPct}%</div>
          <div className="hub-tile-sub">{fmtUsd(t.tariffRevenueUsd)} a year in duties</div>
        </div>
        <div className="hub-tile">
          <div className="hub-tile-label">Foreign reserves</div>
          <div className="hub-tile-value">{fmtUsd(t.foreignReservesUsd)}</div>
        </div>
        <div className="hub-tile">
          <div className="hub-tile-label">Trade / GDP</div>
          <div className="hub-tile-value">{e.economy.gdpUsd > 0 ? Math.round(((t.exportsUsd + t.importsUsd) / e.economy.gdpUsd) * 100) : 0}%</div>
        </div>
      </div>
      <div className="hub-cols">
        <div>
          <div className="hub-subtitle">Main exports</div>
          {exp.map((x) => (
            <div key={x.g} className="hub-pair">
              <span>{GOOD_INFO[x.g].label}</span>
              <span>{fmtUsd(x.usd)}</span>
            </div>
          ))}
          <div className="hub-subtitle">Export markets</div>
          <div className="hub-chips">{t.exportPartners.map((p) => <CountryChip key={p} state={state} id={p} />)}</div>
        </div>
        <div>
          <div className="hub-subtitle">Main imports</div>
          {imp.map((x) => (
            <div key={x.g} className="hub-pair">
              <span>{GOOD_INFO[x.g].label}</span>
              <span>{fmtUsd(x.usd)}</span>
            </div>
          ))}
          <div className="hub-subtitle">Suppliers</div>
          <div className="hub-chips">{t.importPartners.map((p) => <CountryChip key={p} state={state} id={p} />)}</div>
        </div>
        <div>
          <div className="hub-subtitle">Trade measures</div>
          {t.embargoes.length === 0 && bilateral.length === 0 && <div className="hub-muted">No embargoes or targeted tariffs</div>}
          {t.embargoes.map((x) => (
            <div key={x} className="hub-pair">
              <CountryChip state={state} id={x} />
              <span>embargo</span>
            </div>
          ))}
          {bilateral.map(([x, p]) => (
            <div key={x} className="hub-pair">
              <CountryChip state={state} id={x} />
              <span>+{p}% tariff</span>
            </div>
          ))}
          <div className="hub-subtitle">Shortages</div>
          {shortages.length === 0 && <div className="hub-muted">None</div>}
          {shortages.map((x) => (
            <div key={x.g} className="hub-pair">
              <span>{GOOD_INFO[x.g].label}</span>
              <span>{Math.round(x.v * 100)}% unmet</span>
            </div>
          ))}
          <div className="hub-subtitle">Strategic reserves</div>
          {reserves.length === 0 && <div className="hub-muted">None</div>}
          {reserves.map((x) => (
            <div key={x.g} className="hub-pair">
              <span>{GOOD_INFO[x.g].label}</span>
              <span>
                {fmtUsd(x.usd)}
                {x.months > 0 ? ` · ${x.months.toFixed(1)} mo` : ''}
              </span>
            </div>
          ))}
        </div>
      </div>
      <div className="hub-muted hub-hint">Orders: “impose a 25% tariff on …”, “set tariffs to 5%”, “impose a trade embargo on …”, “release strategic oil reserves”, “stockpile $5 billion of grain”.</div>
    </div>
  )
}
