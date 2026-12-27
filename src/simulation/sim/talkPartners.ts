import type { Organization, WorldEntity, WorldState } from '@/domain/schemas'
import { opinionOf } from './negotiation'
import { relationLevel } from './relations'

/** A group that is not a state but governs a territory in its place (Hamas
 *  in the Gaza Strip). Talks with it are talks with that territory's
 *  government: only the name on the screen differs. */
export function governingGroup(state: WorldState, entityId: string): Organization | null {
  const e = state.entities[entityId]
  if (!e) return null
  const g = e.government
  const said = `${g.headOfState ?? ''} ${g.headOfGovernment ?? ''} ${g.powerNote ?? ''}`.toLowerCase()
  for (const o of Object.values(state.organizations ?? {})) {
    if (!o.active || o.hostEntityId !== entityId) continue
    if (said.includes(o.name.toLowerCase())) return o
  }
  return null
}

/** The territory a governing group speaks for, from its name ("Hamas",
 *  "the Hamas government"). */
export function groupTerritory(state: WorldState, text: string): string | null {
  const t = text.trim().toLowerCase().replace(/^(?:the\s+)/, '').replace(/\s+(?:government|leadership|leaders|movement|authorities|council)$/, '')
  if (!t) return null
  for (const o of Object.values(state.organizations ?? {})) {
    if (!o.active || !o.hostEntityId) continue
    const n = o.name.toLowerCase()
    if (t === n || t === n.replace(/\s+movement$/, '') || t === `${n}s`) return governingGroup(state, o.hostEntityId) ? o.hostEntityId : null
  }
  return null
}

/** Who the player is talking to, as shown on the screen. */
export function partnerName(state: WorldState, entityId: string): { name: string; note: string | null } {
  const e = state.entities[entityId]
  const group = governingGroup(state, entityId)
  if (group && e) return { name: group.name, note: `governs the ${e.name.replace(/^the\s+/i, '')}` }
  return { name: e?.name ?? entityId, note: null }
}

/** The person who speaks for a country, and its kind of government. */
export function leaderLine(e: WorldEntity): { leader: string; government: string } {
  const g = e.government
  // Whoever really holds power: the president in Paris or Moscow, the chancellor in Berlin.
  const leader = g.headOfGovernment && (g.headOfGovernmentRole === 'power' || (g.headOfStateRole !== 'power' && g.headOfStateRole !== 'shared')) ? `${g.headOfGovernmentTitle ?? 'Head of government'} ${g.headOfGovernment}` : `${g.headOfStateTitle ?? 'Head of state'} ${g.headOfState}`
  return { leader, government: g.type.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()) }
}
export interface TalkPartner {
  id: string
  name: string
  note: string | null
  flagCode: string
  level: string
  opinion: number
  unread: boolean
  open: boolean
  group: boolean
  lastTurn: number
}

/** Everyone the player can talk to: every other government, with the groups
 *  that govern a territory listed under their own name. */
export function talkPartners(state: WorldState): TalkPartner[] {
  const me = state.playerEntityId
  const out: TalkPartner[] = []
  for (const e of Object.values(state.entities)) {
    if (e.id === me) continue
    const t = state.sim?.talks?.[e.id]
    const { name, note } = partnerName(state, e.id)
    const opinion = Math.round(opinionOf(state, e.id, me))
    out.push({ id: e.id, name, note, flagCode: e.flagCode, level: relationLevel(opinion), opinion, unread: !!t?.unread, open: !!t?.open, group: !!note, lastTurn: t?.messages.length ? t.lastTurn : -1 })
  }
  return out.sort((a, b) => a.name.localeCompare(b.name))
}
