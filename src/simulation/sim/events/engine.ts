import type { EventCategory, HistoryCategory, NewsCategory, NewsImportance, WorldEvent, WorldState } from '@/domain/schemas'
import { doctrineFor } from '@/igpt/doctrines'
import { isAlive } from '@/igpt/context'
import { TICKS_PER_YEAR } from '../../gameDate'
import { pushNews, withArticles } from '../../modules/news'
import { composeBonuses } from '../budget'
import { hash01, nextSimId, round } from '../ids'
import { setBilateralTariff } from '../tradePolicy'
import { ANSWERS, type Turn } from './answers'
import { EVENT_BY_ID, EVENT_DEFS } from './catalog'
import { buildScene, Ctx, months, type Scene } from './context'
import type { EventDef, Pool } from './types'

/**
 * The international events engine.
 *
 * Every few days it looks at the world, weighs what could happen given who
 * is at odds, at war, in debt or short of water, and lets one thing happen.
 * It then follows it: governments answer, effects last and end, projects
 * open. What the player's own government would have to decide is put to the
 * player and does nothing until they agree.
 */
/** Chance of an event per tick (3 days): about six a month. */
const FIRE = 0.6
const DEFS_TRIED = 56
const PAIRS_TRIED = 11
/** Share of rolls that look at the player's own surroundings. */
const FOCUS = 0.25
const MAX_PROPOSALS = 3
const KEEP = 150
/** Share of the damage to relations that is forgotten when it is over. */
const COOLING = 0.6
const YEAR = TICKS_PER_YEAR
const PACT_GAP = Math.round(YEAR * 1.5)

const NEWS: Record<EventCategory, NewsCategory> = { diplomacy: 'diplomacy', military: 'military', politics: 'politics', economy: 'economy', energy: 'resources', conflict: 'international', technology: 'technology', disaster: 'disaster', transport: 'economy', society: 'international' }
const HISTORY: Record<EventCategory, HistoryCategory> = { diplomacy: 'diplomacy', military: 'military', politics: 'government', economy: 'economic_crisis', energy: 'trade', conflict: 'crisis', technology: 'technology', disaster: 'disaster', transport: 'infrastructure', society: 'organization' }
const LOUD: Record<WorldEvent['severity'], NewsImportance> = { minor: 'minor', moderate: 'medium', major: 'major', critical: 'critical' }
export const CATEGORY_LABEL: Record<EventCategory, string> = { diplomacy: 'Diplomacy', military: 'Military and security', politics: 'Politics', economy: 'Economy and finance', energy: 'Energy and resources', conflict: 'Conflicts and crises', technology: 'Technology and espionage', disaster: 'Disasters, health and climate', transport: 'Transport and trade routes', society: 'Institutions and society' }

/** The player decides for their country, unless it runs on autopilot. */
export const playerOf = (s: WorldState): string | null => (s.igpt.autopilot ? null : s.playerEntityId)
const pairKey = (def: string, ids: string[]) => `${def}|${ids.slice(0, 2).sort().join('|')}`
/** A dice of its own for each event, so that what a proposal promises is what
 *  happens when it is accepted. */
const dice = (seed: string) => { let i = 0; return () => hash01(`${seed}#${i++}`) }
const uniq = (l: string[]) => [...new Set(l)]
const alive = (s: WorldState, id: string) => !!s.entities[id] && !!s.sim?.nations[id] && isAlive(s.entities[id])

// ------------------------------------------------------------- candidates
export function pairsOf(scene: Scene, pool: Pool): string[][] {
  const { alive: all, state, borders } = scene
  const ok = (id: string) => alive(state, id)
  const rel = (test: (o: number, a: string, b: string) => boolean) => all.flatMap((e) => e.relations.filter((r) => test(r.opinion, e.id, r.otherEntityId) && ok(r.otherEntityId)).map((r) => [e.id, r.otherEntityId]))
  const byGdp = () => [...all].filter((e) => e.kind === 'country').sort((a, b) => b.economy.gdpUsd - a.economy.gdpUsd)
  switch (pool) {
    case 'one': return all.filter((e) => e.kind === 'country').map((e) => [e.id])
    case 'big': return byGdp().slice(0, 45).map((e) => [e.id])
    case 'border': return [...borders].flatMap(([a, l]) => [...l].filter((b) => ok(b) && ok(a)).map((b) => [a, b]))
    case 'foe': return rel((o) => o < -15)
    case 'friend': return rel((o) => o > 10)
    case 'cool': return rel((o) => o < 12)
    case 'trade': return all.flatMap((e) => { const t = state.sim!.nations[e.id]?.trade; return t ? uniq([...t.importPartners, ...t.exportPartners]).filter(ok).map((id) => [e.id, id]) : [] })
    case 'war': return [...scene.wars].flatMap(([a, l]) => [...l].filter((b) => ok(a) && ok(b)).map((b) => [a, b]))
    case 'power': { const top = byGdp(); return top.slice(0, 22).flatMap((a) => top.filter((b) => b.id !== a.id).map((b) => [a.id, b.id])) }
    case 'aid': { const top = byGdp(); return top.slice(0, 25).flatMap((a) => top.filter((b) => b.economy.gdpUsd < a.economy.gdpUsd * 0.5).map((b) => [a.id, b.id])) }
  }
}

/** How ready a kind of event is to come again, 0-1. */
function fresh(log: Record<string, number>, key: string, turn: number, ticks: number): number {
  const t = log[key]
  return t == null ? 1 : Math.min(1, Math.max(0, (turn - t) / ticks)) ** 1.3
}
/** Too soon for the same countries? */
function tooSoon(log: Record<string, number>, def: EventDef, ids: string[], turn: number): boolean {
  const since = (k: string) => turn - (log[k] ?? -1e9)
  if (since(pairKey(def.id, ids)) < (def.gap ?? 4) * YEAR) return true
  if (ids.length > 1 && ids.slice(0, 2).some((id) => since(`${def.id}|${id}`) < 50)) return true
  if (ids.length > 1 && since(pairKey('any', ids)) < 15) return true
  return def.by === 'both' && ids.length > 1 && since(pairKey('pact', ids)) < PACT_GAP
}
function note(log: Record<string, number>, def: EventDef, ids: string[], turn: number): void {
  log[def.id] = turn
  log[pairKey(def.id, ids)] = turn
  for (const id of ids.slice(0, 2)) log[`${def.id}|${id}`] = turn
  if (ids.length > 1) log[pairKey('any', ids)] = turn
  if (def.by === 'both' && ids.length > 1) log[pairKey('pact', ids)] = turn
}

interface Pick { def: EventDef; ctx: Ctx; score: number }
/** What could happen now, each kind with its likeliest countries. */
function weigh(scene: Scene, rng: () => number, focus: string | null): Pick[] {
  const { state, turn } = scene
  const log = state.sim!.eventLog!
  const recent = state.sim!.events!.filter((e) => turn - e.turn < 10)
  const crowded = new Set(uniq(recent.flatMap((e) => e.ids)).filter((id) => recent.filter((e) => e.ids.includes(id)).length >= 2))
  const catAge: Partial<Record<EventCategory, number>> = {}
  for (const e of recent) catAge[e.category] = (catAge[e.category] ?? 0) + 1
  const me = playerOf(state)
  const asked = state.sim!.events!.filter((e) => e.status === 'proposal').length
  const pools = new Map<Pool, string[][]>()
  const out: Pick[] = []
  const order = [...EVENT_DEFS]
  for (let i = 0; i < DEFS_TRIED; i++) {
    const j = i + Math.floor(rng() * (order.length - i))
    ;[order[i], order[j]] = [order[j], order[i]]
    const def = order[i]
    const f = (def.rate ?? 1) * (0.03 + fresh(log, def.id, turn, 90)) / (1 + (catAge[def.cat] ?? 0) * 0.5)
    let list: string[][]
    if (typeof def.pool === 'string') {
      list = pools.get(def.pool) ?? pairsOf(scene, def.pool)
      pools.set(def.pool, list)
    } else list = def.pool(scene)
    if (focus) list = list.filter((p) => p.includes(focus))
    let best: Pick | null = null
    for (let k = 0; k < PAIRS_TRIED && list.length; k++) {
      const ids = [...list[Math.floor(rng() * list.length)]]
      if (new Set(ids).size !== ids.length || ids.some((id) => crowded.has(id) || !alive(state, id)) || tooSoon(log, def, ids, turn)) continue
      if (me && asked >= MAX_PROPOSALS && decides(def, ids, me)) continue
      const ctx = new Ctx(scene, ids, rng)
      const w = def.when(ctx)
      // Nothing happens without a reason in the state of the world.
      if (!(w > 0) || !Number.isFinite(w) || !ctx.why.length) continue
      const size = Math.log10(Math.max(...ids.slice(0, 2).map((id) => state.entities[id].economy.gdpUsd)) / 1e9)
      const score = f * Math.min(w, 7) * Math.min(1.5, Math.max(0.25, size / 2.6)) * (ids.length > 1 ? Math.max(0.4, fresh(log, pairKey('any', ids), turn, 120)) : 1)
      if (!best || score > best.score) best = { def, ctx, score }
    }
    if (best) out.push(best)
  }
  return out
}
/** Would the player's own government have to decide this? */
const decides = (def: EventDef, ids: string[], me: string) => (def.by === 'a' && ids[0] === me) || (def.by === 'both' && ids.slice(0, 2).includes(me))

// ------------------------------------------------------------- happening
/** Creates one event. Used by the engine, and by tests and tools directly. */
export function spawnEvent(scene: Scene, def: EventDef, found: Ctx, chance: number): WorldEvent {
  const { state, turn } = scene
  const id = nextSimId(state, 'EVT')
  const c = new Ctx(scene, found.ids, dice(id), { ...found.data })
  c.why = found.why
  const [title, body] = def.tell(c)
  const ev: WorldEvent = {
    id, def: def.id, category: def.cat, severity: def.sev, ids: [...found.ids], data: { ...c.data, title: withArticles(title) },
    turn, untilTurn: turn + months(def.months), title: withArticles(title), body: withArticles(body),
    place: withArticles(def.place?.(c) ?? c.region()?.name ?? c.A), why: uniq(found.why).slice(0, 5).map(withArticles), chance: round(chance, 3),
    effects: [], lasting: [], undo: [], status: 'active', answers: [], waiting: [], decideBy: null, shownAt: state.turnsPlayed ?? 0, outcome: null,
  }
  const me = playerOf(state)
  note(state.sim!.eventLog!, def, ev.ids, turn)
  state.sim!.events!.push(ev)
  if (me && decides(def, ev.ids, me)) {
    ev.status = 'proposal'
    ev.decideBy = turn + 30
    ev.waiting = [{ id: me, dueTurn: turn + 30 }]
    const other = ev.ids.slice(0, 2).find((x) => x !== me)
    ev.effects = preview(scene, ev)
    report(state, ev, def.by === 'both' && other ? `${state.entities[other].name} proposes to ${state.entities[me].name}: ${def.name}` : `Decision for the government of ${state.entities[me].name}: ${def.name}`, 'Nothing has been decided yet. The proposal is waiting for an answer under World Events.', 'medium')
    return ev
  }
  begin(scene, ev, def)
  report(state, ev, ev.title, ev.body, LOUD[ev.severity])
  return ev
}

function contextOf(scene: Scene, ev: WorldEvent, seed: string): Ctx {
  const c = new Ctx(scene, [...ev.ids], dice(seed), { ...ev.data })
  c.why = [...ev.why]
  c.span = EVENT_BY_ID[ev.def]?.months ?? 6
  return c
}
/** What a proposal would do, without doing it. */
function preview(scene: Scene, ev: WorldEvent): string[] {
  const c = contextOf(scene, ev, `${ev.id}|run`)
  c.dry = true
  EVENT_BY_ID[ev.def].run(c)
  return uniq(c.effects).map(withArticles)
}

/** The event takes effect, and the governments concerned start thinking. */
function begin(scene: Scene, ev: WorldEvent, def: EventDef): void {
  const { state, turn } = scene
  const c = contextOf(scene, ev, `${ev.id}|run`)
  const before = c.op
  def.run(c)
  ev.data = { ...c.data, ...(c.op < before - 2 ? { hurt: round(before - c.op, 1) } : {}) }
  ev.effects = uniq(c.effects).map(withArticles)
  ev.lasting = c.lasting
  ev.undo = c.undo
  ev.status = 'active'
  ev.untilTurn = turn + months(def.months)
  if (c.settled) { close(state, ev, c.settled); return }
  const me = playerOf(state)
  for (const id of uniq(def.by === 'none' ? ev.ids.slice(0, 2) : def.by === 'a' ? ev.ids.slice(1, 2) : [])) {
    if (!answerList(def, ev, id).some((o) => o !== 'thank' && o !== 'ignore')) continue
    // Decisions are the player's; the others take a few days to a fortnight.
    if (id === me) { ev.decideBy = turn + Math.min(40, months(def.months)); ev.waiting.push({ id, dueTurn: ev.decideBy }) }
    else ev.waiting.push({ id, dueTurn: turn + 1 + Math.floor(hash01(`${ev.id}|${id}`) * 5) })
  }
  if (def.by === 'a' && ev.ids.length > 1 && c.op < before - 6 && (ev.severity === 'major' || ev.severity === 'critical')) takeSides(scene, ev, me)
}
/** The answers this kind of event leaves to one of its countries. */
const answerList = (def: EventDef, ev: WorldEvent, id: string): string[] => ((ev.ids.length > 1 && ev.ids[0] === id ? def.answersA : undefined) ?? def.answers ?? '').split(' ').filter(Boolean)
/** Friends of the country that was wronged speak up. */
function takeSides(scene: Scene, ev: WorldEvent, me: string | null): void {
  const { state, turn } = scene
  const c = contextOf(scene, ev, `${ev.id}|sides`)
  const friends = c.b.relations.filter((r) => r.opinion > 40 && r.otherEntityId !== c.a.id && r.otherEntityId !== me && alive(state, r.otherEntityId)).map((r) => state.entities[r.otherEntityId])
    .filter((e) => c.opinion(e, c.a) < 45).sort((x, y) => y.economy.gdpUsd - x.economy.gdpUsd).slice(0, 2)
  for (const e of friends) {
    const n = c.effects.length
    c.rel(-4, e, c.a)
    c.rel(3, e, c.b)
    ev.answers.push({ id: e.id, opt: 'side_b', text: withArticles(`${e.name} sided with ${c.B}. ${c.effects.slice(n).join(' ')}`), turn })
  }
}

function report(state: WorldState, ev: WorldEvent, headline: string, body: string, importance: NewsImportance): void {
  const def = EVENT_BY_ID[ev.def]
  pushNews(state, state.turn > ev.turn ? state.turn : ev.turn, withArticles(headline), withArticles(body), ev.ids, {
    category: def?.news ?? NEWS[ev.category], importance, historyCategory: HISTORY[ev.category], causes: ev.why, consequences: ev.effects.slice(0, 5),
    locationRegionId: typeof ev.data.region === 'string' && state.regions[ev.data.region] ? ev.data.region : null,
  })
  state.news[state.news.length - 1].worldEventId = ev.id
}

// ------------------------------------------------------------- the answers
export interface EventOption { id: string; label: string; effects: string[] }
/** True while the player has a decision to make about this event. */
export const awaits = (ev: WorldEvent, id: string): boolean => (ev.status === 'proposal' || ev.status === 'active') && ev.waiting.some((w) => w.id === id)

function turnOf(scene: Scene, ev: WorldEvent, id: string, opt: string): Turn {
  const c = contextOf(scene, ev, `${ev.id}|${id}|${opt}`)
  const other = ev.ids.slice(0, 2).find((x) => x !== id) ?? id
  // An outsider deals with the country that was hit.
  const you = ev.ids.slice(0, 2).includes(id) ? other : (ev.ids[1] ?? ev.ids[0])
  return { c, ev, me: scene.state.entities[id], you: scene.state.entities[you] ?? scene.state.entities[id] }
}
function optionIds(scene: Scene, ev: WorldEvent, id: string): string[] {
  if (ev.answers.some((a) => a.id === id) || !alive(scene.state, id)) return []
  if (ev.status !== 'active') return []
  const def = EVENT_BY_ID[ev.def]
  if (!def) return []
  let l: string[]
  if (ev.ids.slice(0, 2).includes(id)) {
    if (def.by === 'both' || (def.by === 'a' && ev.ids[0] === id)) return []
    l = answerList(def, ev, id)
    if (l.length) l.push('ignore')
  } else if (ev.severity === 'minor') l = []
  else if (ev.category === 'disaster') l = ['aid']
  else if (ev.ids.length > 1 && def.by !== 'both') l = ['mediate', 'side_a', 'side_b']
  else l = ev.ids.length === 1 && ['economy', 'conflict', 'politics'].includes(ev.category) ? ['aid'] : []
  return uniq(l).filter((o) => ANSWERS[o] && (ANSWERS[o].when?.(turnOf(scene, ev, id, o)) ?? true))
}

/** What a government can do about an event, each with its consequences. */
export function eventOptions(scene: Scene, ev: WorldEvent, id: string): EventOption[] {
  if (ev.status === 'proposal') {
    if (!awaits(ev, id)) return []
    const both = EVENT_BY_ID[ev.def]?.by === 'both'
    return [
      { id: 'approve', label: both ? 'Agree' : 'Approve', effects: ev.effects },
      ...(both ? [{ id: 'bargain', label: 'Ask for better terms', effects: ['They may agree and pay you a share of the benefit, or walk away.'] }] : []),
      { id: 'reject', label: both ? 'Decline' : 'Reject', effects: [both ? 'Nothing changes, but the other side is a little disappointed.' : 'Nothing changes.'] },
    ]
  }
  return optionIds(scene, ev, id).map((o) => {
    const t = turnOf(scene, ev, id, o)
    t.c.dry = true
    ANSWERS[o].run(t)
    return { id: o, label: withArticles(ANSWERS[o].label(t)), effects: uniq(t.c.effects).map(withArticles) }
  })
}

/** Carries out a government's answer. Returns what happened, or null when
 *  that answer is not possible (any more). */
export function respond(scene: Scene, ev: WorldEvent, id: string, opt: string): string | null {
  const { state, turn } = scene
  const stop = () => { ev.waiting = ev.waiting.filter((w) => w.id !== id) }
  if (ev.status === 'proposal') {
    if (!awaits(ev, id) || !['approve', 'reject', 'bargain'].includes(opt)) return null
    const def = EVENT_BY_ID[ev.def]
    const c = contextOf(scene, ev, `${ev.id}|bargain`)
    const other = ev.ids.slice(0, 2).find((x) => x !== id)
    stop()
    if (opt === 'bargain') {
      if (def.by !== 'both' || !other) return null
      const o = state.entities[other]
      if (c.rng() > 0.45 + c.opinion(o, state.entities[id]) / 200) {
        c.rel(-2)
        return decline(ev, `${o.name} did not accept other terms and withdrew the proposal.`)
      }
      c.pay(o, state.entities[id], Math.min(o.economy.gdpUsd, state.entities[id].economy.gdpUsd) * 0.0003, 'to seal the agreement')
    }
    if (opt === 'reject') {
      if (def.by === 'both') c.rel(-1)
      return decline(ev, def.by === 'both' ? 'The proposal was declined.' : 'The government decided against it.')
    }
    // The world may have moved on since it was proposed.
    if (other && (!alive(state, other) || (scene.wars.get(id)?.has(other) && def.by === 'both' && def.pool !== 'war'))) return decline(ev, 'The proposal had been overtaken by events.')
    ev.turn = turn
    begin(scene, ev, def)
    ev.effects = uniq([...c.effects.map(withArticles), ...ev.effects])
    report(state, ev, ev.title, ev.body, LOUD[ev.severity])
    return `${ev.title}. ${ev.effects.join(' ')}`
  }
  if (!optionIds(scene, ev, id).includes(opt)) return null
  const t = turnOf(scene, ev, id, opt)
  const did = ANSWERS[opt].run(t)
  stop()
  ev.lasting.push(...t.c.lasting)
  ev.undo.push(...t.c.undo)
  const text = withArticles(`${did}. ${uniq(t.c.effects).join(' ')}`.trim())
  ev.answers.push({ id, opt, text, turn })
  if (t.c.settled) close(state, ev, t.c.settled)
  return text
}
function decline(ev: WorldEvent, why: string): string {
  ev.status = 'declined'
  ev.waiting = []
  ev.outcome = withArticles(why)
  return ev.outcome
}

/** An AI government picks the answer that suits it. */
function answerAs(scene: Scene, ev: WorldEvent, id: string): void {
  let best = 'ignore'
  let top = -Infinity
  for (const o of optionIds(scene, ev, id)) {
    const v = ANSWERS[o].ai(turnOf(scene, ev, id, o)) + hash01(`${ev.id}|${id}|${o}|mood`) * 0.35
    if (v > top) { top = v; best = o }
  }
  const text = respond(scene, ev, id, best)
  if (text && best !== 'ignore' && (ev.severity === 'major' || ev.severity === 'critical')) {
    const first = text.slice(0, text.indexOf('. ') < 0 ? text.length : text.indexOf('. ')).replace(/\.$/, '')
    report(scene.state, { ...ev, turn: scene.turn }, first, `In answer to: ${ev.title}. ${text}`, 'minor')
  }
}

// ------------------------------------------------------------- the course
/** Takes back what was only for the time of the event. */
function close(state: WorldState, ev: WorldEvent, outcome: string): void {
  for (const u of ev.undo) {
    const t = state.sim!.nations[u.a]?.trade
    if (!t) continue
    if (u.kind === 'embargo') t.embargoes = t.embargoes.filter((x) => x !== u.b)
    else setBilateralTariff(state, u.a, u.b, Math.max(0, (t.tariffsOn[u.b] ?? 0) - u.v))
  }
  ev.undo = []
  ev.lasting = []
  ev.waiting = []
  ev.status = 'over'
  ev.outcome = withArticles(outcome)
}
/** The player always gets one full turn to answer, however long turns are. */
const unseen = (s: WorldState, ev: WorldEvent, me: string | null) => !!me && awaits(ev, me) && (s.turnsPlayed ?? 0) <= ev.shownAt && s.turn - ev.turn < 400

export function advanceEvents(state: WorldState, turn: number, monthEnd: boolean, rng: () => number): void {
  const sim = state.sim
  if (!sim) return
  sim.events ??= []
  sim.eventLog ??= {}
  let scene: Scene | null = null
  const look = () => (scene ??= buildScene(state, turn))
  const me = playerOf(state)

  for (const ev of [...sim.events]) {
    if (ev.status !== 'active' && ev.status !== 'proposal') continue
    if (ev.ids.slice(0, 2).some((id) => !alive(state, id))) { close(state, ev, 'One of the countries no longer exists.'); continue }
    if (ev.status === 'proposal') {
      if (turn >= (ev.decideBy ?? 0) && !unseen(state, ev, me)) {
        if (me) decline(ev, 'No answer was given in time, and the proposal was dropped.')
        else respond(look(), ev, ev.waiting[0]?.id ?? '', doctrineFor(state.entities[ev.ids[0]]).diplomacy > 0.4 ? 'approve' : 'reject')
      }
      continue
    }
    for (const w of [...ev.waiting]) {
      if (w.dueTurn > turn || ev.status !== 'active') continue
      if (w.id !== me) answerAs(look(), ev, w.id)
      else if (!unseen(state, ev, me)) respond(look(), ev, w.id, 'ignore')
    }
    if (ev.status === 'active' && turn >= ev.untilTurn && !unseen(state, ev, me)) finish(look, ev, turn)
  }

  if (rng() < FIRE) {
    const focus = state.playerEntityId && alive(state, state.playerEntityId) && rng() < FOCUS ? state.playerEntityId : null
    const list = weigh(look(), rng, focus)
    const total = list.reduce((a, p) => a + p.score, 0)
    // In a quiet world less happens.
    if (total > 0 && rng() < Math.min(1, total / 6)) {
      let r = rng() * total
      const p = list.find((x) => (r -= x.score) <= 0) ?? list[list.length - 1]
      spawnEvent(look(), p.def, p.ctx, Math.min(0.95, 1 - (1 - (FIRE * DEFS_TRIED * p.score) / EVENT_DEFS.length / total) ** 10))
    }
  }
  if (monthEnd) settleMonth(state, turn)
}

function finish(look: () => Scene, ev: WorldEvent, turn: number): void {
  const state = look().state
  const def = EVENT_BY_ID[ev.def]
  if (!def?.finish || ev.data.opened) {
    // Quarrels cool with time: most of the damage to relations fades, unless
    // the two are at war by now.
    const c = contextOf(look(), ev, `${ev.id}|end`)
    const hurt = Number(ev.data.hurt ?? 0)
    if (hurt && !c.fighting) {
      ev.data = { ...ev.data, title: '' }
      new Ctx(look(), c.ids, c.rng).rel(hurt * COOLING)
    }
    close(state, ev, ev.outcome ?? (hurt && !c.fighting ? 'It has run its course, and tempers have cooled a little.' : 'It has run its course.'))
    return
  }
  const c = contextOf(look(), ev, `${ev.id}|end`)
  // A war between the partners ends the project.
  if (c.fighting) { close(state, ev, 'War has ended the project.'); return }
  c.span = 24
  const news = def.finish(c)
  ev.data = { ...c.data, opened: 1 }
  ev.effects = uniq([...ev.effects, ...c.effects.map(withArticles)])
  ev.lasting = c.lasting
  if (news) report(state, { ...ev, turn, effects: c.effects.map(withArticles) }, news[0], news[1], ev.severity === 'minor' ? 'minor' : 'medium')
  if (c.lasting.length) { ev.untilTurn = turn + months(24); ev.outcome = withArticles(news?.[0] ?? '') } else close(state, ev, news?.[0] ?? 'It is finished.')
}

/** Lasting effects reach budgets, growth, prices and mood once a month. */
function settleMonth(state: WorldState, turn: number): void {
  const sim = state.sim!
  const KEYS = { growth: 'eventGrowth', inflation: 'eventInflation', cost: 'eventCost', mood: 'eventMood' } as const
  const sum = new Map<string, Record<string, number>>()
  for (const ev of sim.events!) if (ev.status === 'active') for (const l of ev.lasting) {
    const s = sum.get(l.id) ?? {}
    s[KEYS[l.key]] = (s[KEYS[l.key]] ?? 0) + l.v
    sum.set(l.id, s)
  }
  for (const [id, n] of Object.entries(sim.nations)) {
    const s = sum.get(id)
    if (!s && n.bonuses.eventGrowth === undefined && n.bonuses.eventInflation === undefined && n.bonuses.eventCost === undefined && n.bonuses.eventMood === undefined) continue
    for (const k of Object.values(KEYS)) {
      if (s?.[k]) n.bonuses[k] = round(s[k], 3)
      else delete n.bonuses[k]
    }
    composeBonuses(n)
  }
  // Old matters are forgotten, open ones never.
  const done = sim.events!.filter((e) => e.status === 'over' || e.status === 'declined')
  if (sim.events!.length > KEEP) { const drop = new Set(done.slice(0, sim.events!.length - KEEP).map((e) => e.id)); sim.events = sim.events!.filter((e) => !drop.has(e.id)) }
  if (turn % 120 < 10) for (const [k, t] of Object.entries(sim.eventLog!)) {
    const [def, , b] = k.split('|')
    if (turn - t > YEAR * (b ? Math.max(13, EVENT_BY_ID[def]?.gap ?? 0) : 13)) delete sim.eventLog![k]
  }
}
