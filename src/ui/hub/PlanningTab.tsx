import { useEffect, useMemo, useRef, useState } from 'react'
import type { StructuredPlan, WorldState } from '@/domain/schemas'
import { useGameStore } from '@/state/gameStore'
import { runProjection } from '@/state/projectionClient'
import { loadGame } from '@/persistence/db'
import { interpretCommand } from '@/command/commandOrchestrator'
import { describePlan } from '@/command/describePlan'
import { formatShortGameDate, turnToDate } from '@/simulation/gameDate'
import { PROJECTED, bandOf, effectOf, type ProjectedId, type RunResult } from '@/simulation/projection'
import { cabinetAdvice } from '@/simulation/sim/cabinet'
import { FOCUS, activePlan, planProgress } from '@/simulation/sim/plans'
import { LineChart } from './LineChart'
import { NO_DATA, pct, useOrder } from './kit'
import { fmtUsd } from './format'

const show = (id: ProjectedId, v: number) => (id === 'gdp' ? fmtUsd(v) : id === 'stability' ? v.toFixed(0) : pct(v))
const diff = (id: ProjectedId, v: number) => `${v > 0 ? '+' : ''}${id === 'gdp' ? fmtUsd(v) : `${v.toFixed(2)}${id === 'stability' ? '' : ' points'}`}`

/** The player's own desk: the cabinet meeting, the national plan and the
 *  look into possible futures. */
export function PlanningTab({ state }: { state: WorldState }) {
  const id = state.playerEntityId
  const e = state.entities[id]
  const n = state.sim?.nations[id]
  const order = useOrder()
  const advice = useMemo(() => cabinetAdvice(state, id), [state, id])
  const [focus, setFocus] = useState('growth')
  const [years, setYears] = useState(5)
  const [spend, setSpend] = useState(0.5)
  if (!e || !n) return NO_DATA
  const plan = activePlan(n)
  const old = (n.plans ?? []).filter((p) => p.status !== 'active').reverse()
  const f = FOCUS[focus]
  const now = f.read(e, n, state)
  const word: Record<string, string> = { growth: 'growth', jobs: 'jobs', schools: 'schools', health: 'health', climate: 'clean energy', roads: 'infrastructure', debt: 'debt reduction' }
  return (
    <div className="hub-sys hub-economy">
      <section className="hub-card">
        <div className="hub-card-title">Cabinet meeting</div>
        {advice.length === 0 && <div className="hub-muted">Your ministers have nothing urgent to report.</div>}
        {advice.slice(0, 8).map((a) => (
          <div key={a.title} className="hub-objective hub-advice">
            <div className="hub-pair"><span><strong>{a.title}</strong></span><span className={a.urgency >= 60 ? 'num down' : ''}>{a.urgency >= 60 ? 'urgent' : a.urgency >= 30 ? 'important' : 'when you have time'}</span></div>
            <div className="hub-muted">{a.minister ?? 'Acting minister'}, minister ({a.portfolio}): {a.facts}</div>
            <div className="hub-row">{a.options.map((o) => <button key={o.order} className="hub-btn" title={`Order: "${o.order}"`} onClick={() => order(o.order)}>{o.label} <span className="hub-muted">{o.effect}</span></button>)}</div>
          </div>
        ))}
      </section>
      <section className="hub-card">
        <div className="hub-card-title">National plan</div>
        {plan ? <PlanRow p={plan} state={state} now={FOCUS[plan.focus].read(e, n, state)} /> : (
          <>
            <div className="hub-row">
              <label>Goal <select value={focus} onChange={(ev) => setFocus(ev.target.value)}>{Object.entries(FOCUS).map(([k, x]) => <option key={k} value={k}>{x.label}</option>)}</select></label>
              <label>Years <input type="number" min={2} max={10} value={years} onChange={(ev) => setYears(Math.max(2, Math.min(10, Math.round(Number(ev.target.value)) || 5)))} /></label>
              <label>{focus === 'debt' ? 'Save' : 'Spend'} <input type="number" min={0.1} max={3} step={0.1} value={spend} onChange={(ev) => setSpend(Math.max(0.1, Math.min(3, Number(ev.target.value) || 0.5)))} /> % of GDP a year</label>
              <button className="hub-btn primary" onClick={() => order(`launch a ${years}-year national plan for ${word[focus]} with ${spend}% of gdp`)}>Start the plan</button>
            </div>
            <div className="hub-muted">{f.metric} is {f.fmt(now)}. The promise would be {f.fmt(f.aim(now, years, spend))} in {years} years. Voters judge the result.</div>
          </>
        )}
        {plan && <div className="hub-row"><button className="hub-btn" onClick={() => order('cancel the national plan')}>Cancel the plan</button></div>}
        {old.map((p) => <PlanRow key={p.startTurn} p={p} state={state} now={p.final ?? 0} />)}
      </section>
      <Simulator state={state} />
    </div>
  )
}

const PLAN_STATUS = { active: 'running', met: 'target met', partly: 'partly met', missed: 'missed', cancelled: 'cancelled' } as const
function PlanRow({ p, state, now }: { p: NonNullable<ReturnType<typeof activePlan>>; state: WorldState; now: number }) {
  const f = FOCUS[p.focus]
  const done = Math.max(0, Math.min(1, planProgress(p, now)))
  const time = Math.min(1, (state.turn - p.startTurn) / Math.max(1, p.endTurn - p.startTurn))
  return (
    <div className="hub-objective">
      <div className="hub-pair"><span><strong>{f.label}</strong> {formatShortGameDate(p.startTurn)} – {formatShortGameDate(p.endTurn)}</span><span>{PLAN_STATUS[p.status]}</span></div>
      <div className="hub-bar"><div style={{ width: `${done * 100}%` }} /></div>
      <div className="hub-muted">{f.metric}: {f.fmt(p.start)} at the start, {f.fmt(now)} {p.status === 'active' ? 'now' : 'at the end'}, target {f.fmt(p.target)}. {Math.round(done * 100)}% of the way{p.status === 'active' ? `, ${Math.round(time * 100)}% of the time gone` : ''}.</div>
    </div>
  )
}

/** Tries an order on copies of the world, from now or from a saved game. */
function Simulator({ state }: { state: WorldState }) {
  const saves = useGameStore((s) => s.saves)
  const refresh = useGameStore((s) => s.refreshSaves)
  const order = useOrder()
  const [text, setText] = useState('')
  const [years, setYears] = useState(2)
  const [from, setFrom] = useState('now')
  const [metric, setMetric] = useState<ProjectedId>('gdp')
  const [done, setDone] = useState<number | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [result, setResult] = useState<{ runs: RunResult[]; label: string | null; order: string | null } | null>(null)
  const stop = useRef<(() => void) | null>(null)
  useEffect(() => { void refresh() }, [refresh])
  useEffect(() => () => stop.current?.(), [])

  const run = async () => {
    setNote(null)
    setResult(null)
    setDone(0)
    let cancelled = false
    stop.current = () => { cancelled = true }
    try {
      const base = from === 'now' ? state : await loadGame(from)
      if (cancelled) return
      if (!base) throw new Error('This save could not be opened.')
      let plan: StructuredPlan | null = null
      if (text.trim()) {
        const parsed = await interpretCommand(text, { worldState: base, playerEntityId: base.playerEntityId, selectedRegionId: null, lastEntityId: null, lastRegionId: null })
        if (cancelled) return
        if (!parsed.ok || !parsed.plan) throw new Error(parsed.clarificationQuestion ?? parsed.error ?? 'I could not understand that order.')
        plan = parsed.plan
      }
      // Three runs with different luck: enough to tell effect from chance.
      const job = runProjection(base, plan, years, 3, setDone)
      stop.current = () => { cancelled = true; job.cancel() }
      const runs = await job.result
      if (cancelled) return
      const refused = runs.find((r) => r.refused)?.refused
      if (refused) throw new Error(refused)
      setResult({ runs, label: plan ? describePlan(plan, base) : null, order: plan ? text.trim() : null })
    } catch (err) {
      if (!cancelled) setNote(err instanceof Error ? err.message : String(err))
    } finally {
      if (!cancelled) setDone(null)
    }
  }
  const cancel = () => { stop.current?.(); setDone(null); setNote('Stopped.') }
  const m = PROJECTED.find((x) => x.id === metric)!
  const points = (line: 'base' | 'changed') => bandOf(result!.runs, line, metric).map((b) => ({ x: b.turn, y: b.mid }))
  return (
    <section className="hub-card">
      <div className="hub-card-title">What if? Look into the future</div>
      <div className="hub-muted">Copies of the whole world run ahead, three times with different luck. Your game does not change.</div>
      <div className="hub-row">
        <input className="hub-search hub-whatif" aria-label="Order to try" placeholder="Try an order, or leave empty: “raise VAT by 3 percent”" value={text} disabled={done !== null} onChange={(ev) => setText(ev.target.value)} onKeyDown={(ev) => ev.key === 'Enter' && done === null && void run()} />
        <label>Years <select value={years} disabled={done !== null} onChange={(ev) => setYears(Number(ev.target.value))}>{[1, 2, 3, 5].map((y) => <option key={y} value={y}>{y}</option>)}</select></label>
        <label>Start from <select value={from} disabled={done !== null} onChange={(ev) => setFrom(ev.target.value)}><option value="now">today</option>{saves.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.state.entities[s.state.playerEntityId]?.name}, {turnToDate(s.state.turn, s.state.calendarStartYear).getUTCFullYear()})</option>)}</select></label>
        {done === null ? <button className="hub-btn primary" onClick={() => void run()}>{text.trim() ? 'Compare' : 'Look ahead'}</button> : <button className="hub-btn" onClick={cancel}>Stop</button>}
      </div>
      {done !== null && <div role="status"><div className="hub-bar"><div style={{ width: `${Math.round(done * 100)}%` }} /></div><div className="hub-muted">Simulating… {Math.round(done * 100)}%</div></div>}
      {note && <div className="hub-alert" role="alert">{note}</div>}
      {result && (
        <>
          <div className="hub-row">
            <strong>{result.label ? `If you order: ${result.label}` : 'If you change nothing'}</strong>
            <label className="hub-muted">Chart <select value={metric} onChange={(ev) => setMetric(ev.target.value as ProjectedId)}>{PROJECTED.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select></label>
          </div>
          <LineChart title={m.label} series={[{ id: 'base', label: 'No change', points: points('base') }, ...(result.label ? [{ id: 'changed', label: 'With the order', points: points('changed') }] : [])]} formatX={formatShortGameDate} formatY={(y) => show(metric, y)} zeroBased={false} />
          <div className="hub-table-wrap">
            <table className="hub-table">
              <thead><tr><th>In {years} year{years > 1 ? 's' : ''}</th><th className="num">Today</th><th className="num">No change</th><th className="num">Range</th>{result.label && <><th className="num">With the order</th><th className="num">Difference</th></>}</tr></thead>
              <tbody>
                {PROJECTED.map((x) => {
                  const b = bandOf(result.runs, 'base', x.id)
                  const end = b[b.length - 1]
                  const eff = effectOf(result.runs, x.id)
                  const with_ = result.label ? bandOf(result.runs, 'changed', x.id).at(-1) : null
                  if (!end) return null
                  return (
                    <tr key={x.id}>
                      <td>{x.label}</td><td className="num">{show(x.id, b[0].mid)}</td><td className="num">{show(x.id, end.mid)}</td><td className="num hub-muted">{show(x.id, end.low)} to {show(x.id, end.high)}</td>
                      {result.label && <><td className="num">{with_ ? show(x.id, with_.mid) : '—'}</td><td className={eff?.sure ? `num ${eff.mid > 0 === x.up ? 'up' : 'down'}` : 'num hub-muted'}>{eff ? (eff.sure ? diff(x.id, eff.mid) : 'unclear') : '—'}</td></>}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <div className="hub-muted hub-hint">“Unclear” means the runs disagree: chance matters more than the order. Laws are tried as if parliament had passed them.</div>
          {result.order && from === 'now' && <div className="hub-row"><button className="hub-btn primary" onClick={() => order(result.order!)}>Give this order</button></div>}
        </>
      )}
    </section>
  )
}
