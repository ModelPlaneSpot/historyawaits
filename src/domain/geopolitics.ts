import type { GovernmentType } from './schemas'

/**
 * Real-world rivalries and disputes, each with where relations rest when
 * nothing new happens between the two (-100..100) and why. The resting value
 * replaces the ideological pull: India and Pakistan are both democracies and
 * still do not drift towards friendship. Events (treaties, wars, aid, a new
 * government, a common enemy) still move a relation away from it, so none of
 * these is locked in for ever; the rest only says what it returns to.
 */
export interface Rivalry {
  a: string
  b: string
  rest: number
  /** The concrete issues, in plain words. */
  causes: string[]
}
export const RIVALRIES: Rivalry[] = [
  { a: 'PRK', b: 'KOR', rest: -65, causes: ['the Korean War never ended in a peace treaty', 'North Korea\'s nuclear and missile programme', 'the militarised border along the DMZ'] },
  { a: 'IND', b: 'PAK', rest: -55, causes: ['the dispute over Kashmir', 'cross-border terrorist attacks and retaliatory strikes', 'four wars since 1947'] },
  { a: 'ISR', b: 'IRN', rest: -80, causes: ['Iran does not recognise Israel', 'Iran\'s nuclear programme', 'Iran\'s backing for Hezbollah, Hamas and the Houthis', 'direct strikes on each other since 2024'] },
  { a: 'RUS', b: 'UKR', rest: -85, causes: ['Russia\'s invasion of 2022', 'Russian occupation of Ukrainian land, Crimea included'] },
  { a: 'SAU', b: 'IRN', rest: -30, causes: ['rivalry for leadership of the Gulf and the Muslim world', 'opposite sides in Yemen, Syria and Lebanon', 'a fragile restoration of ties in 2023'] },
  { a: 'ARE', b: 'IRN', rest: -20, causes: ['Iran holds Abu Musa and the Tunb islands, which the Emirates claim'] },
  { a: 'MAR', b: 'ESH', rest: -60, causes: ['Morocco claims and largely controls Western Sahara'] },
  { a: 'CHN', b: 'TWN', rest: -55, causes: ['China claims Taiwan and has not ruled out force', 'Chinese military pressure around the island'] },
  { a: 'SOM', b: 'SOL', rest: -45, causes: ['Somalia does not accept Somaliland\'s independence'] },
  { a: 'THA', b: 'KHM', rest: -30, causes: ['the disputed border around Preah Vihear and the border clashes of 2025'] },
  { a: 'ISR', b: 'GAZ', rest: -90, causes: ['the war in Gaza', 'Hamas\'s attack of 7 October 2023', 'the blockade of the Strip'] },
  { a: 'TUR', b: 'IRQ', rest: -20, causes: ['water: Turkish dams on the Tigris and Euphrates reduce Iraq\'s supply', 'Turkish strikes and bases against the PKK in northern Iraq', 'competing influence in Iraqi Kurdistan and over its oil exports'] },
  { a: 'ARM', b: 'AZE', rest: -45, causes: ['the wars over Nagorno-Karabakh', 'the flight of its Armenian population in 2023', 'an unsettled border and an unsigned final peace'] },
  { a: 'GRC', b: 'TUR', rest: -30, causes: ['disputed waters and airspace in the Aegean', 'the division of Cyprus', 'gas exploration in contested seas'] },
  { a: 'TUR', b: 'CYP', rest: -50, causes: ['Turkish troops in northern Cyprus since 1974', 'Turkey does not recognise the Republic of Cyprus'] },
  { a: 'TUR', b: 'ARM', rest: -35, causes: ['the closed border since 1993', 'the recognition of the Armenian genocide', 'Turkey\'s support for Azerbaijan'] },
  { a: 'CHN', b: 'IND', rest: -25, causes: ['the disputed Himalayan border and the clashes of 2020', 'China\'s close partnership with Pakistan'] },
  { a: 'CHN', b: 'JPN', rest: -20, causes: ['the dispute over the Senkaku/Diaoyu islands', 'the memory of the Second World War'] },
  { a: 'PAK', b: 'AFG', rest: -35, causes: ['Pakistani Taliban attacks from Afghan soil', 'the disputed Durand Line border'] },
  { a: 'EGY', b: 'ETH', rest: -30, causes: ['Ethiopia\'s great dam on the Blue Nile, which Egypt sees as a threat to its water'] },
  { a: 'ETH', b: 'ERI', rest: -35, causes: ['the border war of 1998-2000', 'Ethiopia\'s wish for access to the sea'] },
  { a: 'SDN', b: 'SSD', rest: -20, causes: ['the disputed Abyei region', 'oil revenue sharing since the split of 2011'] },
  { a: 'VEN', b: 'GUY', rest: -45, causes: ['Venezuela claims the Essequibo region, two thirds of Guyana'] },
  { a: 'USA', b: 'IRN', rest: -65, causes: ['Iran\'s nuclear programme and American sanctions', 'decades of hostility since 1979', 'American strikes on Iranian nuclear sites in 2025'] },
  { a: 'USA', b: 'PRK', rest: -70, causes: ['North Korea\'s nuclear weapons and missiles aimed at the United States', 'American troops in South Korea'] },
  { a: 'USA', b: 'CUB', rest: -35, causes: ['the American embargo since 1962'] },
  { a: 'ISR', b: 'LBN', rest: -55, causes: ['Hezbollah\'s war with Israel', 'Israeli troops and strikes in southern Lebanon'] },
  { a: 'ISR', b: 'SYR', rest: -40, causes: ['Israel holds the Golan Heights', 'Israeli strikes and troops in southern Syria'] },
  { a: 'DZA', b: 'MAR', rest: -45, causes: ['Algeria backs the Polisario Front in Western Sahara', 'their border has been closed since 1994'] },
  { a: 'SRB', b: 'XKX', rest: -55, causes: ['Serbia does not recognise Kosovo\'s independence'] },
  { a: 'RUS', b: 'GEO', rest: -45, causes: ['Russian troops in Abkhazia and South Ossetia since the war of 2008'] },
]

const BY_PAIR = new Map(RIVALRIES.flatMap((r) => [[`${r.a}|${r.b}`, r], [`${r.b}|${r.a}`, r]] as const))
export const rivalryOf = (aId: string, bId: string): Rivalry | null => BY_PAIR.get(`${aId}|${bId}`) ?? null

/** Pairs seeded as hostile in new worlds (scripts/generate-baseline-data.ts). */
export const HISTORICAL_RIVALRIES: [string, string][] = RIVALRIES.filter((r) => r.rest <= -50).map((r) => [r.a, r.b])

export function isHistoricalRivalry(aId: string, bId: string): boolean {
  return BY_PAIR.has(`${aId}|${bId}`)
}

/** Loose ideological camp used only to give governments a natural (small)
 *  pull toward or away from each other -- not a hard alliance system. A
 *  government with no strong camp (monarchy, failed_state) doesn't pull
 *  either way. */
export function governmentCamp(type: GovernmentType): 'open' | 'autocratic' | null {
  if (type === 'democracy') return 'open'
  if (type === 'authoritarian' || type === 'military_junta' || type === 'communist_state' || type === 'theocracy') return 'autocratic'
  return null
}

/** The opinion value a relation drifts toward absent any actual event
 *  (war, treaty, explicit diplomacy) -- this is what lets rivalries persist
 *  and ideological blocs emerge on their own instead of everything settling
 *  at neutral. */
export function naturalEquilibrium(aId: string, aGov: GovernmentType, bId: string, bGov: GovernmentType): number {
  const r = rivalryOf(aId, bId)
  if (r) return r.rest
  const campA = governmentCamp(aGov)
  const campB = governmentCamp(bGov)
  if (campA && campB) return campA === campB ? 15 : -15
  return 0
}
