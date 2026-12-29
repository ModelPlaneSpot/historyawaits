import { useState } from 'react'
import type { Fleet, FleetMission, WorldState } from '@/domain/schemas'
import { formatShortGameDate } from '@/simulation/gameDate'
import { coastsOf, fleetPower, fleetsOf, navyPower, SEA, SEAS, shoresOf } from '@/simulation/sim/navy'
import { TICK_DAYS } from '@/simulation/gameDate'
import { useGameStore } from '@/state/gameStore'
import { CountryChip, CountryPicker } from './common'
import { tile, useOrder, type TabProps } from './kit'
import { fleetText } from '../map/fleetLayer'

/** Navies and fleets: the player's fleets and their orders, foreign
 *  warships off the player's coasts, and every navy at sea. */
const MISSIONS: { id: FleetMission; label: string; words: (target: string) => string }[] = [
  { id: 'patrol', label: 'Patrol', words: () => 'on patrol' },
  { id: 'deterrence', label: 'Deter a country', words: (t) => (t ? `to deter ${t}` : 'as a show of force') },
  { id: 'escort', label: 'Escort merchant ships', words: () => 'to escort merchant ships' },
  { id: 'blockade', label: 'Blockade a country (at war)', words: (t) => `to blockade ${t}` },
  { id: 'exercise', label: 'Exercises', words: () => 'for exercises' },
]
const seaName = (id: string) => SEA[id]?.name ?? id
const cap = (s: string) => s[0].toUpperCase() + s.slice(1)

export function NavyTab({ state, entityId, setEntityId }: TabProps) {
  const me = state.playerEntityId
  const id = entityId ?? me
  const focus = useGameStore((s) => s.navyFleetId)
  const all = state.sim?.navy?.fleets ?? []
  const mine = fleetsOf(state, id)
  const ships = state.entities[id]?.military.equipment.ships ?? 0
  const power = (owner: string) => Math.round(navyPower(state, owner))
  const owners = [...new Set(all.map((f) => f.ownerId))].sort((a, b) => power(b) - power(a))
  const rank = owners.indexOf(id) + 1
  const away = all.filter((f) => !f.based && (f.route.length || f.seaId !== f.homeSeaId))
  const coasts = coastsOf(state, id)
  const visitors = all.filter((f) => f.ownerId !== id && !f.route.length && coasts.includes(f.seaId))
  const clashes = [...(state.sim?.navy?.clashes ?? [])].reverse()
  return (
    <div className="hub-sys">
      <div className="hub-row"><CountryPicker state={state} value={id} onChange={(v) => setEntityId(v ?? me)} includeDead={false} />{id !== me && <button className="hub-btn" onClick={() => setEntityId(me)}>Back to us</button>}</div>
      <div className="hub-tiles">
        {tile('Warships', ships.toLocaleString('en-US'), 'of every size')}
        {tile('Fleets', `${mine.length}`, mine.length ? `${mine.filter((f) => f.route.length || f.seaId !== f.homeSeaId).length} away from home` : 'a coastal navy only')}
        {tile('Naval power', rank ? `#${rank} of ${owners.length}` : '–', rank ? `${power(id).toLocaleString('en-US')} points` : undefined)}
        {tile('Coasts', coasts.length ? coasts.map(seaName).join(', ') : 'landlocked')}
      </div>

      <section className="hub-card">
        <div className="hub-card-title">{id === me ? 'Our fleets' : `Fleets of ${state.entities[id]?.name ?? id}`}</div>
        {!mine.length && <p className="hub-muted">{coasts.length ? 'Its navy is too small to form a fleet that can be sent abroad; it guards the coast.' : 'It has no coast and no navy.'}</p>}
        {mine.map((f) => <FleetCard key={f.id} state={state} f={f} mine={id === me} open={focus === f.id} />)}
      </section>

      <section className="hub-card">
        <div className="hub-card-title">Foreign warships off {id === me ? 'our' : `${state.entities[id]?.name ?? ''}’s`} coasts</div>
        {!visitors.length && <p className="hub-muted">None at the moment.</p>}
        {visitors.map((f) => <div key={f.id} className="hub-row nv-row"><CountryChip state={state} id={f.ownerId} /><span>{fleetText(state, f)}</span></div>)}
      </section>

      <section className="hub-card">
        <div className="hub-card-title">Deployments around the world</div>
        <p className="hub-muted wo-note">Fleets away from their home waters, besides those based abroad for good (the US Fifth, Sixth and Seventh Fleets, China’s escort force off Djibouti, the British and French squadrons in the Gulf and the Arabian Sea).</p>
        {!away.length && <p className="hub-muted">Every fleet is in its home waters.</p>}
        {away.map((f) => <div key={f.id} className="hub-row nv-row"><CountryChip state={state} id={f.ownerId} /><span>{fleetText(state, f)}</span></div>)}
      </section>

      <section className="hub-card">
        <div className="hub-card-title">The world’s navies</div>
        <div className="hub-table-wrap">
          <table className="hub-table">
            <thead><tr><th>#</th><th>Country</th><th className="num">Warships</th><th className="num">Fleets</th><th className="num">Power</th><th>Where</th></tr></thead>
            <tbody>
              {owners.slice(0, 30).map((o, i) => (
                <tr key={o} className={o === me ? 'nv-me' : undefined}>
                  <td>{i + 1}</td>
                  <td><button className="hub-link" onClick={() => setEntityId(o)}>{state.entities[o]?.name ?? o}</button></td>
                  <td className="num">{(state.entities[o]?.military.equipment.ships ?? 0).toLocaleString('en-US')}</td>
                  <td className="num">{fleetsOf(state, o).length}</td>
                  <td className="num">{power(o).toLocaleString('en-US')}</td>
                  <td className="hub-muted">{[...new Set(fleetsOf(state, o).map((f) => seaName(f.route.length ? f.route[f.route.length - 1].seaId : f.seaId).replace(/^the /, '')))].join(', ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {clashes.length > 0 && (
        <section className="hub-card">
          <div className="hub-card-title">Naval battles</div>
          {clashes.slice(0, 12).map((c, i) => <div key={i} className="hub-row nv-row"><span>{formatShortGameDate(c.turn)}</span><span>{state.entities[c.aId]?.name} against {state.entities[c.bId]?.name} in {seaName(c.seaId)}: {c.lostA} and {c.lostB} ships lost</span></div>)}
        </section>
      )}
    </div>
  )
}

function FleetCard({ state, f, mine, open }: { state: WorldState; f: Fleet; mine: boolean; open: boolean }) {
  const order = useOrder()
  const [sea, setSea] = useState<string>(f.route.length ? f.route[f.route.length - 1].seaId : f.seaId)
  const [mission, setMission] = useState<FleetMission>(f.mission === 'home' ? 'patrol' : f.mission)
  const [target, setTarget] = useState<string | null>(f.targetId)
  const T = target ? (state.entities[target]?.name ?? '') : ''
  const end = f.route.length ? f.route[f.route.length - 1] : null
  const days = end ? Math.max(0, Math.round((end.turn - state.turn) * TICK_DAYS)) : 0
  const shores = shoresOf(state, f.seaId).filter((x) => x !== f.ownerId).sort((a, b) => (state.entities[b]?.economy.gdpUsd ?? 0) - (state.entities[a]?.economy.gdpUsd ?? 0)).slice(0, 5)
  const needTarget = mission === 'deterrence' || mission === 'blockade'
  const send = () => order(`send the ${f.name} to ${seaName(sea)} ${MISSIONS.find((m) => m.id === mission)!.words(T)}`)
  return (
    <div className={`nv-fleet${open ? ' nv-open' : ''}`}>
      <div className="nv-fleet-head">
        <span className="nv-ship" style={{ background: state.entities[f.ownerId]?.mapColor }} />
        <strong>{f.name}</strong>
        <span className="hub-muted">{f.ships} warships · power {fleetPower(state, f)}{f.base ? ` · based in ${f.base}` : f.based ? ' · based abroad' : ''}</span>
      </div>
      <div className="nv-where">
        {end ? <>Sailing for {seaName(end.seaId)} ({MISSIONS.find((m) => m.id === f.mission)?.label.toLowerCase() ?? 'going home'}), about {days} days to go{f.route.length > 1 ? `, by way of ${f.route.slice(0, -1).map((x) => seaName(x.seaId)).join(', ')}` : ''}.</>
          : <>{cap(seaName(f.seaId))}{f.seaId === f.homeSeaId ? (f.base ? ` (its base, ${f.base})` : ' (home waters)') : ''}: {f.mission === 'home' ? 'in port and on the coast' : MISSIONS.find((m) => m.id === f.mission)?.label.toLowerCase()}{f.targetId && (f.mission === 'deterrence' || f.mission === 'blockade') ? ` ${state.entities[f.targetId]?.name ?? ''}` : ''}, since {formatShortGameDate(f.sinceTurn)}.{shores.length ? ` Off the coasts of ${shores.map((x) => state.entities[x]?.name).join(', ')}.` : ''}</>}
      </div>
      {mine && (
        <div className="nv-orders">
          <select aria-label="Sea" value={sea} onChange={(e) => setSea(e.target.value)}>
            {SEAS.map((s) => <option key={s.id} value={s.id}>{cap(s.name)}</option>)}
          </select>
          <select aria-label="Mission" value={mission} onChange={(e) => setMission(e.target.value as FleetMission)}>
            {MISSIONS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
          </select>
          {needTarget && <CountryPicker state={state} value={target} onChange={setTarget} allLabel="Which country?" includeDead={false} />}
          <button className="hub-btn primary-ish" disabled={needTarget && !target} onClick={send}>Send · $100M</button>
          {(f.route.length > 0 || f.seaId !== f.homeSeaId) && <button className="hub-btn" onClick={() => order(`bring the ${f.name} home`)}>Bring home</button>}
        </div>
      )}
    </div>
  )
}
