import type { WorldState } from '@/domain/schemas'
import { rivalryOf } from '@/domain/geopolitics'
import { isAlive } from '@/igpt/context'
import { doctrineFor } from '@/igpt/doctrines'
import { militaryStrength } from '../../modules/military'
import { clamp, round } from '../ids'
import { opinionOf } from '../negotiation'
import { SNAPSHOT_FIELDS } from '../rankings'
import { atWarTogether, deterred, nearness, relationLevel } from '../relations'
import { dossier, mutual, pairTrend, territorialIssue, trustBetween, watchedOpinions } from './record'

/** The state of the world as an analyst would put it: who is at odds, who
 *  stands together, who is rising and who stands alone. Read from the
 *  simulation each time; nothing here is stored or made up. */
export interface PairLine { a: string; b: string; value: number; trend: number | null; why: string[] }
export interface CountryLine { id: string; value: number; label: string; why: string[]; with?: string[] }
export interface AllianceLine { id: string; name: string; memberIds: string[]; strengthShare: number; cohesion: number; why: string[] }
export interface RegionLine { region: string; verdict: string; top: { id: string; share: number }[]; note: string }
export interface WorldPicture {
  hostile: PairLine[]; friendly: PairLine[]; alliances: AllianceLine[]; deteriorating: CountryLine[]; emerging: CountryLine[]
  confrontations: PairLine[]; rivalries: PairLine[]; isolated: CountryLine[]; balance: RegionLine[]
}

/** How likely two countries are to come to blows, 0-100, with the reasons. */
export function confrontationRisk(s: WorldState, a: string, b: string): { value: number; why: string[] } {
  const A = s.entities[a]
  const B = s.entities[b]
  if (!A || !B) return { value: 0, why: [] }
  if (atWarTogether(s, a, b)) return { value: 100, why: ['they are at war'] }
  const op = mutual(s, a, b)
  const parts: [number, string][] = []
  const near = nearness(A, B)
  parts.push([clamp(-op - 15, 0, 85) * 0.5 * (0.45 + near * 0.55), `relations: ${relationLevel(op).toLowerCase()} (${Math.round(op)})`])
  const c = Object.values(s.sim?.crises ?? {}).find((x) => x.status === 'active' && x.partyIds.includes(a) && x.partyIds.includes(b))
  if (c) parts.push([10 + c.escalation * 0.35, `an open crisis at ${Math.round(c.escalation)}/100`])
  const land = territorialIssue(s, a, b)
  if (land.serious) parts.push([land.soft ? 9 : 14, land.text])
  const mob = Math.max(A.military.mobilizationLevel, B.military.mobilizationLevel)
  if (mob > 45 && op < 0) parts.push([(mob - 45) * 0.35 * near, `${(A.military.mobilizationLevel >= B.military.mobilizationLevel ? A : B).name} has mobilised`])
  const t = trustBetween(s, a, b)
  if (t < 30) parts.push([(30 - t) * 0.3, `almost no trust (${Math.round(t)}/100)`])
  const hot = doctrineFor(A).aggression + doctrineFor(B).aggression
  parts.push([(hot - 0.8) * 10, 'leaders ready to use force'])
  if (deterred(s, a, b) && deterred(s, b, a)) parts.push([-6, ''])
  return { value: Math.round(clamp(parts.reduce((x, [v]) => x + v, 0), 0, 97)), why: parts.filter(([v, w]) => v >= 3 && w).sort((x, y) => y[0] - x[0]).map(([, w]) => w) }
}

/** Share of a region's weight: output and arms, half each. */
export function regionalShares(s: WorldState): Map<string, { id: string; share: number }[]> {
  const by = new Map<string, { id: string; gdp: number; arms: number }[]>()
  for (const e of Object.values(s.entities)) {
    if (!isAlive(e)) continue
    const k = (e as { subregion?: string }).subregion
    if (!k) continue
    by.set(k, [...(by.get(k) ?? []), { id: e.id, gdp: e.economy.gdpUsd, arms: militaryStrength(e) }])
  }
  return new Map([...by].map(([k, l]) => {
    const g = l.reduce((a, x) => a + x.gdp, 0) || 1
    const m = l.reduce((a, x) => a + x.arms, 0) || 1
    return [k, l.map((x) => ({ id: x.id, share: round(((x.gdp / g) + (x.arms / m)) * 50, 1) })).sort((x, y) => y.share - x.share)]
  }))
}

const field = (row: number[] | undefined, f: (typeof SNAPSHOT_FIELDS)[number]) => row?.[SNAPSHOT_FIELDS.indexOf(f)] ?? 0
/** Growth in weight since about two years ago, in the region and the world. */
function rising(s: WorldState, shares: Map<string, { id: string; share: number }[]>): CountryLine[] {
  const snaps = s.sim?.snapshots ?? []
  const then = snaps.find((x) => s.turn - x.turn <= 250) ?? snaps[0]
  if (!then || s.turn - then.turn < 30) return []
  const world = (f: 'gdp' | 'strength', now: boolean) => Object.keys(then.rows).reduce((a, id) => a + (now ? (f === 'gdp' ? (s.entities[id]?.economy.gdpUsd ?? 0) : s.entities[id] && isAlive(s.entities[id]) ? militaryStrength(s.entities[id]) : 0) : field(then.rows[id], f)), 0) || 1
  const g0 = world('gdp', false); const g1 = world('gdp', true); const m0 = world('strength', false); const m1 = world('strength', true)
  const out: CountryLine[] = []
  for (const [region, l] of shares) for (const [i, x] of l.slice(0, 4).entries()) {
    const row = then.rows[x.id]
    const e = s.entities[x.id]
    if (!row || !e || field(row, 'gdp') <= 0 || e.economy.gdpUsd < 4e10) continue
    const eco = (e.economy.gdpUsd / g1) / (field(row, 'gdp') / g0) - 1
    const arm = field(row, 'strength') > 0 ? (militaryStrength(e) / m1) / (field(row, 'strength') / m0) - 1 : 0
    // Arms alone make no power, and the one already on top is not emerging.
    const v = clamp(eco, -0.5, 1) * 100 + clamp(arm, -0.5, 0.6) * 25
    if (v < 1.2 || eco < -0.01 || (i === 0 && x.share >= 45)) continue
    out.push({ id: x.id, value: round(v, 1), label: `${i === 0 ? 'Leading' : ['Second', 'Third', 'Fourth'][i - 1]} power in ${region}`, why: [`share of the world economy ${eco >= 0 ? 'up' : 'down'} ${Math.abs(eco * 100).toFixed(1)}%`, `share of world military strength ${arm >= 0 ? 'up' : 'down'} ${Math.abs(arm * 100).toFixed(1)}%`, `${x.share}% of its region's weight`] })
  }
  return out.sort((a, b) => b.value - a.value).slice(0, 8)
}

/** How alone a country stands, 0-100. */
export function isolation(s: WorldState, id: string, sanctionsOn: Map<string, number>, views?: Map<string, [number, number]>): { value: number; why: string[] } {
  const e = s.entities[id]
  const [num, den] = (views ?? worldViews(s)).get(id) ?? [0, 1]
  const view = num / den
  const against = sanctionsOn.get(id) ?? 0
  const allies = new Set(e.allianceIds.flatMap((t) => (s.treaties[t]?.active ? s.treaties[t].memberIds : []))).size
  const clubs = Object.values(s.sim?.orgs ?? {}).filter((o) => o.active && o.kind !== 'global' && o.memberIds.includes(id)).length
  const value = clamp(22 - view * 1.3 + Math.min(30, against * 3) + (allies > 1 ? -12 : 8) - Math.min(15, clubs * 4), 0, 100)
  const why = [`the average view of it abroad is ${Math.round(view)}`, ...(against ? [`${against} ${against === 1 ? 'country has' : 'countries have'} sanctions on it`] : []), ...(allies > 1 ? [] : ['no ally is bound to defend it']), ...(clubs ? [] : ['it belongs to no regional organization'])]
  return { value: Math.round(value), why }
}
/** What the world thinks of each country, weighted by the size of who thinks it. */
function worldViews(s: WorldState): Map<string, [number, number]> {
  const out = new Map<string, [number, number]>()
  const alive = Object.values(s.entities).filter(isAlive)
  const total = alive.reduce((a, e) => a + Math.sqrt(e.economy.gdpUsd), 0)
  for (const e of alive) out.set(e.id, [0, Math.max(1, total - Math.sqrt(e.economy.gdpUsd))])
  for (const e of alive) for (const r of e.relations) { const o = out.get(r.otherEntityId); if (o) o[0] += r.opinion * Math.sqrt(e.economy.gdpUsd) }
  return out
}
const sanctionCount = (s: WorldState) => { const m = new Map<string, number>(); for (const x of Object.values(s.sanctions)) m.set(x.targetId, (m.get(x.targetId) ?? 0) + 1); return m }

export function worldPicture(s: WorldState): WorldPicture {
  const alive = Object.values(s.entities).filter(isAlive)
  const pairs = Object.entries(watchedOpinions(s)).map(([k, v]) => { const [a, b] = k.split('|'); return { a, b, v, w: Math.log10((s.entities[a].economy.gdpUsd * s.entities[b].economy.gdpUsd) ** 0.5) } })
  const short = (a: string, b: string, bad: boolean) => {
    const d = dossier(s, a, b)
    return (bad
      ? [...(atWarTogether(s, a, b) ? ['at war'] : []), ...(d.rivalry ? [d.rivalry.split('; ')[0]] : []), ...(d.dispute && !/disput|claim/.test(d.rivalry?.split('; ')[0] ?? '') ? [`dispute: ${d.dispute}`] : []), ...d.sanctions, `trust ${d.trust}/100`]
      : [...d.treaties.slice(0, 2), ...d.interests.slice(0, 1), `trust ${d.trust}/100`]).slice(0, 3)
  }
  const line = (p: { a: string; b: string; v: number }, bad: boolean): PairLine => ({ a: p.a, b: p.b, value: p.v, trend: pairTrend(s, p.a, p.b), why: short(p.a, p.b, bad) })
  const hostile = [...pairs].filter((p) => p.v <= -40).sort((x, y) => x.v - y.v || y.w - x.w).slice(0, 10).map((p) => line(p, true))
  const friendly = [...pairs].filter((p) => p.v >= 40).sort((x, y) => y.v + y.w * 4 - x.v - x.w * 4).slice(0, 8).map((p) => line(p, false))

  // Alliances: defence pacts and the organizations that promise defence.
  const worldArms = alive.reduce((a, e) => a + militaryStrength(e), 0) || 1
  const groups = new Map<string, { id: string; name: string; ids: string[] }>()
  for (const o of Object.values(s.sim?.orgs ?? {})) if (o.active && (o.kind === 'defense' || o.kind === 'security')) groups.set(o.id, { id: o.id, name: o.name, ids: o.memberIds })
  for (const t of Object.values(s.treaties)) if (t.active && t.type === 'defense_pact' && t.memberIds.length === 2) groups.set(t.id, { id: t.id, name: t.memberIds.map((x) => s.entities[x]?.name ?? x).join('–'), ids: t.memberIds })
  const alliances = [...groups.values()].map((g) => {
    const ids = g.ids.filter((x) => s.entities[x] && isAlive(s.entities[x]))
    let sum = 0
    let n = 0
    let low: { a: string; b: string; v: number } | null = null
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) { const v = mutual(s, ids[i], ids[j]); sum += v; n++; if (!low || v < low.v) low = { a: ids[i], b: ids[j], v } }
    const cohesion = Math.round(clamp(50 + (n ? sum / n : 0) * 0.7, 0, 100))
    const share = round((ids.reduce((a, x) => a + militaryStrength(s.entities[x]), 0) / worldArms) * 100, 1)
    return { id: g.id, name: g.name, memberIds: ids, strengthShare: share, cohesion, why: [`${ids.length} members with ${share}% of the world's military strength`, ...(low && low.v < -5 ? [`weak point: ${s.entities[low.a].name} and ${s.entities[low.b].name} (${Math.round(low.v)})`] : [])] }
  }).filter((g) => g.memberIds.length > 1).sort((a, b) => b.strengthShare * (b.cohesion / 100) - a.strengthShare * (a.cohesion / 100)).slice(0, 8)

  // Who is losing friends.
  const first = s.sim?.geo?.trend[0]
  const loss = new Map<string, { v: number; who: [string, number][] }>()
  if (first && s.turn - first.turn >= 20) for (const p of pairs) {
    const d = p.v - (first.op[`${p.a}|${p.b}`] ?? 0)
    if (d > -6) continue
    for (const [x, y] of [[p.a, p.b], [p.b, p.a]]) { const l = loss.get(x) ?? { v: 0, who: [] }; l.v += d * (0.5 + Math.sqrt(s.entities[y].economy.gdpUsd / 1e12) * 0.5); l.who.push([y, d]); loss.set(x, l) }
  }
  const deteriorating = [...loss].sort((a, b) => a[1].v - b[1].v).slice(0, 8).map(([id, l]) => { const who = l.who.sort((a, b) => a[1] - b[1]); return { id, value: Math.round(l.v), label: `${who.length} ${who.length === 1 ? 'relationship has' : 'relationships have'} worsened`, why: who.slice(0, 3).map(([x, d]) => `${s.entities[x].name} ${d}`), with: who.slice(0, 3).map(([x]) => x) } })

  // Confrontations to come (wars already being fought are not news here).
  const risky = pairs.filter((p) => p.v <= -20 && !atWarTogether(s, p.a, p.b)).map((p) => ({ p, r: confrontationRisk(s, p.a, p.b) })).filter((x) => x.r.value >= 25).sort((x, y) => y.r.value - x.r.value).slice(0, 10)
  const confrontations = risky.map(({ p, r }) => ({ a: p.a, b: p.b, value: r.value, trend: pairTrend(s, p.a, p.b), why: r.why.slice(0, 3) }))

  const rivalries = [...(s.sim?.order?.rivalries ?? [])].filter((r) => s.entities[r.a] && s.entities[r.b]).sort((x, y) => y.heat - x.heat || opinionOf(s, x.a, x.b) - opinionOf(s, y.a, y.b)).slice(0, 10)
    .map((r) => ({ a: r.a, b: r.b, value: Math.round(r.heat), trend: pairTrend(s, r.a, r.b), why: [rivalryOf(r.a, r.b)?.causes[0] ?? r.why, ...(r.raceSince != null ? ['an arms race is under way'] : [])] }))

  const on = sanctionCount(s)
  const views = worldViews(s)
  const isolated = alive.map((e) => ({ e, i: isolation(s, e.id, on, views) })).filter((x) => x.i.value >= 30 && (on.has(x.e.id) || (views.get(x.e.id)?.[0] ?? 0) / (views.get(x.e.id)?.[1] ?? 1) <= -1) && x.e.population.total > 1e6).sort((x, y) => y.i.value - x.i.value).slice(0, 8).map(({ e, i }) => ({ id: e.id, value: i.value, label: 'Isolation', why: i.why }))

  const shares = regionalShares(s)
  const balance = [...shares].filter(([, l]) => l.length >= 3).map(([region, l]) => {
    const [x, y] = l
    const hostileTop = mutual(s, x.id, y.id) <= -15
    const verdict = x.share >= 55 ? `Dominated by ${s.entities[x.id].name}` : x.share - y.share < 10 ? (hostileTop ? 'Contested' : 'Balanced') : `Led by ${s.entities[x.id].name}`
    const sum = l.reduce((a, z) => a + z.share ** 2, 0)
    return { region, verdict, top: l.slice(0, 4), note: hostileTop ? `${s.entities[x.id].name} and ${s.entities[y.id].name} are at odds (${Math.round(mutual(s, x.id, y.id))}).` : sum > 5000 ? 'The others could not stand up to it together.' : 'No single power can act against all the others.' }
  }).sort((a, b) => a.region.localeCompare(b.region))
  return { hostile, friendly, alliances, deteriorating, emerging: rising(s, shares), confrontations, rivalries, isolated, balance }
}

// ------------------------------------------------------------------ map
/** Weight of `id` in every other country, 0-100: power, nearness, trade, treaties, money. */
export function influenceOver(s: WorldState, by: string, on: string): number {
  const B = s.entities[by]
  const O = s.entities[on]
  if (!B || !O || by === on) return 0
  const n = s.sim?.nations[on]
  const size = clamp(Math.log10(Math.max(1, B.economy.gdpUsd / Math.max(1e8, O.economy.gdpUsd))) * 14 + Math.log10(Math.max(1, militaryStrength(B) / Math.max(1, militaryStrength(O)))) * 8, 0, 40)
  const inn = n?.trade.importPartners.indexOf(by) ?? -1
  const out = n?.trade.exportPartners.indexOf(by) ?? -1
  const ties = (inn >= 0 ? 12 - inn * 1.5 : 0) + (out >= 0 ? 12 - out * 1.5 : 0) + (n?.power?.ties[by] ?? 0) * 0.25 + (s.sim?.order?.influence[on]?.[by] ?? 0) * 0.15
  return Math.round(clamp(size * nearness(B, O) + ties + opinionOf(s, on, by) * 0.15, 0, 100))
}
