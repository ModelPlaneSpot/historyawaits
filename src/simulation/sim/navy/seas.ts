import type { WorldEntity, WorldState } from '@/domain/schemas'

/**
 * The seas fleets sail and stand in: named waters with a position on the
 * map, the sea lanes between them (fleets sail lane by lane, never across
 * land), and the countries whose coasts they wash.
 */
export interface Sea {
  id: string
  name: string
  lon: number
  lat: number
  re: RegExp
  /** Only a waypoint: fleets pass through, and can be sent there. */
  narrows?: boolean
  /** The strait or canal (sim/order/supply.ts) it watches over. */
  straitId?: string
}

export const SEAS: Sea[] = [
  { id: 'barents', name: 'the Barents Sea', lon: 38, lat: 72, re: /\bbarents\b|\barctic\b/i },
  { id: 'norwegian', name: 'the Norwegian Sea', lon: 2, lat: 65, re: /\bnorwegian sea\b|\bgiuk\b/i },
  { id: 'north', name: 'the North Sea', lon: 3.5, lat: 56, re: /\bnorth sea\b|\benglish channel\b/i },
  { id: 'baltic', name: 'the Baltic Sea', lon: 19, lat: 57, re: /\bbaltic\b|\bdanish straits?\b|\bkaliningrad\b/i, straitId: 'danish' },
  { id: 'natl', name: 'the North Atlantic', lon: -32, lat: 47, re: /\bnorth atlantic\b|\batlantic\b/i },
  { id: 'watl', name: 'the Western Atlantic', lon: -68, lat: 35, re: /\bwestern atlantic\b|\beast coast\b/i },
  { id: 'biscay', name: 'the Bay of Biscay', lon: -6, lat: 46, re: /\bbiscay\b/i },
  { id: 'gibraltar', name: 'the Strait of Gibraltar', lon: -6.5, lat: 35.8, re: /\bgibraltar\b/i, narrows: true, straitId: 'gibraltar' },
  { id: 'wmed', name: 'the Western Mediterranean', lon: 4.5, lat: 39.5, re: /\bwestern mediterranean\b|\bbalearic\b|\btyrrhenian\b/i },
  { id: 'cmed', name: 'the Central Mediterranean', lon: 17, lat: 35.5, re: /\bcentral mediterranean\b|\bionian\b|\bmediterranean\b|\bthe med\b/i },
  { id: 'emed', name: 'the Eastern Mediterranean', lon: 31, lat: 33.8, re: /\beastern mediterranean\b|\blevant\b|\baegean\b/i },
  { id: 'black', name: 'the Black Sea', lon: 34, lat: 43.3, re: /\bblack sea\b|\bbosph?orus\b|\bdardanelles\b|\bturkish straits?\b/i, straitId: 'bosporus' },
  { id: 'red', name: 'the Red Sea', lon: 38.5, lat: 20.5, re: /\bred sea\b|\bsuez\b/i, straitId: 'suez' },
  { id: 'aden', name: 'the Gulf of Aden', lon: 47.5, lat: 12.6, re: /\bgulf of aden\b|\bbab\s*[- ]?\s*(?:el|al)\b|\bhorn of africa\b/i, straitId: 'bab' },
  { id: 'gulf', name: 'the Persian Gulf', lon: 51.5, lat: 27, re: /\b(?:persian|arabian) gulf\b|\bthe gulf\b|\bhormuz\b/i, straitId: 'hormuz' },
  { id: 'arabian', name: 'the Arabian Sea', lon: 64, lat: 16, re: /\barabian sea\b|\bgulf of oman\b/i },
  { id: 'indian', name: 'the Indian Ocean', lon: 78, lat: -8, re: /\bindian ocean\b|\bdiego garcia\b/i },
  { id: 'bengal', name: 'the Bay of Bengal', lon: 88, lat: 14, re: /\bbay of bengal\b|\bandaman\b/i },
  { id: 'malacca', name: 'the Strait of Malacca', lon: 99.5, lat: 4.2, re: /\bmalacca\b|\bsingapore strait\b/i, narrows: true, straitId: 'malacca' },
  { id: 'scs', name: 'the South China Sea', lon: 113, lat: 12, re: /\bsouth china sea\b|\bspratly\b|\bparacel\b/i },
  { id: 'java', name: 'the Java Sea', lon: 111, lat: -4.8, re: /\bjava sea\b|\bindonesian waters\b/i },
  { id: 'luzon', name: 'the Luzon Strait', lon: 121, lat: 20.8, re: /\bluzon\b|\bbashi channel\b/i, narrows: true },
  { id: 'taiwan', name: 'the Taiwan Strait', lon: 119.5, lat: 24, re: /\btaiwan strait\b/i, straitId: 'taiwan' },
  { id: 'ecs', name: 'the East China Sea', lon: 125.5, lat: 29, re: /\beast china sea\b|\bsenkaku\b|\bokinawa\b/i },
  { id: 'yellow', name: 'the Yellow Sea', lon: 123, lat: 36, re: /\byellow sea\b|\bbohai\b|\bwest sea\b/i },
  { id: 'japan', name: 'the Sea of Japan', lon: 134, lat: 40, re: /\bsea of japan\b|\beast sea\b/i },
  { id: 'wpac', name: 'the Philippine Sea', lon: 135, lat: 21, re: /\bphilippine sea\b|\bwestern pacific\b|\bguam\b/i },
  { id: 'coral', name: 'the Coral Sea', lon: 155, lat: -17, re: /\bcoral sea\b|\bsolomon\b/i },
  { id: 'tasman', name: 'the Tasman Sea', lon: 160, lat: -37, re: /\btasman\b/i },
  { id: 'cpac', name: 'the Central Pacific', lon: -157, lat: 20, re: /\bcentral pacific\b|\bhawaii\b|\bpacific\b/i },
  { id: 'epac', name: 'the Eastern Pacific', lon: -125, lat: 33, re: /\beastern pacific\b|\bwest coast\b/i },
  { id: 'panama', name: 'the Panama Canal', lon: -79.8, lat: 7.5, re: /\bpanama canal\b/i, narrows: true, straitId: 'panama' },
  { id: 'sepac', name: 'the South-East Pacific', lon: -84, lat: -15, re: /\bsouth[- ]east pacific\b|\bsouth pacific\b/i },
  { id: 'horn', name: 'Cape Horn', lon: -67, lat: -57.5, re: /\bcape horn\b|\bdrake passage\b/i, narrows: true },
  { id: 'carib', name: 'the Caribbean Sea', lon: -75, lat: 15, re: /\bcaribbean\b/i },
  { id: 'gulfmex', name: 'the Gulf of Mexico', lon: -90, lat: 25, re: /\bgulf of mexico\b|\bgulf of america\b/i },
  { id: 'verde', name: 'the Central Atlantic', lon: -25, lat: 15, re: /\bcentral atlantic\b|\bcape verde\b/i },
  { id: 'satl', name: 'the South Atlantic', lon: -28, lat: -22, re: /\bsouth atlantic\b|\bfalklands?\b/i },
  { id: 'guinea', name: 'the Gulf of Guinea', lon: 3, lat: 2, re: /\bgulf of guinea\b/i },
  { id: 'cape', name: 'the Cape of Good Hope', lon: 21, lat: -38, re: /\bcape of good hope\b/i, narrows: true },
  { id: 'mozambique', name: 'the Mozambique Channel', lon: 42, lat: -21, re: /\bmozambique channel\b|\bmadagascar\b/i },
  { id: 'caspian', name: 'the Caspian Sea', lon: 51, lat: 41, re: /\bcaspian\b/i },
]
export const SEA: Record<string, Sea> = Object.fromEntries(SEAS.map((s) => [s.id, s]))

/** Sea lanes. */
const LANES: [string, string][] = [
  ['barents', 'norwegian'], ['norwegian', 'north'], ['norwegian', 'natl'], ['north', 'baltic'], ['north', 'biscay'],
  ['natl', 'watl'], ['natl', 'biscay'], ['natl', 'gibraltar'], ['natl', 'verde'], ['natl', 'carib'],
  ['biscay', 'gibraltar'], ['gibraltar', 'wmed'], ['gibraltar', 'verde'], ['wmed', 'cmed'], ['cmed', 'emed'], ['emed', 'black'], ['emed', 'red'],
  ['red', 'aden'], ['aden', 'arabian'], ['aden', 'indian'], ['arabian', 'gulf'], ['arabian', 'indian'], ['indian', 'bengal'], ['indian', 'mozambique'],
  ['bengal', 'malacca'], ['malacca', 'scs'], ['malacca', 'java'], ['scs', 'java'], ['scs', 'taiwan'], ['scs', 'luzon'], ['luzon', 'wpac'], ['luzon', 'taiwan'],
  ['taiwan', 'ecs'], ['ecs', 'yellow'], ['ecs', 'japan'], ['ecs', 'wpac'], ['wpac', 'coral'], ['wpac', 'cpac'], ['coral', 'tasman'], ['java', 'coral'],
  ['cpac', 'epac'], ['epac', 'sepac'], ['epac', 'panama'], ['panama', 'carib'], ['panama', 'sepac'], ['sepac', 'horn'], ['horn', 'satl'],
  ['carib', 'watl'], ['carib', 'gulfmex'], ['verde', 'satl'], ['verde', 'guinea'], ['satl', 'guinea'], ['satl', 'cape'], ['cape', 'mozambique'],
]
const NEXT = new Map<string, string[]>(SEAS.map((s) => [s.id, []]))
for (const [a, b] of LANES) { NEXT.get(a)!.push(b); NEXT.get(b)!.push(a) }
export const lanesOf = (id: string): string[] => NEXT.get(id) ?? []

/** Great-circle distance in km. */
export function distanceKm(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const r = Math.PI / 180
  const h = Math.sin(((bLat - aLat) * r) / 2) ** 2 + Math.cos(aLat * r) * Math.cos(bLat * r) * Math.sin(((bLon - aLon) * r) / 2) ** 2
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)))
}
const seaKm = (a: string, b: string) => distanceKm(SEA[a].lat, SEA[a].lon, SEA[b].lat, SEA[b].lon)

/** The shortest way by sea, from a sea to another (both included), or null
 *  when they are not connected (the Caspian). */
export function routeBetween(from: string, to: string): { path: string[]; km: number } | null {
  if (from === to) return { path: [from], km: 0 }
  const dist = new Map<string, number>([[from, 0]])
  const prev = new Map<string, string>()
  const open = new Set([from])
  while (open.size) {
    let cur = ''
    for (const id of open) if (!cur || dist.get(id)! < dist.get(cur)!) cur = id
    open.delete(cur)
    if (cur === to) break
    for (const n of lanesOf(cur)) {
      const d = dist.get(cur)! + seaKm(cur, n)
      if (d < (dist.get(n) ?? Infinity)) { dist.set(n, d); prev.set(n, cur); open.add(n) }
    }
  }
  if (!dist.has(to)) return null
  const path = [to]
  while (path[0] !== from) path.unshift(prev.get(path[0])!)
  return { path, km: Math.round(dist.get(to)!) }
}

/** Sailing speed of a fleet on deployment: about 30 km an hour. */
export const KM_PER_DAY = 700

/**
 * The seas on a country's coasts. Curated for the countries whose coasts
 * reach several seas; for the rest, the seas nearest to their centre.
 */
const COASTS: Record<string, string[]> = {
  USA: ['watl', 'gulfmex', 'epac', 'cpac'], CAN: ['natl', 'watl', 'epac'], MEX: ['gulfmex', 'epac', 'carib'], RUS: ['barents', 'baltic', 'black', 'japan', 'caspian'],
  CHN: ['yellow', 'ecs', 'scs', 'taiwan'], TWN: ['taiwan', 'ecs', 'wpac'], JPN: ['japan', 'ecs', 'wpac'], KOR: ['yellow', 'japan', 'ecs'], PRK: ['yellow', 'japan'],
  PHL: ['scs', 'wpac', 'luzon'], VNM: ['scs'], IDN: ['java', 'malacca', 'indian', 'coral'], MYS: ['malacca', 'scs'], SGP: ['malacca', 'scs'], THA: ['scs', 'bengal'],
  IND: ['arabian', 'bengal', 'indian'], PAK: ['arabian'], LKA: ['indian', 'bengal'], BGD: ['bengal'], MMR: ['bengal'], AUS: ['coral', 'tasman', 'indian', 'java'], NZL: ['tasman'],
  GBR: ['north', 'natl', 'biscay'], IRL: ['natl'], FRA: ['biscay', 'wmed', 'north'], ESP: ['biscay', 'wmed', 'gibraltar'], PRT: ['natl', 'biscay'], ITA: ['wmed', 'cmed'],
  DEU: ['north', 'baltic'], DNK: ['north', 'baltic'], NOR: ['north', 'norwegian', 'barents'], SWE: ['baltic'], FIN: ['baltic'], POL: ['baltic'], EST: ['baltic'], LVA: ['baltic'], LTU: ['baltic'], NLD: ['north'], BEL: ['north'], ISL: ['norwegian', 'natl'],
  GRC: ['emed', 'cmed'], TUR: ['black', 'emed'], CYP: ['emed'], ISR: ['emed', 'red'], LBN: ['emed'], SYR: ['emed'], EGY: ['emed', 'red'], LBY: ['cmed'], TUN: ['cmed', 'wmed'], DZA: ['wmed'], MAR: ['gibraltar', 'wmed', 'verde'],
  GAZ: ['emed'], PSE: ['emed'], UKR: ['black'], ROU: ['black'], BGR: ['black'], GEO: ['black'], HRV: ['cmed'], MLT: ['cmed'], ALB: ['cmed'], MNE: ['cmed'], SVN: ['cmed'],
  SAU: ['red', 'gulf'], YEM: ['red', 'aden'], OMN: ['arabian', 'gulf'], ARE: ['gulf'], QAT: ['gulf'], BHR: ['gulf'], KWT: ['gulf'], IRQ: ['gulf'], IRN: ['gulf', 'arabian', 'caspian'],
  ERI: ['red'], DJI: ['aden'], SOM: ['aden', 'indian'], SDN: ['red'], KEN: ['indian'], TZA: ['indian'], MOZ: ['mozambique'], MDG: ['mozambique', 'indian'], ZAF: ['cape', 'mozambique'],
  BRA: ['satl'], ARG: ['satl', 'horn'], CHL: ['sepac', 'horn'], PER: ['sepac'], ECU: ['sepac'], COL: ['carib', 'sepac'], VEN: ['carib'], CUB: ['carib', 'gulfmex'], PAN: ['panama', 'carib'],
  AZE: ['caspian'], KAZ: ['caspian'], TKM: ['caspian'], NGA: ['guinea'], GHA: ['guinea'], CIV: ['guinea'], CMR: ['guinea'], AGO: ['satl'], NAM: ['satl', 'cape'], SEN: ['verde'],
}
/** Countries without a coast: they have no fleet to send. */
const LANDLOCKED = new Set(['AFG', 'AND', 'ARM', 'AUT', 'BLR', 'BOL', 'BWA', 'BFA', 'BDI', 'CAF', 'TCD', 'CZE', 'ETH', 'HUN', 'XKX', 'KGZ', 'LAO', 'LSO', 'LIE', 'LUX', 'MWI', 'MLI', 'MDA', 'MNG', 'NPL', 'NER', 'MKD', 'PRY', 'RWA', 'SMR', 'SRB', 'SVK', 'SSD', 'CHE', 'TJK', 'UGA', 'UZB', 'VAT', 'ZMB', 'ZWE', 'SWZ'])

export const hasCoast = (e: WorldEntity): boolean => !LANDLOCKED.has(e.id)
export function coastsOf(state: WorldState, id: string): string[] {
  if (COASTS[id]) return COASTS[id]
  const e = state.entities[id]
  if (!e || !hasCoast(e)) return []
  const l = SEAS.filter((s) => !s.narrows).map((s) => ({ id: s.id, km: distanceKm(e.latlng[0], e.latlng[1], s.lat, s.lon) })).sort((a, b) => a.km - b.km)
  return l.filter((x, i) => i === 0 || x.km < l[0].km * 1.25 + 300).slice(0, 2).map((x) => x.id)
}
/** The countries whose coasts a sea washes. */
export function shoresOf(state: WorldState, seaId: string): string[] {
  return Object.keys(state.entities).filter((id) => coastsOf(state, id).includes(seaId))
}
/** The sea named in a text: a sea, strait or ocean, or the waters off a
 *  country ("off Taiwan", "near Cuba", "to Israel's coast"). */
export function seaIn(t: string): Sea | null {
  // The most specific name first ("eastern mediterranean" before "mediterranean").
  let best: { s: Sea; at: number; len: number } | null = null
  for (const s of SEAS) {
    const m = t.match(s.re)
    if (m && (!best || m[0].length > best.len)) best = { s, at: m.index ?? 0, len: m[0].length }
  }
  return best?.s ?? null
}
