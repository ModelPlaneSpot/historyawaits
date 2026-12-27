import type { WorldEntity } from '@/domain/schemas'
import type { Ctx, Scene } from '../context'

/** Special sources of candidates, for events that need a rare situation. */
const both = (l: string[][]) => l.flatMap(([a, b, ...r]) => [[a, b, ...r], [b, a, ...r]])

/** Rivers: upstream country, downstream country, name. */
export const RIVERS: [string, string, string][] = [
  ['ETH', 'EGY', 'Nile'], ['ETH', 'SDN', 'Blue Nile'], ['SDN', 'EGY', 'Nile'], ['UGA', 'SSD', 'White Nile'], ['TUR', 'SYR', 'Euphrates'], ['TUR', 'IRQ', 'Tigris'], ['SYR', 'IRQ', 'Euphrates'], ['IRN', 'IRQ', 'Karun'],
  ['CHN', 'IND', 'Brahmaputra'], ['CHN', 'VNM', 'Mekong'], ['CHN', 'LAO', 'Mekong'], ['LAO', 'KHM', 'Mekong'], ['LAO', 'THA', 'Mekong'], ['KHM', 'VNM', 'Mekong'], ['CHN', 'MMR', 'Salween'], ['CHN', 'KAZ', 'Ili'], ['IND', 'PAK', 'Indus'], ['IND', 'BGD', 'Ganges'], ['NPL', 'IND', 'Kosi'], ['BTN', 'IND', 'Manas'],
  ['TJK', 'UZB', 'Amu Darya'], ['KGZ', 'UZB', 'Syr Darya'], ['KGZ', 'KAZ', 'Syr Darya'], ['AFG', 'IRN', 'Helmand'], ['AFG', 'PAK', 'Kabul'], ['RUS', 'KAZ', 'Ural'], ['TUR', 'GEO', 'Chorokhi'], ['GEO', 'AZE', 'Kura'], ['ARM', 'AZE', 'Aras'],
  ['USA', 'MEX', 'Colorado'], ['USA', 'CAN', 'Columbia'], ['BRA', 'PRY', 'Paraná'], ['BRA', 'ARG', 'Uruguay'], ['PRY', 'ARG', 'Paraná'], ['BOL', 'PRY', 'Pilcomayo'], ['PER', 'BRA', 'Amazon'], ['COL', 'VEN', 'Orinoco'], ['ECU', 'PER', 'Marañón'],
  ['CHE', 'DEU', 'Rhine'], ['DEU', 'NLD', 'Rhine'], ['FRA', 'BEL', 'Meuse'], ['BEL', 'NLD', 'Meuse'], ['CZE', 'DEU', 'Elbe'], ['DEU', 'AUT', 'Danube'], ['AUT', 'HUN', 'Danube'], ['HUN', 'SRB', 'Danube'], ['SRB', 'ROU', 'Danube'], ['ESP', 'PRT', 'Tagus'], ['UKR', 'MDA', 'Dniester'], ['BGR', 'GRC', 'Maritsa'], ['MKD', 'GRC', 'Vardar'], ['CHE', 'FRA', 'Rhône'], ['BLR', 'UKR', 'Dnieper'],
  ['GIN', 'MLI', 'Niger'], ['MLI', 'NER', 'Niger'], ['NER', 'NGA', 'Niger'], ['MLI', 'SEN', 'Senegal'], ['BFA', 'GHA', 'Volta'], ['CMR', 'NGA', 'Benue'], ['LSO', 'ZAF', 'Orange'], ['ZAF', 'MOZ', 'Limpopo'], ['ZMB', 'MOZ', 'Zambezi'], ['ZWE', 'MOZ', 'Zambezi'], ['AGO', 'NAM', 'Okavango'], ['ETH', 'KEN', 'Omo'], ['ETH', 'SOM', 'Juba'], ['RWA', 'TZA', 'Kagera'],
  ['JOR', 'ISR', 'Jordan'], ['LBN', 'ISR', 'Hasbani'], ['SYR', 'JOR', 'Yarmouk'],
]
const alive = (s: Scene, id: string) => !!s.state.entities[id] && s.state.entities[id].territoryRegionIds.length > 0
export const rivers = (s: Scene): string[][] => RIVERS.filter(([a, b]) => alive(s, a) && alive(s, b)).map(([a, b]) => [a, b])
export const riverOf = (c: Ctx): string => RIVERS.find(([a, b]) => (a === c.a.id && b === c.b.id) || (b === c.a.id && a === c.b.id))?.[2] ?? 'shared river'

/** Seas where ships are attacked: weak coastal state, name of the waters. */
export const PIRATE_WATERS: [string, string][] = [['SOM', 'the Gulf of Aden'], ['YEM', 'the Red Sea'], ['NGA', 'the Gulf of Guinea'], ['IDN', 'the Strait of Malacca'], ['PHL', 'the Sulu Sea'], ['VEN', 'the southern Caribbean'], ['HTI', 'the Windward Passage'], ['BGD', 'the Bay of Bengal'], ['PER', 'the waters off Callao'], ['TGO', 'the Gulf of Guinea'], ['BEN', 'the Gulf of Guinea'], ['GHA', 'the Gulf of Guinea'], ['LBY', 'the central Mediterranean']]
/** Canals and straits ships must pass, and who controls them. */
export const PASSAGES: Record<string, string> = { EGY: 'the Suez Canal', PAN: 'the Panama Canal', TUR: 'the Turkish Straits', IRN: 'the Strait of Hormuz', OMN: 'the Strait of Hormuz', DJI: 'the Bab el-Mandeb', YEM: 'the Bab el-Mandeb', SGP: 'the Strait of Malacca', MYS: 'the Strait of Malacca', IDN: 'the Sunda Strait', DNK: 'the Danish Straits', DEU: 'the Kiel Canal', MAR: 'the Strait of Gibraltar', TWN: 'the Taiwan Strait' }

/** Countries seeking a seat in a defence organization, with a leading member. */
export const applicants = (s: Scene): string[][] => Object.values(s.state.sim!.orgs).filter((o) => o.active && o.kind === 'defense').flatMap((o) => {
  const lead = [...o.memberIds].filter((m) => alive(s, m)).sort((x, y) => s.state.entities[y].economy.gdpUsd - s.state.entities[x].economy.gdpUsd)[0]
  return lead ? s.alive.filter((e) => e.kind === 'country' && !o.memberIds.includes(e.id) && o.memberIds.some((m) => s.borders.get(e.id)?.has(m))).map((e) => [e.id, lead]) : []
})
export const defenceMembers = (s: Scene): string[][] => Object.values(s.state.sim!.orgs).filter((o) => o.active && o.kind === 'defense').flatMap((o) => o.memberIds.filter((m) => alive(s, m)).flatMap((m) => { const lead = [...o.memberIds].filter((x) => x !== m && alive(s, x)).sort((x, y) => s.state.entities[y].economy.gdpUsd - s.state.entities[x].economy.gdpUsd)[0]; return lead ? [[m, lead]] : [] }))
/** [host, operator] of every foreign base. */
export const bases = (s: Scene): string[][] => Object.values(s.state.treaties).filter((t) => t.active && t.base && alive(s, t.base.hostId) && alive(s, t.base.operatorId)).map((t) => [t.base!.hostId, t.base!.operatorId])
/** [unrecognized territory's possible friend, territory]. */
export const unrecognized = (s: Scene): string[][] => s.alive.filter((e) => e.kind === 'disputed_entity').flatMap((d) => s.alive.filter((e) => e.kind === 'country' && !d.claimantIds.includes(e.id) && e.economy.gdpUsd > 1e10).map((e) => [e.id, d.id]))
/** [fighting country, neighbour that is not in the war]. */
export const nearWar = (s: Scene): string[][] => [...s.wars.keys()].flatMap((id) => [...(s.borders.get(id) ?? [])].filter((n) => !s.wars.get(id)!.has(n) && alive(s, n) && alive(s, id)).map((n) => [id, n]))
/** Countries in civil war: [government]. */
export const civilWars = (s: Scene): string[][] => Object.values(s.state.wars).filter((w) => w.active && w.isCivilWar && alive(s, w.defenderIds[0])).map((w) => [w.defenderIds[0]])
/** [country with an independence movement, other country]. */
export const separatism = (s: Scene): string[][] => (s.state.sim!.movements ?? []).filter((m) => m.status === 'active' && alive(s, m.countryId)).flatMap((m) => s.state.entities[m.countryId].relations.filter((r) => alive(s, r.otherEntityId)).map((r) => [r.otherEntityId, m.countryId]))
/** Where something of a kind was recorded lately: [that country, partner]. */
export const recently = (category: string, ticks: number, re?: RegExp) => (s: Scene): string[][] => s.alive.filter((e) => s.news.get(e.id)?.some((h) => s.turn - h.turn <= ticks && h.category === category && h.entityIds[0] === e.id && (!re || re.test(h.title)))).flatMap((e) => {
  const near = [...(s.borders.get(e.id) ?? [])]
  const known = e.relations.map((r) => r.otherEntityId)
  return [...new Set([...near, ...known])].filter((id) => alive(s, id) && s.state.entities[id].kind === 'country').map((id) => [e.id, id])
})
/** Pairs that saw one of these events within so many ticks. */
export const pairsAfter = (ticks: number, ...defs: string[]) => (s: Scene): string[][] => {
  const out: string[][] = []
  for (const [k, t] of Object.entries(s.state.sim!.eventLog ?? {})) {
    if (s.turn - t > ticks) continue
    const [d, a, b] = k.split('|')
    if (b && defs.includes(d) && alive(s, a) && alive(s, b)) out.push([a, b])
  }
  return both(out)
}
/** Producers of a good with the countries that must import it. */
export const sellers = (g: number, share: number) => (s: Scene): string[][] => {
  const supply = s.alive.reduce((a, e) => a + (s.state.sim!.nations[e.id]?.trade.prod[g] ?? 0), 0)
  const big = s.alive.filter((e) => (s.state.sim!.nations[e.id]?.trade.prod[g] ?? 0) > supply * share)
  const need = s.alive.filter((e) => { const t = s.state.sim!.nations[e.id]?.trade; return t && t.cons[g] > supply * 0.004 && t.prod[g] < t.cons[g] * 0.7 })
  return big.flatMap((a) => need.filter((b) => b.id !== a.id).map((b) => [a.id, b.id]))
}
export const isDry = (e: WorldEntity) => ['SAU', 'ARE', 'KWT', 'QAT', 'BHR', 'OMN', 'ISR', 'JOR', 'EGY', 'LBY', 'DZA', 'TUN', 'MAR', 'YEM', 'IRN', 'IRQ', 'ESP', 'CYP', 'MLT', 'AUS', 'CHL', 'PER', 'NAM', 'ZAF', 'IND', 'PAK', 'SGP', 'DJI', 'SOM', 'ERI', 'MRT', 'SEN', 'CPV', 'PSE', 'GAZ', 'TKM'].includes(e.id)
export { both }
