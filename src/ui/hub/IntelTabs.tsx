import { useState } from 'react'
import type { WorldEntity, WorldState } from '@/domain/schemas'
import { useGameStore } from '@/state/gameStore'
import { formatShortGameDate } from '@/simulation/gameDate'
import { CONFIDENCE_LABEL, OPS, capability, counterStrength, estimate, maxOps, opCost, opOdds, opProblem } from '@/simulation/sim/intel'
import { CRISIS_LABEL, crisisOptions, ladderStage } from '@/simulation/sim/crises'
import { CountryPicker } from './common'
import { fmtUsd } from './format'
import { IntelligenceDesk } from './OrderTabs'

interface TabProps {
  state: WorldState
  entityId: string | null
  setEntityId: (id: string | null) => void
}

function useOrder() {
  const submit = useGameStore((s) => s.submitCommand)
  const close = useGameStore((s) => s.closeHub)
  return (text: string) => {
    close()
    void submit(text)
  }
}

const ORDER_TEXT: Record<string, (t: string) => string> = {
  gather: (t) => `spy on ${t}`,
  cyber_attack: (t) => `launch a cyber attack on ${t}`,
  sabotage: (t) => `sabotage ${t}`,
  influence: (t) => `launch an influence campaign against ${t}`,
  steal_tech: (t) => `steal technology from ${t}`,
  counterintel: () => 'hunt for foreign spies',
}

const confClass = (c: string) => `hub-conf-${c}`

// -------------------------------------------------------------- intelligence

export function IntelligenceTab({ state, entityId, setEntityId }: TabProps) {
  const player = state.playerEntityId
  const order = useOrder()
  const n = state.sim?.nations[player]
  const me = state.entities[player]
  const [target, setTarget] = useState<string | null>(entityId && entityId !== player ? entityId : null)
  if (!n || !me) return <div className="hub-empty">No intelligence data.</div>
  const i = n.intel
  const cov = Object.entries(i.coverage).filter(([t]) => state.entities[t]).sort((a, b) => b[1] - a[1])
  const tgt = target ?? cov[0]?.[0] ?? null
  const te = tgt ? state.entities[tgt] : null
  const reports = [...i.reports].reverse()
  const name = (x: string) => state.entities[x]?.name ?? x
  return (
    <div className="hub-sys">
      <IntelligenceDesk state={state} />
      <section className="hub-card">
        <div className="hub-tiles">
          <div className="hub-tile"><div className="hub-tile-label">Agency</div><div className="hub-tile-value hub-tile-text">{i.agency ?? 'None'}</div></div>
          <div className="hub-tile"><div className="hub-tile-label">Budget</div><div className="hub-tile-value">{fmtUsd(i.budgetUsd)}</div><div className="hub-tile-sub">{((i.budgetUsd / me.economy.gdpUsd) * 100).toFixed(3)}% of GDP a year</div></div>
          <div className="hub-tile"><div className="hub-tile-label">Reach / counter-intelligence</div><div className="hub-tile-value">{capability(n).toFixed(1)} / {counterStrength(n).toFixed(1)}</div><div className="hub-tile-sub">scale 0–5</div></div>
          <div className="hub-tile"><div className="hub-tile-label">Operations</div><div className="hub-tile-value">{i.ops.length} / {i.agency ? maxOps(n) : 0}</div><div className="hub-tile-sub">running / allowed</div></div>
          <div className="hub-tile"><div className="hub-tile-label">Spy satellites</div><div className="hub-tile-value">{n.space.satellites.recon}</div></div>
        </div>
        {!i.agency && <button className="hub-btn primary" onClick={() => order('found an intelligence agency')}>Found an intelligence agency</button>}
        {i.agency && (
          <div className="hub-row hub-actions">
            <button className="hub-btn" onClick={() => order(`set the intelligence budget to ${(((i.budgetUsd * 1.5) / me.economy.gdpUsd) * 100).toFixed(3)}% of GDP`)}>Raise budget 50%</button>
            <button className="hub-btn" onClick={() => order(`set the intelligence budget to ${(((i.budgetUsd * 0.67) / me.economy.gdpUsd) * 100).toFixed(3)}% of GDP`)}>Cut budget a third</button>
            {!opProblem(state, player, 'counterintel', null) && <button className="hub-btn" onClick={() => order('hunt for foreign spies')}>Counter-intelligence sweep</button>}
          </div>
        )}
      </section>

      {i.agency && (
        <section className="hub-card">
          <div className="hub-card-title">What we know</div>
          <div className="hub-row">
            <CountryPicker state={state} value={tgt ?? ''} onChange={(x) => { setTarget(x); setEntityId(x) }} includeDead={false} />
            {te && <span className={`hub-badge ${confClass(estimate(state, player, te.id, 'x', 1).confidence)}`}>{CONFIDENCE_LABEL[estimate(state, player, te.id, 'x', 1).confidence]} · coverage {i.coverage[te.id] ?? 0}%</span>}
          </div>
          {te && <Assessment state={state} viewerId={player} target={te} />}
          {te && te.id !== player && (
            <table className="hub-table">
              <thead><tr><th>Operation</th><th className="num">Cost</th><th className="num">Months</th><th className="num">Success</th><th className="num">Caught</th><th /></tr></thead>
              <tbody>
                {Object.entries(OPS).filter(([k]) => k !== 'counterintel').map(([k, o]) => {
                  const problem = opProblem(state, player, k, te.id)
                  const odds = opOdds(state, player, k, te.id)
                  return (
                    <tr key={k} title={o.description}>
                      <td>{o.name}{problem ? <span className="hub-muted"> · {problem}</span> : null}</td>
                      <td className="num">{fmtUsd(opCost(n, k))}</td>
                      <td className="num">{o.months}</td>
                      <td className="num">{Math.round(odds.success * 100)}%</td>
                      <td className="num">{Math.round(odds.discovery * 100)}%</td>
                      <td>{!problem && <button className="hub-btn" onClick={() => order(ORDER_TEXT[k](te.name))}>Order</button>}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}
          <div className="hub-subtitle">Coverage</div>
          <div className="hub-members">
            {cov.map(([t, c]) => <button key={t} className={`hub-chip ${confClass(estimate(state, player, t, 'x', 1).confidence)}`} onClick={() => setTarget(t)}>{name(t)} {c}%</button>)}
          </div>
        </section>
      )}

      {i.agency && (
        <section className="hub-card">
          <div className="hub-card-title">Operations and reports</div>
          {i.ops.map((o) => (
            <div key={o.id} className="hub-objective">
              <div className="hub-pair"><span><strong>{OPS[o.kind]?.name}</strong>{o.targetId !== player ? ` · ${name(o.targetId)}` : ''}</span><span>reports {formatShortGameDate(o.completeTurn)}</span></div>
              <div className="hub-bar"><div style={{ width: `${Math.min(100, ((state.turn - o.startTurn) / Math.max(1, o.completeTurn - o.startTurn)) * 100)}%` }} /></div>
            </div>
          ))}
          {reports.length === 0 && <div className="hub-muted">No reports yet. The agency files one a month on a country it covers.</div>}
          {reports.map((r) => {
            const old = state.turn - r.turn >= 90 && r.topic !== 'espionage'
            return (
              <div key={r.id} className="hub-report">
                <span className={`hub-badge ${confClass(r.confidence)}`}>{CONFIDENCE_LABEL[r.confidence]}</span>
                <span className="hub-muted">{formatShortGameDate(r.turn)}</span>
                <span>{r.text}</span>
                {old && <span className={r.accurate ? 'hub-good' : 'hub-bad'}>{r.accurate ? 'Later confirmed' : 'Later proved wrong'}</span>}
              </div>
            )
          })}
          <div className="hub-muted hub-hint">Orders: “spy on Iran”, “launch a cyber attack on Russia”, “sabotage …”, “steal technology from …”, “hunt for foreign spies”, “raise the intelligence budget to 0.1% of GDP”. Reports are only as good as your coverage; some are wrong. After three months the tab shows whether a report held up.</div>
        </section>
      )}
    </div>
  )
}

/** Foreign figures as the viewer's analysts estimate them. */
export function Assessment({ state, viewerId, target }: { state: WorldState; viewerId: string; target: WorldEntity }) {
  const n = state.sim?.nations[target.id]
  if (!n) return null
  const est = (key: string, v: number) => estimate(state, viewerId, target.id, key, v)
  const mob = est('mob', target.military.mobilizationLevel)
  const tr = est('treasury', target.economy.treasuryUsd)
  const ap = est('approval', n.politics.approval)
  const tk = est('active', target.military.personnelActive)
  const exact = mob.coverage >= 80
  const range = (e: { low: number; high: number; value: number }, f: (v: number) => string) => (exact ? f(e.value) : `${f(e.low)}–${f(e.high)}`)
  const worst = [...target.relations].filter((r) => state.entities[r.otherEntityId]).sort((a, b) => a.opinion - b.opinion)[0]
  return (
    <div className="hub-assess">
      <div className="hub-pair"><span>Troops under arms</span><span>{range(tk, (v) => Math.round(v).toLocaleString())}</span></div>
      <div className="hub-pair"><span>Mobilization</span><span>{range(mob, (v) => `${Math.round(Math.min(100, v))}%`)}</span></div>
      <div className="hub-pair"><span>Treasury</span><span>{range(tr, (v) => fmtUsd(v))}</span></div>
      <div className="hub-pair"><span>Government support</span><span>{range(ap, (v) => `${Math.round(Math.min(100, v))}%`)}</span></div>
      <div className="hub-pair"><span>Sees as main adversary</span><span>{mob.coverage >= 45 && worst ? state.entities[worst.otherEntityId].name : 'unknown'}</span></div>
      <div className="hub-pair"><span>Running operations</span><span>{mob.coverage >= 60 ? `${n.intel.ops.length}` : 'unknown'}</span></div>
    </div>
  )
}

// -------------------------------------------------------------------- crises

export function CrisesTab({ state, setEntityId }: TabProps) {
  const order = useOrder()
  const player = state.playerEntityId
  const crises = Object.values(state.sim?.crises ?? {}).sort((a, b) => (a.status === 'active' ? 0 : 1) - (b.status === 'active' ? 0 : 1) || b.startTurn - a.startTurn)
  const active = crises.filter((c) => c.status === 'active')
  const past = crises.filter((c) => c.status !== 'active')
  const name = (x: string) => state.entities[x]?.name ?? x
  const stanceText = (s: string) => (s === 'mediates' ? 'mediating' : s.startsWith('backs:') ? `backs ${name(s.slice(5))}` : s.startsWith('condemns:') ? `condemns ${name(s.slice(9))}` : s)
  return (
    <div className="hub-sys">
      {active.length === 0 && <section className="hub-card"><div className="hub-muted">No active crisis. Crises grow out of claims, rivalries, debt, shortages, unrest, wars and exposed covert operations.</div></section>}
      {active.map((c) => {
        const opts = crisisOptions(state, c, player)
        const stances = Object.entries(c.stances).filter(([, s]) => s !== 'neutral')
        return (
          <section key={c.id} className="hub-card hub-crisis">
            <div className="hub-pair"><span className="hub-card-title">{c.title}</span><span className="hub-muted">{CRISIS_LABEL[c.kind]} · since {formatShortGameDate(c.startTurn)}</span></div>
            <div>{c.background}</div>
            <div className="hub-ladder" title={`Escalation ${Math.round(c.escalation)}/100`}>
              <div className="hub-ladder-fill" style={{ width: `${c.escalation}%` }} />
              {['Tension', 'Confrontation', 'Brink', 'Breaking point'].map((l) => <span key={l} className={ladderStage(c.escalation) === l ? 'on' : ''}>{l}</span>)}
            </div>
            <div className="hub-pair"><span>Parties</span><span>{c.partyIds.map((p) => <button key={p} className="hub-chip" onClick={() => setEntityId(p)}>{name(p)}</button>)}</span></div>
            {stances.length > 0 && <div className="hub-pair"><span>Stances</span><span className="hub-muted">{stances.map(([id, s]) => `${name(id)} ${stanceText(s)}`).join(' · ')}</span></div>}
            {c.causes.length > 0 && <div className="hub-pair"><span>Causes</span><span className="hub-muted">{c.causes.join('; ')}</span></div>}
            <details className="hub-conf">
              <summary><span>Log ({c.log.length})</span><span className="hub-muted">escalation {Math.round(c.escalation)}/100</span></summary>
              {c.log.map((l, k) => <div key={k} className="hub-pair"><span className="hub-muted">{formatShortGameDate(l.turn)}</span><span>{l.text}</span></div>)}
            </details>
            {opts.length > 0 && (
              <div className="hub-row hub-actions">
                {opts.map((o) => <button key={o.id} className="hub-btn" title={o.effect} onClick={() => order(`crisis response ${c.id} ${o.id}`)}>{o.label}</button>)}
              </div>
            )}
          </section>
        )
      })}
      {past.length > 0 && (
        <section className="hub-card">
          <div className="hub-card-title">Past crises</div>
          {past.map((c) => (
            <div key={c.id} className="hub-pair"><span><strong>{c.title}</strong> · {formatShortGameDate(c.startTurn)}–{c.endTurn != null ? formatShortGameDate(c.endTurn) : ''}</span><span className="hub-muted">{c.status === 'war' ? 'Became a war' : c.outcome}</span></div>
          ))}
        </section>
      )}
      <div className="hub-muted hub-hint">Each response can be used once per crisis. Orders also work in the chat: “mediate between Russia and Ukraine”, “de-escalate tensions with China”, “back Taiwan in the border dispute”, “seek an IMF bailout”.</div>
    </div>
  )
}
