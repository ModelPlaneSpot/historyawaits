import { activeEpidemic, startEpidemic } from '../../epidemics'
import { GOOD_INDEX } from '../../goods'
import type { Ctx, Scene } from '../context'
import type { EventDef } from '../types'
import { riverOf, rivers } from './pools'

/** 141-160: disasters, health, food and climate. */
const QUAKES = ['TUR', 'IRN', 'JPN', 'IDN', 'CHL', 'MEX', 'PER', 'NPL', 'PAK', 'AFG', 'CHN', 'ITA', 'GRC', 'PHL', 'HTI', 'ECU', 'NZL', 'MMR', 'SYR', 'TWN', 'GTM', 'MAR', 'COL', 'SLV', 'NIC', 'CRI', 'DZA', 'ARM', 'TJK', 'KGZ', 'PNG', 'ALB', 'HRV', 'ROU', 'IND', 'USA']
const WOODS = ['USA', 'CAN', 'AUS', 'ESP', 'PRT', 'GRC', 'FRA', 'ITA', 'TUR', 'RUS', 'BRA', 'BOL', 'CHL', 'ARG', 'DZA', 'IDN', 'ISR', 'LBN', 'HRV', 'PRY', 'BGR', 'MNG']
const month = (c: Ctx) => ((Math.floor(c.turn / 10) % 12) + 12) % 12
const summer = (c: Ctx, e = c.a) => { const m = month(c); return ['AUS', 'CHL', 'ARG', 'BRA', 'BOL', 'ZAF', 'NZL', 'PRY', 'URY', 'NAM', 'BWA', 'MOZ', 'IDN'].includes(e.id) ? m >= 10 || m <= 2 : m >= 4 && m <= 8 }
const dry = (c: Ctx, e = c.a) => (c.n(e).climate?.droughtUntil ?? 0) > c.turn
const risk = (c: Ctx, e = c.a) => { const k = c.n(e).climate; return k ? k.exposure * (1 - k.adaptation / 160) : 0.5 }
const DISASTERS = ['earthquake', 'flood', 'wildfire', 'epidemic', 'dam_failure', 'food_crisis', 'refugee_influx', 'civil_war_worsens']
/** [helper, stricken country] after a disaster. */
const stricken = (s: Scene): string[][] => {
  const hit = new Set<string>()
  for (const [k, t] of Object.entries(s.state.sim!.eventLog ?? {})) { const p = k.split('|'); if (p.length === 2 && DISASTERS.includes(p[0]) && s.turn - t <= 12) hit.add(p[1]) }
  return [...hit].filter((id) => s.state.entities[id]?.territoryRegionIds.length).flatMap((id) => s.alive.filter((e) => e.id !== id && e.economy.gdpUsd > 2.5e11).map((e) => [e.id, id]))
}
const why = (c: Ctx, e = c.b) => { const d = DISASTERS.find((k) => c.since(k, e) <= 12); return { earthquake: 'the earthquake', flood: 'the floods', wildfire: 'the fires', epidemic: 'the epidemic', dam_failure: 'the dam disaster', food_crisis: 'the famine', refugee_influx: 'the refugee crisis', civil_war_worsens: 'the fighting' }[d ?? ''] ?? 'the disaster' }
const plagued = (c: Ctx) => activeEpidemic(c.s)
export const DISASTER: EventDef[] = [
  { id: 'earthquake', no: 141, name: 'Major earthquake', cat: 'disaster', sev: 'critical', pool: 'one', by: 'none', rate: 0.9, months: 9, gap: 8, answers: 'relief appeal ignore',
    when: (c) => (QUAKES.includes(c.a.id) ? c.f(true, 0.8, 'The country lies on a fault line') + (c.a.population.total > 3e7 ? 0.4 : 0) : 0),
    tell: (c) => { const r = c.pickRegion(c.a); return [`Earthquake of magnitude ${(6.7 + c.rng() * 1.3).toFixed(1)} strikes ${c.A}`, `In ${r?.name ?? 'the region'}, whole streets have collapsed. Rescuers dig with their hands while aftershocks go on.`] },
    run: (c) => { const poor = Math.min(3, 30000 / Math.max(4000, c.a.economy.gdpPerCapitaUsd)); c.dead(c.a, (300 + c.rng() * 5000) * poor); c.damage(18, 8); c.output(c.a, -0.15 - Math.min(1, 6e10 / c.a.economy.gdpUsd)); c.cost(c.a, 0.25, 'for rebuilding') } },
  { id: 'wildfire', no: 142, name: 'Cross-border wildfire', cat: 'disaster', sev: 'major', pool: 'border', by: 'none', rate: 0.9, months: 3, gap: 4, answers: 'relief aid talks', answersA: 'relief appeal',
    when: (c) => (!WOODS.includes(c.a.id) || !summer(c) ? 0 : 0.4 + c.f(dry(c), 2, `Drought in ${c.A}`) + c.f(risk(c) > 0.9, 0.8, 'Hot, dry summers')),
    tell: (c) => { const r = c.pickRegion(c.a, c.b); return [`Forest fires in ${c.A} spread to ${c.B}`, `The fire front near ${r?.name ?? 'the border'} is forty kilometres wide. Fire crews from both countries are working side by side.`] },
    run: (c) => { c.output(c.a, -0.05); c.output(c.b, -0.02); c.damage(6, 3); c.dead(c.a, 5 + c.rng() * 60); c.rel(1) } },
  { id: 'flood', no: 143, name: 'Major flooding', cat: 'disaster', sev: 'major', pool: 'one', by: 'none', rate: 0.6, months: 6, gap: 4, answers: 'relief invest appeal ignore',
    when: (c) => (dry(c) || (c.n(c.a).climate?.waterStress ?? 50) > 100 ? 0 : 0.2 + c.f(risk(c) > 0.7, risk(c) * 1.4, 'Exposed to extreme rain, with little protection') + (['BGD', 'PAK', 'IND', 'CHN', 'NGA', 'THA', 'VNM', 'PHL', 'DEU', 'BRA', 'MOZ'].includes(c.a.id) ? c.f(true, 0.6, 'Large rivers and densely settled plains') : 0)),
    tell: (c) => { const r = c.pickRegion(c.a); return [`Floods devastate parts of ${c.A}`, `More rain fell on ${r?.name ?? 'the region'} in two days than usually in two months. Bridges are gone and fields are under water.`] },
    run: (c) => { c.dead(c.a, (20 + c.rng() * 500) * Math.min(3, 20000 / Math.max(5000, c.a.economy.gdpPerCapitaUsd))); c.damage(12, 6); c.output(c.a, -0.12); c.produce(c.a, 'grain', 0.95); c.cost(c.a, 0.1, 'for repairs') } },
  { id: 'drought', no: 144, name: 'Severe drought', cat: 'disaster', sev: 'major', pool: 'border', by: 'none', rate: 0.7, months: 9, gap: 6, answers: 'relief ration aid', answersA: 'relief ration invest appeal',
    when: (c) => (dry(c) ? 0 : c.f((c.n(c.a).climate?.waterStress ?? 0) > 35, (c.n(c.a).climate?.waterStress ?? 0) / 70, `Water is scarce in ${c.A}`) + c.f(risk(c) > 0.9, 1, 'The climate is getting hotter')) * ((c.n(c.a).climate?.waterStress ?? 0) > 20 ? 1 : 0),
    tell: (c) => [`Drought dries out ${c.A} and parts of ${c.B}`, `Rivers have shrunk to streams and the harvest is lost. Cities are limiting water to a few hours a day.`],
    run: (c) => { const k = c.n(c.a).climate; if (k) { c.note(`Drought in ${c.A} for ${c.span} months.`); if (!c.dry) k.droughtUntil = c.turn + c.span * 10 } c.produce(c.a, 'grain', 0.88); c.produce(c.b, 'grain', 0.96); c.prices(c.a, 0.8); c.growth(c.a, -0.2) } },
  { id: 'epidemic', no: 145, name: 'International disease outbreak', cat: 'disaster', sev: 'critical', pool: 'one', by: 'none', rate: 0.25, months: 6, gap: 15, answers: 'relief appeal inquiry',
    when: (c) => (plagued(c) || c.scene.state.sim!.eventLog?.epidemic != null && c.turn - c.scene.state.sim!.eventLog.epidemic < 400 ? 0 : c.f((c.n(c.a).society?.healthAccess ?? 60) < 50, 1, 'Weak health care') + c.f(c.a.population.total > 8e7, 0.6, 'Crowded cities') + (c.atWar(c.a) ? c.f(true, 0.8, 'War and displacement') : 0)),
    tell: (c) => { const k = c.pick([['haemorrhagic fever', 1.45, 0.25], ['cholera', 1.35, 0.012], ['influenza', 1.7, 0.004]] as [string, number, number][]); c.data.kind = k[0]; c.data.r0 = k[1]; c.data.ifr = k[2]; const r = c.pickRegion(c.a); return [`Outbreak of ${k[0]} in ${c.A}`, `Hospitals in ${r?.name ?? c.a.capital} report dozens of cases a day. Neighbouring countries are checking travellers at the border.`] },
    run: (c) => { c.note('The disease can spread to other countries along travel and trade routes.'); if (!c.dry) c.quiet(() => startEpidemic(c.s, c.a.id, c.turn, { name: c.str('kind'), r0: c.num('r0'), ifr: c.num('ifr') }), /Outbreak/); c.growth(c.a, -0.2) } },
  { id: 'health_summit', no: 146, name: 'Pandemic emergency summit', cat: 'disaster', sev: 'major', pool: 'big', by: 'a', rate: 1.5, months: 6, gap: 3,
    when: (c) => { const e = plagued(c); return !e || c.a.economy.gdpUsd < 7e11 ? 0 : c.f(true, 1.5, `The ${e.name} is spreading`) + c.f(e.declaredPandemic, 2, 'The WHO has declared a pandemic') },
    tell: (c) => [`${c.A} calls a health summit against the ${plagued(c)?.name ?? 'epidemic'}`, `Vaccines, masks, travel rules: governments want to act together this time.`],
    run: (c) => { const e = plagued(c); if (e) { c.note('Work on a vaccine speeds up.'); if (!c.dry && e.vaccineTurn == null) e.vaccine = Math.min(0.98, e.vaccine + 0.12) } c.cash(c.a, -0.02, 'on research'); c.fame(c.a, 2) } },
  { id: 'aid_airlift', no: 147, name: 'Humanitarian aid airlift', cat: 'disaster', sev: 'moderate', pool: stricken, by: 'a', rate: 1.6, months: 2, gap: 1, answers: 'thank',
    when: (c) => (c.op < -25 ? 0 : c.f(true, 1.2, `${c.B} is struggling with ${why(c)}`) + c.good(5)),
    tell: (c) => [`${c.A} flies tents and medicine to ${c.B}`, `The first transport aircraft landed in ${c.b.capital} during the night, with field hospitals and drinking water for the victims of ${why(c)}.`],
    place: (c) => c.B, run: (c) => { c.pay(c.a, c.b, Math.min(c.a.economy.gdpUsd * 0.00015, c.b.economy.gdpUsd * 0.004), 'in aid'); c.unrest(c.b, -1.5); c.rel(7); c.fame(c.a, 1) } },
  { id: 'rescue_mission', no: 148, name: 'International rescue mission', cat: 'disaster', sev: 'moderate', pool: stricken, by: 'a', rate: 1.6, months: 1, gap: 2, answers: 'thank',
    when: (c) => (c.op < -45 ? 0 : c.f(c.since('earthquake', c.b) < 6 || c.since('flood', c.b) < 6 || c.since('dam_failure', c.b) < 6, 2.5, `People in ${c.B} are still missing after ${why(c)}`)),
    tell: (c) => [`Rescue teams from ${c.A} search for survivors in ${c.B}`, `With dogs and listening devices they have already pulled ${3 + Math.floor(c.rng() * 40)} people alive from the rubble. Even old quarrels are forgotten for a moment.`],
    place: (c) => c.B, run: (c) => { c.cash(c.a, -0.001, 'on the mission'); c.rel(c.op < 0 ? 12 : 7); c.fame(c.a, 1) } },
  { id: 'food_crisis', no: 149, name: 'Food security crisis', cat: 'disaster', sev: 'critical', pool: 'one', by: 'none', rate: 1, months: 9, gap: 4, answers: 'relief appeal ration',
    when: (c) => (c.a.economy.gdpPerCapitaUsd > 14000 ? 0 : c.f(c.lacks(c.a, 'grain') > 0.05 || c.lacks(c.a, 'food') > 0.05, 2, 'Not enough grain and food') + c.f(c.price('grain') > 1.25, 1.2, `Grain costs ${Math.round((c.price('grain') - 1) * 100)}% more than usual`) + (c.a.economy.gdpPerCapitaUsd < 4000 ? c.f(dry(c), 1.5, 'Drought') + c.f(c.atWar(c.a), 1.2, 'War') : 0)),
    tell: (c) => [`Hunger spreads in ${c.A}`, `Bread has become so expensive that many families eat once a day. Aid organizations are asking for help.`],
    run: (c) => { c.unrest(c.a, 5); c.stab(c.a, -2.5); c.prices(c.a, 2); c.growth(c.a, -0.2); c.dead(c.a, c.a.population.total * 0.00001) } },
  { id: 'grain_export_ban', no: 150, name: 'Agricultural export restrictions', cat: 'disaster', sev: 'moderate', by: 'a', rate: 1, months: 8, gap: 5, answers: 'talks alternative tariffs',
    pool: (s) => s.alive.filter((e) => (s.state.sim!.nations[e.id]?.trade.prod[GOOD_INDEX.grain] ?? 0) > (s.state.sim!.markets.grain?.supply ?? 1) * 0.02).flatMap((e) => (s.state.sim!.nations[e.id].trade.exportPartners ?? []).slice(0, 6).filter((id) => s.state.entities[id]?.territoryRegionIds.length).map((id) => [e.id, id])),
    when: (c) => c.f(c.price('grain') > 1.2, 1.5, `Grain costs ${Math.round((c.price('grain') - 1) * 100)}% more than usual`) + c.f(dry(c), 2, `Drought in ${c.A}`) + c.f(c.a.economy.inflationPct > 9, 0.8, `Inflation in ${c.A} at ${c.a.economy.inflationPct.toFixed(0)}%`),
    tell: (c) => [`${c.A} stops exporting grain`, `"First our own people," says the government. ${c.B} and other buyers have to look elsewhere.`],
    run: (c) => { c.supply('grain', c.a, 0.3, 'export ban'); c.prices(c.a, -0.5); c.prices(c.b, 0.4); c.rel(-4) } },
  { id: 'climate_migration', no: 151, name: 'Climate migration crisis', cat: 'disaster', sev: 'major', pool: 'border', by: 'none', rate: 0.8, months: 12, gap: 8, answers: 'shelter close aid appeal', answersA: 'relief appeal invest',
    when: (c) => (c.a.economy.gdpPerCapitaUsd > 7000 || c.b.economy.gdpPerCapitaUsd < c.a.economy.gdpPerCapitaUsd ? 0 : c.f(dry(c), 2, `Drought in ${c.A}`) + c.f(risk(c) > 1, 1, `${c.A} is hit hard by climate change`) + c.f(c.since('flood', c.a) < 100, 1, `Floods in ${c.A}`)),
    tell: (c) => [`Failed harvests drive people from ${c.A} to ${c.B}`, `Where the wells are dry, whole villages are leaving. Most of them walk.`],
    place: (c) => c.B, run: (c) => { c.flee(c.a, c.b, c.a.population.total * 0.0015); c.cost(c.b, 0.05, 'for the newcomers'); c.spirit(c.b, -0.5) } },
  { id: 'climate_accord', no: 152, name: 'International climate agreement', cat: 'disaster', sev: 'major', pool: 'big', by: 'a', rate: 0.6, months: 36, gap: 6,
    when: (c) => (c.a.economy.gdpUsd < 1e12 || (c.s.sim!.eventLog?.climate_accord != null && c.turn - c.s.sim!.eventLog.climate_accord < 250) ? 0 : c.doc(c.a).diplomacy + c.f(['flood', 'drought', 'wildfire', 'heatwave'].some((k) => c.turn - (c.s.sim!.eventLog?.[k] ?? -999) < 60), 1.2, 'A year of floods, fires and heat') + (c.dem(c.a) ? 0.5 : 0)),
    tell: (c) => [`${c.A} brings governments together on a climate agreement`, `Less coal, more forests, money for poor countries: a conference in ${c.a.capital} is to settle the details.`],
    run: (c) => { const inv = [...c.scene.alive].filter((e) => e.kind === 'country' && e.id !== c.a.id).sort((x, y) => y.economy.gdpUsd - x.economy.gdpUsd).slice(0, 16).map((e) => e.id); c.summit(c.a, 'climate', inv, `Climate Conference in ${c.a.capital}`); c.build(c.a, 'windGw', 2, '2 GW of wind power'); c.cost(c.a, 0.03, 'for climate protection'); c.fame(c.a, 2) } },
  { id: 'oil_spill', no: 153, name: 'Marine pollution incident', cat: 'disaster', sev: 'moderate', pool: 'border', by: 'none', rate: 0.6, months: 6, gap: 10, answers: 'compensate court relief protest', answersA: 'apologize compensate inquiry',
    when: (c) => (!c.coast(c.a) || !c.coast(c.b) ? 0 : 0.3 + c.f(c.makes(c.a, 'oil') > 5, 1.2, `${c.A} drills for oil at sea`) + c.f(c.a.military.equipment.ships > 80, 0.3, 'Busy shipping lanes')),
    tell: (c) => [`Oil spill off ${c.A} drifts towards ${c.B}`, `A tanker has broken apart in a storm. Fishermen on both coasts fear for their living, and volunteers are cleaning the beaches.`],
    place: (c) => `Coast of ${c.A} and ${c.B}`, run: (c) => { c.output(c.b, -0.02); c.cash(c.a, -0.02, 'on the clean-up'); c.rel(-4) } },
  { id: 'river_pollution', no: 154, name: 'Cross-border river pollution', cat: 'disaster', sev: 'moderate', pool: rivers, by: 'none', rate: 0.8, months: 5, gap: 10, answers: 'compensate talks protest court', answersA: 'apologize compensate inquiry',
    when: (c) => 0.4 + c.f((c.n(c.a).climate?.pm25 ?? 0) > 25, 1, `Weak environmental rules in ${c.A}`) + c.f(c.a.economy.gdpUsd > 2e11, 0.5, `Heavy industry in ${c.A}`),
    tell: (c) => [`Poison from ${c.A} in the ${riverOf(c)}`, `Dead fish float past the towns of ${c.B}. A chemical works upstream reported the accident only a day later.`],
    place: (c) => riverOf(c), run: (c) => { c.water(c.b, 2); c.cash(c.b, -0.02, 'on clean water'); c.rel(-6) } },
  { id: 'wildlife_pact', no: 155, name: 'International wildlife protection agreement', cat: 'disaster', sev: 'minor', pool: 'border', by: 'both', rate: 0.5, months: 24, gap: 25, answers: 'thank',
    when: (c) => (c.op < 0 || c.atWar(c.a) || c.atWar(c.b) ? 0 : 0.4 + (['KEN', 'TZA', 'BWA', 'NAM', 'ZAF', 'ZWE', 'ZMB', 'MOZ', 'UGA', 'RWA', 'COD', 'IND', 'NPL', 'BTN', 'RUS', 'CHN', 'MNG', 'IDN', 'MYS', 'BRA', 'PER', 'COL', 'ECU', 'BOL', 'CMR', 'GAB', 'CAF', 'TCD'].includes(c.a.id) ? c.f(true, 1.5, 'Rare animals live on both sides of the border') : 0)),
    tell: (c) => { const what = c.pick(['elephants', 'tigers and leopards', 'migrating birds', 'river dolphins', 'wild cattle and wolves']); return [`${c.A} and ${c.B} create a park across their border`, `Rangers of both countries will protect ${what} from poachers together.`] },
    run: (c) => { c.rel(4); c.charm(c.a, 0.4); c.charm(c.b, 0.4); c.cost(c.a, 0.005, 'for the park') } },
  { id: 'medical_supplies', no: 156, name: 'Emergency medical supplies agreement', cat: 'disaster', sev: 'minor', pool: 'friend', by: 'both', rate: 1, months: 12, gap: 5, answers: 'thank',
    when: (c) => (c.op < 5 || c.makes(c.a, 'pharmaceuticals') < 2 ? 0 : c.f(!!plagued(c), 2.5, `The ${plagued(c)?.name ?? ''} is spreading`) + c.f(c.lacks(c.b, 'pharmaceuticals') > 0.05, 2, `${c.B} is short of medicine`) + c.f(c.atWar(c.b), 1, `Hospitals in ${c.B} are full of wounded`)),
    tell: (c) => [`${c.A} will supply ${c.B} with medicine in emergencies`, `Vaccines, antibiotics and masks are to reach hospitals in ${c.B} within days when they are needed.`],
    run: (c) => { c.rel(5); c.growth(c.b, 0.05); c.unrest(c.b, -1); c.mood(c.b, 0.5) } },
  { id: 'dam_failure', no: 157, name: 'Dam failure emergency', cat: 'disaster', sev: 'critical', pool: rivers, by: 'none', rate: 0.35, months: 6, gap: 30, answers: 'relief appeal', answersA: 'relief inquiry appeal',
    when: (c) => (c.n(c.a).infra.hydroGw < 1 ? 0 : 0.2 + c.f(c.atWar(c.a), 2, `War in ${c.A}`) + c.f(c.a.economy.gdpPerCapitaUsd < 8000, 0.6, 'Old dams and little money for repairs') + c.f(c.since('flood', c.a) < 20, 1.5, 'Reservoirs are full after the floods')),
    tell: (c) => [`Dam bursts in ${c.A}, flood wave races towards ${c.B}`, `Sirens sounded along the ${riverOf(c)} all night. Tens of thousands have fled to higher ground on both sides of the border.`],
    place: (c) => riverOf(c), run: (c) => { c.pickRegion(c.a, c.b); c.dead(c.a, 100 + c.rng() * 3000); c.dead(c.b, 20 + c.rng() * 500); c.damage(15, 8); c.produce(c.a, 'electricity', 0.98); c.output(c.a, -0.2); c.rel(-3) } },
  { id: 'forest_fund', no: 158, name: 'International forest conservation fund', cat: 'disaster', sev: 'minor', by: 'a', rate: 0.6, months: 24, gap: 10, answers: 'thank',
    pool: (s) => ['BRA', 'COD', 'IDN', 'COL', 'PER', 'GAB', 'CMR', 'BOL', 'MYS', 'PNG', 'GUY', 'COG', 'MDG', 'VNM'].filter((id) => s.state.entities[id]?.territoryRegionIds.length).flatMap((id) => s.alive.filter((e) => e.id !== id && e.economy.gdpPerCapitaUsd > 25000 && e.economy.gdpUsd > 3e11).map((e) => [e.id, id])),
    when: (c) => (c.op < 0 ? 0 : c.f(true, 0.8, `${c.B} has some of the largest rainforests on Earth`) + c.doc(c.a).diplomacy),
    tell: (c) => [`${c.A} pays ${c.B} to keep its rainforest standing`, `The more forest is left each year, the more money flows. Satellites do the counting.`],
    place: (c) => c.B, run: (c) => { c.pay(c.a, c.b, Math.min(c.a.economy.gdpUsd * 0.00006, c.b.economy.gdpUsd * 0.002), 'for the forest'); c.produce(c.b, 'timber', 0.98); c.rel(5); c.charm(c.a, 0.2) } },
  { id: 'heatwave', no: 159, name: 'Extreme heat emergency', cat: 'disaster', sev: 'major', pool: 'one', by: 'none', rate: 0.6, months: 2, gap: 3, answers: 'relief ration invest ignore',
    when: (c) => (!summer(c) ? 0 : c.f(risk(c) > 0.55, risk(c) * 1.3, 'Little protection against heat')),
    tell: (c) => [`${c.A} swelters in record heat of ${43 + Math.floor(c.rng() * 8)} °C`, `Hospitals are treating thousands, rails are buckling and power stations have to be throttled.`],
    run: (c) => { c.dead(c.a, c.a.population.total * 0.000006 * (1 + c.rng())); c.growth(c.a, -0.2); c.produce(c.a, 'grain', 0.98); c.mood(c.a, -0.5) } },
  { id: 'aid_blocked', no: 160, name: 'Humanitarian aid dispute', cat: 'disaster', sev: 'moderate', pool: (s) => [...s.wars.keys()].flatMap((id) => s.alive.filter((e) => e.economy.gdpUsd > 6e11 && e.id !== id && !s.wars.get(id)!.has(e.id)).map((e) => [id, e.id])), by: 'a', rate: 1.1, months: 4, gap: 4, answers: 'protest talks pressure sanction',
    when: (c) => (c.dem(c.a) && c.op > 0 || c.op > 25 ? 0 : c.f(c.atWar(c.a), 1.3, `${c.A} is at war`) + c.f(!c.dem(c.a), 0.8, `${c.A} distrusts foreign organizations`)),
    tell: (c) => [`${c.A} holds up aid convoys from ${c.B}`, `Hundreds of trucks with food are waiting at the border. ${c.A} says weapons were found among the flour.`],
    run: (c) => { c.rel(-6); c.fame(c.a, -2); c.unrest(c.a, 2) } },
]
