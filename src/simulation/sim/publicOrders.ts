import { noteVisit } from './life/orders'
import { openEmbassy } from './life/abroad'
import { grievance } from './life/words'
import { keep, lifeOf } from './life/store'
import { jot } from './diary/store'
import type { GovernmentType, NationSim, WorldEntity, WorldState } from '@/domain/schemas'
import { adjustOpinion } from '../modules/diplomacy'
import { withArticles } from '../modules/news'
import { yearsToTicks } from '../gameDate'
import { composeBonuses } from './budget'
import { refuse, registerOrders, usdText } from './civicOrders'
import { clamp, nextSimId, round } from './ids'
import { opinionOf } from './negotiation'
import { sendPeacekeepers } from './ops/un'
import { findOrg, removeMember, theOrg } from './organizations'
import { changeConduct, remember } from './relations'

/**
 * The orders that have no system of their own but are part of governing:
 * laws on how people live, the form of government, gestures towards other
 * countries, and one-off government programmes. Each changes real figures,
 * needs parliament's vote where a law is needed, and is remembered.
 */

// ------------------------------------------------------------------- laws
interface SocialLaw {
  id: string
  re: RegExp
  name: string
  /** What "allowed" and "banned" are called for this subject. */
  on: string
  off: string
  /** Approval of allowing it in a liberal society (reversed in a conservative one). */
  mood: number
  /** While allowed / while banned: % of GDP cost, growth, unrest target shift. */
  allowed?: Effect
  banned?: Effect
  /** Where it starts allowed (true) or banned (false), if known. */
  start?: (e: WorldEntity) => boolean | null
}
interface Effect { cost?: number; growth?: number; mood?: number; unrest?: number; stability?: number }
const inList = (...ids: string[]) => (e: WorldEntity) => ids.includes(e.id)
const democracy = (e: WorldEntity) => e.government.type === 'democracy'
const EXECUTES = inList('USA', 'CHN', 'IRN', 'SAU', 'IRQ', 'EGY', 'JPN', 'IND', 'PAK', 'SGP', 'VNM', 'PRK', 'YEM', 'SOM', 'SYR', 'AFG', 'BGD', 'IDN', 'KWT', 'ARE', 'OMN', 'QAT', 'BHR', 'JOR', 'LBY', 'SDN', 'SSD', 'NGA', 'ETH', 'UGA', 'TWN', 'THA', 'MYS', 'BLR', 'CUB', 'GAZ', 'BWA')
const MARRIAGE = inList('NLD', 'BEL', 'ESP', 'CAN', 'ZAF', 'NOR', 'SWE', 'PRT', 'ISL', 'ARG', 'DNK', 'BRA', 'FRA', 'URY', 'NZL', 'GBR', 'LUX', 'USA', 'IRL', 'COL', 'FIN', 'MLT', 'DEU', 'AUS', 'AUT', 'TWN', 'ECU', 'CRI', 'CHL', 'CHE', 'SVN', 'CUB', 'MEX', 'AND', 'EST', 'GRC', 'LIE', 'THA')
const NO_ABORTION = inList('POL', 'MLT', 'SLV', 'NIC', 'HND', 'DOM', 'EGY', 'IRQ', 'PHL', 'SEN', 'MDG', 'COG', 'AND', 'VAT', 'LAO', 'HTI', 'SUR', 'JAM')
const CONSCRIPTS = inList('ISR', 'KOR', 'PRK', 'RUS', 'UKR', 'TUR', 'GRC', 'FIN', 'EST', 'LVA', 'LTU', 'NOR', 'SWE', 'DNK', 'AUT', 'CHE', 'SGP', 'IRN', 'EGY', 'DZA', 'VNM', 'THA', 'TWN', 'BRA', 'ERI', 'BLR', 'KAZ', 'UZB', 'AZE', 'ARM', 'GEO', 'CYP', 'CYN', 'SYR', 'MMR', 'CUB', 'ARE', 'QAT', 'KWT', 'JOR', 'MDA', 'TKM', 'TJK', 'KGZ', 'MNG', 'HRV', 'MAR', 'TUN', 'COL', 'PRY', 'BOL')

const LAWS: SocialLaw[] = [
  { id: 'cannabis', re: /\b(?:cannabis|marijuana|weed)\b/i, name: 'cannabis', on: 'legal', off: 'illegal', mood: 1.5, allowed: { growth: 0.02, cost: -0.03 }, start: inList('CAN', 'URY', 'DEU', 'MLT', 'LUX', 'ZAF', 'GEO', 'MEX') },
  { id: 'drugs', re: /\b(?:drugs|narcotics|cocaine|heroin)\b/i, name: 'hard drugs', on: 'decriminalized', off: 'illegal', mood: -1, allowed: { cost: 0.03, unrest: 0.5 }, start: inList('PRT') },
  { id: 'abortion', re: /\babortions?\b/i, name: 'abortion', on: 'legal', off: 'banned', mood: 3, banned: { unrest: 2 }, start: (e) => !NO_ABORTION(e) },
  { id: 'marriage', re: /\b(?:gay|same[- ]sex|homosexual)\b/i, name: 'same-sex marriage', on: 'legal', off: 'not recognized', mood: 2, start: MARRIAGE },
  { id: 'execution', re: /\b(?:death penalty|capital punishment|executions?)\b/i, name: 'the death penalty', on: 'in force', off: 'abolished', mood: -1.5, start: EXECUTES },
  { id: 'guns', re: /\b(?:guns?|firearms?|rifles?|gun ownership)\b/i, name: 'private gun ownership', on: 'freely allowed', off: 'banned', mood: -1, allowed: { unrest: 0.8 }, banned: { cost: 0.02 }, start: (e) => (e.id === 'USA' ? true : null) },
  { id: 'gambling', re: /\b(?:gambling|casinos?|betting|lotter(?:y|ies))\b/i, name: 'gambling', on: 'legal', off: 'banned', mood: 0.6, allowed: { cost: -0.04 }, start: () => null },
  { id: 'alcohol', re: /\b(?:alcohol|liquor|booze|beer)\b/i, name: 'alcohol', on: 'legal', off: 'banned', mood: 4, banned: { cost: 0.1, unrest: 2 }, start: (e) => !inList('SAU', 'IRN', 'KWT', 'LBY', 'SOM', 'YEM', 'AFG')(e) },
  { id: 'tobacco', re: /\b(?:smoking|tobacco|cigarettes?|vap(?:es|ing))\b/i, name: 'smoking', on: 'allowed', off: 'banned', mood: 0.8, banned: { cost: 0.02, growth: 0.01 }, start: () => true },
  { id: 'euthanasia', re: /\b(?:euthanasia|assisted (?:dying|suicide))\b/i, name: 'assisted dying', on: 'legal', off: 'illegal', mood: 1.5, start: inList('NLD', 'BEL', 'LUX', 'CAN', 'ESP', 'COL', 'NZL', 'AUS', 'CHE', 'AUT') },
  { id: 'prostitution', re: /\bprostitution|sex work\b/i, name: 'sex work', on: 'legal', off: 'banned', mood: 0.4, start: () => null },
  { id: 'plastic', re: /\bplastics?\b/i, name: 'single-use plastic', on: 'allowed', off: 'banned', mood: -1, banned: { growth: -0.01 }, start: () => true },
  { id: 'petrolcars', re: /\b(?:petrol|gas(?:oline)?|diesel|combustion)[- ](?:cars?|vehicles?|engines?)\b/i, name: 'new petrol and diesel cars', on: 'allowed', off: 'banned', mood: 0.8, banned: { growth: -0.04 }, start: () => true },
  { id: 'fracking', re: /\bfracking\b/i, name: 'fracking', on: 'allowed', off: 'banned', mood: -0.8, allowed: { growth: 0.03 }, start: () => null },
  { id: 'hunting', re: /\b(?:hunting|bullfight\w*|fur farm\w*)\b/i, name: 'hunting for sport', on: 'allowed', off: 'banned', mood: -0.5, start: () => true },
  { id: 'youthvote', re: /\bvoting age\b|\bvote at (?:16|17)\b/i, name: 'voting at 16', on: 'allowed', off: 'not allowed', mood: 0.6, start: inList('AUT', 'BRA', 'ARG', 'MLT', 'CUB', 'ECU', 'NIC') },
  { id: 'youthdrink', re: /\bdrinking age\b/i, name: 'drinking at 16', on: 'allowed', off: 'not allowed', mood: 0.2, start: inList('DEU', 'AUT', 'BEL', 'DNK') },
  { id: 'conscription', re: /\b(?:conscription|compulsory military service|mandatory (?:military )?service|national service|military draft|the draft)\b/i, name: 'compulsory military service', on: 'in force', off: 'ended', mood: -2.5, allowed: { cost: 0.12, growth: -0.05 }, start: CONSCRIPTS },
  { id: 'press', re: /\b(?:free press|press freedom|freedom of (?:the )?(?:press|speech)|free speech|the (?:media|press|newspapers|journalists)|censorship)\b/i, name: 'a free press', on: 'guaranteed', off: 'ended by censorship', mood: 5, banned: { unrest: 3, stability: 2 }, start: democracy },
  { id: 'internet', re: /\b(?:the internet|internet access|social media|tik ?tok|facebook|instagram|twitter|youtube|whatsapp|telegram)\b/i, name: 'open access to the internet and social media', on: 'guaranteed', off: 'restricted', mood: 4, banned: { growth: -0.12, unrest: 2.5 }, start: (e) => !inList('CHN', 'PRK', 'IRN', 'TKM', 'RUS')(e) },
  { id: 'protest', re: /\b(?:protests?|protesters|demonstrations?|demonstrators|rallies|freedom of assembly)\b/i, name: 'the right to protest', on: 'guaranteed', off: 'suspended', mood: 4, banned: { unrest: 3.5, stability: 1.5 }, start: democracy },
  { id: 'opposition', re: /\b(?:opposition|other (?:political )?parties|political parties|dissidents|political prisoners)\b/i, name: 'opposition parties', on: 'free to work', off: 'banned', mood: 6, banned: { unrest: 5, stability: 2 }, start: (e) => e.government.type === 'democracy' || e.government.type === 'monarchy' },
  { id: 'religion', re: /\b(?:religion|all religions|muslims?|islam|jews?|judaism|christians?|christianity|catholics?|hindus?|buddhists?|freedom of (?:religion|worship)|worship)\b/i, name: 'freedom of worship', on: 'guaranteed', off: 'ended', mood: 7, banned: { unrest: 7 }, start: () => true },
  { id: 'burqa', re: /\b(?:burqa|burka|niqab|hijab|veil|headscar(?:f|ves))\b/i, name: 'face veils in public', on: 'allowed', off: 'banned', mood: 0.3, start: (e) => !inList('FRA', 'BEL', 'AUT', 'DNK', 'NLD', 'BGR', 'CHE')(e) },
  { id: 'surveillance', re: /\b(?:mass surveillance|surveillance (?:of|cameras)|facial recognition|social credit)\b/i, name: 'mass surveillance', on: 'in use', off: 'ended', mood: -2, allowed: { cost: 0.05, stability: 1.5 }, start: inList('CHN', 'PRK', 'RUS', 'IRN') },
  { id: 'crypto', re: /\b(?:bitcoin|crypto(?:currenc(?:y|ies))?)\b/i, name: 'cryptocurrency as money', on: 'legal tender', off: 'banned', mood: -0.5, allowed: { growth: 0.02, stability: -0.5 }, start: () => null },
  { id: 'nuclearpower', re: /\bnuclear (?:power|energy)\b/i, name: 'nuclear power', on: 'allowed', off: 'banned', mood: 0.3, banned: { growth: -0.03 }, start: (e) => !inList('DEU', 'AUT', 'ITA')(e) },
  { id: 'coal', re: /\bcoal\b/i, name: 'coal power', on: 'allowed', off: 'being shut down', mood: -0.6, banned: { growth: -0.05, cost: 0.05 }, start: () => true },
  { id: 'slavery', re: /\b(?:child labou?r|forced labou?r)\b/i, name: 'child labour', on: 'tolerated', off: 'banned', mood: -8, allowed: { unrest: 5 }, start: () => false },
  { id: 'dual', re: /\bdual (?:citizenship|nationality)\b/i, name: 'dual citizenship', on: 'allowed', off: 'not allowed', mood: 0.6, start: () => null },
]
const YES = /\b(?:legali[sz]e|allow|permit|decriminali[sz]e|guarantee|restore|introduce|reintroduce|bring back|reinstate|protect|free|release|start|enact|lower|reduce|unban|legal|adopt|open|end (?:the )?(?:ban|censorship)|lift (?:the )?ban|make .* legal|support|establish)\b/i
const NO = /\b(?:ban|outlaw|prohibit|criminali[sz]e|abolish|end|stop|forbid|illegal|suppress|censor|shut down|restrict|crack ?down|arrest|jail|imprison|lock up|crush|silence|dissolve|raise|close|phase out|get rid of|block|cut off|scrap|eliminate|suspend|disperse)\b/i

export const lawIn = (t: string): { law: SocialLaw; allow: boolean } | null => {
  if (/\bfund(?:ing)?\b|\bmoney\b|\bspend/i.test(t)) return null
  const law = LAWS.find((l) => l.re.test(t))
  if (!law) return null
  const yes = YES.test(t)
  const no = NO.test(t)
  const undo = /\b(?:end|lift|repeal|remove|drop|scrap|stop)\b.*\b(?:ban|prohibition|censorship|censoring|restrictions?|crack ?down)\b/i.test(t) || /\bunban/i.test(t)
  if (undo) return { law, allow: true }
  if (law.id === 'press' && /\bcensorship\b/i.test(t) && yes) return { law, allow: false }
  if (!yes && !no) return null
  return { law, allow: !no }
}
/** 1 allowed, -1 banned; the starting situation until the player changes it. */
function lawNow(e: WorldEntity, n: NationSim, l: SocialLaw): number {
  const set = n.bonuses[`law_${l.id}`]
  if (set) return set
  const s = l.start?.(e)
  return s == null ? 0 : s ? 1 : -1
}
/** How liberal the public is: -1 to 1. */
const liberal = (e: WorldEntity) => clamp((e.economy.gdpPerCapitaUsd - 14000) / 30000 + (e.government.type === 'democracy' ? 0.2 : e.government.type === 'theocracy' ? -1.2 : -0.3), -1, 1)
const VALUES = new Set(['press', 'internet', 'protest', 'opposition', 'religion', 'alcohol', 'conscription', 'slavery', 'tobacco'])
const lawMood = (e: WorldEntity, l: SocialLaw, allow: boolean) => round(l.mood * (VALUES.has(l.id) ? 1 : liberal(e)) * (allow ? 1 : -1), 1)
function applyLaws(e: WorldEntity, n: NationSim): void {
  let cost = 0
  let growth = 0
  for (const l of LAWS) {
    const v = n.bonuses[`law_${l.id}`]
    if (!v) continue
    const f = v > 0 ? l.allowed : l.banned
    // Only a change from how things were before counts.
    const s = l.start?.(e)
    if (s != null && s === v > 0) continue
    cost += f?.cost ?? 0
    growth += f?.growth ?? 0
  }
  n.bonuses.lawCost = round(cost, 3)
  n.bonuses.lawGrowth = round(growth, 3)
  composeBonuses(n)
}

// ------------------------------------------------------------- programmes
interface Theme { id: string; re: RegExp; name: string; pct: number; mood: number; unrest?: number; stability?: number; growth?: number; jobs?: number; soft?: number; co2?: number }
const THEMES: Theme[] = [
  { id: 'speech', re: /\b(?:speech|address (?:to )?the nation|talk to the people|rally|press conference|interview|popular\w*|approval|like me|love me|propaganda)\b/i, name: 'an address to the nation', pct: 0, mood: 1.2 },
  { id: 'corruption', re: /\bcorrupt\w*|\bbribe\w*/i, name: 'a drive against corruption', pct: 0.02, mood: 1.5, stability: 1.5 },
  { id: 'crime', re: /\b(?:crime|criminals?|police\w*|cops|prisons?|jails?|gangs?|mafia|law and order|courts?|cartels?|drug dealers)\b/i, name: 'a law and order programme', pct: 0.05, mood: 1, unrest: -1.5 },
  { id: 'terror', re: /\b(?:terror\w*|extremis\w*|radicals?)\b/i, name: 'a counter-terrorism programme', pct: 0.04, mood: 0.6, stability: 1 },
  { id: 'jobs', re: /\b(?:jobs?|unemploy\w*|employment|workers?|wages?|vocational|training)\b/i, name: 'a jobs programme', pct: 0.15, mood: 1.2, unrest: -0.8, jobs: -0.25, growth: 0.04 },
  { id: 'poverty', re: /\b(?:poor|poverty|homeless\w*|hung(?:er|ry)|food|inequality|cash|stimulus|checks|cheques|handouts?|give (?:everyone|people|citizens)|elderly|disabled|veterans|cost of living|rent)\b/i, name: 'a programme for people in need', pct: 0.15, mood: 1.5, unrest: -1.5 },
  { id: 'family', re: /\b(?:famil(?:y|ies)|birth ?rate|births|babies|children|kids|mothers|parents|child ?care)\b/i, name: 'support for families', pct: 0.1, mood: 1.2, unrest: -0.5 },
  { id: 'health', re: /\b(?:health\w*|hospitals?|doctors?|nurses?|medicines?|vaccin\w*|disease|cancer|mental|obesity|diet)\b/i, name: 'a health programme', pct: 0.1, mood: 1.2, unrest: -0.5 },
  { id: 'education', re: /\b(?:schools?|education|teach\w*|students?|universit\w*|(?<!electoral )college|coding|literacy|scholarships?|brain drain|scientists)\b/i, name: 'an education programme', pct: 0.1, mood: 0.8, growth: 0.04 },
  { id: 'environment', re: /\b(?:climate|environment\w*|trees?|forests?|green|pollution|recycl\w*|clean (?:air|water|energy)|wildlife|animals?|oceans?|rivers?|nature|emissions|renewables?|solar|wind)\b/i, name: 'an environment programme', pct: 0.08, mood: 0.8, co2: -0.01, soft: 0.3 },
  { id: 'disaster', re: /\b(?:earthquakes?|floods?|hurricanes?|droughts?|wildfires?|disasters?|bunkers?|shelters?|civil defen[cs]e|emergency supplies)\b/i, name: 'civil protection', pct: 0.05, mood: 0.6, stability: 0.8 },
  { id: 'border', re: /\b(?:border|wall|fence|illegal (?:im)?migra\w*|smuggl\w*|customs)\b/i, name: 'border protection', pct: 0.05, mood: 0.5, stability: 0.5 },
  { id: 'event', re: /\b(?:olympics?|world cup|expo|games|tournament|championship|festival|parade|eurovision|concert|holiday|celebrat\w*|party|anniversary)\b/i, name: 'a great national event', pct: 0.12, mood: 1.5, soft: 1.5, growth: 0.03 },
  { id: 'symbol', re: /\b(?:statue|monument|memorial|anthem|flag|rename|palace|portrait|coins?|stamps?|national (?:day|bird|symbol)|capital city|new capital|name of)\b/i, name: 'a national symbol', pct: 0.02, mood: -0.4, soft: 0.2 },
  { id: 'housing', re: /\b(?:hous(?:e|es|ing)|homes|apartments?|flats)\b/i, name: 'a housing programme', pct: 0.15, mood: 1.2, unrest: -0.8, growth: 0.03 },
  { id: 'transport', re: /\b(?:roads?|streets?|potholes?|bridges?|canals?|tunnels?|traffic|buses|bus|trains?|metro|subway|cycling|bike|airports?|ports?|infrastructure|transport\w*|cit(?:y|ies)|villages?|rural)\b/i, name: 'public works', pct: 0.15, mood: 0.9, growth: 0.06, jobs: -0.08 },
  { id: 'technology', re: /\b(?:ai|artificial intelligence|robots?|robotics|chips?|semiconductors?|software|computers?|tech\w*|startups?|internet|5g|6g|digital\w*|innovation|science|biotech|quantum|drones?|moon|mars|space|fusion)\b/i, name: 'a technology programme', pct: 0.1, mood: 0.4, growth: 0.07 },
  { id: 'defence', re: /\b(?:army|military|navy|air force|troops|soldiers|defen[cs]es?|defend\w*|missiles?|weapons?|fortif\w*|submarines?|tanks?|special forces|cyber)\b/i, name: 'a defence programme', pct: 0.1, mood: 0.2, stability: 0.5 },
  { id: 'business', re: /\b(?:business\w*|compan(?:y|ies)|econom\w*|growth|industr\w*|factor(?:y|ies)|exports?|investors?|entrepreneurs?|farm\w*|agricultur\w*|energy|oil|gas|mining|monopol\w*|big tech|red tape|bureaucra\w*|regulations?|deregulat\w*|prosper\w*|rich(?:er)?|wealth\w*|productivity|trade|tourism)\b/i, name: 'an economic programme', pct: 0.12, mood: 0.5, growth: 0.07 },
  { id: 'prices', re: /\b(?:inflation|prices?|expensive|cheaper)\b/i, name: 'measures against high prices', pct: 0.1, mood: 1, unrest: -0.6 },
  { id: 'culture', re: /\b(?:culture|arts?|museums?|music|films?|cinema|sports?|football|language|heritage|librar(?:y|ies)|theat(?:er|re)s?|religio\w*|church\w*|mosques?)\b/i, name: 'a culture programme', pct: 0.05, mood: 0.6, soft: 0.8 },
  { id: 'rights', re: /\b(?:rights|equal\w*|women|minorit\w*|racis\w*|discriminat\w*|lgbt\w*|freedom|democra\w*|pardon\w*|amnesty|prisoners?|justice|constitution|transparen\w*|unity|unite the (?:nation|country|people)|reconcil\w*)\b/i, name: 'a programme for rights and fairness', pct: 0.03, mood: 0.7, stability: 0.6, soft: 0.4 },
  { id: 'other', re: /(?!)/, name: 'a government decree', pct: 0.02, mood: -0.2 },
]
/** The kind of programme an unusual domestic order amounts to. */
export function themeOf(t: string): Theme | null {
  let best: { theme: Theme; at: number } | null = null
  for (const theme of THEMES) { const m = t.match(theme.re); if (m && (!best || (m.index ?? 0) < best.at)) best = { theme, at: m.index ?? 0 } }
  return best?.theme ?? null
}

const TYPES: Record<string, [GovernmentType, string]> = { democracy: ['democracy', 'a democracy'], dictatorship: ['authoritarian', 'one-man rule'], monarchy: ['monarchy', 'a monarchy'], theocracy: ['theocracy', 'a religious state'], communist: ['communist_state', 'a communist state'] }

// --------------------------------------------------------------- gestures
interface Gesture { re: RegExp; label: string; head: string; op: number; ours: number; kind: 'support' | 'dispute'; text: string; mood: number }
const GESTURES: Record<string, Gesture> = {
  apologize: { re: /\b(?:apologi[sz]e|say sorry|make amends|express (?:our )?regret)\b/i, label: 'Apologize to {T}', head: '{A} Apologizes to {T}', op: 6, ours: 1, kind: 'support', text: 'Apologized to us', mood: -0.6 },
  insult: { re: /\b(?:insult|mock|humiliate|make fun of|annoy|provoke|offend|ridicule|laugh at|taunt|troll)\b/i, label: 'Publicly insult {T}', head: '{A} Insults {T}', op: -9, ours: -2, kind: 'dispute', text: 'Insulted us in public', mood: -0.4 },
  condemn: { re: /\b(?:condemn|denounce|criticis\w*|criticiz\w*|protest against|complain about|blame|speak out against|call out)\b/i, label: 'Condemn {T}', head: '{A} Condemns {T}', op: -6, ours: -2, kind: 'dispute', text: 'Condemned us in public', mood: 0.2 },
  support: { re: /^(?:publicly )?(?:support|back|praise|stand (?:with|by|behind)|side with|defend|express (?:our )?support for|show (?:our )?support for|congratulate|thank|honou?r)\b/i, label: 'Declare support for {T}', head: '{A} Stands With {T}', op: 6, ours: 2, kind: 'support', text: 'Stood by us in public', mood: 0.2 },
  visit: { re: /\b(?:visit|travel to|go to|fly to|state visit|meet (?:with )?|trip to)\b/i, label: 'State visit to {T}', head: '{A} Pays a State Visit to {T}', op: 5, ours: 3, kind: 'support', text: 'Came to us on a state visit', mood: 0.2 },
  invite: { re: /^(?:invite|host|welcome|receive)\b/i, label: 'Invite the leader of {T}', head: '{A} Hosts the Leader of {T}', op: 5, ours: 3, kind: 'support', text: 'Received our leader with honours', mood: 0.2 },
  call: { re: /^(?:call|phone|ring|talk to|speak (?:to|with)|contact|write to|message)\b/i, label: 'Call the leader of {T}', head: '{A} and {T} Hold Talks by Telephone', op: 2, ours: 1, kind: 'support', text: 'Keeps in close touch with us', mood: 0 },
  embassy: { re: /\b(?:open|build|reopen|establish)\b.*\bembass(?:y|ies)\b/i, label: 'Open an embassy in {T}', head: '{A} Opens an Embassy in {T}', op: 4, ours: 2, kind: 'support', text: 'Opened an embassy here', mood: 0 },
}
export const gestureIn = (t: string): string | null => {
  const k = Object.keys(GESTURES).find((x) => GESTURES[x].re.test(t))
  return k ?? null
}
const nm = (w: WorldState, id: string | null) => (id ? (w.entities[id]?.name ?? id) : 'another country')

registerOrders(
  {
    kind: 'social_law', category: 'government', importance: 'major', prompt: `social_law|allow <subject> or social_law|ban <subject>; subjects: ${LAWS.map((l) => l.id).join(', ')}`,
    // "Ban opposition in Iran" is not a law at home.
    parse: (t, h) => { const x = lawIn(t); return x && !h.country(t) ? { detail: `${x.allow ? 'allow' : 'ban'} ${x.law.id}` } : null },
    label: (p) => { const [w, id] = p.detail.split(' '); const l = LAWS.find((x) => x.id === id); return l ? `Law: ${l.name} ${w === 'allow' ? l.on : l.off}` : 'A new law' },
    headline: (p, _w, A) => { const [w, id] = p.detail.split(' '); const l = LAWS.find((x) => x.id === id); return l ? `New Law in ${A}: ${l.name[0].toUpperCase()}${l.name.slice(1)} ${w === 'allow' ? l.on : l.off}`.replace(/\b[a-z]{4,}/g, (c) => c[0].toUpperCase() + c.slice(1)) : null },
    mood: (p, s, id) => { const [w, k] = p.detail.split(' '); const l = LAWS.find((x) => x.id === k); return l ? lawMood(s.entities[id], l, w === 'allow') : 0 },
    lean: (p) => (LAWS.some((l) => l.id === p.detail.split(' ')[1]) ? (p.detail.startsWith('allow') ? 0.2 : -0.2) : null),
    apply: (d, id, p) => {
      const [w, k] = p.detail.split(' ')
      const l = LAWS.find((x) => x.id === k) ?? refuse('Which law do you mean?')
      const e = d.entities[id]
      const n = d.sim!.nations[id]
      const allow = w === 'allow'
      const now = lawNow(e, n, l)
      if (now === (allow ? 1 : -1)) refuse(`${l.name[0].toUpperCase()}${l.name.slice(1)} is already ${allow ? l.on : l.off} in ${e.name}.`)
      n.bonuses[`law_${l.id}`] = allow ? 1 : -1
      applyLaws(e, n)
      const f = (allow ? l.allowed : l.banned) ?? {}
      const back = (allow ? l.banned : l.allowed) ?? {}
      const unrest = (f.unrest ?? 0) - (now !== 0 ? (back.unrest ?? 0) : 0)
      const stability = (f.stability ?? 0) - (now !== 0 ? (back.stability ?? 0) : 0)
      e.population.unrest = clamp(e.population.unrest + unrest, 0, 100)
      e.government.stability = clamp(e.government.stability + stability, 0, 100)
      let extra = ''
      if (l.id === 'conscription') {
        const men = Math.round(e.population.total * 0.004)
        e.military.personnelReserve = Math.max(0, e.military.personnelReserve + (allow ? men : -Math.min(men, Math.round(e.military.personnelReserve * 0.5))))
        extra = ` The reserve ${allow ? 'grows' : 'shrinks'} to ${e.military.personnelReserve.toLocaleString('en-US')}.`
      }
      if (['press', 'opposition', 'protest', 'religion', 'internet'].includes(l.id)) {
        const judged = Object.values(d.entities).filter((x) => x.id !== id && x.kind === 'country' && x.government.type === 'democracy')
        for (const x of judged) adjustOpinion(d, x.id, id, allow ? 2 : -5)
        extra += allow ? ' Democracies welcome it.' : ' Democracies abroad condemn it, and relations with them suffer.'
      }
      const m = lawMood(e, l, allow)
      return `${l.name[0].toUpperCase()}${l.name.slice(1)}: ${allow ? l.on : l.off} from now on.${f.cost ? ` It ${f.cost > 0 ? 'costs' : 'brings in'} about ${usdText(Math.abs(f.cost / 100) * e.economy.gdpUsd)} a year.` : ''}${f.growth ? ` Expected effect on growth: ${f.growth > 0 ? '+' : ''}${f.growth} points.` : ''} ${m > 0.3 ? 'Most people approve.' : m < -0.3 ? 'Many people are angry about it.' : 'The public is divided.'}${extra}`
    },
  },
  {
    kind: 'regime', category: 'government', importance: 'critical', prompt: 'regime|democracy, dictatorship, monarchy, theocracy or communist (change the form of government)',
    parse: (t, h) => {
      const to = /\b(?:dictator\w*|autocra\w*|absolute power|one[- ]party|authoritarian|end democracy|abolish (?:democracy|parliament)|dissolve parliament|president for life|seize (?:all )?power)\b/i.test(t) ? 'dictatorship' : /\b(?:monarchy|kingdom|crown (?:me|myself)|make me (?:king|queen|emperor))\b/i.test(t) ? 'monarchy' : /\b(?:theocracy|islamic republic|religious state|sharia)\b/i.test(t) ? 'theocracy' : /\b(?:communis[tm]|soviet)\b/i.test(t) ? 'communist' : /\b(?:democracy|democratic|democrati[sz]e|free elections)\b/i.test(t) ? 'democracy' : null
      if (!to || h.country(t)) return null
      const abolish = /\b(?:abolish|end|overthrow|dissolve)\b.*\b(?:monarchy|kingdom|dictatorship|communism|theocracy)\b/i.test(t)
      return /\b(?:become|turn|make|declare|establish|introduce|restore|abolish|end|dissolve|seize|crown|move|transition|switch|change|create|democrati[sz]e|hold|allow|impose|i am|proclaim)\b/i.test(t) ? { detail: abolish ? 'democracy' : to } : null
    },
    label: (p) => `Change the form of government to ${TYPES[p.detail]?.[1] ?? p.detail}`,
    headline: (p, _w, A) => (p.detail === 'democracy' ? `${A} Turns to Democracy` : `${A} Abandons Its Form of Government for ${p.detail === 'dictatorship' ? 'One-Man Rule' : (TYPES[p.detail]?.[1] ?? '').replace(/^a /, 'a ')}`),
    mood: (p) => (p.detail === 'democracy' ? 5 : -10),
    apply: (d, id, p, turn) => {
      const [type, name] = TYPES[p.detail] ?? refuse('Which form of government? Democracy, dictatorship, monarchy, theocracy or communist state.')
      const e = d.entities[id]
      const g = e.government
      if (g.type === type) refuse(`${e.name} already is ${name}.`)
      const free = type === 'democracy'
      const was = g.type.replace(/_/g, ' ')
      const support = d.sim!.nations[id].politics.approval
      if (!free && g.type === 'democracy' && g.stability < 20) refuse('The army and the courts would not follow such an order while the state is this weak.')
      g.type = type
      g.electionDueTurn = free ? turn + yearsToTicks(1) : null
      g.stability = clamp(g.stability - (free ? 6 : 16), 5, 100)
      g.coupRisk = clamp(g.coupRisk + (free ? 4 : 18), 0, 100)
      e.population.unrest = clamp(e.population.unrest + (free ? -4 : support > 60 ? 9 : 18), 0, 100)
      for (const x of Object.values(d.entities)) if (x.id !== id && x.kind === 'country' && x.government.type === 'democracy') adjustOpinion(d, x.id, id, free ? 8 : -14)
      changeConduct(d, id, { prestige: free ? 5 : -8 })
      return `${e.name} is now ${name} (before: ${was}). ${free ? 'Elections will be held within a year.' : 'There are no more elections and parliament no longer votes on your laws.'} Stability ${Math.round(g.stability)} of 100, unrest ${Math.round(e.population.unrest)} of 100. Democracies ${free ? 'welcome it' : 'turn away from us'}.`
    },
  },
  {
    kind: 'postpone_election', category: 'government', importance: 'major', prompt: 'postpone_election (put off the next election by a year)',
    parse: (t) => (/\b(?:cancel|postpone|delay|stop|suspend|skip|put off|no)\b.*\belections?\b/i.test(t) ? {} : null),
    label: () => 'Put off the next election by a year',
    headline: (_p, _w, A) => `${A} Postpones Its Elections`,
    mood: () => -7,
    apply: (d, id, _p, turn) => {
      const e = d.entities[id]
      if (e.government.electionDueTurn == null) refuse('No election is planned.')
      e.government.electionDueTurn = Math.max(turn, e.government.electionDueTurn!) + yearsToTicks(1)
      e.population.unrest = clamp(e.population.unrest + 8, 0, 100)
      e.government.stability = clamp(e.government.stability - 5, 0, 100)
      changeConduct(d, id, { credibility: -4 })
      return `The next election is put off by a year. Many see it as an attack on democracy: unrest rises to ${Math.round(e.population.unrest)} of 100.`
    },
  },
  {
    kind: 'gesture', category: 'diplomacy', prompt: `gesture|${Object.keys(GESTURES).join(', gesture|')} (target = country)`,
    parse: () => null, // chosen by command/plainWords.ts, after the exact orders
    label: (p, w) => (GESTURES[p.detail]?.label ?? 'A gesture towards {T}').replace('{T}', nm(w, p.target)),
    headline: (p, w, A) => (p.detail === 'call' ? null : (GESTURES[p.detail]?.head ?? null)?.replace('{A}', A).replace('{T}', nm(w, p.target)) ?? null),
    mood: (p) => GESTURES[p.detail]?.mood ?? 0,
    apply: (d, id, p, turn) => {
      const g = GESTURES[p.detail] ?? refuse('What should we do?')
      const T = p.target && d.entities[p.target] && p.target !== id ? p.target : refuse('Towards which country?')
      const b = d.sim!.nations[id].bonuses
      const war = Object.values(d.wars).some((w) => w.active && [...w.attackerIds, ...w.defenderIds].includes(id) && [...w.attackerIds, ...w.defenderIds].includes(T))
      const op = opinionOf(d, T, id)
      if (war && g.op > 0 && p.detail !== 'apologize') refuse(`We are at war with ${nm(d, T)}. Offer peace instead.`)
      if ((p.detail === 'visit' || p.detail === 'invite') && op < -50) refuse(`${nm(d, T)} is not ready to meet our leader: relations are at ${Math.round(op)}.`)
      // Repeating the same thing soon after means less each time.
      const key = `gest_${p.detail}_${T}`
      const since = turn - (b[key] ?? -9999)
      const k = clamp(since / 60, 0.1, 1)
      b[key] = turn
      const delta = round(g.op * k, 1)
      adjustOpinion(d, T, id, delta)
      adjustOpinion(d, id, T, g.ours * k)
      if (k > 0.4) remember(d, T, id, g.kind, Math.round(g.op * 0.7), g.text, turn)
      if (p.detail === 'visit') noteVisit(d, id, T, turn)
      if (p.detail === 'invite') noteVisit(d, T, id, turn)
      if (p.detail === 'embassy') openEmbassy(d, id, T)
      if (p.detail === 'call') jot(d, 'phone', [id, T], `A Call to ${nm(d, T)}`, `Our leader spoke by telephone with the leader of ${nm(d, T)}.`, turn)
      if (p.detail === 'condemn') keep(lifeOf(d).notes, { id: nextSimId(d, 'NOTE'), kind: 'condemnation', fromIds: [id], toId: T, why: grievance(d, id, T) ?? 'its conduct', turn, answer: null, dueTurn: null })
      // Those at odds with the country take the opposite view.
      if (p.detail === 'condemn' || p.detail === 'support') for (const r of d.entities[T].relations) if (r.opinion < -50 && r.otherEntityId !== id && d.entities[r.otherEntityId]) adjustOpinion(d, r.otherEntityId, id, -delta * 0.3)
      return withArticles(`${g.label.replace('{T}', nm(d, T))}: done. ${nm(d, T)}'s view of us goes from ${Math.round(op)} to ${Math.round(opinionOf(d, T, id))}.${k < 0.6 ? ' Repeating it so soon has little effect.' : ''}`)
    },
  },
  {
    kind: 'peacekeepers', category: 'diplomacy', importance: 'major', prompt: 'peacekeepers (target = country in turmoil): send peacekeepers there',
    parse: () => null, // command/plainWords.ts
    label: (p, w) => `Send peacekeepers to ${nm(w, p.target)}`,
    headline: (p, w, A) => `${A} Sends Peacekeepers to ${nm(w, p.target)}`,
    apply: (d, id, p, turn) => {
      const T = p.target && d.entities[p.target] && p.target !== id ? d.entities[p.target] : refuse('To which country?')
      const war = Object.values(d.wars).some((w) => w.active && [...w.attackerIds, ...w.defenderIds].includes(T.id))
      if (!war && T.population.unrest < 35) refuse(`${T.name} is calm: there is no peace to keep there.`)
      if (opinionOf(d, T.id, id) < -20) refuse(`${T.name} does not want our soldiers on its soil.`)
      const b = d.sim!.nations[id].bonuses
      if (turn - (b[`peacekeep_${T.id}`] ?? -9999) < 120 && d.sim!.ops?.list.some((o) => o.kind === 'peacekeeping' && o.ownerId === id && o.hostId === T.id && o.status !== 'returning')) refuse(`Our peacekeepers are already in ${T.name}.`)
      const sent = sendPeacekeepers(d, id, T.id, p.quantity, turn)
      b[`peacekeep_${T.id}`] = turn
      const usd = Math.min(5e8, d.entities[id].economy.gdpUsd * 0.0005)
      d.entities[id].economy.treasuryUsd -= usd
      const was = T.population.unrest
      T.population.unrest = clamp(was - 5, 0, 100)
      T.government.stability = clamp(T.government.stability + 4, 0, 100)
      adjustOpinion(d, T.id, id, 6)
      remember(d, T.id, id, 'support', 10, 'Sent peacekeepers to protect our people', turn)
      return withArticles(`${sent.people.toLocaleString('en-US')} of our peacekeepers set out for ${T.name} and arrive in about ${sent.days} days, at a first cost of ${usdText(usd)}. Unrest there falls from ${Math.round(was)} to ${Math.round(T.population.unrest)}${war ? '; they guard towns and aid convoys, and cannot end the war itself' : ''}.`)
    },
  },
  {
    kind: 'expel_member', category: 'diplomacy', importance: 'major', prompt: 'expel_member|<organization> (target = country): move to expel a member',
    parse: (t, h) => { const m = t.match(/^(?:kick|expel|throw|remove|exclude|suspend)\s+(.+?)\s+(?:out\s+of|from)\s+(.+)$/i); const id = m ? h.country(m[1]) : null; const o = m ? findOrg(h.world, m[2]) : null; return id && o ? { target: id, detail: o.id } : null },
    label: (p, w) => `Move to expel ${nm(w, p.target)} from ${w.sim?.orgs[p.detail]?.abbrev ?? p.detail}`,
    apply: (d, id, p, turn) => {
      const o = d.sim!.orgs[p.detail] ?? refuse('From which organization?')
      const T = p.target ?? refuse('Which country?')
      if (!o.memberIds.includes(id)) refuse(`We are not a member of ${theOrg(o)}.`)
      if (!o.memberIds.includes(T)) refuse(`${nm(d, T)} is not a member of ${theOrg(o)}.`)
      const voters = o.memberIds.filter((m) => m !== T && d.entities[m])
      const yes = voters.filter((m) => m === id || opinionOf(d, m, T) < -15)
      adjustOpinion(d, T, id, -15)
      remember(d, T, id, 'dispute', -10, `Tried to have us thrown out of ${o.abbrev}`, turn)
      if (yes.length < voters.length * 0.75) return withArticles(`The motion failed: ${yes.length} of ${voters.length} members voted to expel ${nm(d, T)}, and three quarters are needed. ${nm(d, T)} will not forget it.`)
      removeMember(d, o, T, turn, true)
      return withArticles(`${yes.length} of ${voters.length} members voted for it: ${nm(d, T)} is expelled from ${theOrg(o)}.`)
    },
  },
  {
    kind: 'initiative', category: 'government', prompt: `initiative|<${THEMES.map((x) => x.id).join(', ')}>|<the order in the player's words> (quantity = USD or null): any domestic order no other action covers`,
    parse: () => null, // the last resort of command/plainWords.ts
    label: (p) => { const [k, ...t] = p.detail.split('|'); const th = THEMES.find((x) => x.id === k.replace('cut_', '')); return `${t.join('|') || 'A government programme'} (as ${k.startsWith('cut_') ? `a cut in public services: the opposite of ${th?.name}` : (th?.name ?? 'a government programme')}${p.quantity ? `, ${usdText(p.quantity)}` : ''})` },
    headline: (p, _w, A) => { const [k] = p.detail.split('|'); const th = THEMES.find((x) => x.id === k); return th ? `${A} Launches ${th.name.replace(/\b[a-z]{3,}/g, (c) => c[0].toUpperCase() + c.slice(1)).replace(/^(?:an?) /i, '')}` : null },
    importance: 'minor',
    mood: (p, s, id) => { const th = THEMES.find((x) => x.id === p.detail.split('|')[0]); return th ? th.mood * strength(s, id, th, p.quantity, s.turn) : p.detail.startsWith('cut_') ? -1.5 : 0 },
    apply: (d, id, p, turn) => {
      const cut = p.detail.startsWith('cut_')
      const th = THEMES.find((x) => x.id === p.detail.split('|')[0].replace('cut_', '')) ?? refuse('What should the government do?')
      const e = d.entities[id]
      const n = d.sim!.nations[id]
      // A cut saves a part of the money and does the reverse of the programme.
      const usd = cut ? -(th.pct / 200) * e.economy.gdpUsd : (p.quantity ?? (th.pct / 100) * e.economy.gdpUsd)
      if (usd > e.economy.gdpUsd * 0.1) refuse(`${usdText(usd)} is more than a tenth of everything the country produces in a year. Choose a smaller sum.`)
      const k = strength(d, id, th, cut ? null : p.quantity, turn) * (cut ? -1 : 1)
      n.bonuses[`init_${th.id}`] = turn
      e.economy.treasuryUsd -= usd
      const was = { unrest: e.population.unrest, stability: e.government.stability, jobs: e.economy.unemploymentRatePct }
      e.population.unrest = clamp(e.population.unrest + (th.unrest ?? 0) * k, 0, 100)
      e.government.stability = clamp(e.government.stability + (th.stability ?? 0) * k, 0, 100)
      e.economy.unemploymentRatePct = clamp(e.economy.unemploymentRatePct + (th.jobs ?? 0) * k, 0.5, 80)
      e.economy.growthRatePct += (th.growth ?? 0) * k
      if (th.id === 'defence') { const f = e.military.forces; if (f) f.training = clamp(f.training + 1.5 * k, 0, 100); e.military.morale = clamp(e.military.morale + k, 0, 100) }
      if (th.soft && n.culture) n.culture.softPower = clamp(round(n.culture.softPower + th.soft * k, 2), 0, 100)
      if (th.co2 && n.climate) n.climate.co2Mt = round(n.climate.co2Mt * (1 + th.co2 * k))
      if (th.id === 'other') return `Announced as a government decree${usd > 0 ? `, costing ${usdText(usd)}` : ''}. Beyond that and what people think of it, it changes no figure in this world.`
      const parts = [
        th.unrest ? `unrest ${was.unrest.toFixed(1)} → ${e.population.unrest.toFixed(1)}` : '', th.stability ? `stability ${was.stability.toFixed(1)} → ${e.government.stability.toFixed(1)}` : '',
        th.jobs ? `unemployment ${was.jobs.toFixed(2)}% → ${e.economy.unemploymentRatePct.toFixed(2)}%` : '', th.growth ? `growth ${k > 0 ? '+' : ''}${(th.growth * k).toFixed(2)} points` : '', th.soft && n.culture ? (cut ? 'less respect abroad' : 'more respect abroad') : '', th.co2 ? (cut ? 'higher emissions' : 'lower emissions') : '', th.id === 'defence' ? (cut ? 'less well trained forces' : 'better trained forces') : '',
      ].filter(Boolean)
      return `${cut ? `Services are cut back, saving ${usdText(-usd)}` : `Carried out as ${th.name}`}${usd > 0 ? `, costing ${usdText(usd)} from the treasury` : ''}.${parts.length ? ` Effect: ${parts.join(', ')}.` : ''}${Math.abs(k) < 0.5 ? ' A similar step was taken recently, so it changes little.' : ''}`
    },
  },
)
/** More money does more, but less and less; so does repeating it. */
function strength(s: WorldState, id: string, th: Theme, usd: number | null, turn: number): number {
  const pct = usd != null ? (usd / Math.max(1, s.entities[id].economy.gdpUsd)) * 100 : th.pct
  const money = th.pct > 0 ? clamp(Math.sqrt(pct / th.pct), 0.1, 3) : 1
  const last = s.sim?.nations[id]?.bonuses[`init_${th.id}`]
  return money * (last == null ? 1 : clamp((turn - last) / 120, 0.1, 1))
}
