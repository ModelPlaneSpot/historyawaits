import type { Operation, OpKind, WorldState } from '@/domain/schemas'
import { SEA } from '../navy/seas'
import { withArticles } from '../../modules/news'

/** The groups of the Military Operations page. */
export type OpGroup = 'invasion' | 'ground' | 'air' | 'naval' | 'occupation' | 'peacekeeping' | 'advisory' | 'humanitarian' | 'monitoring' | 'withdrawal'
export const GROUP_LABEL: Record<OpGroup, string> = {
  invasion: 'Active invasions', ground: 'Ground operations', air: 'Air operations', naval: 'Naval operations', occupation: 'Occupation operations', peacekeeping: 'Peacekeeping missions',
  advisory: 'Advisory missions', humanitarian: 'Humanitarian operations', monitoring: 'Ceasefire monitoring', withdrawal: 'Withdrawals',
}
export const GROUPS = Object.keys(GROUP_LABEL) as OpGroup[]
interface Info { label: string; group: OpGroup; /** Its own soldiers or aircraft are away from home. */ own: boolean; /** Radius of its area, km. */ km: number }
export const KIND: Record<OpKind, Info> = {
  invasion: { label: 'Invasion', group: 'invasion', own: false, km: 0 }, offensive: { label: 'Offensive', group: 'ground', own: false, km: 0 }, civil_war: { label: 'Civil war', group: 'ground', own: false, km: 0 },
  fleet: { label: 'Fleet deployment', group: 'naval', own: false, km: 260 }, occupation: { label: 'Occupation forces', group: 'occupation', own: true, km: 0 },
  border: { label: 'Border deployment', group: 'ground', own: true, km: 60 }, staging: { label: 'Staging area', group: 'ground', own: true, km: 50 }, reinforcement: { label: 'Reinforcements', group: 'ground', own: true, km: 40 }, coalition: { label: 'Coalition forces', group: 'ground', own: true, km: 90 },
  air_campaign: { label: 'Air strikes', group: 'air', own: false, km: 90 }, air_patrol: { label: 'Air patrol', group: 'air', own: true, km: 260 }, recon: { label: 'Reconnaissance flights', group: 'air', own: true, km: 240 },
  no_fly: { label: 'No-fly zone', group: 'air', own: true, km: 400 }, air_deploy: { label: 'Aircraft deployment', group: 'air', own: true, km: 60 }, air_defence: { label: 'Air defence', group: 'air', own: true, km: 160 },
  exclusion: { label: 'Maritime exclusion zone', group: 'naval', own: false, km: 300 }, sub_patrol: { label: 'Submarine patrol', group: 'naval', own: false, km: 420 },
  peacekeeping: { label: 'Peacekeeping mission', group: 'peacekeeping', own: true, km: 150 }, observers: { label: 'Observer mission', group: 'peacekeeping', own: true, km: 60 },
  monitoring: { label: 'Ceasefire monitoring', group: 'monitoring', own: true, km: 90 }, withdrawal_watch: { label: 'Withdrawal monitoring', group: 'monitoring', own: true, km: 80 }, dmz: { label: 'Demilitarized zone', group: 'monitoring', own: false, km: 0 },
  un_admin: { label: 'International administration', group: 'peacekeeping', own: false, km: 0 }, corridor: { label: 'Humanitarian protection zone', group: 'humanitarian', own: true, km: 80 },
  advisory: { label: 'Military advisory mission', group: 'advisory', own: true, km: 40 }, training: { label: 'Training mission', group: 'advisory', own: true, km: 40 }, joint: { label: 'Joint operation', group: 'ground', own: true, km: 90 },
  withdrawal: { label: 'Withdrawal', group: 'withdrawal', own: false, km: 0 },
}
export const groupOf = (o: Operation): OpGroup => (o.status === 'returning' ? 'withdrawal' : KIND[o.kind].group)

const nm = (s: WorldState, id: string | null) => (id ? (s.entities[id]?.name ?? id) : '')
/** Where an operation takes place, in words. */
export function whereText(s: WorldState, o: Operation): string {
  if (o.seaId) return SEA[o.seaId]?.name ?? 'the sea'
  const r = o.regionIds[0] ? s.regions[o.regionIds[0]] : null
  const host = nm(s, o.hostId)
  if (!r) return withArticles(` ${host}`).trim()
  const more = o.regionIds.length > 1 ? ` and ${o.regionIds.length - 1} more region${o.regionIds.length > 2 ? 's' : ''}` : ''
  return r.name === host ? host : `${r.name}${more}${host ? `, ${host}` : ''}`
}
/** The title of an operation: its own name, or what it is. */
const own = (n: string) => (n.endsWith('s') ? `${n}'` : `${n}'s`)
export function opTitle(s: WorldState, o: Operation): string {
  const A = nm(s, o.ownerId)
  const H = nm(s, o.hostId)
  const F = nm(s, o.foeId)
  if (o.status === 'returning') return `${o.name ?? `${A}: ${KIND[o.kind].label.toLowerCase()}`} (going home)`
  if (o.name) return o.name
  switch (o.kind) {
    case 'invasion': return `${own(A)} invasion of ${F}`
    case 'offensive': return `${own(A)} offensive against ${F}`
    case 'civil_war': return `Civil war in ${H}`
    case 'occupation': return `${A} in occupied ${H}`
    case 'border': return `${own(A)} forces on the border with ${F}`
    case 'staging': return `${own(A)} staging area in ${s.regions[o.regionIds[0]]?.name ?? H}`
    case 'reinforcement': return `${own(A)} reinforcements for ${s.regions[o.regionIds[0]]?.name ?? H}`
    case 'coalition': return `${own(A)} forces in ${H}`
    case 'air_campaign': return `${own(A)} air strikes on ${s.regions[o.regionIds[0]]?.name ?? F}`
    case 'air_patrol': return `${own(A)} air patrol over ${whereText(s, o)}`
    case 'recon': return `${own(A)} reconnaissance over ${o.seaId ? whereText(s, o) : (F || H)}`
    case 'no_fly': return `No-fly zone over ${H}`
    case 'air_deploy': return `${own(A)} aircraft in ${H}`
    case 'air_defence': return o.hostId === o.ownerId ? `${own(A)} air defence in ${s.regions[o.regionIds[0]]?.name ?? A}` : `${own(A)} air defence in ${H}`
    case 'exclusion': return `${own(A)} exclusion zone in ${whereText(s, o)}`
    case 'sub_patrol': return `${own(A)} submarines in ${whereText(s, o)}`
    case 'peacekeeping': return `${o.org ? `${o.org} peacekeepers` : `${own(A)} peacekeepers`} in ${H}`
    case 'observers': return `${o.org ?? A} observers in ${H}`
    case 'monitoring': return `Ceasefire monitors in ${H}`
    case 'withdrawal_watch': return `Withdrawal monitors in ${H}`
    case 'dmz': return `Demilitarized zone${F ? ` between ${H} and ${F}` : ` in ${H}`}`
    case 'un_admin': return `UN administration of ${whereText(s, o)}`
    case 'corridor': return `Humanitarian zone in ${H}`
    case 'advisory': return `${own(A)} military advisers in ${H}`
    case 'training': return `${own(A)} training mission in ${H}`
    case 'joint': return `Joint operation of ${A}${o.partnerIds[0] ? ` and ${nm(s, o.partnerIds[0])}` : ''}`
    case 'withdrawal': return `${A} withdraws from ${H}`
    default: return `${A}: ${KIND[o.kind].label.toLowerCase()}`
  }
}
