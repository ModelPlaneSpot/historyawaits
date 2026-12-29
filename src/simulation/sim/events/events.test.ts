import { describe, expect, it } from 'vitest'
import type { WorldEvent, WorldState } from '@/domain/schemas'
import { WorldState as WorldStateSchema } from '@/domain/schemas'
import { TICKS_PER_YEAR } from '../../gameDate'
import { advanceTurns } from '../../engine/turnEngine'
import { applyDeclareWar, applyLaunchOffensive } from '../../modules/war'
import { applySignTreaty } from '../../modules/diplomacy'
import { startCrisis } from '../crises'
import { startEpidemic } from '../epidemics'
import { recordHistory } from '../history'
import { edit, game, nat, parse, say, seeded } from '../testkit'
import { ANSWERS } from './answers'
import { advanceEvents, awaits, buildScene, Ctx, EVENT_BY_ID, EVENT_DEFS, eventOptions, pairsOf, respond, spawnEvent } from './index'

const start = edit(advanceTurns(game('DEU'), 30, seeded(3)), (d) => { d.sim!.events = []; d.sim!.eventLog = {}; advanceEvents(d, d.turn, true, () => 0.99) })
const candidates = (s: WorldState, id: string) => { const sc = buildScene(s, s.turn); const d = EVENT_BY_ID[id]; return typeof d.pool === 'string' ? pairsOf(sc, d.pool) : d.pool(sc) }
/** Makes an event happen between two countries, whatever the dice say. */
const happen = (d: WorldState, id: string, ...ids: string[]): WorldEvent => { const sc = buildScene(d, d.turn); const c = new Ctx(sc, ids, seeded(1)); EVENT_BY_ID[id].when(c); return spawnEvent(sc, EVENT_BY_ID[id], c, 0.1) }
/** Neighbours that are no working country take no part. */
it('leaves holders of land without a government out of the neighbourhood', () => {
  const s = structuredClone(game('DEU'))
  expect(buildScene(s, s.turn).borders.get('DEU')!.has('POL')).toBe(true)
  delete s.sim!.nations.POL
  const b = buildScene(s, s.turn).borders
  expect(b.has('POL')).toBe(false)
  expect(b.get('DEU')!.has('POL')).toBe(false)
})
const opinion = (s: WorldState, a: string, b: string, v?: number) => { const l = [s.entities[a].relations.find((r) => r.otherEntityId === b), s.entities[b].relations.find((r) => r.otherEntityId === a)]; if (v !== undefined) for (const r of l) if (r) r.opinion = v; return l[0]?.opinion ?? 0 }

/** Would the conditions allow it, for a reason? */
const likely = (sc: ReturnType<typeof buildScene>, id: string, ids: string[]) => { const c = new Ctx(sc, [...ids], seeded(1)); return EVENT_BY_ID[id].when(c) > 0 && c.why.length > 0 }
/** Everything an event may change, for comparison. */
const prints = new WeakMap<WorldState, string>()
const print = (s: WorldState): string => { let p = prints.get(s); if (!p) prints.set(s, (p = JSON.stringify([s.entities, s.sim!.nations, s.treaties, s.wars, s.sanctions, s.sim!.markets, s.sim!.orgs, s.sim!.disruptions, s.sim!.epidemics, s.sim!.crises, s.sim!.conferences, s.sim!.movements]))); return p }

/** A world with everything going wrong and right at once. */
const eventful = edit(start, (d) => {
  // Two large economies side by side, the smaller one growing faster.
  { const [x, y] = Object.values(d.entities).sort((a, b) => b.economy.gdpUsd - a.economy.gdpUsd).slice(3, 5); y.economy.gdpUsd = x.economy.gdpUsd * 0.99; y.economy.growthRatePct = x.economy.growthRatePct + 1 }
  const sim = d.sim!
  applyDeclareWar(d, 'RUS', 'EST', 0)
  applyDeclareWar(d, 'IRN', 'IRQ', 0)
  applyDeclareWar(d, 'ETH', 'ERI', 0)
  applyDeclareWar(d, 'SAU', 'YEM', d.turn - 5)
  applyDeclareWar(d, 'BFA', 'MLI', 0)
  Object.values(d.wars).find((w) => w.active && w.defenderIds.includes('MLI'))!.isCivilWar = true
  applyDeclareWar(d, 'AZE', 'ARM', 0)
  Object.assign(Object.values(d.wars).find((w) => w.active && w.defenderIds.includes('ARM'))!, { active: false, endTurn: d.turn + 20 })
  d.turn += 60
  const wars = Object.values(d.wars).filter((w) => w.active && !w.isCivilWar)
  for (const w of wars) { w.lastTalksTurn = d.turn - 5; w.lastCaptureTurn = d.turn - 50; w.warScore = 45; w.front = { ...(w.front ?? {}), weariness: Object.fromEntries([...w.attackerIds, ...w.defenderIds].map((x) => [x, 80])) } as never }
  const truce = wars.find((w) => w.attackerIds.includes('IRN'))!
  truce.ceasefireUntil = d.turn + 50
  applySignTreaty(d, 'TUR', 'USA', 'military_base', 0)
  Object.values(d.treaties).find((t) => t.type === 'military_base' && t.memberIds.includes('TUR'))!.base = { hostId: 'TUR', operatorId: 'USA' } as never
  applySignTreaty(d, 'POL', 'JPN', 'trade_agreement', 0)
  for (const [a, b, v] of [['TUR', 'USA', -20], ['HUN', 'USA', -40], ['HUN', 'DEU', -30], ['POL', 'JPN', 10], ['SRB', 'AUT', 30], ['IND', 'PAK', -70], ['UKR', 'USA', 80], ['GRC', 'TUR', -45], ['CHN', 'JPN', -40], ['VNM', 'IND', 80], ['VNM', 'CHN', -60], ['FRA', 'BEL', 70], ['GEO', 'USA', 60], ['USA', 'NER', -30], ['RUS', 'NER', 40], ['RUS', 'USA', -60]] as const) opinion(d, a, b, v)
  const log = (category: 'election' | 'leadership', title: string, id: string) => recordHistory(d, { turn: d.turn - 2, category, importance: 'major', entityIds: [id], title, description: title })
  log('election', 'Someone Wins Election in Poland', 'POL')
  log('election', 'Someone Wins Election in Mali', 'MLI')
  log('leadership', 'Military Coup in Niger: New Leader Takes Power', 'NER')
  log('leadership', 'King of Saudi Arabia Dies, Heir Succeeds', 'SAU')
  startCrisis(d, 'border_dispute', ['IND', 'PAK'], d.turn, 'A dispute.', ['Old claims'], 70)
  startEpidemic(d, 'NGA', d.turn, { name: 'influenza', r0: 2, ifr: 0.005 })
  for (const m of Object.values(sim.markets)) m.price = 1.5
  for (const id of ['ITA', 'ARG', 'EGY', 'PAK', 'NGA', 'MLI', 'PER', 'TUN', 'POL']) {
    const n = sim.nations[id]
    const e = d.entities[id]
    e.government.stability = 25; e.population.unrest = 60; e.economy.debtToGdpPct = 130; e.economy.growthRatePct = -3; e.economy.inflationPct = 30
    n.politics.approval = 20; n.politics.corruption = 70
    n.trade.foreignReservesUsd = n.trade.importsUsd / 12
    n.trade.shortage = n.trade.cons.map((x) => x * 0.2)
    if (n.finance) { n.finance.rating = 20; n.finance.badLoansPct = 15; n.finance.bankCapitalPct = 6; n.finance.fxHistory = Array(13).fill(n.finance.fx * 0.6); n.finance.defaultTurn = d.turn - 3 }
    if (n.climate) { n.climate.waterStress = 80; n.climate.droughtUntil = id === 'NGA' ? d.turn + 30 : null }
    if (n.society) n.society.immigrationPolicy = 25
    e.government.electionDueTurn = d.turn + 20
  }
  for (const p of d.entities.PER.parties) p.ideology.economicLeft = 60
  for (const p of d.entities.PER.parties) p.ideology.nationalism = 70
  sim.nations.PER.trade.prod[0] = 20
  sim.nations.TUR.culture!.visitorsM = sim.nations.TUR.culture!.visitors0 * 0.6
  sim.nations.TUR.society!.refugees.SYR = 900000
  sim.nations.TUR.society!.immigrationPolicy = 20
  d.entities.IND.economy.gdpUsd = d.entities.GBR.economy.gdpUsd * 1.01
  d.entities.IND.economy.growthRatePct = 7
  // What went before, for events that follow from others.
  const t = d.turn - 4
  const pair = (k: string, a: string, b: string, at = t) => { const p = [a, b].sort(); for (const key of [`${k}|${p[0]}|${p[1]}`, `${k}|${a}`, `${k}|${b}`, k]) sim.eventLog![key] = at }
  pair('ambassador_recall', 'IND', 'PAK', d.turn - 100); pair('ambassador_recall', 'SRB', 'AUT', d.turn - 60)
  pair('border_buildup', 'IND', 'PAK'); pair('data_breach', 'FRA', 'FRA'); pair('spy_arrest', 'POL', 'RUS'); pair('expulsion', 'GRC', 'TUR'); pair('offshore_gas', 'GRC', 'TUR'); pair('mining_rights', 'USA', 'PER')
  pair('nationalization', 'PER', 'USA'); pair('currency_crisis', 'EGY', 'EGY'); pair('earthquake', 'TUN', 'TUN'); pair('flood', 'PAK', 'PAK'); pair('border_clash', 'AUT', 'SRB')
  pair('summit_breakdown', 'POL', 'RUS')
})
/** The same world half a year on, for the seasons. */
const later = edit(eventful, (d) => {
  // No outbreak yet, and one region asks for a vote, whatever chance brought before.
  d.sim!.epidemics = []
  d.sim!.movements!.find((m) => m.status === 'active' && m.countryId === 'GBR')!.demandTurn = d.turn
  d.turn = Math.ceil(d.turn / 120) * 120 + 60; for (const k of Object.keys(d.sim!.eventLog!)) d.sim!.eventLog![k] += d.turn - eventful.turn })

describe('the catalogue of 200 events', () => {
  it('has every one of the 200, once, fully described', () => {
    expect(EVENT_DEFS.map((d) => d.no)).toEqual(Array.from({ length: 200 }, (_, i) => i + 1))
    expect(new Set(EVENT_DEFS.map((d) => d.id)).size).toBe(200)
    expect(new Set(EVENT_DEFS.map((d) => d.name)).size).toBe(200)
    for (const d of EVENT_DEFS) for (const o of `${d.answers ?? ''} ${d.answersA ?? ''}`.split(' ').filter(Boolean)) expect(ANSWERS[o], `${d.id}: ${o}`).toBeTruthy()
  })

  it('makes each of them happen for reasons, with consequences and answers that work', () => {
    const missing: string[] = []
    const broken: string[] = []
    for (const def of EVENT_DEFS) {
      let done = false
      for (const world of [eventful, later, start]) {
        const sc = buildScene(world, world.turn)
        const list = candidates(world, def.id).filter((p) => new Set(p).size === p.length && p.every((id) => world.sim!.nations[id] && world.entities[id].territoryRegionIds.length))
        const step = Math.max(1, Math.floor(list.length / 6000))
        const ids = list.find((p, i) => i % step === 0 && likely(sc, def.id, p))
        if (!ids) continue
        done = true
        const s = structuredClone(world)
        s.igpt.autopilot = true
        const ev = happen(s, def.id, ...ids)
        const say = (m: string) => broken.push(`${def.id} ${ids.join(',')}: ${m}`)
        if (print(world) === print(s) && !ev.lasting.length) say('changed nothing')
        if (!ev.effects.length) say('no consequences')
        if (!ev.why.length) say('no reasons')
        if (!ev.place) say('no place')
        const texts = [ev.title, ev.body, ev.place, ...ev.why, ...ev.effects]
        for (const t of texts) if (/undefined|NaN|Infinity|null|\[object|\b[Tt]he the\b| {2}/.test(t)) say(`text: ${t}`)
        for (const id of ev.ids.slice(0, 2)) for (const o of eventOptions(buildScene(s, s.turn), ev, id)) {
          if (!o.label || !o.effects.length || /undefined|NaN/.test(`${o.label} ${o.effects.join(' ')}`)) say(`answer ${o.id}: ${o.label} ${o.effects.join(' ')}`)
        }
        if (def.finish && ev.status === 'active') {
          ev.untilTurn = s.turn; ev.waiting = []
          const n = ev.effects.length
          advanceEvents(s, s.turn, false, () => 0.99)
          if (ev.effects.length <= n && def.id !== 'arbitration') say('opened without effect')
          if (!ev.outcome) say('no outcome')
        }
        break
      }
      if (!done) missing.push(def.id)
    }
    expect(broken).toEqual([])
    expect(missing).toEqual([])
  }, 120000)
})

describe('decisions of the player', () => {
  it('are proposals first: nothing happens until the player agrees, and then exactly what was promised', () => {
    const s = edit(start, (d) => { opinion(d, 'FRA', 'DEU', 50) })
    const asked = edit(s, (d) => { happen(d, 'railway', 'FRA', 'DEU') })
    const ev = asked.sim!.events![0]
    expect(ev.status).toBe('proposal')
    expect(awaits(ev, 'DEU')).toBe(true)
    expect(opinion(asked, 'FRA', 'DEU')).toBe(50)
    expect(asked.entities.DEU).toEqual(s.entities.DEU)
    expect(asked.news.at(-1)).toMatchObject({ worldEventId: ev.id })
    expect(asked.news.at(-1)!.headline).toMatch(/proposes to Germany/)
    expect(eventOptions(buildScene(asked, asked.turn), ev, 'DEU').map((o) => o.id)).toEqual(['approve', 'bargain', 'reject'])

    const yes = edit(asked, (d) => { respond(buildScene(d, d.turn), d.sim!.events![0], 'DEU', 'approve') })
    expect(yes.sim!.events![0]).toMatchObject({ status: 'active', waiting: [], effects: ev.effects })
    expect(yes.sim!.events![0].lasting.length).toBe(2)
    expect(opinion(yes, 'FRA', 'DEU')).toBeGreaterThan(50)

    const no = edit(asked, (d) => { respond(buildScene(d, d.turn), d.sim!.events![0], 'DEU', 'reject') })
    expect(no.sim!.events![0].status).toBe('declined')
    expect(no.sim!.events![0].lasting).toEqual([])
    expect(no.entities.DEU.economy).toEqual(s.entities.DEU.economy)
  })

  it('never carries out a decision of the player\'s government on its own, except on autopilot', () => {
    const own = EVENT_DEFS.filter((d) => d.by !== 'none')
    for (const def of own.filter((_, i) => i % 6 === 0)) {
      const list = candidates(start, def.id).filter((p) => p[0] === 'DEU').slice(0, 1)
      if (!list.length) continue
      const s = edit(start, (d) => { happen(d, def.id, ...list[0]) })
      expect(s.sim!.events![0].status, def.id).toBe('proposal')
    }
    const auto = edit(start, (d) => { d.igpt.autopilot = true; happen(d, 'railway', 'FRA', 'DEU') })
    expect(auto.sim!.events![0].status).toBe('active')
  })

  it('waits for the player for one full turn, however long turns are', () => {
    const hit = edit(start, (d) => { d.turnsPlayed = 4; opinion(d, 'RUS', 'DEU', -60); happen(d, 'gas_cut', 'RUS', 'DEU') })
    const ev = hit.sim!.events![0]
    expect(ev.status).toBe('active')
    expect(awaits(ev, 'DEU')).toBe(true)
    const opts = eventOptions(buildScene(hit, hit.turn), ev, 'DEU')
    expect(opts.map((o) => o.id)).toEqual(expect.arrayContaining(['talks', 'alternative', 'pressure', 'broker', 'ignore']))
    // The turn it happened in goes on for a long time: still open.
    const same = edit(hit, (d) => { d.turn += 200; advanceEvents(d, d.turn, true, () => 0.99) })
    expect(awaits(same.sim!.events![0], 'DEU')).toBe(true)
    // The player ended a turn without an answer.
    const passed = edit(same, (d) => { d.turnsPlayed = 5; d.turn += 1; advanceEvents(d, d.turn, true, () => 0.99) })
    expect(passed.sim!.events![0].waiting).toEqual([])
    expect(passed.sim!.events![0].answers.find((a) => a.id === 'DEU')?.opt).toBe('ignore')
  })

  it('answers count: other suppliers cut the damage, and one answer is enough', async () => {
    const hit = edit(start, (d) => { nat(d).politics.seats = {}; opinion(d, 'RUS', 'DEU', -60); happen(d, 'gas_cut', 'RUS', 'DEU') })
    const id = hit.sim!.events![0].id
    const drag = (s: WorldState) => s.sim!.events![0].lasting.find((l) => l.id === 'DEU' && l.key === 'growth')!.v
    expect(drag(hit)).toBeLessThan(-0.2)
    const { r } = await say(`event response ${id} alternative`, hit)
    expect(r.ok, r.message).toBe(true)
    expect(drag(r.state)).toBeCloseTo(drag(hit) * 0.45, 2)
    expect(r.state.sim!.events![0].answers.at(-1)).toMatchObject({ id: 'DEU', opt: 'alternative' })
    const again = await say(`event response ${id} ration`, r.state)
    expect(again.r.ok).toBe(false)
    // The words on the button work too.
    const typed = await say('Find other suppliers', hit)
    expect(typed.r.ok, typed.r.message).toBe(true)
    expect(typed.r.state.sim!.events![0].answers.at(-1)?.opt).toBe('alternative')
  })

  it('shows what each answer does without doing it', () => {
    const s = edit(start, (d) => { opinion(d, 'RUS', 'DEU', -60); happen(d, 'gas_cut', 'RUS', 'DEU'); happen(d, 'railway', 'FRA', 'DEU') })
    const before = JSON.stringify(s)
    for (const ev of s.sim!.events!) for (const o of eventOptions(buildScene(s, s.turn), ev, 'DEU')) expect(o.effects.length, o.id).toBeGreaterThan(0)
    expect(JSON.stringify(s)).toBe(before)
  })
})

describe('the course of events', () => {
  it('brings lasting effects into the economy and takes them out again', () => {
    const s = edit(start, (d) => { d.igpt.autopilot = true; opinion(d, 'RUS', 'DEU', -60); happen(d, 'gas_cut', 'RUS', 'DEU'); d.sim!.events![0].waiting = [] })
    const during = edit(s, (d) => { advanceEvents(d, d.turn + 1, true, () => 0.99) })
    expect(nat(during).bonuses.eventGrowth).toBeLessThan(-0.2)
    expect(nat(during).bonuses.eventInflation).toBeGreaterThan(0.5)
    expect(nat(during).bonuses.growthAdd).toBeLessThan(nat(s).bonuses.growthAdd)
    const after = edit(during, (d) => { d.turn = d.sim!.events![0].untilTurn; advanceEvents(d, d.turn, true, () => 0.99) })
    expect(after.sim!.events![0].status).toBe('over')
    expect(nat(after).bonuses.eventGrowth).toBeUndefined()
    expect(nat(after).bonuses.growthAdd).toBeCloseTo(nat(s).bonuses.growthAdd, 2)
  })

  it('opens what was built when it is finished', () => {
    const s = edit(start, (d) => { happen(d, 'railway', 'FRA', 'BEL') })
    const done = edit(s, (d) => { d.turn = d.sim!.events![0].untilTurn; advanceEvents(d, d.turn, true, () => 0.99) })
    expect(done.sim!.nations.FRA.infra.railKm).toBe(s.sim!.nations.FRA.infra.railKm + 300)
    expect(done.news.at(-1)!.headline).toBe('First train runs between France and Belgium')
    expect(done.sim!.events![0].lasting.every((l) => l.key === 'growth' && l.v > 0)).toBe(true)
  })

  it('takes back temporary duties, and only those', () => {
    const s = edit(start, (d) => { d.igpt.autopilot = true; d.sim!.nations.USA.trade.tariffsOn.FRA = 5; happen(d, 'digital_tax', 'FRA', 'USA'); respond(buildScene(d, d.turn), d.sim!.events![0], 'USA', 'tariffs') })
    expect(s.sim!.nations.USA.trade.tariffsOn.FRA).toBe(15)
    const after = edit(s, (d) => { d.turn = d.sim!.events![0].untilTurn; advanceEvents(d, d.turn, true, () => 0.99) })
    expect(after.sim!.nations.USA.trade.tariffsOn.FRA).toBe(5)
  })

  it('lets tempers cool when a quarrel is over', () => {
    const s = edit(start, (d) => { opinion(d, 'CHN', 'JPN', -30); happen(d, 'visit_cancelled', 'CHN', 'JPN'); d.sim!.events![0].waiting = [] })
    const low = opinion(s, 'CHN', 'JPN')
    expect(low).toBeLessThan(-30)
    const after = edit(s, (d) => { d.turn = d.sim!.events![0].untilTurn; advanceEvents(d, d.turn, true, () => 0.99) })
    expect(opinion(after, 'CHN', 'JPN')).toBeCloseTo(low + 3, 1)
  })

  it('lets the other governments answer by themselves', () => {
    const s = edit(start, (d) => { opinion(d, 'CHN', 'JPN', -50); happen(d, 'rare_earth_limits', 'CHN', 'JPN') })
    expect(s.sim!.events![0].waiting.map((w) => w.id)).toEqual(['JPN'])
    const after = edit(s, (d) => { for (let i = 0; i < 7; i++) advanceEvents(d, ++d.turn, false, () => 0.99) })
    expect(after.sim!.events![0].answers.some((a) => a.id === 'JPN')).toBe(true)
  })

  it('keeps the guns silent during a ceasefire, until somebody attacks', () => {
    const war = edit(start, (d) => { applyDeclareWar(d, 'IRN', 'IRQ', d.turn) })
    const w = (s: WorldState) => Object.values(s.wars).find((x) => x.active && x.attackerIds.includes('IRN') && x.defenderIds.includes('IRQ'))!
    const truce = edit(war, (d) => { happen(d, 'ceasefire', 'IRN', 'IRQ') })
    expect(w(truce).ceasefireUntil).toBe(truce.turn + 60)
    const land = (s: WorldState) => Object.values(s.regions).filter((r) => r.countryId === 'IRQ' && r.controllerId === 'IRN').length
    const soldiers = (s: WorldState) => JSON.stringify(w(s).front?.losses ?? {})
    const on = advanceTurns(truce, 12, seeded(8))
    if (w(on)) {
      expect(land(on)).toBe(land(truce))
      expect(soldiers(on)).toBe(soldiers(truce))
    }
    const broken = edit(truce, (d) => { applyLaunchOffensive(d, w(d), 'IRN', 60, [], d.turn) })
    expect(w(broken).ceasefireUntil).toBeNull()
  })
})

describe('a world over two years', () => {
  // The player ends eight turns of three months and answers nothing.
  let s = start
  const seen = new Map<string, WorldEvent>()
  const rng = seeded(21)
  for (let i = 0; i < 8; i++) { s = { ...advanceTurns(s, 30, rng), turnsPlayed: i + 1 }; for (const e of s.sim!.events!) seen.set(e.id, e) }
  const all = [...seen.values()]
  const news = s.news.filter((n) => n.turn > start.turn)

  it('sees many different things, from every field', () => {
    expect(all.length).toBeGreaterThan(80)
    expect(new Set(all.map((e) => e.def)).size).toBeGreaterThan(60)
    expect(new Set(all.map((e) => e.category)).size).toBe(10)
    const top = Math.max(...[...new Set(all.map((e) => e.def))].map((d) => all.filter((e) => e.def === d).length))
    expect(top).toBeLessThan(all.length * 0.06)
  })
  it('is no longer a list of trade agreements', () => {
    const deals = news.filter((n) => /trade agreement/i.test(n.headline)).length
    expect(deals).toBeLessThan(news.length * 0.12)
    expect(deals).toBeLessThan(80)
  })
  it('does not repeat itself between the same countries', () => {
    for (const e of all) for (const o of all) if (o !== e && o.def === e.def && o.turn >= e.turn && [...o.ids.slice(0, 2)].sort().join() === [...e.ids.slice(0, 2)].sort().join()) expect(o.turn - e.turn, `${e.def} ${e.ids}`).toBeGreaterThanOrEqual((EVENT_BY_ID[e.def].gap ?? 4) * TICKS_PER_YEAR)
    // A year and a half between two agreements of the same pair.
    const pacts = all.filter((e) => EVENT_BY_ID[e.def].by === 'both')
    for (const e of pacts) for (const o of pacts) if (o !== e && o.turn >= e.turn && [...o.ids.slice(0, 2)].sort().join() === [...e.ids.slice(0, 2)].sort().join()) expect(o.turn - e.turn, `${e.ids}`).toBeGreaterThanOrEqual(Math.round(TICKS_PER_YEAR * 1.5))
  })
  it('keeps the player asked, but not swamped, and saves cleanly', () => {
    expect(s.sim!.events!.filter((e) => e.status === 'proposal').length).toBeLessThanOrEqual(3)
    expect(s.sim!.events!.length).toBeLessThanOrEqual(150)
    expect(WorldStateSchema.safeParse(JSON.parse(JSON.stringify(s))).success).toBe(true)
  })
})

describe('answer buttons', () => {
  it('never read the id of an event as money or units', async () => {
    for (const id of ['EV26bt', 'EV5t', 'EV3k', 'EV10m', 'EVwar']) expect((await parse(`event response ${id} talks`, start))?.note).toBe(`event_response|${id} talks`)
  })
})
