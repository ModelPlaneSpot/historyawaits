import { useMemo, useState } from 'react'
import type { Formation, LandBranch, StructuredAction, WorldState } from '@/domain/schemas'
import { formatGameDate, formatShortGameDate } from '@/simulation/gameDate'
import { ADVANTAGE_LABEL, advantageOf, defenceBudgetUsd, forcesOf, militaryStrength } from '@/simulation/modules/military'
import { PROJECTS } from '@/simulation/modules/projects'
import { plantsOf } from '@/simulation/sim/defenceIndustry'
import { enemiesOf } from '@/simulation/sim/geopolitics'
import { CONFIDENCE_LABEL, estimate } from '@/simulation/sim/intel'
import { fleetPower, fleetsOf } from '@/simulation/sim/navy/fleets'
import { SEA } from '@/simulation/sim/navy/seas'
import { blocsOf, regionOf } from '@/simulation/sim/order/blocs'
import { DOCTRINE } from '@/simulation/sim/order/forces'
import { powerOf } from '@/simulation/sim/order/base'
import { areAllied } from '@/simulation/sim/relations'
import { neighboursOf, pointOf } from '@/simulation/sim/ops/geo'
import {
  ARMS, armsWord, bestPartners, branchName, branchTable, canBuild, capacityOf, formationsOf, holdingOf, isStaff, KIND_NAME, kitText, LAND, LAND_KEYS, licenceFee, materialsFor, mayEnter, monthsFor, openProgrammes, POSTURE,
  postureCost, postureOf, POSTURES, programmeProblem, programmesOf, pushCost, raiseCost, RAISE_MEN, readyOf, routeTo, stocksOf, unitPrice, WAY_NAME, warOutlook, worryOf, type Outlook, type Way,
} from '@/simulation/sim/mil'
import { useGameStore } from '@/state/gameStore'
import { useOpsStore } from '@/state/opsStore'
import { CountryChip, CountryPicker } from './common'
import { Btn, Card, Chips, Empty, Meter, Table } from './cards'
import { fmtCount, fmtUsd } from './format'
import { NO_DATA, pair, tile, type TabProps } from './kit'

const nm = (s: WorldState, id: string | null | undefined) => (id ? (s.entities[id]?.name ?? id) : '')
const n0 = (v: number) => Math.round(v).toLocaleString('en-US')
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1)

/** Gives an order without going through the text parser. */
function useCivic() {
  const run = useGameStore((s) => s.executePlan)
  const close = useGameStore((s) => s.closeHub)
  const me = useGameStore((s) => s.worldState?.playerEntityId ?? '')
  return (note: string, label: string, o: { target?: string | null; quantity?: number | null } = {}) => {
    const step: StructuredAction = { actor: me, action: 'civic_order', target: o.target ?? null, organization: null, treatyType: null, quantity: o.quantity ?? null, unit: null, percent: null, note }
    close()
    void run({ steps: [step] }, 'fallback', label)
  }
}
type Order = ReturnType<typeof useCivic>

// ------------------------------------------------------------------ command
const VIEWS = { branches: 'Branches', organization: 'Divisions & commanders', industry: 'Arms programmes', supply: 'Supply & readiness' } as const
type View = keyof typeof VIEWS
export function MilitaryCommandTab({ state }: { state: WorldState }) {
  const [view, setView] = useState<View>('branches')
  const order = useCivic()
  const me = state.playerEntityId
  const e = state.entities[me]
  if (!e || !state.sim?.mil) return NO_DATA
  const p = postureOf(state, me)
  return (
    <div className="hub-sys mil">
      <div className="hub-tiles">
        {tile('Soldiers', fmtCount(e.military.personnelActive), `${fmtCount(e.military.personnelReserve)} in reserve`)}
        {tile('Defence budget', fmtUsd(defenceBudgetUsd(e)), `${e.economy.militarySpendingPctOfGdp.toFixed(1)}% of GDP`)}
        {tile('Readiness level', POSTURE[p].name, `forces ${Math.round(e.military.ready?.overall ?? 70)} of 100 ready`)}
        {tile('Doctrine', DOCTRINE[e.military.doctrine ?? 'balanced'].name)}
      </div>
      <div className="hub-row mil-views" role="tablist">{(Object.keys(VIEWS) as View[]).map((v) => <button key={v} role="tab" aria-selected={v === view} aria-pressed={v === view} className="hub-btn" onClick={() => setView(v)}>{VIEWS[v]}</button>)}</div>
      {view === 'branches' && <Branches state={state} order={order} />}
      {view === 'organization' && <Organization state={state} order={order} />}
      {view === 'industry' && <Industry state={state} order={order} />}
      {view === 'supply' && <Supply state={state} order={order} />}
    </div>
  )
}

const ARM = { land: 'Land forces', air: 'Air forces', sea: 'Naval forces' } as const
function Branches({ state, order }: { state: WorldState; order: Order }) {
  const e = state.entities[state.playerEntityId]
  const rows = branchTable(e)
  const [to, setTo] = useState<LandBranch>('mechanized')
  const [men, setMen] = useState(2000)
  return (
    <>
      {(['land', 'air', 'sea'] as const).map((arm) => (
        <Card key={arm} title={ARM[arm]} id={`mil-${arm}`}>
          <Table head={['Branch', arm === 'land' ? 'Soldiers' : arm === 'air' ? 'Aircraft' : 'Ships', ...(arm === 'land' ? ['Equipment'] : []), 'Ready', 'Maintenance', 'Training', 'Cost a year']} num={arm === 'land' ? [1, 3, 4, 5, 6] : [1, 2, 3, 4, 5]}
            rows={rows.filter((r) => r.arm === arm).map((r) => ({ key: r.id, cells: [r.name, n0(r.people ?? r.units ?? 0), ...(arm === 'land' ? [r.equipment] : []), ...((r.people ?? r.units) ? [Math.round(r.ready), Math.round(r.maintenance), Math.round(r.training), fmtUsd(r.budgetUsd)] : ['–', '–', '–', '–'])] }))} />
        </Card>
      ))}
      <Card title="Change the make-up of the army" id="mil-retrain" note="Infantry soldiers learn another trade. The number of soldiers stays the same.">
        <div className="hub-row hub-actions">
          <label>Soldiers <input type="number" min={100} step={500} value={men} onChange={(x) => setMen(Number(x.target.value))} /></label>
          <label>for <select value={to} onChange={(x) => setTo(x.target.value as LandBranch)}>{LAND_KEYS.filter((k) => k !== 'infantry').map((k) => <option key={k} value={k}>{LAND[k].name.toLowerCase()}</option>)}</select></label>
          <button className="hub-btn" disabled={!(men >= 100)} onClick={() => order(`retrain|${to}`, `Retrain ${n0(men)} soldiers`, { quantity: men })}>Retrain them for {fmtUsd(Math.max(0, men) * LAND[to].usd * 0.6)}</button>
        </div>
      </Card>
    </>
  )
}

const TASK: Record<Formation['task'], string> = { garrison: 'in its garrison', border: 'watching the border', front: 'at the front', exercise: 'on exercises', abroad: 'stationed abroad' }
function Organization({ state, order }: { state: WorldState; order: Order }) {
  const me = state.playerEntityId
  const e = state.entities[me]
  const l = formationsOf(state, me)
  const [open, setOpen] = useState<string | null>(null)
  const [branch, setBranch] = useState<LandBranch>('infantry')
  const focusOn = useGameStore((s) => s.focusOn)
  const close = useGameStore((s) => s.closeHub)
  const select = useOpsStore((s) => s.select)
  const war = enemiesOf(state, me).length > 0
  // Our own regions first, then those of allies and bases abroad.
  const places = useMemo(() => Object.values(state.regions).filter((r) => mayEnter(state, me, r.id)).map((r) => ({ id: r.id, name: r.controllerId === me ? r.name : `${nm(state, r.controllerId)}: ${r.name}`, own: r.controllerId === me })).sort((a, b) => Number(b.own) - Number(a.own) || a.name.localeCompare(b.name)), [state, me])
  const show = (f: Formation) => { const at = pointOf(state, f.regionId); close(); select(`form|${f.id}`); if (at) focusOn({ entityId: null, regionId: f.regionId, points: [at] }) }
  const heads = l.filter(isStaff)
  const armies = heads.filter((h) => h.kind === 'army')
  const corps = (parent: string | null) => heads.filter((h) => h.kind === 'corps' && h.parentId === parent)
  const row = (f: Formation) => {
    const h = holdingOf(state, f)
    return {
      key: f.id,
      cells: [
        <button key="n" className="mil-name" aria-expanded={open === f.id} onClick={() => setOpen(open === f.id ? null : f.id)}>{f.name}<small>{f.commander}</small></button>,
        f.kind === 'air_wing' ? `${n0(h.aircraft)} aircraft` : n0(h.men),
        f.kind === 'air_wing' ? branchName(f) : kitText(h),
        readyOf(state, f), Math.round(f.supply), Math.round(f.experience),
        `${state.regions[f.regionId]?.name ?? ''}, ${f.move ? `arriving ${formatShortGameDate(f.move.arrive)}` : TASK[f.task]}`,
      ],
    }
  }
  const table = (list: Formation[], air = false) => <Table head={[air ? 'Wing' : 'Formation', air ? 'Aircraft' : 'Soldiers', air ? 'Kind' : 'Equipment', 'Ready', 'Supply', 'Experience', 'Where']} num={[1, 3, 4, 5]} rows={list.map(row)} />
  const sel = l.find((f) => f.id === open)
  const block = (h: Formation) => (
    <section key={h.id} className="mil-corps">
      <h4>{h.name}<span className="hub-muted"> {h.commander}, {n0(holdingOf(state, h).men)} soldiers, readiness {readyOf(state, h)}</span><button className="hub-btn" onClick={() => setOpen(open === h.id ? null : h.id)}>Orders for the whole corps</button></h4>
      {table(l.filter((f) => f.parentId === h.id))}
    </section>
  )
  const loose = l.filter((f) => !isStaff(f) && f.kind !== 'air_wing' && !heads.some((h) => h.id === f.parentId))
  const wings = l.filter((f) => f.kind === 'air_wing')
  const fleets = fleetsOf(state, me)
  return (
    <>
      <Card title="Orders for all divisions" id="mil-orders" note="Troops at the front make its regions harder to take and support our attacks. Near a border they deter, but the neighbour takes note.">
        <div className="hub-row hub-actions">
          {war && <button className="hub-btn primary" onClick={() => order('formations|front', 'Send our divisions to the front')}>Send them to the front</button>}
          <button className="hub-btn" onClick={() => order('formations|home', 'Bring our divisions back to their garrisons')}>Bring all home</button>
          {neighboursOf(state, me).filter((x) => !areAllied(state, me, x)).slice(0, 6).map((x) => <button key={x} className="hub-btn" onClick={() => order('formations|border', `Move divisions to the border with ${nm(state, x)}`, { target: x })}>To the border with {nm(state, x)}</button>)}
          <button className="hub-btn" onClick={() => order('army_exercise', 'Hold large army exercises')}>Hold exercises</button>
        </div>
      </Card>
      {sel && (
        <Card title={`Orders for the ${sel.name}`} id="mil-one">
          <MoveRow key={sel.id} places={places} f={sel} order={order} />
          <div className="hub-row hub-actions">
            <button className="hub-btn" onClick={() => show(sel)}>Show on the map</button>
            {!isStaff(sel) && <button className="hub-btn" onClick={() => order(`disband_formation|${sel.id}`, `Disband the ${sel.name}`)}>Disband it</button>}
            <button className="hub-btn" onClick={() => setOpen(null)}>Close</button>
          </div>
        </Card>
      )}
      <Card title="Army" id="mil-army" note="Click a formation to give it orders.">
        {!l.length && <Empty text="Our forces are too small for divisions. Raise a brigade to start with." />}
        {armies.map((a) => <div key={a.id} className="mil-army"><h3>{a.name}<span className="hub-muted"> {a.commander}, {n0(holdingOf(state, a).men)} soldiers</span></h3>{corps(a.id).map(block)}</div>)}
        {corps(null).map(block)}
        {loose.length > 0 && <section className="mil-corps">{heads.length > 0 && <h4>Directly under the general staff</h4>}{table(loose)}</section>}
        <div className="hub-row hub-actions">
          <label>New brigade <select value={branch} onChange={(x) => setBranch(x.target.value as LandBranch)}>{LAND_KEYS.map((k) => <option key={k} value={k}>{LAND[k].one.toLowerCase()}</option>)}</select></label>
          <button className="hub-btn" disabled={e.military.personnelReserve < RAISE_MEN} title={`${n0(RAISE_MEN)} people from the reserve`} onClick={() => order(`raise_brigade|${branch}`, `Raise a new ${LAND[branch].one.toLowerCase()} brigade`)}>Raise it for {fmtUsd(raiseCost(branch))}</button>
        </div>
      </Card>
      {wings.length > 0 && <Card title="Air wings" id="mil-wings">{table(wings, true)}</Card>}
      <Card title="Naval task forces" id="mil-fleets" note="Orders for them are on the Navies & Fleets page.">
        {!fleets.length && <Empty text="We have no fleet." />}
        {fleets.length > 0 && <Table head={['Task force', 'Ships', 'Power', 'Where', 'Mission']} num={[1, 2]} rows={fleets.map((f) => ({ key: f.id, cells: [f.name, f.ships, fleetPower(state, f), f.route.length ? `sailing for ${SEA[f.route[f.route.length - 1].seaId]?.name}` : SEA[f.seaId]?.name, f.mission === 'home' ? 'in home waters' : f.mission] }))} />}
      </Card>
    </>
  )
}
function MoveRow({ places, f, order }: { places: { id: string; name: string; own: boolean }[]; f: Formation; order: Order }) {
  const [to, setTo] = useState('')
  const [find, setFind] = useState('')
  const q = find.trim().toLowerCase()
  const hits = places.filter((p) => p.id !== f.regionId && (!q || p.name.toLowerCase().includes(q))).slice(0, 300)
  const target = hits.some((p) => p.id === to) ? to : ''
  return (
    <div className="hub-row hub-actions">
      <label>Find a region <input type="search" value={find} placeholder="name" onChange={(x) => setFind(x.target.value)} /></label>
      <label>Send it to <select value={target} onChange={(x) => setTo(x.target.value)}><option value="">choose</option>{hits.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      <button className="hub-btn primary" disabled={!target} onClick={() => order(`formation_move|${f.id};${target}`, `Send the ${f.name} to ${places.find((p) => p.id === target)?.name}`)}>March</button>
      {f.regionId !== f.homeRegionId && <button className="hub-btn" onClick={() => order(`formation_move|${f.id};${f.homeRegionId}`, `Send the ${f.name} back to its garrison`)}>Back to its garrison</button>}
    </div>
  )
}

const PLANT_ORDER = ['armour_factory', 'vehicle_factory', 'aircraft_factory', 'shipyard', 'missile_factory', 'ammunition_plant'] as const
function Industry({ state, order }: { state: WorldState; order: Order }) {
  const me = state.playerEntityId
  const e = state.entities[me]
  const [item, setItem] = useState('multirole')
  const [way, setWay] = useState<Way>('domestic')
  const [qty, setQty] = useState(ARMS.multirole.lot)
  const [chosen, setChosen] = useState<string | null>(null)
  const partners = useMemo(() => (way === 'domestic' ? [] : bestPartners(state, me, item, way)), [state, me, item, way])
  const partner = way === 'domestic' ? null : chosen && partners.includes(chosen) ? chosen : (partners[0] ?? null)
  const none = way !== 'domestic' && !partner
  const problem = none ? `No country would agree to this at the moment.` : programmeProblem(state, me, item, way, partner, qty)
  const unit = none ? 0 : unitPrice(state, me, item, way, partner)
  const live = openProgrammes(state, me)
  const done = programmesOf(state, me).filter((p) => p.status !== 'active').reverse().slice(0, 8)
  const pacts = (state.sim?.mil?.pacts ?? []).filter((p) => p.buyerId === me || p.sellerId === me)
  const mat = materialsFor(state, way === 'import' && partner ? partner : me, item)
  return (
    <>
      <Card title="Programmes under way" id="mil-programmes">
        {!live.length && <Empty text="None at the moment. Start one below." />}
        {live.length > 0 && <Table head={['Programme', 'How', 'Delivered', 'Paid', 'State', '']} num={[2, 3]} rows={live.map((p) => ({ key: p.id, cells: [`${p.quantity} ${armsWord(p.item, p.quantity)}`, `${WAY_NAME[p.way]}${p.partnerId ? `, ${nm(state, p.partnerId)}` : ''}`, `${p.done} of ${p.quantity}`, `${fmtUsd(p.paidUsd)} of ${fmtUsd(p.quantity * p.unitUsd)}`, p.stalled ? `Stopped: ${p.stalled}` : state.turn < p.firstTurn ? `First ones from ${formatGameDate(p.firstTurn)}` : 'Deliveries running', <button key="x" className="hub-btn" onClick={() => order(`arms_cancel|${p.id}`, `End the programme for ${ARMS[p.item].many}`)}>End it</button>] }))} />}
      </Card>
      <Card title="Start a programme" id="mil-new" note="Weapons can be built at home, bought abroad, built together with a partner, or built at home under its licence. Joint and licensed work teaches our industry the most.">
        <div className="hub-row hub-actions mil-form">
          <label>What <select value={item} onChange={(x) => { setItem(x.target.value); setQty(ARMS[x.target.value].lot) }}>{Object.entries(ARMS).map(([k, a]) => <option key={k} value={k}>{cap(a.many)}</option>)}</select></label>
          <label>How many <input type="number" min={1} value={qty} onChange={(x) => setQty(Math.round(Number(x.target.value)))} /></label>
          <label>How <select value={way} onChange={(x) => setWay(x.target.value as Way)}>{(Object.keys(WAY_NAME) as Way[]).map((w) => <option key={w} value={w}>{WAY_NAME[w]}{w === 'domestic' && !canBuild(state, me, item) ? ' (not possible yet)' : ''}</option>)}</select></label>
          {way !== 'domestic' && partners.length > 0 && <label>With <select value={partner ?? ''} onChange={(x) => setChosen(x.target.value)}>{partners.map((x) => <option key={x} value={x}>{nm(state, x)}</option>)}</select></label>}
          <button className="hub-btn primary" disabled={!!problem} onClick={() => order(`arms_programme|${item};${way}`, `Arms programme: ${qty} ${armsWord(item, qty)}`, { target: partner, quantity: qty })}>Start</button>
        </div>
        {problem ? <p className="mil-problem">{problem}</p> : (
          <div className="mil-facts">
            {pair('Price of one', unit < 1e8 ? `$${(unit / 1e6).toFixed(1)}M` : fmtUsd(unit))}
            {pair('The whole order', fmtUsd(unit * qty))}
            {way === 'licence' && pair('Licence, paid at once', fmtUsd(licenceFee(unit * qty)))}
            {pair('First delivery', `after about ${ARMS[item].months} months`)}
            {pair('All delivered', `after about ${monthsFor(state, me, item, way, partner, qty)} months, if nothing else uses the works`)}
            {pair('Materials', mat.missing ? `${mat.missing.replace('_', ' ')} is short: work runs at ${Math.round(mat.factor * 100)}%` : `${ARMS[item].needs.map((g) => g.replace('_', ' ')).join(', ')}: enough`)}
            {pair('In the treasury', fmtUsd(e.economy.treasuryUsd))}
          </div>
        )}
      </Card>
      <Card title="Arms industry" id="mil-works" note="What our works can build in a month. Factories add to it; they take money, materials, workers and time to build.">
        <Table head={['Works', 'State plants', 'Capacity a month', 'Skilled workers', '']} num={[1, 2]} rows={PLANT_ORDER.map((w) => {
          const c = capacityOf(state, me, w)
          const d = PROJECTS[w]
          return { key: w, cells: [cap(d.plural), plantsOf(e, w), fmtUsd(c.usd), c.workerFactor < 1 ? `short: ${n0(c.workers)} of ${n0(c.workersNeeded)}` : 'enough', <BuildBtn key="b" type={w} />] }
        })} />
        <div className="hub-row hub-actions">{pair('Military electronics plants', `${plantsOf(e, 'electronics_plant')}, other works ${Math.round(Math.min(0.4, plantsOf(e, 'electronics_plant') * 0.1) * 100)}% faster`)}<BuildBtn type="electronics_plant" /></div>
      </Card>
      <Card title="Arms export agreements" id="mil-pacts" note="A standing agreement lowers the price from 25% above cost to 10%, and the seller delivers even when relations cool.">
        {!pacts.length && <Empty text="None." />}
        {pacts.map((p) => pair(`${nm(state, p.sellerId)} supplies ${nm(state, p.buyerId)}`, `since ${formatShortGameDate(p.turn)}`))}
        <div className="hub-row hub-actions">{bestPartners(state, me, 'apc', 'import').filter((x) => !pacts.some((p) => p.sellerId === x)).slice(0, 5).map((x) => <button key={x} className="hub-btn" onClick={() => order('arms_pact|buy', `Arms export agreement with ${nm(state, x)}`, { target: x })}>Buy from {nm(state, x)}</button>)}</div>
      </Card>
      {done.length > 0 && <Card title="Earlier programmes" id="mil-done">{done.map((p) => pair(`${p.quantity} ${armsWord(p.item, p.quantity)}, ${WAY_NAME[p.way].toLowerCase()}`, `${p.status === 'completed' ? 'completed' : `ended after ${p.done}`} ${formatShortGameDate(p.endTurn ?? state.turn)}, ${fmtUsd(p.paidUsd)}`))}</Card>}
    </>
  )
}
function BuildBtn({ type }: { type: (typeof PLANT_ORDER)[number] | 'electronics_plant' }) {
  const submit = useGameStore((s) => s.submitCommand)
  const close = useGameStore((s) => s.closeHub)
  const d = PROJECTS[type]
  return <button className="hub-btn" title={`${d.buildMonths} months, ${n0(d.jobs ?? 0)} jobs: ${d.adds}`} onClick={() => { close(); void submit(`build a ${d.name}`) }}>Build one for {fmtUsd(d.costUsd)}</button>
}

const ROUTE = { open: 'Open', strained: 'Strained', cut: 'Cut off' } as const
function Supply({ state, order }: { state: WorldState; order: Order }) {
  const me = state.playerEntityId
  const e = state.entities[me]
  const s = stocksOf(state, me)
  const now = postureOf(state, me)
  const worry = worryOf(state, me, neighboursOf(state, me))
  const away = formationsOf(state, me).filter((f) => !isStaff(f) && f.regionId !== f.homeRegionId)
  return (
    <div className="hub-cols hub-cols-wide">
      <Card title="Readiness level" id="mil-posture" note={worry ? `The general staff advises more readiness: ${worry.why}.` : 'No neighbour gives cause for concern at the moment.'}>
        {POSTURES.map((p) => (
          <div key={p} className={`mil-level${p === now ? ' on' : ''}`}>
            <div><b>{POSTURE[p].name}</b><p>{POSTURE[p].text}</p></div>
            {p === now ? <span className="hub-muted">Now{postureCost(e, p) ? `, ${postureCost(e, p) > 0 ? 'costs' : 'saves'} ${fmtUsd(Math.abs(postureCost(e, p)))} a month` : ''}</span> : <button className="hub-btn" onClick={() => order(`posture|${p}`, `Readiness level: ${POSTURE[p].name}`)}>Order it</button>}
          </div>
        ))}
      </Card>
      <Card title="Supply of the forces" id="mil-supply" note="The scarcest of these holds the others up. Poorly supplied troops fight up to 18% less well and cannot keep an offensive going.">
        <Meter label="Overall" value={s.overall} /><Meter label="Fuel" value={s.fuel} /><Meter label="Ammunition" value={s.ammunition} /><Meter label="Food" value={s.food} /><Meter label="Spare parts" value={s.spares} /><Meter label="Transport" value={s.transport} /><Meter label="Roads, railways, ports" value={s.infrastructure} />
        {pair('What reaches the troops', `${Math.round(e.military.supplied ?? s.overall)} of 100`)}
        <div className="hub-row hub-actions"><button className="hub-btn" onClick={() => order('supply_push', 'Extra supplies for the troops')}>Send extra convoys for {fmtUsd(pushCost(state, me))}</button></div>
      </Card>
      <Card title="Supply routes" id="mil-routes" note="From the capital to every formation away from its garrison.">
        {!away.length && <Empty text="All formations are at their garrisons." />}
        {away.length > 0 && <Table head={['Formation', 'Region', 'Route', 'Distance', 'Supply']} num={[3, 4]} rows={away.map((f) => { const r = routeTo(state, me, f.regionId); return { key: f.id, cells: [f.name, state.regions[f.regionId]?.name ?? '', <span key="r" className={`mil-route ${r.state}`}>{ROUTE[r.state]}: {r.why}</span>, `${n0(r.km)} km`, Math.round(f.supply)] } })} />}
      </Card>
      <Card title="Forces" id="mil-state">
        <Meter label="Training" value={forcesOf(e).training} /><Meter label="Maintenance" value={e.military.ready?.maintenance ?? 70} /><Meter label="Working equipment" value={e.military.ready?.equipment ?? 70} /><Meter label="Personnel" value={e.military.ready?.staffing ?? 70} /><Meter label="Mobilization" value={e.military.mobilizationLevel} />
      </Card>
    </div>
  )
}

// ------------------------------------------------------------- intelligence
const OutlookCard = ({ title, o, note }: { title: string; o: Outlook; note: string }) => (
  <Card title={`${title}: ${o.word.toLowerCase()}`} note={note}>
    <table className="hub-table mil-outlook"><tbody>{o.factors.map((x) => <tr key={x.key}><td>{x.name}</td><td><span className={`mil-sign ${x.value > 0.15 ? 'up' : x.value < -0.15 ? 'down' : ''}`}>{x.value > 0.15 ? 'For' : x.value < -0.15 ? 'Against' : 'Even'}</span></td><td>{x.text}</td></tr>)}</tbody></table>
  </Card>
)
export function MilitaryIntelTab({ state, entityId, setEntityId }: TabProps) {
  const me = state.playerEntityId
  const order = useCivic()
  const around = useMemo(() => neighboursOf(state, me), [state, me])
  const rivals = useMemo(() => [...state.entities[me].relations].filter((r) => state.entities[r.otherEntityId]?.territoryRegionIds.length).sort((a, b) => a.opinion - b.opinion).slice(0, 6).map((r) => r.otherEntityId), [state, me])
  const id = entityId && entityId !== me && state.entities[entityId]?.territoryRegionIds.length ? entityId : (around.find((x) => !areAllied(state, me, x)) ?? rivals[0])
  const e = state.entities[id]
  const outlook = useMemo(() => (e ? { ours: warOutlook(state, me, id, me), theirs: warOutlook(state, id, me, me) } : null), [state, me, id, e])
  const region = useMemo(() => {
    const mine = regionOf(state.entities[me])
    const l = new Set([me, ...around, ...Object.values(state.entities).filter((x) => x.territoryRegionIds.length && regionOf(x) === mine).map((x) => x.id)])
    return [...l].map((x) => ({ id: x, v: estimate(state, me, x, 'strength', militaryStrength(state.entities[x])) })).sort((a, b) => b.v.value - a.v.value).slice(0, 12)
  }, [state, me, around])
  const abroad = useMemo(() => {
    const cov = state.sim?.nations[me]?.intel.coverage ?? {}
    return Object.entries(state.sim?.mil?.formations ?? {}).filter(([x]) => x !== me && (areAllied(state, me, x) || (cov[x] ?? 0) >= 30)).flatMap(([, l]) => l.filter((f) => !isStaff(f) && f.task !== 'garrison')).sort((a, b) => Number(b.foeId === me) - Number(a.foeId === me) || (b.movedTurn ?? 0) - (a.movedTurn ?? 0)).slice(0, 20)
  }, [state, me])
  if (!e || !outlook || !state.sim?.mil) return NO_DATA
  const f = forcesOf(e)
  const est = (key: string, v: number, show: (x: number) => string = n0) => { const x = estimate(state, me, id, key, v); return { text: x.confidence === 'confirmed' ? show(x.value) : `${show(x.low)} to ${show(x.high)}`, conf: x.confidence } }
  const q = e.military.equipment
  const cov = estimate(state, me, id, 'x', 1)
  const best = region[0]?.v.value || 1
  const ratio = militaryStrength(state.entities[me]) / Math.max(1, estimate(state, me, id, 'strength', militaryStrength(e)).value)
  const estimates: [string, { text: string; conf: keyof typeof CONFIDENCE_LABEL }][] = [
    ['Soldiers on duty', est('active', e.military.personnelActive)], ['Reserve', est('reserve', e.military.personnelReserve)], ['Tanks', est('tanks', q.tanks)], ['Aircraft', est('aircraft', q.aircraft)], ['Warships', est('ships', q.ships)], ['Artillery', est('artillery', q.artillery)],
    ['Air defence systems', est('airdef', f.airDefence)], ['Readiness, of 100', est('ready', e.military.ready?.overall ?? 70, (v) => n0(Math.min(100, v)))], ['Supply, of 100', est('supply', stocksOf(state, id).overall, (v) => n0(Math.min(100, v)))], ['Modernity, of 100', est('tech', e.military.techLevel, (v) => n0(Math.min(100, v)))],
    ['Can build a month', est('cap', PLANT_ORDER.reduce((a, w) => a + capacityOf(state, id, w).usd, 0), fmtUsd)],
  ]
  const theirs = openProgrammes(state, id)
  const allies = Object.values(state.entities).filter((x) => x.id !== id && x.territoryRegionIds.length && areAllied(state, id, x.id)).map((x) => x.id)
  const fleets = fleetsOf(state, id).filter((x) => x.mission !== 'home' || x.based)
  return (
    <div className="hub-sys mil">
      <div className="hub-row">
        <CountryPicker state={state} value={id} onChange={setEntityId} includeDead={false} />
        {[...new Set([...around, ...rivals])].slice(0, 7).map((x) => <Btn key={x} label={nm(state, x)} on={x === id} onClick={() => setEntityId(x)} />)}
      </div>
      <div className="hub-tiles">
        {tile('Compared with us', ratio >= 1 ? `We are ${ratio.toFixed(1)}× as strong` : `They are ${(1 / ratio).toFixed(1)}× as strong`, ADVANTAGE_LABEL[advantageOf(Math.max(ratio, 1 / ratio))])}
        {tile('Our knowledge of them', `${Math.round(cov.coverage)} of 100`, CONFIDENCE_LABEL[cov.confidence])}
        {tile('Readiness level', POSTURE[postureOf(state, id)].name, 'announced or seen from space')}
        {tile('Doctrine', DOCTRINE[e.military.doctrine ?? 'balanced'].name)}
      </div>
      <div className="hub-cols hub-cols-wide">
        <Card title="Confirmed" id="mi-known" note="Published by governments or plain for all to see.">
          {pair('Defence budget', `${fmtUsd(defenceBudgetUsd(e))}, ${e.economy.militarySpendingPctOfGdp.toFixed(1)}% of GDP`)}
          {pair('Weapons made at home', `${Math.round((powerOf(state, id)?.arms.home ?? 0) * 100)}%`)}
          {pair('At war with', enemiesOf(state, id).map((x) => nm(state, x)).join(', ') || 'nobody')}
          <div className="hub-subtitle">Orders announced</div>
          {!theirs.length && <Empty text="No large arms programme is known." />}
          {theirs.map((p) => pair(`${p.quantity} ${armsWord(p.item, p.quantity)}`, `${WAY_NAME[p.way].toLowerCase()}${p.partnerId ? `, ${nm(state, p.partnerId)}` : ''}`))}
          <div className="hub-subtitle">Allies</div>
          {allies.length ? <Chips state={state} ids={allies} max={10} /> : <Empty text="No military alliance." />}
        </Card>
        <Card title="Intelligence estimates" id="mi-estimates" note="Ranges narrow as our agency learns more about the country (Intelligence page).">
          <table className="hub-table"><tbody>{estimates.map(([k, v]) => <tr key={k}><td>{k}</td><td className="num">{v.text}</td><td><span className={`mil-conf ${v.conf}`}>{CONFIDENCE_LABEL[v.conf]}</span></td></tr>)}</tbody></table>
        </Card>
        <OutlookCard title={`If we attacked ${nm(state, id)}`} o={outlook.ours} note="What our general staff expects, from our intelligence estimates." />
        <OutlookCard title={`If ${nm(state, id)} attacked us`} o={outlook.theirs} note="As their general staff would see it: “we” are they." />
        <Card title="Balance of power in our region" id="mi-balance" note="Estimated fighting strength, compared with the strongest.">
          {region.map((x) => <Meter key={x.id} label={x.id === me ? `${nm(state, x.id)} (us)` : nm(state, x.id)} value={(x.v.value / best) * 100} word={n0(x.v.value)} hint={CONFIDENCE_LABEL[x.v.confidence]} />)}
        </Card>
        <Card title="Blocs" id="mi-blocs" note="Share of the world's military strength.">
          {blocsOf(state).slice(0, 8).map((b) => <Meter key={b.name} label={b.name} value={b.armsShare * 100} word={`${Math.round(b.armsShare * 100)}%`} hint={`${b.members.length} countries`} />)}
        </Card>
      </div>
      <Card title="Foreign troops on the move" id="mi-moves" note="Divisions and air wings away from their garrisons that our allies report or our intelligence has seen.">
        {!abroad.length && !fleets.length && <Empty text="None that we know of." />}
        {abroad.length > 0 && <Table head={['Country', 'Formation', 'Where', 'Doing what']} rows={abroad.map((x) => ({ key: x.id, mine: x.foeId === me, cells: [<CountryChip key="c" state={state} id={x.ownerId} />, x.name || KIND_NAME[x.kind], state.regions[x.regionId]?.name ?? '', `${x.move ? 'on the way, ' : ''}${TASK[x.task]}${x.foeId && x.foeId !== x.ownerId ? `, facing ${nm(state, x.foeId)}` : ''}`] }))} />}
        {fleets.map((x) => pair(`${nm(state, id)}: ${x.name}`, `${x.ships} ships, ${x.route.length ? 'sailing' : SEA[x.seaId]?.name}, ${x.mission}`))}
      </Card>
      {!areAllied(state, me, id) && around.includes(id) && <div className="hub-row hub-actions"><button className="hub-btn" onClick={() => order('formations|border', `Move divisions to the border with ${nm(state, id)}`, { target: id })}>Move divisions to the border with {nm(state, id)}</button></div>}
    </div>
  )
}
