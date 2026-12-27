import type { IgptMove, WorldState } from '@/domain/schemas'
import { isSanctioning } from '../../modules/diplomacy'
import { sameBloc, blocName } from './blocs'
import { nameOf, powerOf } from './base'
import { rapport } from './leaders'
import type { Rivalry } from '@/domain/schemas'

/**
 * What the world order adds to an AI government's decisions: it stands by
 * its bloc, presses its rivals, keeps up in an arms race, listens to
 * leaders it gets on with, and does not start wars with an army that is
 * not ready. Small numbers: the brain's own judgement stays in charge.
 */
type Heats = Map<string, Rivalry>
const cache = new WeakMap<object, Heats>()
/** Keyed by the tick's world index, so the list is searched only once. */
function heats(state: WorldState, key: object): Heats {
  let m = cache.get(key)
  if (!m) {
    m = new Map()
    for (const x of state.sim?.order?.rivalries ?? []) { m.set(`${x.a}|${x.b}`, x); m.set(`${x.b}|${x.a}`, x); if (x.raceSince != null) { m.set(`${x.a}|race`, x); m.set(`${x.b}|race`, x) } }
    cache.set(key, m)
  }
  return m
}
export function orderBias(state: WorldState, key: object, actor: string, move: IgptMove, target: string | null): { delta: number; reason: string | null } {
  const pw = powerOf(state, actor)
  if (!pw) return { delta: 0, reason: null }
  const h = heats(state, key)
  if (!target) {
    const race = h.get(`${actor}|race`)
    if (race && (move === 'raise_military' || move === 'cut_military')) return { delta: move === 'raise_military' ? 0.12 : -0.25, reason: `Arms race: ${nameOf(state, race.a === actor ? race.b : race.a)} is arming too.` }
    if (move === 'research' && pw.ambition?.kind === 'technology') return { delta: 0.08, reason: `National ambition: ${pw.ambition.title.toLowerCase()}.` }
    if (move === 'raise_military' && pw.ambition?.kind === 'military') return { delta: 0.06, reason: `National ambition: ${pw.ambition.title.toLowerCase()}.` }
    return { delta: 0, reason: null }
  }
  const heat = h.get(`${actor}|${target}`)?.heat ?? 0
  const same = sameBloc(state, actor, target)
  const T = nameOf(state, target)
  const theirs = powerOf(state, target)?.bloc
  const bloc = pw.bloc
  switch (move) {
    case 'declare_war': {
      const ready = state.entities[actor].military.ready?.overall ?? 65
      const d = (same ? -0.25 : 0) + Math.min(0, (ready - 62) * 0.006)
      return { delta: d, reason: same ? `${T} is in the same camp (${blocName(state, bloc)}).` : d < -0.05 ? `Only ${Math.round(ready)}% of our forces are ready.` : null }
    }
    case 'sanction': {
      const lead = bloc && bloc !== actor && !same && isSanctioning(state, bloc, target)
      return { delta: (same ? -0.25 : 0) + heat * 0.0008 + (lead ? 0.08 : 0), reason: lead ? `${nameOf(state, bloc)} asks its partners to put pressure on ${T}.` : heat > 50 ? `${T} is our main rival.` : null }
    }
    case 'form_alliance': {
      const cross = bloc && theirs && bloc !== theirs
      return { delta: (same ? 0.08 : cross ? -0.2 : 0) + rapport(state, actor, target) * 0.0008, reason: same ? `${T} is in the same camp (${blocName(state, bloc)}).` : cross ? `${T} belongs to the ${blocName(state, theirs)}.` : null }
    }
    case 'sign_trade': return { delta: (same ? 0.03 : 0) - heat * 0.003, reason: heat > 40 ? `${T} is a strategic rival.` : null }
    case 'improve_relations': { const r = rapport(state, actor, target); return { delta: (same ? 0.03 : 0) + r * 0.0009 - heat * 0.0006, reason: r >= 35 ? 'The two leaders get on well.' : r <= -35 ? 'The two leaders cannot stand each other.' : null } }
    default: return { delta: 0, reason: null }
  }
}
