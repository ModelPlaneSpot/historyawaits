import type { NewsImportance, WorldEntity, WorldState } from '@/domain/schemas'
import { pushNews, withArticles } from '../../modules/news'
import { usdText } from '../civicOrders'
import { opinionOf } from '../negotiation'
import { hash01 } from '../ids'
import { borderRegions } from '../ops/geo'
import { areAllied } from '../relations'
import { arrived, formationsOf, isStaff } from './field'
import { arrive, commandMonth, deploy, ensureMil, milOf, sendFormation } from './formations'
import { advanceProgrammes, ARMS, armsWord, choosePurchase, openProgrammes, pactBetween, startProgramme, WAY_NAME } from './industry'
import { advanceSupply } from './logistics'
import { POSTURE, postureMonth, startCalm } from './posture'
import './orders'

export * from './branches'
export * from './field'
export * from './formations'
export * from './industry'
export * from './logistics'
export * from './outlook'
export * from './posture'

/** News from the armed forces. Everything reported has happened; about
 *  other countries, only the most important few a month. */
type Tell = (headline: string, body: string, ids: string[], o?: { region?: string | null; importance?: NewsImportance; size?: number }) => void
function reporter(s: WorldState, turn: number): { tell: Tell; flush: () => void } {
  const me = s.playerEntityId
  const wait: { size: number; run: () => void }[] = []
  return {
    tell: (headline, body, ids, o = {}) => {
      const run = () => pushNews(s, turn, withArticles(headline), withArticles(body), ids, { category: 'military', importance: o.importance ?? 'minor', locationEntityId: ids[0], locationRegionId: o.region ?? null })
      if (ids.includes(me)) run()
      else wait.push({ size: o.size ?? 1, run })
    },
    flush: () => wait.sort((a, b) => b.size - a.size).slice(0, 4).forEach((x) => x.run()),
  }
}
const weight = (e: WorldEntity): number => Math.log10(Math.max(1, e.economy.gdpUsd / 1e9)) + 1
const regionName = (s: WorldState, id: string | null | undefined): string => (id ? (s.regions[id]?.name ?? 'the country') : 'the country')
const people = (n: number): string => Math.max(100, Math.round(n / 100) * 100).toLocaleString('en-US')

/** Every turn: marches end. Every month: supply, alert, movements, arms
 *  programmes, purchases and exercises. */
export function advanceMil(s: WorldState, turn: number, monthEnd: boolean): void {
  if (!s.sim) return
  ensureMil(s, turn)
  arrive(s, turn)
  if (!monthEnd) return
  const w = milOf(s)
  const news = reporter(s, turn)
  const E = s.entities
  const rng = ((k) => () => hash01(`${s.calendarStartYear}|${s.playerEntityId}|mil|${turn}|${k++}`))(0)
  const alive = Object.values(E).filter((e) => e.territoryRegionIds.length)

  let raises = 3
  for (const e of alive) {
    const { worry, raised } = postureMonth(s, e, turn, raises > 0)
    if (raised) {
      raises -= 1
      news.tell(`${e.name} Raises the Readiness of Its Forces`, `The armed forces of ${e.name} are now on ${POSTURE[raised].name.toLowerCase()}. The reason: ${worry!.why}.`, [e.id, worry!.id], { size: weight(e) + 1, importance: raised === 'high' ? 'major' : 'minor' })
    }
    const sent = commandMonth(s, e, worry?.level === 2 ? worry.id : null, turn)
    if (sent && sent.n >= 1) {
      const l = formationsOf(s, e.id).filter((f) => f.movedTurn === turn && f.task === sent.to)
      const men = l.reduce((a, f) => a + e.military.personnelActive * f.share, 0)
      news.tell(sent.to === 'front' ? `${e.name} Sends ${l.length === 1 ? 'a Formation' : `${l.length} Formations`} to the Front` : `${e.name} Moves Troops to the Border With ${E[sent.foeId].name}`, `${l.map((f) => `The ${f.name}`).slice(0, 3).join(', ')}${l.length > 3 ? ` and ${l.length - 3} more` : ''}, about ${people(men)} soldiers, ${l.length === 1 ? 'is' : 'are'} on the way to ${regionName(s, l[0]?.regionId)}.`, [e.id, sent.foeId], { region: l[0]?.regionId, size: weight(e) + 1 })
    }
    advanceSupply(s, e.id, (f, route) => {
      if (e.id === s.playerEntityId) news.tell(`${f.name} Is Running Out of Supplies`, `In ${regionName(s, f.regionId)} less than half of what the troops need gets through: ${route.why}. Until that changes they fight less well.`, [e.id], { region: f.regionId, importance: 'major' })
    })
  }

  advanceProgrammes(s, turn, (p, what, why) => {
    const e = E[p.ownerId]
    const from = p.partnerId ? E[p.partnerId]?.name : null
    const ids = [p.ownerId, ...(p.partnerId ? [p.partnerId] : [])]
    const size = weight(e) + Math.log10(Math.max(1, (p.quantity * p.unitUsd) / 1e8))
    const sea = ARMS[p.item].works === 'shipyard'
    const title = armsWord(p.item, p.quantity).replace(/(^| )([a-z])/g, (_m, a: string, b: string) => a + b.toUpperCase())
    const how = p.way === 'import' ? ` bought from ${from}` : p.way === 'joint' ? ` built together with ${from}` : p.way === 'licence' ? ` built under licence from ${from}` : ' built at home'
    if (what === 'done') news.tell(sea ? `${e.name} Commissions ${p.quantity === 1 ? 'a New' : `${p.quantity} New`} ${title}` : `${e.name} Completes Its Programme for ${p.quantity} ${title}`, `All ${p.quantity} ${armsWord(p.item, p.quantity)}${how} are in service. The programme cost ${usdText(p.paidUsd)}.`, ids, { size, importance: size > 5 ? 'major' : 'minor' })
    else if (what === 'first' && (p.ownerId === s.playerEntityId || p.quantity * p.unitUsd > 2e9)) news.tell(`First New ${title} for ${e.name}`, `The first ${p.done} of ${p.quantity} ${ARMS[p.item].many}${how} ${p.done === 1 ? 'has' : 'have'} been handed over to the forces.`, ids, { size: size - 0.5 })
    else if (what === 'stalled' && p.ownerId === s.playerEntityId) news.tell(`Work on Our ${title} Stands Still`, `The programme for ${p.quantity} ${armsWord(p.item, p.quantity)} has stopped: ${why}. It goes on as soon as that is solved.`, ids, { importance: 'major' })
  })

  // Other governments order new equipment...
  for (let i = 0, left = 2; i < 10 && left > 0; i++) {
    const e = alive[Math.floor(rng() * alive.length)]
    const n = s.sim.nations[e.id]
    if (e.isPlayerControlled || !n || turn - (n.bonuses.turn_arms ?? -9999) < 180 || openProgrammes(s, e.id).length >= 2) continue
    const buy = choosePurchase(s, e, rng)
    if (!buy) continue
    left -= 1
    n.bonuses.turn_arms = turn
    const p = startProgramme(s, e.id, buy.item, buy.way, buy.partner, buy.quantity, turn)
    const usd = p.quantity * p.unitUsd
    const what = `${p.quantity} ${armsWord(p.item, p.quantity)}`
    const S = buy.partner ? E[buy.partner].name : ''
    const title = `${p.quantity} ${armsWord(p.item, p.quantity).replace(/(^| )([a-z])/g, (_m, a: string, b: string) => a + b.toUpperCase())}`
    if (buy.item !== 'ammunition') news.tell(buy.way === 'import' ? `${e.name} Orders ${title} From ${S}` : buy.way === 'joint' ? `${e.name} and ${S} to Build ${title} Together` : buy.way === 'licence' ? `${e.name} to Build ${title} Under Licence From ${S}` : `${e.name} Orders ${title} From Its Own Industry`, `The programme for ${what} is worth ${usdText(usd)}. ${WAY_NAME[buy.way]}; the first should arrive after about ${ARMS[buy.item].months} months.`, [e.id, ...(buy.partner ? [buy.partner] : [])], { size: weight(e) + Math.log10(Math.max(1, usd / 1e8)), importance: usd > 5e9 ? 'major' : 'minor' })
    // A buyer that keeps coming back gets a standing agreement.
    if (buy.way === 'import' && buy.partner && !pactBetween(s, buy.partner, e.id) && opinionOf(s, buy.partner, e.id) > 35 && rng() < 0.35) {
      w.pacts.push({ sellerId: buy.partner, buyerId: e.id, turn })
      news.tell(`${S} and ${e.name} Sign an Arms Export Agreement`, `${e.name} will pay less for weapons from ${S} and is served first. The agreement follows the order of ${what}.`, [buy.partner, e.id], { size: weight(e) + 1 })
    }
  }
  // Agreements end with friendship.
  w.pacts = w.pacts.filter((p) => E[p.sellerId]?.territoryRegionIds.length && E[p.buyerId]?.territoryRegionIds.length && opinionOf(s, p.sellerId, p.buyerId) > -30)

  // ...and train: two formations go to a border region and back.
  if (rng() < 0.45) {
    const e = alive[Math.floor(rng() * alive.length)]
    const l = formationsOf(s, e.id).filter((f) => !isStaff(f) && f.task === 'garrison' && arrived(f)).slice(0, 2)
    if (!e.isPlayerControlled && !e.military.calm && l.length === 2 && e.military.personnelActive > 30000 && !Object.values(s.wars).some((x) => x.active && [...x.attackerIds, ...x.defenderIds].includes(e.id))) {
      const foe = neighbour(s, e.id)
      const where = foe ? borderRegions(s, e.id, foe)[0] : e.territoryRegionIds[Math.floor(rng() * e.territoryRegionIds.length)]
      if (where) {
        if (!deploy(s, l, [{ regionId: where, foeId: foe ?? e.id }], 'exercise', turn)) l.forEach((f) => { f.task = 'exercise'; f.sinceTurn = turn })
        for (const f of l) { f.foeId = foe; f.experience = Math.min(100, f.experience + 3) }
        news.tell(`${e.name} Holds Exercises in ${regionName(s, where)}`, `The ${l[0].name} and the ${l[1].name} train there for about a month${foe ? `, close to the border with ${E[foe].name}` : ''}.`, [e.id, ...(foe ? [foe] : [])], { region: where, size: weight(e) })
      }
    }
  }
  news.flush()
}
/** The neighbour an exercise is meant to impress, if there is one. */
function neighbour(s: WorldState, id: string): string | null {
  const l = s.entities[id].relations.filter((r) => r.opinion < -25 && s.entities[r.otherEntityId]?.territoryRegionIds.length && !areAllied(s, id, r.otherEntityId) && borderRegions(s, id, r.otherEntityId).length).sort((a, b) => a.opinion - b.opinion)
  return l[0]?.otherEntityId ?? null
}
/** For a new world and for saves from before formations existed. */
export function setupMil(s: WorldState): void {
  ensureMil(s)
  startCalm(s)
}
export { sendFormation }
