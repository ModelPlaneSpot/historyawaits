import type { NationCulture, WorldEntity, WorldState } from '@/domain/schemas'
import seedJson from '@/data/generated/culture-seed.json'
import { adjustOpinion } from '../modules/diplomacy'
import { pushNews } from '../modules/news'
import { isAlive } from '@/igpt/context'
import { composeBonuses } from './budget'
import { percentIn, refuse, registerOrders } from './civicOrders'
import { registerNationUpgrade } from './core'
import { clamp, drift, round } from './ids'

/**
 * Tourism and culture, monthly. Visitors go where it is safe, affordable and
 * famous; wars, unrest and epidemics empty the hotels. A country's culture
 * wins friends abroad. Laws on language and religion decide who feels at
 * home: groups the state leaves out are less loyal, and that shows in unrest.
 */
type Share = [string, number | null]
export const CULTURE = seedJson as unknown as Record<string, { languages: Share[]; religions: Share[] }>
/** Foreign visitors who stay overnight, millions, about 2024-25 (UN Tourism, rounded). */
const VISITORS: Record<string, number> = { FRA: 100, ESP: 94, USA: 72, ITA: 65, TUR: 57, MEX: 45, GBR: 42, DEU: 38, JPN: 37, GRC: 36, THA: 35, AUT: 32, SAU: 30, PRT: 29, CHN: 27, MYS: 25, ARE: 25, POL: 19, CAN: 20, NLD: 20, KOR: 16, EGY: 16, MAR: 17, SGP: 16, VNM: 17, HRV: 17, DNK: 14, CHE: 12, IDN: 14, HUN: 16, CZE: 11, IND: 10, ZAF: 9, AUS: 8, BRA: 7, TUN: 10, DOM: 9, ALB: 11, RUS: 8, JOR: 6, IRL: 7, SWE: 7, BEL: 8, NOR: 6, ARG: 6, CHL: 5, PER: 3.3, PHL: 5.5, KHM: 6.5, QAT: 5, ISR: 1.5, NZL: 3.3, CUB: 2.2, ISL: 2.3, GEO: 5, BGR: 8.5, CYP: 4, MDV: 2, KEN: 2.4, TZA: 2.1, CRI: 2.7, UZB: 8, KAZ: 6, IRN: 6 }
const SOFT: Record<string, number> = { USA: 92, GBR: 85, FRA: 84, JPN: 83, DEU: 80, ITA: 79, CHN: 72, KOR: 76, ESP: 74, CAN: 75, AUS: 70, CHE: 73, SWE: 70, IND: 60, BRA: 60, TUR: 55, RUS: 50, ARE: 58, SAU: 48, EGY: 47, MEX: 56, GRC: 62, NLD: 70, ISR: 44, IRN: 32, PRK: 8 }
const RELIGIOUS_STATE: Record<string, [string, number]> = { IRN: ['Muslim', 5], SAU: ['Muslim', 5], AFG: ['Muslim', 0], PAK: ['Muslim', 25], YEM: ['Muslim', 15], ARE: ['Muslim', 30], KWT: ['Muslim', 30], QAT: ['Muslim', 25], OMN: ['Muslim', 30], BHR: ['Muslim', 30], EGY: ['Muslim', 40], MAR: ['Muslim', 40], DZA: ['Muslim', 40], IRQ: ['Muslim', 35], JOR: ['Muslim', 40], LBY: ['Muslim', 25], MYS: ['Muslim', 40], BGD: ['Muslim', 50], MRT: ['Muslim', 5], SOM: ['Muslim', 5], MDV: ['Muslim', 5], BRN: ['Muslim', 10], ISR: ['Jewish', 45], GBR: ['Christian', 75], DNK: ['Evangelical Lutheran', 78], ISL: ['Evangelical Lutheran', 78], GRC: ['Greek Orthodox', 55], CRI: ['Roman Catholic', 60], MLT: ['Roman Catholic', 60], KHM: ['Buddhist', 55], BTN: ['Buddhist', 45], LKA: ['Buddhist', 50], THA: ['Buddhist', 55], VAT: ['Roman Catholic', 0] }
/** Languages of each state by law, where it is not simply the first one. */
const OFFICIAL: Record<string, string[]> = { CHE: ['German', 'French', 'Italian'], BEL: ['Dutch', 'French', 'German'], CAN: ['English', 'French'], IND: ['Hindi', 'English'], FIN: ['Finnish', 'Swedish'], ISR: ['Hebrew'], ZAF: ['isiZulu or Zulu', 'isiXhosa or Xhosa', 'Afrikaans', 'Sepedi or Pedi', 'English'], SGP: ['English', 'Mandarin', 'Malay', 'Tamil'], IRQ: ['Arabic', 'Kurdish'], AFG: ['Afghan Persian or Dari', 'Pashto'], PAK: ['Urdu', 'English'], KEN: ['English', 'Kiswahili'] }

export const languagesOf = (id: string): Share[] => CULTURE[id]?.languages ?? []
export const religionsOf = (id: string): Share[] => CULTURE[id]?.religions ?? []
const known = (list: Share[], name: string): number => list.find(([x]) => x === name)?.[1] ?? 0

/** People, %, whose language or faith the law treats as second-class. */
function leftOut(id: string, c: Pick<NationCulture, 'official' | 'stateReligion' | 'secular'>): number {
  const lang = languagesOf(id).filter(([n, p]) => p != null && !c.official.includes(n)).reduce((a, [, p]) => a + p!, 0)
  const faith = c.stateReligion ? clamp(100 - known(religionsOf(id), c.stateReligion), 0, 100) * (1 - c.secular / 100) : 0
  return round(clamp(lang * 0.5 + faith * 0.6, 0, 90), 1)
}

registerNationUpgrade(19, (_s, e, n) => {
  if (n.culture) return
  const pc = e.economy.gdpPerCapitaUsd
  const visitors = VISITORS[e.id] ?? round(clamp((e.population.total / 1e6) * clamp(pc / 60000, 0.01, 0.6), 0.01, 6), 2)
  const soft = SOFT[e.id] ?? round(clamp(18 + Math.log10(Math.max(1e9, e.economy.gdpUsd) / 1e9) * 9 + clamp(pc / 5000, 0, 12), 10, 66), 0)
  const rel = RELIGIOUS_STATE[e.id]
  const first = languagesOf(e.id)[0]?.[0]
  const base = { official: OFFICIAL[e.id] ?? (first ? [first] : []), stateReligion: rel?.[0] ?? null, secular: rel?.[1] ?? 90 }
  const out = leftOut(e.id, base)
  n.culture = { visitorsM: visitors, visitors0: visitors, tourismUsd: Math.round(visitors * 1e6 * spend(e)), softPower: soft, soft0: soft, culturePct: 0, tourismPct: 0, ...base, excluded: out, excluded0: out }
})

/** What one visitor leaves in the country, USD. */
const spend = (e: WorldEntity): number => clamp(500 + e.economy.gdpPerCapitaUsd * 0.016, 450, 2400)

export function advanceCulture(state: WorldState, turn: number, atWar: Set<string>): void {
  const sim = state.sim
  if (!sim) return
  const live = Object.values(state.entities).filter((e) => isAlive(e) && sim.nations[e.id]?.culture)
  const gdp = live.reduce((a, e) => a + e.economy.gdpUsd, 0)
  sim.nations.USA.bonuses.worldGdp0 ??= round(gdp)
  // People travel more as the world grows richer, and less in a pandemic.
  const plague = sim.epidemics?.some((x) => x.endTurn == null && x.declaredPandemic) ? 0.45 : 1
  const world = Math.pow(gdp / sim.nations.USA.bonuses.worldGdp0, 1.1) * plague
  const front = new Set(Object.values(state.wars).filter((w) => w.active).flatMap((w) => w.contestedRegionIds.map((r) => state.regions[r]?.countryId)))
  for (const e of live) {
    const n = sim.nations[e.id]
    const c = n.culture!
    const b = n.bonuses
    b.safe0 ??= round(e.government.stability - e.population.unrest)
    const safety = Math.exp(clamp((e.government.stability - e.population.unrest - b.safe0) * 0.008, -1, 0.25)) * (atWar.has(e.id) ? (front.has(e.id) ? 0.35 : 0.8) : 1) * (b.tourismShut ? 0.1 : 1) * (n.epidemic ? [1, 0.9, 0.5, 0.2][n.epidemic.measures] : 1)
    const price = Math.pow(clamp(n.finance?.reer ?? 1, 0.5, 1.6), -0.6)
    b.tourismPush = round(clamp((b.tourismPush ?? 0) + (c.tourismPct * 1.2 - (b.tourismPush ?? 0) * 0.35) * (10 / 121.75), 0, 0.8), 4)
    const goal = c.visitors0 * world * safety * price * (1 + b.tourismPush) * clamp(1 + (c.softPower - c.soft0) * 0.012, 0.6, 1.6) * clamp(1 - (n.climate?.exposure ?? 0.5) * 0.04 * ((sim.climate?.tempC ?? 1.4) - (sim.climate?.temp0 ?? 1.4)) * 10, 0.6, 1)
    c.visitorsM = round(drift(c.visitorsM, goal, goal < c.visitorsM ? 0.35 : 0.12), 3)
    c.tourismUsd = Math.round(c.visitorsM * 1e6 * spend(e))
    // Income compared with where it would be anyway.
    const normal = c.visitors0 * Math.pow(gdp / sim.nations.USA.bonuses.worldGdp0, 1.1) * 1e6 * spend(e)
    b.tourismGrowth = round(clamp(((c.tourismUsd - normal) / Math.max(1, e.economy.gdpUsd)) * 18, -2.5, 0.7), 3)

    // Influence: money for culture, a free and prosperous image, and wars.
    const lead = clamp((e.economy.gdpPerCapitaUsd / Math.max(1, b.pcReal0 ?? e.economy.gdpPerCapitaUsd) - 1) * 6, -5, 8)
    const image = c.soft0 + c.culturePct * 28 + lead + (n.space.prestige - (b.prestige0 ??= n.space.prestige)) * 0.1 - (Object.values(state.wars).some((w) => w.active && w.attackerIds.includes(e.id)) ? 8 : 0) - (e.emergency ? 5 : 0)
    c.softPower = round(drift(c.softPower, clamp(image, 3, 98), 0.03), 2)
    if (c.softPower > c.soft0 + 3 && turn % 60 < 10) for (const r of [...e.relations].filter((x) => x.status !== 'war').slice(0, 40)) adjustOpinion(state, r.otherEntityId, e.id, clamp((c.softPower - c.soft0) * 0.05, 0, 1))

    // Who feels left out.
    c.excluded = leftOut(e.id, c)
    const change = c.excluded - c.excluded0
    e.population.unrest = clamp(e.population.unrest + clamp(change * 0.012, -0.12, 0.6), 0, 100)
    b.cultureMood = round(clamp(-change * 0.06 + c.culturePct * 1.5, -4, 2.5) + (b.faithShock ?? 0), 2)
    b.faithShock = round((b.faithShock ?? 0) * 0.93, 3)
    b.cultureCost = round(c.culturePct + c.tourismPct, 3)
    composeBonuses(n)
    if (e.isPlayerControlled && c.visitorsM < c.visitors0 * 0.6 && turn - (b.touristNews ?? -999) > 365) {
      b.touristNews = turn
      pushNews(state, turn, `Tourists Stay Away From ${e.name}`, `Only ${c.visitorsM.toFixed(1)} million people a year now visit ${e.name}, against ${c.visitors0} million before. Hotels and restaurants are closing.`, [e.id], { category: 'economy', importance: 'medium', historyCategory: 'economic_crisis', causes: [n.epidemic ? 'The epidemic' : atWar.has(e.id) ? 'The war' : 'Unrest and insecurity'], consequences: ['Lost jobs and foreign income'] })
    }
  }
}

const cult = (s: WorldState, id: string): NationCulture => s.sim!.nations[id].culture ?? refuse('There is no data on culture for this country yet.')
const findName = (list: Share[], text: string): string | null => {
  const q = text.toLowerCase()
  const words = (x: string) => x.toLowerCase().split(/\s+(?:or|and)\s+|\s+/)
  return list.find(([n]) => q.includes(n.toLowerCase()))?.[0] ?? list.find(([n]) => words(n).some((w) => w.length > 3 && (q.includes(w) || (w.length > 5 && q.includes(w.slice(0, 5))))))?.[0] ?? null
}
/** "Islam" -> Muslim, "Christianity" -> Christian... as the source names believers. */
const FAITHS: [RegExp, string][] = [[/\bislam/i, 'muslim'], [/\bchristian|\bcatholic/i, 'christian catholic'], [/\bjudaism|\bjewish/i, 'jewish'], [/\bbuddh/i, 'buddhist buddhism'], [/\bhindu/i, 'hindu'], [/\borthodox/i, 'orthodox']]

registerOrders(
  {
    kind: 'culture_spend', category: 'economy', prompt: 'culture_spend|tourism or culture_spend|culture (percent = % of GDP a year)',
    parse: (t) => {
      if (/\b(?:ban|travel\s+ban)\b/i.test(t)) return null
      const k = /\btouris[mt]/i.test(t) ? 'tourism' : /\b(?:culture|arts|museums?|film\s+industry|cultural\s+(?:influence|exchange|programme|program)|soft\s+power)\b/i.test(t) ? 'culture' : null
      if (!k || !/\b(?:promote|fund|invest|spend|boost|increase|raise|support|cut|stop|attract|build)\b/i.test(t)) return null
      return { detail: k, percent: /\b(?:stop|cut|end)\b/i.test(t) ? (percentIn(t) ?? 0) : clamp(percentIn(t) ?? 0.1, 0, 1.5) }
    },
    label: (p) => (p.percent ? `Spend ${p.percent}% of GDP a year more on ${p.detail === 'tourism' ? 'promoting tourism' : 'culture and influence abroad'}` : `End extra spending on ${p.detail}`),
    headline: (p, _w, A) => (p.percent ? (p.detail === 'tourism' ? `${A} Launches Drive for More Tourists` : `${A} Invests in Its Culture`) : null),
    mood: (p) => (p.detail === 'culture' ? 0.5 : 0.3),
    apply: (d, id, p) => {
      const c = cult(d, id)
      const k = p.detail === 'tourism' ? 'tourismPct' : 'culturePct'
      if (c[k] === (p.percent ?? 0)) refuse(`This already gets ${c[k]}% of GDP a year on top of the usual.`)
      const before = c[k]
      c[k] = p.percent ?? 0
      const b = d.sim!.nations[id].bonuses
      b.cultureCost = round(c.culturePct + c.tourismPct, 3)
      return `Extra spending goes from ${before}% to ${c[k]}% of GDP a year. ${k === 'tourismPct' ? `${c.visitorsM.toFixed(1)} million people visit a year and spend about $${(c.tourismUsd / 1e9).toFixed(1)} billion; more will come over the next two years.` : `Influence abroad is ${Math.round(c.softPower)} out of 100 and grows slowly, warming relations.`}`
    },
  },
  {
    kind: 'official_language', category: 'government', prompt: 'official_language|add <language> or official_language|remove <language>',
    parse: (t, { me }) => {
      if (!/\bofficial\s+language\b|\blanguage\b.*\bofficial\b/i.test(t)) return null
      const name = findName(languagesOf(me.id), t) ?? t.match(/\b(?:make|declare|recogni[sz]e|drop|remove)\s+(\w+)/i)?.[1]
      return name ? { detail: `${/\b(?:drop|remove|end|no\s+longer|strip)\b/i.test(t) ? 'remove' : 'add'} ${name}` } : null
    },
    label: (p) => (p.detail.startsWith('add') ? `Make ${p.detail.slice(4)} an official language` : `End the official status of ${p.detail.slice(7)}`),
    headline: (p, _w, A) => (p.detail.startsWith('add') ? `${p.detail.slice(4)} Becomes an Official Language of ${A}` : `${A} Strips ${p.detail.slice(7)} of Official Status`),
    lean: () => 0.2,
    mood: (p) => (p.detail.startsWith('add') ? 0 : -1.5),
    apply: (d, id, p) => {
      const c = cult(d, id)
      const add = p.detail.startsWith('add')
      const name = p.detail.replace(/^\w+\s+/, '')
      const real = findName(languagesOf(id), name)
      if (!real) refuse(`"${name}" is not among the main languages spoken in the country (${languagesOf(id).map(([x]) => x).join(', ')}).`)
      if (c.official.includes(real!) === add) refuse(add ? `${real} is already an official language.` : `${real} is not an official language.`)
      if (!add && c.official.length === 1) refuse('The state needs at least one official language.')
      c.official = add ? [...c.official, real!] : c.official.filter((x) => x !== real)
      const before = c.excluded
      c.excluded = leftOut(id, c)
      d.entities[id].population.unrest = clamp(d.entities[id].population.unrest + (add ? -1.5 : 4), 0, 100)
      return `Official languages: ${c.official.join(', ')}. ${add ? `Its speakers feel more at home, and unrest eases.` : 'Its speakers are angry, and unrest rises.'} About ${Math.round(c.excluded)}% of people now feel left out by the state (was ${Math.round(before)}%).`
    },
  },
  {
    kind: 'state_religion', category: 'government', importance: 'major', prompt: 'state_religion|none (separate religion and state) or state_religion|<religion>',
    parse: (t, { me }) => {
      if (/\b(?:separate|separation\s+of)\b.*\b(?:church|religion|mosque|synagogue|state)\b.*\b(?:state|church|religion)\b|\bsecular\s+state\b/i.test(t)) return { detail: 'none' }
      if (!/\bstate\s+religion\b|\bofficial\s+religion\b/i.test(t)) return null
      if (/\b(?:abolish|end|no|remove)\b/i.test(t)) return { detail: 'none' }
      const alias = FAITHS.find(([re]) => re.test(t))?.[1]
      const r = findName(religionsOf(me.id), t) ?? (alias ? findName(religionsOf(me.id), alias) : null)
      return r ? { detail: r } : null
    },
    label: (p) => (p.detail === 'none' ? 'Separate religion and state' : `Make the state religion: ${p.detail}`),
    headline: (p, _w, A) => (p.detail === 'none' ? `${A} Separates Religion and State` : `${A} Adopts a State Religion`),
    lean: (p) => (p.detail === 'none' ? 0.6 : -0.6),
    apply: (d, id, p) => {
      const c = cult(d, id)
      const n = d.sim!.nations[id]
      const list = religionsOf(id)
      if (p.detail === 'none') {
        if (!c.stateReligion && c.secular >= 90) refuse('Religion and state are already separate.')
        const share = c.stateReligion ? known(list, c.stateReligion) : 50
        c.secular = clamp(c.secular + 35, 0, 100)
        if (c.secular >= 85) c.stateReligion = null
        n.bonuses.faithShock = round(-share * 0.05, 2)
        c.excluded = leftOut(id, c)
        d.entities[id].population.unrest = clamp(d.entities[id].population.unrest + share * 0.05, 0, 100)
        return `Religious law loses ground (${c.secular} out of 100 for separation). Believers of the majority faith protest now; minorities and the secular gain, with ${Math.round(c.excluded)}% still feeling left out.`
      }
      const share = known(list, p.detail)
      if (c.stateReligion === p.detail && c.secular < 40) refuse(`${p.detail} is already the religion of the state.`)
      c.stateReligion = p.detail
      c.secular = Math.min(c.secular, 45)
      n.bonuses.faithShock = round((share - 50) * 0.05, 2)
      c.excluded = leftOut(id, c)
      d.entities[id].population.unrest = clamp(d.entities[id].population.unrest + (100 - share) * 0.06, 0, 100)
      c.softPower = round(c.softPower - 3)
      return `The state now follows the religion of ${Math.round(share)}% of the people. The others feel like second-class citizens: ${Math.round(c.excluded)}% now feel left out.`
    },
  },
)
