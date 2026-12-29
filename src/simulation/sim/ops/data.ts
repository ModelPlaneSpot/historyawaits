import type { OpKind } from '@/domain/schemas'

/**
 * Missions already under way when the campaign begins. Strengths are
 * international personnel at the end of 2025 (SIPRI fact sheet
 * "Developments and trends in multilateral peace operations, 2025", May
 * 2026); UNDOF and UNFICYP are uniformed personnel in March 2026 (United
 * Nations). `lead` is the country listed first, others among the main
 * contributors. UNIFIL's mandate ended on 31 December 2026 (Security
 * Council resolution 2790) and it leaves during 2027.
 */
export interface Mission {
  kind: OpKind
  name: string
  org: string | null
  lead: string
  with: string[]
  host: string
  /** Region name where it is based; absent: the whole country. */
  place?: string
  people: number
  since: string
  km: number
  what: string
  leaving?: boolean
}
export const MISSIONS: Mission[] = [
  { kind: 'peacekeeping', name: 'MINUSCA', org: 'UN', lead: 'RWA', with: ['BGD', 'PAK', 'EGY', 'ZMB'], host: 'CAF', place: 'Bangui', people: 15649, since: '2014', km: 330, what: 'Protect civilians and support the peace process in the Central African Republic' },
  { kind: 'peacekeeping', name: 'UNMISS', org: 'UN', lead: 'RWA', with: ['IND', 'NPL', 'BGD', 'ETH'], host: 'SSD', people: 12232, since: '2011', km: 330, what: 'Protect civilians and support the peace agreement in South Sudan' },
  { kind: 'peacekeeping', name: 'MONUSCO', org: 'UN', lead: 'PAK', with: ['IND', 'BGD', 'NPL', 'IDN', 'ZAF'], host: 'COD', place: 'Nord-Kivu', people: 9627, since: '1999', km: 260, what: 'Protect civilians in the east of the Democratic Republic of the Congo' },
  { kind: 'peacekeeping', name: 'UNIFIL', org: 'UN', lead: 'ITA', with: ['IDN', 'IND', 'GHA', 'ESP', 'FRA'], host: 'LBN', place: 'An Nabatiyah', people: 8020, since: '1978', km: 45, what: 'Watch over the south of Lebanon; its mandate has ended and it is leaving during 2027', leaving: true },
  { kind: 'peacekeeping', name: 'UNISFA', org: 'UN', lead: 'PAK', with: ['GHA', 'BGD', 'CHN', 'IND'], host: 'SDN', place: 'South Kordufan', people: 3011, since: '2011', km: 120, what: 'Keep the Abyei area between Sudan and South Sudan free of armed forces' },
  { kind: 'observers', name: 'UNDOF', org: 'UN', lead: 'NPL', with: ['URY', 'IND', 'FJI', 'KAZ'], host: 'SYR', place: 'UNDOF', people: 951, since: '1974', km: 35, what: 'Observe the separation of Israeli and Syrian forces on the Golan' },
  { kind: 'peacekeeping', name: 'UNFICYP', org: 'UN', lead: 'GBR', with: ['ARG', 'SVK'], host: 'CYP', place: 'Nicosia', people: 792, since: '1964', km: 40, what: 'Patrol the buffer zone that divides Cyprus' },
  { kind: 'peacekeeping', name: 'KFOR', org: 'NATO', lead: 'ITA', with: ['USA', 'DEU', 'TUR', 'GRC', 'HUN'], host: 'XKX', people: 5249, since: '1999', km: 60, what: 'Keep a safe and secure environment in Kosovo' },
  { kind: 'peacekeeping', name: 'EUFOR Althea', org: 'EU', lead: 'ROU', with: ['HUN', 'BGR', 'AUT', 'ITA', 'TUR'], host: 'BIH', place: 'Sarajevo', people: 1207, since: '2004', km: 110, what: 'Support a safe environment in Bosnia and Herzegovina' },
  { kind: 'peacekeeping', name: 'AUSSOM', org: 'AU', lead: 'UGA', with: ['ETH', 'EGY', 'KEN', 'DJI'], host: 'SOM', people: 11751, since: '2025', km: 300, what: 'Support Somalia against al-Shabaab' },
  { kind: 'observers', name: 'Multinational Force and Observers', org: null, lead: 'USA', with: ['COL', 'FJI', 'CAN', 'ITA'], host: 'EGY', place: "Janub Sina'", people: 1165, since: '1982', km: 90, what: 'Observe the peace treaty between Egypt and Israel in the Sinai' },
  { kind: 'peacekeeping', name: 'Transnistria joint peacekeeping force', org: null, lead: 'RUS', with: ['MDA'], host: 'MDA', place: 'Transnistria', people: 1371, since: '1992', km: 40, what: 'Patrol the security zone along the Dniester' },
  { kind: 'coalition', name: 'Gang Suppression Force', org: null, lead: 'KEN', with: ['GTM', 'SLV', 'JAM', 'BHS'], host: 'HTI', place: 'Ouest', people: 982, since: '2025', km: 50, what: 'Help the police of Haiti against armed gangs' },
]

/** Navies known to operate submarines. */
export const SUB_NAVIES = new Set(['USA', 'RUS', 'CHN', 'PRK', 'IRN', 'JPN', 'KOR', 'IND', 'TUR', 'GRC', 'GBR', 'FRA', 'DEU', 'ITA', 'ESP', 'NOR', 'SWE', 'NLD', 'AUS', 'CAN', 'BRA', 'CHL', 'PER', 'COL', 'ECU', 'EGY', 'DZA', 'ISR', 'PAK', 'VNM', 'IDN', 'MYS', 'SGP', 'TWN', 'ZAF', 'POL', 'PRT', 'BGD', 'MMR'])
/** Fleets that sail with an aircraft carrier. */
export const CARRIER_FLEETS = new Set(['US Second Fleet', 'US Third Fleet', 'US Seventh Fleet', 'UK Carrier Strike Group', 'French Mediterranean Fleet', 'North Sea Fleet', 'South Sea Fleet', 'Indian Western Fleet', 'Italian Navy'])

/** Countries that give most of the world's peacekeepers (UN figures, 2025). */
export const PEACE_ARMIES = ['NPL', 'RWA', 'BGD', 'IND', 'IDN', 'GHA', 'PAK', 'CHN', 'MAR', 'TZA', 'ETH', 'ITA', 'ESP', 'IRL', 'URY', 'JOR', 'SEN', 'KEN', 'ZAF', 'EGY', 'FIN', 'FJI', 'MNG', 'BRA', 'AUT']
