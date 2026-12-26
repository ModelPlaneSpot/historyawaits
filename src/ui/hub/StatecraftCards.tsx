import type { WorldState } from '@/domain/schemas'
import { useGameStore } from '@/state/gameStore'
import { formatShortGameDate } from '@/simulation/gameDate'
import { ADVANTAGE_LABEL, forcesOf, militaryStrength } from '@/simulation/modules/military'
import { termText } from '@/simulation/modules/peace'
import { STATUS_LABEL, TRANSFER_LABEL, occupiedBy, regionList, regionStatus } from '@/simulation/modules/sovereignty'
import { PHASE_LABEL, airText, balance } from '@/simulation/modules/warSupport'
import { CONDITION_TEXT, DEAL_NAME, recordsOf } from '@/simulation/sim/agreements'
import { conductOf, memoriesOf, relationLevel, threatLevel, threatOf, TREATY_NAME } from '@/simulation/sim/relations'
import { type TabProps, pair, tile, tone, useOrder } from './kit'

const cap = (t: string) => t[0].toUpperCase() + t.slice(1)

/** Relations and threat, wars, treaties, talks and territory of a country. */
export function StatecraftCards({ state, entityId: id, setEntityId }: Omit<TabProps, 'entityId'> & { entityId: string }) {
  const openTalk = useGameStore((s) => s.openTalk)
  const order = useOrder()
  const e = state.entities[id]
  const me = state.playerEntityId
  const mine = id === me
  const name = (x: string) => state.entities[x]?.name ?? x
  const c = conductOf(state, id)
  const f = forcesOf(e)
  const rels = e.relations.filter((r) => state.entities[r.otherEntityId]?.territoryRegionIds.length)
  const shown = [...rels].sort((a, b) => Math.abs(b.opinion) - Math.abs(a.opinion)).slice(0, 14).sort((a, b) => b.opinion - a.opinion)
  const wars = Object.values(state.wars).filter((w) => (w.active || (w.settled === false)) && [...w.attackerIds, ...w.defenderIds].includes(id))
  const treaties = Object.values(state.treaties).filter((t) => t.active && t.memberIds.includes(id)).sort((a, b) => b.signedTurn - a.signedTurn)
  const records = recordsOf(state, id).slice(0, 12)
  const owned = (state.sim?.ownership ?? []).filter((o) => o.fromId === id || o.toId === id).slice(-12).reverse()
  const special = Object.values(state.regions).filter((r) => (r.countryId === id || r.controllerId === id) && regionStatus(state, r) !== 'national')
  const held = new Map<string, number>()
  for (const r of occupiedBy(state, id)) held.set(r.countryId, (held.get(r.countryId) ?? 0) + 1)

  return (
    <>
      <section className="hub-card">
        <div className="hub-card-title">Standing in the world</div>
        <div className="hub-tiles">
          {tile('Credibility', `${Math.round(c.credibility)}`, 'does it keep its word?')}
          {tile('Prestige', `${Math.round(c.prestige)}`, 'respect among others')}
          {tile('Seen as aggressive', `${Math.round(c.aggression)}`, 'fades with time')}
          {tile('Nuclear warheads', f.warheads.toLocaleString('en-US'), state.sim?.nations[id]?.bonuses.nukeCost && f.warheads === 0 ? `programme ${Math.round((state.sim.nations[id].bonuses.nukeProgress ?? 0) * 100)}% done` : undefined)}
          {tile('Ammunition', `${Math.round(f.munitions)}`, 'of 100')}
          {tile('Training', `${Math.round(f.training)}`, `logistics ${Math.round(f.logistics)}, command ${Math.round(f.command)}`)}
        </div>
        <div className="hub-muted hub-hint">Army: {f.ifv.toLocaleString('en-US')} infantry fighting vehicles, {f.apc.toLocaleString('en-US')} armoured carriers, {f.rocketArtillery.toLocaleString('en-US')} rocket launchers, {f.airDefence.toLocaleString('en-US')} air defence systems, {f.helicopters.toLocaleString('en-US')} helicopters, on top of the figures in the country panel.</div>
      </section>

      <section className="hub-card">
        <div className="hub-card-title">Relations and threats</div>
        {shown.length === 0 && <div className="hub-muted">No strong ties or quarrels.</div>}
        {shown.length > 0 && (
          <table className="hub-table">
            <thead><tr><th>Country</th><th className="num">Score</th><th>Relationship</th><th>Sees as a threat</th><th>Remembers most</th><th /></tr></thead>
            <tbody>
              {shown.map((r) => {
                const t = threatOf(state, id, r.otherEntityId)
                const m = memoriesOf(state, id, r.otherEntityId)[0]
                return (
                  <tr key={r.otherEntityId}>
                    <td><button className="hub-chip" onClick={() => setEntityId(r.otherEntityId)}>{name(r.otherEntityId)}</button></td>
                    <td className={tone(r.opinion)}>{Math.round(r.opinion)}</td>
                    <td>{relationLevel(r.opinion)}</td>
                    <td title={t.why.join('; ')}>{threatLevel(t.value)} ({t.value})</td>
                    <td>{m ? m.text : '—'}</td>
                    <td>{mine && <button className="hub-btn" onClick={() => openTalk(r.otherEntityId)}>Talk</button>}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
        {!mine && <div className="hub-row hub-actions"><button className="hub-btn primary" onClick={() => openTalk(id)}>Talk to {e.name}</button></div>}
        <div className="hub-muted hub-hint">The score is how much they like the other country; the threat is how dangerous they think it is. A friend can still look dangerous. Hover over a threat for its causes.</div>
      </section>

      {wars.map((w) => {
        const foe = w.attackerIds.includes(id) ? w.defenderIds[0] : w.attackerIds[0]
        const b = balance(state, w, id)
        const losses = w.front?.losses[id]
        const aid = (w.aid ?? []).filter((a) => a.toId === id)
        return (
          <section className="hub-card" key={w.id}>
            <div className="hub-card-title">War: {w.attackerIds.map(name).join(', ')} against {w.defenderIds.map(name).join(', ')}</div>
            {pair('Phase', w.active ? PHASE_LABEL[w.phase ?? 'initial'] : 'Fighting over, no peace treaty yet')}
            {w.active && pair('Balance of power', `${b.ratio >= 1 ? `${b.ratio.toFixed(1)} to 1 for ${e.name}` : `${(1 / Math.max(0.001, b.ratio)).toFixed(1)} to 1 against ${e.name}`}${b.ratio >= 1 ? `: ${ADVANTAGE_LABEL[b.label].toLowerCase()}` : ''}`)}
            {w.active && pair('In the air', airText(w.air ?? 0))}
            {pair('War score', `${Math.round(w.attackerIds.includes(id) ? w.warScore : -w.warScore)}`)}
            {losses && pair('Own losses', `${Math.round(losses.personnel).toLocaleString('en-US')} soldiers`)}
            {aid.length > 0 && pair('Help from abroad', [...new Set(aid.map((a) => name(a.fromId)))].join(', '))}
            {(w.phaseLog?.length ?? 0) > 0 && <div className="hub-muted">Course: {w.phaseLog!.slice(-6).map((p) => `${PHASE_LABEL[p.phase]} (${formatShortGameDate(p.turn)})`).join(' → ')}</div>}
            {mine && !w.isCivilWar && <div className="hub-row hub-actions"><button className="hub-btn primary" onClick={() => openTalk(foe)}>Talk peace with {name(foe)}</button></div>}
          </section>
        )
      })}

      <section className="hub-card">
        <div className="hub-card-title">Treaties in force</div>
        {treaties.length === 0 && <div className="hub-muted">None.</div>}
        {treaties.slice(0, 20).map((t) => {
          const others = t.memberIds.filter((m) => m !== id)
          const parts = [
            ...(t.conditions ?? []).map((x) => CONDITION_TEXT[x]), ...(t.terms ?? []).map((x) => termText(state, x)),
            ...(t.delivery && t.delivery.left > 0 ? [`${t.delivery.left} of ${t.delivery.total} ${t.delivery.unit} still to be delivered`] : []),
            ...(t.owed && t.owed.usd > 0 ? [`${name(t.owed.fromId)} still owes $${(t.owed.usd / 1e9).toFixed(1)} billion`] : []),
          ]
          return (
            <div className="hub-pair" key={t.id}>
              <span><strong>{cap(TREATY_NAME[t.type])}</strong> with {others.length > 4 ? `${others.length} countries` : others.map(name).join(', ')}{parts.length ? <span className="hub-muted"> · {parts.join('; ')}</span> : null}</span>
              <span>{t.signedTurn > 0 ? formatShortGameDate(t.signedTurn) : 'before the campaign'}</span>
            </div>
          )
        })}
        {treaties.length > 20 && <div className="hub-muted">and {treaties.length - 20} more</div>}
      </section>

      <section className="hub-card">
        <div className="hub-card-title">Negotiation record</div>
        {records.length === 0 && <div className="hub-muted">No proposals recorded yet.</div>}
        {records.map((p, i) => (
          <div className="hub-pair" key={i}>
            <span>{name(p.fromId)} to {name(p.toId)}, {DEAL_NAME[p.kind]}: <span className="hub-muted">{p.text}</span></span>
            <span className={p.outcome === 'accepted' ? 'hub-good' : p.outcome === 'rejected' ? 'hub-bad' : undefined}>{cap(p.outcome)} · {formatShortGameDate(p.turn)}</span>
          </div>
        ))}
      </section>

      <section className="hub-card">
        <div className="hub-card-title">Territory</div>
        {special.length === 0 && owned.length === 0 && <div className="hub-muted">All of its land is its own, held by itself and claimed by nobody else.</div>}
        {special.slice(0, 16).map((r) => pair(r.name, `${STATUS_LABEL[regionStatus(state, r)]}${r.controllerId !== r.countryId ? `: held by ${name(r.controllerId)}, legally ${name(r.countryId)}'s` : r.contestedByIds.length ? `: also claimed by ${r.contestedByIds.map(name).join(', ')}` : ''}`))}
        {special.length > 16 && <div className="hub-muted">and {special.length - 16} more regions</div>}
        {mine && [...held].map(([x, n]) => (
          <div className="hub-row hub-actions" key={x}>
            <span>{n} region{n === 1 ? '' : 's'} of {name(x)} occupied</span>
            <button className="hub-btn primary" onClick={() => order(`annex the occupied land of ${name(x)}`)}>Annex</button>
            <button className="hub-btn" onClick={() => order(`return the occupied land to ${name(x)}`)}>Return</button>
          </div>
        ))}
        {owned.length > 0 && <div className="hub-subtitle">Ownership history</div>}
        {owned.map((o) => (
          <div className="hub-pair" key={o.id}>
            <span>{TRANSFER_LABEL[o.kind]}: {regionList(state, o.regionIds)}, {name(o.fromId)} → {name(o.toId)}{o.kind === 'annexation' ? <span className="hub-muted"> · recognized by {o.recognizedBy.length}, rejected by {o.rejectedBy.length}</span> : null}{o.reversedTurn != null ? <span className="hub-muted"> · reversed</span> : null}</span>
            <span>{formatShortGameDate(o.turn)}</span>
          </div>
        ))}
        <div className="hub-muted hub-hint">Military strength compared with others: {Math.round(militaryStrength(e)).toLocaleString('en-US')}. Orders: “annex the occupied land of Austria”, “propose peace with Austria: we keep Salzburg, you pay $10 billion”, “recognize the annexation by Russia”, “end the trade agreement with France”.</div>
      </section>
    </>
  )
}
export type { WorldState }
