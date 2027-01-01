import { economyOrder } from './economyRules'
import { parseCivic } from '@/simulation/sim/civicOrders'
import { groupTerritory } from '@/simulation/sim/talkPartners'
import type { PolicyId, ProjectType } from '@/domain/schemas'
import { findTech } from '@/simulation/sim/techTree'
import { findMission } from '@/simulation/sim/space'
import { findOrg, matchOrgName } from '@/simulation/sim/organizations'
import { conferenceKindFrom } from '@/simulation/sim/conferences'
import { findOp } from '@/simulation/sim/intel'
import { PROJECTS } from '@/simulation/modules/projects'
import { IN_CITY, findCities, isLine, kmBetween } from '@/simulation/sim/cities'
import type { ParseResult, StructuredAction, StructuredPlan, TreatyKind, UnitType } from '@/domain/schemas'
import { countriesIn } from '@/simulation/validators/diplomacyActions'
import { nameCountries, respell } from '@/simulation/sim/mentions'
import { type Around, SPLIT_VERBS, isVague, lastResort, plainOrder, tidy } from './plainWords'
import type { CommandParser, ParseContext } from './types'
import {
  buildResolverIndex,
  resolveEntity,
  resolveOrganization,
  resolveRegionOrOrganizationOrEntity,
  type ResolverIndex,
  type ResolveResult,
} from './entityResolver'
import { correctText } from './spellCorrect'
import { parseAnyNumber, MULTIPLIER_WORDS } from './numberParser'
import { isQuestion } from './intentClassifier'

function emptyAction(overrides: Partial<StructuredAction>): StructuredAction {
  return {
    actor: '',
    action: 'unknown',
    target: null,
    organization: null,
    treatyType: null,
    quantity: null,
    unit: null,
    percent: null,
    note: null,
    ...overrides,
  }
}

const UNIT_WORDS: Record<string, UnitType> = {
  troop: 'troops',
  troops: 'troops',
  soldier: 'troops',
  soldiers: 'troops',
  tank: 'tanks',
  tanks: 'tanks',
  ifv: 'tanks',
  ifvs: 'tanks',
  apc: 'tanks',
  apcs: 'tanks',
  aircraft: 'aircraft',
  plane: 'aircraft',
  planes: 'aircraft',
  jet: 'aircraft',
  jets: 'aircraft',
  fighter: 'aircraft',
  fighters: 'aircraft',
  ship: 'ships',
  ships: 'ships',
  warship: 'ships',
  warships: 'ships',
  artillery: 'artillery',
  gun: 'artillery',
  guns: 'artillery',
  sam: 'artillery',
  sams: 'artillery',
}

const TREATY_WORDS: [RegExp, TreatyKind][] = [
  [/defen[cs]e (pact|treaty|agreement)/i, 'defense_pact'],
  [/trade (agreement|deal|treaty)/i, 'trade_agreement'],
  [/peace treaty/i, 'peace_treaty'],
  [/non-?aggression/i, 'non_aggression'],
]

// ---------------------------------------------------------------------------
// Build-result helpers: every rule below produces either a successful
// partial action (optionally flagged "fuzzy" when it leaned on typo
// correction or approximate entity matching, which lowers confidence and
// may trigger a confirm-before-executing step), or a clarification request
// when a name was genuinely ambiguous ("did you mean X or Y?" -- never a
// guess), or null (rule didn't match).
// ---------------------------------------------------------------------------
interface BuildSuccess {
  partial: Partial<StructuredAction>
  /** Further steps the same phrase stands for (e.g. a "strategic
   *  partnership" = better relations + a pact + optional investment). */
  more?: Partial<StructuredAction>[]
  fuzzy?: boolean
}
interface BuildClarify {
  clarification: string
}
type BuildOutcome = BuildSuccess | BuildClarify | null

function ok(
  partial: Partial<StructuredAction>,
  fuzzy = false,
  more?: Partial<StructuredAction>[],
): BuildSuccess {
  return { partial, fuzzy, more }
}
function clarify(question: string): BuildClarify {
  return { clarification: question }
}
function isClarify<T>(x: T | BuildClarify): x is BuildClarify {
  return !!x && typeof x === 'object' && 'clarification' in x
}

function ambiguityQuestion(r: ResolveResult): string {
  return `I found more than one possible match -- did you mean ${r.alternatives.map((n) => `"${n}"`).join(' or ')}?`
}

/** Wraps a ResolveResult into a target-bearing BuildOutcome fragment, or a
 *  clarification question if the name was ambiguous, or null if genuinely
 *  not found (so the rule can fall through to "didn't recognize"). */
function targetOutcome(
  r: ResolveResult,
): { target: string | null; fuzzy: boolean } | BuildClarify | null {
  if (r.ambiguous) return clarify(ambiguityQuestion(r))
  if (r.id === null) return null
  return { target: r.id, fuzzy: r.confidence < 1 }
}

const REGION_PRONOUNS = /^(this region|here|this territory|this area)$/i
const CONTEXT_REGION_PRONOUNS = /^(there|that region|that area)$/i
const CONTEXT_ENTITY_PRONOUNS = /^(them|that country|the enemy|their|its|him|her)$/i
const GENERIC_IT = /^it$/i

/** Resolves a region reference, understanding "this region"/"here" (the
 *  player's current map selection), "there"/"that region" (whatever region
 *  the previous command was about), and otherwise falls through to normal
 *  name resolution (exact, then fuzzy/typo-tolerant). */
function resolveRegionLike(text: string, ctx: ParseContext, index: ResolverIndex): ResolveResult {
  const t = text.trim()
  if (REGION_PRONOUNS.test(t)) {
    return ctx.selectedRegionId
      ? {
          id: ctx.selectedRegionId,
          kind: 'region',
          confidence: 1,
          ambiguous: false,
          alternatives: [],
        }
      : { id: null, kind: 'region', confidence: 0, ambiguous: false, alternatives: [] }
  }
  if (CONTEXT_REGION_PRONOUNS.test(t) || (GENERIC_IT.test(t) && ctx.lastRegionId)) {
    return ctx.lastRegionId
      ? {
          id: ctx.lastRegionId,
          kind: 'region',
          confidence: 0.85,
          ambiguous: false,
          alternatives: [],
        }
      : { id: null, kind: 'region', confidence: 0, ambiguous: false, alternatives: [] }
  }
  return resolveRegionOrOrganizationOrEntity(text, index)
}

/** Same idea as resolveRegionLike but for country/entity references --
 *  "them"/"that country"/"the enemy" resolve against whatever entity the
 *  previous command targeted. */
function resolveEntityLike(text: string, ctx: ParseContext, index: ResolverIndex): ResolveResult {
  const t = text.trim()
  if (CONTEXT_ENTITY_PRONOUNS.test(t) || (GENERIC_IT.test(t) && ctx.lastEntityId)) {
    return ctx.lastEntityId
      ? {
          id: ctx.lastEntityId,
          kind: 'entity',
          confidence: 0.85,
          ambiguous: false,
          alternatives: [],
        }
      : { id: null, kind: 'entity', confidence: 0, ambiguous: false, alternatives: [] }
  }
  return resolveEntity(text, index)
}

/** Declare-war target resolution: same as resolveEntityLike, but if no
 *  country matches, also tries organizations and the regions they control
 *  (e.g. "Hamas" / "Gaza") so the validator can explain why a state-to-state
 *  war doesn't apply to a non-state actor -- instead of the resolver
 *  pretending the name doesn't exist at all when it plainly does. */
function resolveWarTarget(text: string, ctx: ParseContext, index: ResolverIndex): ResolveResult {
  const capital = capitalRegion(text, ctx)
  if (capital) return { id: capital, confidence: 1, ambiguous: false, alternatives: [] } as unknown as ResolveResult
  const entityResult = resolveEntityLike(text, ctx, index)
  if (entityResult.id !== null || entityResult.ambiguous) return entityResult
  return resolveRegionOrOrganizationOrEntity(text, index)
}

/** A capital city named in an order ("attack Vienna", "take Kyiv") means
 *  the region that holds it -- region names often differ from the city's
 *  (Wien, Lambeth, Moskva), and a near-miss would pick a wrong region. */
function capitalRegion(text: string, ctx: ParseContext): string | null {
  const want = text.trim().toLowerCase().replace(/^(?:the\s+)?(?:city|capital)\s+of\s+/, '').replace(/^the\s+/, '')
  if (!want) return null
  for (const e of Object.values(ctx.worldState.entities)) {
    if (!e.capital || e.capital.toLowerCase() !== want) continue
    const r = Object.values(ctx.worldState.regions).find((x) => x.countryId === e.id && x.isCapitalRegion)
    if (r) return r.id
  }
  return null
}

/** The enemy in the player's war, for orders that name none ("keep
 *  advancing", "invade deeper"): the only war, or the one the last order
 *  was about, or the one the player is attacking in. */
function currentWarEnemy(ctx: ParseContext): { target: string; fuzzy: boolean } | BuildClarify | null {
  const me = ctx.playerEntityId
  const wars = Object.values(ctx.worldState.wars).filter((w) => w.active && (w.attackerIds.includes(me) || w.defenderIds.includes(me)))
  if (!wars.length) return clarify('You are not at war with anyone. Who do you want to attack? (e.g. "invade Austria")')
  const enemyOf = (w: (typeof wars)[number]) => (w.attackerIds.includes(me) ? w.defenderIds : w.attackerIds).find((id) => ctx.worldState.entities[id]) ?? null
  const last = ctx.lastEntityId ? wars.find((w) => (w.attackerIds.includes(ctx.lastEntityId!) || w.defenderIds.includes(ctx.lastEntityId!))) : null
  const pick = wars.length === 1 ? wars[0] : (last ?? wars.find((w) => w.offensive?.byId === me) ?? null)
  if (!pick) return clarify(`You are fighting more than one war -- against ${wars.map((w) => ctx.worldState.entities[enemyOf(w) ?? '']?.name).filter(Boolean).join(' and ')}. Which front? (e.g. "keep advancing into ${ctx.worldState.entities[enemyOf(wars[0]) ?? '']?.name}")`)
  const t = enemyOf(pick)
  return t ? { target: t, fuzzy: false } : null
}

function currentEntity(ctx: ParseContext) {
  return ctx.worldState.entities[ctx.playerEntityId]
}

/** Parses a captured number phrase (digits, "100k", or word-numbers) or, if
 *  it's a bare multiplier word ("double"/"half"/"triple"), applies it to
 *  `current`. Returns null if the phrase isn't recognizable at all. */
function resolveNumberPhrase(phrase: string, current?: number): number | null {
  const trimmed = phrase.trim().toLowerCase()
  const multiplier = MULTIPLIER_WORDS[trimmed]
  if (multiplier !== undefined && current !== undefined) return current * multiplier
  return parseAnyNumber(phrase)
}

/** What a construction phrase builds (see simulation/modules/projects.ts). */
const PROJECT_NOUNS: [RegExp, ProjectType][] = [
  [/(?:regional\s+)?development\s+(?:programmes?|programs?|plans?)|regional\s+(?:programmes?|programs?|investment\s+plans?)/i, 'regional_programme'],
  [/(?:residential|housing)\s+(?:districts?|estates?|quarters?|developments?|programmes?|programs?)|affordable\s+(?:housing|homes)|new\s+homes|urban\s+renewal/i, 'residential_district'],
  [/financial\s+(?:districts?|cent(?:er|re)s?|quarters?)/i, 'financial_district'],
  [/commercial\s+(?:districts?|cent(?:er|re)s?|quarters?)|business\s+districts?|shopping\s+districts?/i, 'commercial_district'],
  [/industrial\s+districts?|manufacturing\s+districts?/i, 'industrial_district'],
  [/tech(?:nology)?\s+(?:parks?|hubs?|districts?)|science\s+parks?|innovation\s+districts?/i, 'tech_park'],
  [/university\s+(?:districts?|quarters?|campus(?:es)?)|campus(?:es)?\b/i, 'university_district'],
  [/logistics\s+(?:districts?|parks?)/i, 'logistics_district'],
  [/touris[mt]\s+(?:districts?|zones?|quarters?)|resort\s+districts?|waterfront\s+(?:districts?|developments?)/i, 'tourism_district'],
  [/government\s+(?:districts?|quarters?)|administrative\s+(?:districts?|quarters?)/i, 'government_district'],
  [/artificial\s+islands?|reclaimed\s+islands?|man[- ]made\s+islands?/i, 'artificial_island'],
  [/new\s+(?:capital\s+)?cit(?:y|ies)|planned\s+cit(?:y|ies)|smart\s+cit(?:y|ies)/i, 'new_city'],
  [/(?:industrial|economic|manufacturing)\s+corridors?/i, 'industrial_corridor'],
  [/metros?\b|subways?|underground\s+(?:rail(?:way)?s?|lines?|network|transport)|metro\s+lines?/i, 'metro'],
  [/(?:missile|rocket)s?\s+(?:production\s+)?(?:plants?|factor(?:y|ies)|works|facilit(?:y|ies))/i, 'missile_factory'],
  [/(?:military|defen[cs]e)\s+electronics?\s+(?:plants?|factor(?:y|ies)|works|facilit(?:y|ies))/i, 'electronics_plant'],
  [/(?:military|armou?red)\s+vehicles?\s+(?:plants?|factor(?:y|ies)|works)/i, 'vehicle_factory'],
  [/(?:ammunition|munitions?|shell|artillery\s+shell)\s+(?:plants?|factor(?:y|ies)|works)/i, 'ammunition_plant'],
  [/(?:tank|armou?r(?:ed\s+vehicle)?|armou?r)\s+(?:plants?|factor(?:y|ies)|works)/i, 'armour_factory'],
  [/(?:aircraft|fighter(?:\s+jet)?|aerospace|jet|plane)\s+(?:plants?|factor(?:y|ies)|works)/i, 'aircraft_factory'],
  [/(?:naval\s+)?shipyards?|dockyards?/i, 'shipyard'],
  [/hydro(?:electric)?\s+(?:dams?|plants?|stations?)|\bdams?\b/i, 'dam'],
  [/aircraft\s+carriers?|\bcarriers?\b/i, 'aircraft_carrier'],
  [/submarines?/i, 'submarine'],
  [/destroyers?|warships?|frigates?|corvettes?/i, 'destroyer'],
  [/naval\s+bases?/i, 'naval_base'],
  [/air\s*bases?|airbases?/i, 'air_base'],
  [/military\s+bases?|army\s+bases?|\bbases?\b/i, 'military_base'],
  [/small\s+modular\s+reactors?|\bsmrs?\b/i, 'smr_plant'],
  [/fusion\s+(?:reactors?|plants?|power\s+(?:plants?|stations?))/i, 'fusion_plant'],
  [/nuclear\s+(?:reactors?|plants?|power\s+(?:plants?|stations?))/i, 'nuclear_plant'],
  [/solar\s+(?:farms?|parks?|plants?|power\s+plants?)/i, 'solar_farm'],
  [/wind\s+(?:farms?|parks?|turbines?)/i, 'wind_farm'],
  [/power\s+(?:plants?|stations?)/i, 'power_plant'],
  [/data\s+cent(?:er|re)s?|server\s+farms?/i, 'data_center'],
  [/industrial\s+(?:zones?|parks?|estates?)|special\s+economic\s+zones?/i, 'industrial_zone'],
  [/logistics\s+(?:hubs?|cent(?:er|re)s?)|distribution\s+cent(?:er|re)s?|dry\s+ports?/i, 'logistics_hub'],
  [/spaceports?|launch\s+(?:sites?|pads?|complex(?:es)?)|cosmodromes?/i, 'launch_site'],
  [/research\s+(?:cent(?:er|re)s?|labs?|laborator(?:y|ies)|institutes?)/i, 'research_center'],
  [/high[- ]speed\s+(?:rail(?:way)?s?|lines?|trains?)|bullet\s+trains?|maglev/i, 'high_speed_rail'],
  [/factor(?:y|ies)|industrial\s+plants?|steel\s+mills?|manufacturing\s+plants?|plants?\b(?!.*power)/i, 'factory'],
  [/rail(?:way|road)s?|rail\s+(?:network|lines?)|\brail\b/i, 'railway'],
  [/highways?|motorways?|expressways?|roads?/i, 'highway'],
  [/airports?/i, 'airport'],
  [/\bports?\b|harbou?rs?|seaports?/i, 'port'],
  [/hospitals?|clinics?/i, 'hospital'],
  [/universit(?:y|ies)|colleges?/i, 'university'],
  [/schools?/i, 'school'],
  [/infrastructure|dams?|bridges?|pipelines?|water\s+systems?/i, 'infrastructure'],
]
function projectTypeIn(text: string): ProjectType | null {
  for (const [re, type] of PROJECT_NOUNS) if (re.test(text)) return type
  return null
}

/** Default size when an order names no quantity ("expand the railway network"). */
const DEFAULT_SIZE: Partial<Record<ProjectType, number>> = { metro: 30, railway: 500, highway: 500, high_speed_rail: 300, infrastructure: 10, school: 20, solar_farm: 10, wind_farm: 10 }

/** "10 new factories" / "500 km of high-speed rail" / "a naval base" / "the national railway network". */
function parseConstruction(text: string): { type: ProjectType; quantity: number; assumed: boolean } | null {
  const type = projectTypeIn(text)
  if (!type) return null
  const km = text.match(/([\d][\d,.]*)\s*(km|kilometers?|kilometres?|miles?)\b/i)
  if (km) {
    const n = Number(km[1].replace(/,/g, ''))
    return { type, quantity: Math.round(/mile/i.test(km[2]) ? n * 1.609 : n), assumed: false }
  }
  const count = text.match(/(?:^|\s)([\d][\d,]*|a|an|one|two|three|four|five|six|seven|eight|nine|ten|twenty|fifty|hundred)\s+(?:new\s+|additional\s+|more\s+|modern\s+|large\s+)?/i)
  if (count) {
    const word = count[1].toLowerCase()
    const n = word === 'a' || word === 'an' ? 1 : parseAnyNumber(word)
    if (n !== null && n > 0) return { type, quantity: Math.round(n), assumed: false }
  }
  const def = DEFAULT_SIZE[type]
  return { type, quantity: def ?? 1, assumed: true }
}

/** The city, pair of cities or region a building order names, in the
 *  form validateStartProject reads after the "@". */
function placeIn(text: string, type: ProjectType, ctx: ParseContext | undefined): { place: string; km?: number } | null {
  const state = ctx?.worldState
  if (!state) return null
  if (type === 'regional_programme') {
    const t = text.toLowerCase()
    const r = (state.entities[ctx.playerEntityId]?.territoryRegionIds ?? []).map((id) => state.regions[id]).filter((x) => x && t.includes(x.name.toLowerCase())).sort((a, b) => b.name.length - a.name.length)[0]
    if (r) return { place: `region:${r.id}` }
    // A city names its region ("in Seville"), else the region selected on the map.
    const c = findCities(state, text, ctx.playerEntityId)[0]
    const id = c?.regionId ?? ctx.selectedRegionId
    return id && state.regions[id] ? { place: `region:${id}` } : null
  }
  const found = findCities(state, text, ctx.playerEntityId)
  if (isLine(type) && found.length >= 2 && /\b(?:from|between|linking|connecting|to|and)\b/i.test(text)) return { place: `${found[0].id}>${found[1].id}`, km: kmBetween(found[0], found[1]) }
  if (found.length && (IN_CITY.includes(type) || /\bin\s/i.test(text))) return { place: found[0].id }
  return null
}

/** Domestic sector investment -> the project it pays for. */
const SECTOR_PROJECT: [RegExp, ProjectType][] = [
  [/industr|manufactur|factor/, 'factory'],
  [/rail/, 'railway'],
  [/road|highway|transport/, 'highway'],
  [/energy|power/, 'power_plant'],
  [/health|hospital/, 'hospital'],
  [/^ports?$/, 'port'],
  [/infrastructure/, 'infrastructure'],
]

/** "for 90 days" / "for six months" / "for 1 year" -> days (null = open-ended). */
function durationDays(text: string | undefined): number | null {
  const m = text?.match(/for\s+(?:the\s+next\s+)?([\w.]+)\s+(days?|weeks?|months?|years?)/i)
  if (!m) return null
  const n = parseAnyNumber(m[1])
  if (n === null) return null
  const unit = m[2].toLowerCase()
  return Math.round(
    n *
      (unit.startsWith('week')
        ? 7
        : unit.startsWith('month')
          ? 30
          : unit.startsWith('year')
            ? 365
            : 1),
  )
}

const DOMESTIC_SECTORS =
  /\b(?:infrastructure|industr\w*|manufacturing|factor(?:y|ies)|railways?|rail|roads?|highways?|energy|power|education|schools?|health\s*care|healthcare|hospitals?|technology|research|innovation|ports?|housing|agriculture|economy|digital|transport\w*)\b/i

/** Which social/fiscal policy a phrase names, if any (see simulation/modules/policies.ts). */
const POLICY_PHRASES: [RegExp, PolicyId][] = [
  [
    /universal\s+health\s*care|free\s+health\s*care|single[- ]payer|public\s+health\s*care\s+for\s+(?:all|everyone)|national\s+health\s+(?:service|insurance)/i,
    'universal_healthcare',
  ],
  [
    /universal\s+basic\s+income|\bubi\b|basic\s+income\s+for\s+(?:all|everyone)/i,
    'universal_basic_income',
  ],
  [
    /free\s+(?:higher\s+|university\s+|college\s+|public\s+)?education|tuition[- ]free|free\s+(?:universit|college)/i,
    'free_education',
  ],
  [
    /(?:expan\w*|increas\w*|strengthen\w*|broaden\w*)\s+(?:the\s+|our\s+)?(?:welfare|social\s+safety\s+net|social\s+security)|welfare\s+(?:expansion|state)/i,
    'welfare_expansion',
  ],
  [
    /(?:rais\w*|increas\w*|boost\w*)\s+(?:state\s+|the\s+|our\s+)?pensions?|higher\s+pensions|pension\s+increase/i,
    'pension_increase',
  ],
  [/austerity|(?:cut|slash|reduce)\s+(?:public|government|state)\s+spending/i, 'austerity'],
]
function policyIn(text: string): PolicyId | null {
  for (const [re, id] of POLICY_PHRASES) if (re.test(text)) return id
  return null
}

/** "$15 billion" / "15bn" / "$2.5T" / "$300 million" -> dollars. */
function parseMoney(text: string | undefined): number | null {
  if (!text) return null
  const m = /\$?\s*([\d][\d.,]*)\s*(trillion|billion|million|bn|t|b|m)?\b/i.exec(text)
  if (!m) return null
  const n = Number(m[1].replace(/,/g, ''))
  if (!Number.isFinite(n)) return null
  const unit = (m[2] ?? '').toLowerCase()
  const mult =
    unit === 'trillion' || unit === 't'
      ? 1e12
      : unit === 'billion' || unit === 'bn' || unit === 'b'
        ? 1e9
        : unit === 'million' || unit === 'm'
          ? 1e6
          : 1
  return n * mult
}

type Rule = {
  pattern: RegExp
  build: (m: RegExpMatchArray, index: ResolverIndex, ctx: ParseContext) => BuildOutcome
}

const RULES: Rule[] = [
  // --- Budgets, money, migration and companies (economyRules.ts) ---
  {
    pattern: /^.+$/s,
    build: (m, _idx, ctx) => {
      const o = economyOrder(m[0], ctx.worldState, ctx.playerEntityId, (t) => { const r = resolveEntity(t, _idx); return r.confidence >= 0.85 ? r.id : null })
      return o ? ok(o) : null
    },
  },
  // --- Intelligence and crises (sim/intel.ts, sim/crises.ts). First, so
  // "launch a cyber attack on X" is not read as an attack (a war). ---
  {
    pattern: /^crisis\s+response:?\s+(\S+)\s+(\S+)$/i,
    build: (m) => ok({ action: 'crisis_response', note: `${m[1]}|${m[2]}` }),
  },
  {
    pattern: /^(?:found|establish|create|set\s+up|form|start)\s+(?:a\s+|an\s+|the\s+|our\s+)?(?:own\s+)?(?:national\s+|foreign\s+)?(?:intelligence|spy|secret)\s+(?:agency|service)(?:\s+(?:called|named)\s+(.+))?$/i,
    build: (m) => ok({ action: 'found_intel_agency', note: m[1]?.trim() ?? null }),
  },
  {
    pattern: /(?:set|raise|increase|boost|lift|cut|lower|reduce|double|halve|bring)\s+(?:the\s+|our\s+|national\s+)*(?:intelligence|spy|espionage)\s+(?:agency\s+|service\s+)?(?:budget|spending|funding)(?:\s+to\s+([\d.]+)\s*percent)?/i,
    build: (m) => ok({ action: 'set_intel_budget', percent: m[1] ? Number(m[1]) : null, note: /double/i.test(m[0]) ? 'double' : /halve/i.test(m[0]) ? 'halve' : null }),
  },
  {
    pattern: /^(?:hunt\s+(?:for\s+|down\s+)?(?:foreign\s+)?(?:spies|agents|moles)|(?:run|launch|conduct|order)\s+(?:a\s+)?(?:counter-?intelligence\s+(?:sweep|operation)|spy\s+hunt))/i,
    build: () => ok({ action: 'intel_operation', note: 'counterintel' }),
  },
  {
    pattern: /^(?:spy\s+on|gather\s+intelligence\s+(?:on|about)|conduct\s+(?:espionage|surveillance)\s+(?:on|against)|surveil|(?:launch|conduct|run|order|start|carry\s+out)\s+(?:a\s+|an\s+)?(?:covert\s+)?(?:cyber\s*-?\s*attacks?|cyber\s+operation|hacking\s+operation|sabotage(?:\s+operation)?|influence\s+(?:campaign|operation)|propaganda\s+campaign|disinformation\s+campaign|espionage\s+operation|intelligence\s+operation)\s+(?:on|against|in|targeting)|hack(?:\s+into)?|sabotage|steal\s+(?:technology|tech|research|secrets)\s+from)\s+(.+)$/i,
    build: (m, idx, ctx) => {
      const kind = findOp(m[0].replace(m[1], ''))
      if (!kind) return null
      const r = targetOutcome(resolveEntityLike(m[1], ctx, idx))
      if (!r) return null
      if (isClarify(r)) return r
      return ok({ action: 'intel_operation', target: r.target, note: kind }, r.fuzzy)
    },
  },
  {
    pattern: /^(?:offer\s+to\s+)?mediate\s+(?:in\s+|between\s+)?(?:the\s+)?(.+?)(?:\s+crisis)?$/i,
    build: (m) => ok({ action: 'crisis_response', note: `${m[1]}|mediate` }),
  },
  {
    pattern: /^(?:de-?escalate|defuse|back\s+down\s+(?:in|from|over))\s+(?:the\s+)?(?:crisis\s+(?:with|over)\s+|tensions?\s+with\s+)?(.+?)(?:\s+crisis)?$/i,
    build: (m) => ok({ action: 'crisis_response', note: `${m[1]}|de_escalate` }),
  },
  {
    pattern: /^(?:seek|request|ask\s+for|negotiate)\s+(?:an?\s+)?(?:international\s+|imf\s+|emergency\s+)*bailout/i,
    build: () => ok({ action: 'crisis_response', note: '|seek_bailout' }),
  },
  {
    pattern: /^(?:back|support|side\s+with)\s+(.+?)\s+in\s+the\s+(.+?)\s*(?:crisis|dispute|confrontation|incident)$/i,
    build: (m, idx, ctx) => {
      const r = targetOutcome(resolveEntityLike(m[1], ctx, idx))
      if (!r || isClarify(r)) return r
      return ok({ action: 'crisis_response', target: r.target, note: `${m[2]}|back` }, r.fuzzy)
    },
  },
  {
    pattern: /^(?:end|next)\s+turn$/i,
    build: () => ok({ action: 'end_turn' }),
  },

  // --- Offensives with a share of the armed forces ---
  {
    pattern: /(?:send|commit|use|throw|deploy|order)\s+([\d.]+)\s*percent\s+of\s+(?:our\s+|the\s+|my\s+)?(?:troops|forces|army|armed\s+forces|military|soldiers)\s+(?:to\s+)?(?:attack|invade|fight|against|into|on)\s+(.+?)$/i,
    build: (m, idx, ctx) => {
      const r = targetOutcome(resolveWarTarget(m[2], ctx, idx))
      if (!r) return null
      if (isClarify(r)) return r
      return ok({ action: 'declare_war', target: r.target, percent: Number(m[1]), note: 'invade' }, r.fuzzy)
    },
  },
  {
    pattern: /(?:attack|invade|strike|launch\s+(?:an?\s+)?(?:offensive|attack|invasion)\s+(?:against|on|into))\s+(.+?)\s+(?:with|using)\s+([\d.]+)\s*percent\s+of\s+(?:our\s+|the\s+|my\s+)?(?:troops|forces|army|armed\s+forces|military|soldiers)$/i,
    build: (m, idx, ctx) => {
      const r = targetOutcome(resolveWarTarget(m[1], ctx, idx))
      if (!r) return null
      if (isClarify(r)) return r
      return ok({ action: 'declare_war', target: r.target, percent: Number(m[2]), note: 'invade' }, r.fuzzy)
    },
  },

  // --- Social policies ---
  {
    pattern: /^(?:repeal|abolish|end|scrap|dismantle|revoke|cancel|roll\s+back)\s+(.+)$/i,
    build: (m) => {
      const id = policyIn(m[1])
      return id ? ok({ action: 'repeal_policy', note: id }) : null
    },
  },
  {
    pattern:
      /^(?:(?:introduce|implement|establish|create|enact|adopt|launch|provide|bring\s+in|start|begin|pass|fund|guarantee|offer)\s+)?(.+)$/i,
    build: (m) => {
      const id = policyIn(m[1])
      return id ? ok({ action: 'enact_policy', note: id }) : null
    },
  },

  // --- Emergency rule ---
  {
    pattern:
      /(?:lift|end|revoke|terminate|suspend|rescind)\s+(?:the\s+)?(?:state\s+of\s+)?(?:national\s+)?(emergency|martial\s+law)/i,
    build: () => ok({ action: 'revoke_emergency' }),
  },

  // --- Domestic investment (must come before foreign investment) ---
  {
    pattern:
      /invest\s+(\$?\s*[\d.,]+\s*(?:trillion|billion|million|bn|[tbm])?)\s+(?:dollars\s+)?(?:in|into|on)\s+(.+)$/i,
    build: (m, idx) => {
      const amount = parseMoney(m[1])
      if (amount === null) return null
      const where = m[2]
      // "in Egypt" / "in Egypt's ports" is foreign investment -- leave it to that rule.
      const foreign = resolveEntity(where, idx)
      const domesticWord =
        /\b(?:domestic|national|home|our|its\s+own|the\s+country'?s|nationwide|local)\b/i.test(
          where,
        )
      if (foreign.id && foreign.confidence >= 1 && !domesticWord) return null
      const sector = where.match(DOMESTIC_SECTORS)?.[0]?.toLowerCase()
      if (!domesticWord && !sector) return null
      const projectType = sector ? SECTOR_PROJECT.find(([re]) => re.test(sector))?.[1] : undefined
      if (projectType) {
        const quantity = Math.floor(amount / PROJECTS[projectType].costUsd)
        if (quantity >= 1) return ok({ action: 'start_project', note: projectType, quantity })
      }
      const label = sector
        ? /industr|manufactur|factor/.test(sector)
          ? 'an industrial expansion program'
          : `a national ${sector} program`
        : 'a domestic investment program'
      return ok({ action: 'reform_program', quantity: amount, note: label })
    },
  },

  // --- Recruitment ---
  {
    pattern:
      /(?:increase|expand|boost|step\s+up|ramp\s+up|accelerate)\s+(?:military\s+|army\s+|troop\s+)?recruitment/i,
    build: (_m, _idx, ctx) => {
      const qty = Math.max(100, Math.round(currentEntity(ctx).military.personnelActive * 0.03))
      return ok(
        {
          action: 'build_units',
          unit: 'troops',
          quantity: qty,
          note: `Assumed ${qty.toLocaleString()} new recruits (3% of active personnel) -- give a number for a different amount.`,
        },
        true,
      )
    },
  },

  // --- Construction projects ---
  {
    pattern: /^(?:cancel|halt|abandon|scrap)\s+(?:the\s+)?(?:construction\s+of\s+(?:the\s+)?)?(.+?)\s*(?:project|construction|program)?$/i,
    build: (m) => {
      const type = projectTypeIn(m[1])
      return type ? ok({ action: 'cancel_project', note: type }) : null
    },
  },
  {
    // Programmes are launched, not built: a region's development plan, homes for a city.
    pattern: /^(?:launch|start|begin|fund|create|introduce|set\s+up)\s+(?:an?\s+|the\s+)?(?:new\s+)?((?:regional\s+)?development\s+(?:programmes?|programs?|plans?)|(?:affordable\s+)?housing\s+(?:programmes?|programs?)|urban\s+renewal(?:\s+(?:programmes?|programs?|projects?))?)\b(.*)$/i,
    build: (m, _idx, ctx) => {
      const type: ProjectType = /development|regional/i.test(m[1]) ? 'regional_programme' : 'residential_district'
      const at = placeIn(`${m[1]}${m[2]}`, type, ctx)
      return ok({ action: 'start_project', note: at ? `${type}@${at.place}` : type, quantity: 1 })
    },
  },
  {
    pattern: /(?:construct|build|begin\s+(?:constructing|construction\s+of|building)|start\s+(?:building|constructing|construction\s+of)|expand|extend|develop|lay|commission|order)\s+(.+)$/i,
    build: (m, _idx, ctx) => {
      if (/^\s*invest\b/i.test(m.input ?? '')) return null
      const order = parseConstruction(m[1])
      if (!order) return null
      // Where: a city ("in Lyon"), two for a line ("from Madrid to Barcelona"), or a region.
      const at = placeIn(m[1], order.type, ctx)
      if (at?.km) return ok({ action: 'start_project', note: `${order.type}@${at.place}`, quantity: at.km })
      return ok({ action: 'start_project', note: at ? `${order.type}@${at.place}` : order.type, quantity: order.quantity }, order.assumed)
    },
  },

  // --- Action library: domestic decisions ---
  {
    pattern: /(?:introduce|impose|declare|enact)\s+martial\s+law(.*)$/i,
    build: (m) => ok({ action: 'martial_law', quantity: durationDays(m[1]) }),
  },
  {
    pattern: /declare\s+(?:a\s+)?(?:state\s+of\s+)?(?:national\s+)?emergency(.*)$/i,
    build: (m) => ok({ action: 'declare_emergency', quantity: durationDays(m[1]) }),
  },
  {
    pattern: /(?:fire|dismiss|sack|remove|oust)\s+(?:the\s+|our\s+|my\s+)?(financ\w*|treasury|exchequer|foreign|state|defen[cs]e|interior|home|homeland security|econom\w*|commerce|business|health|education|energy|justice|attorney general|scien\w*(?:\s+and\s+technology)?|technology)\s+(?:minister|secretary)|(?:fire|dismiss|sack|remove)\s+(?:the\s+)?(attorney general|chancellor of the exchequer|secretary of state)/i,
    build: (m) => ok({ action: 'dismiss_minister', note: (m[1] ?? m[2]).toLowerCase() }),
  },
  {
    pattern: /appoint\s+(.+?)\s+as\s+(?:the\s+)?(?:new\s+)?(financ\w*|treasury|exchequer|foreign|state|defen[cs]e|interior|home|homeland security|econom\w*|commerce|business|health|education|energy|justice|attorney general|scien\w*(?:\s+and\s+technology)?|technology)\s+(?:minister|secretary)/i,
    build: (m) => ok({ action: 'appoint_minister', note: `${m[2].toLowerCase()}|${m[1].trim()}` }),
  },
  {
    pattern: /(?:appoint|name|choose|pick|find)\s+(?:a\s+)?(?:new\s+)?(financ\w*|treasury|exchequer|foreign|state|defen[cs]e|interior|home|homeland security|econom\w*|commerce|business|health|education|energy|justice|attorney general|scien\w*(?:\s+and\s+technology)?|technology)\s+(?:minister|secretary)/i,
    build: (m) => ok({ action: 'appoint_minister', note: m[1].toLowerCase() }),
  },
  {
    pattern: /(?:abolish|remove|scrap|end|eliminate|lift)\s+(?:the\s+|presidential\s+)?term\s+limits?|(?:amend|change)\s+the\s+constitution\s+(?:to\s+)?(?:allow|let)\s+(?:me|the\s+(?:president|leader))\s+(?:to\s+)?(?:run|serve)\s+(?:again|indefinitely|for\s+(?:another|a\s+third)\s+term)/i,
    build: () => ok({ action: 'constitutional_reform', note: 'abolish_term_limits' }),
  },
  {
    pattern: /(?:restore|reinstate|introduce|impose)\s+(?:presidential\s+)?term\s+limits?/i,
    build: () => ok({ action: 'constitutional_reform', note: 'restore_term_limits' }),
  },
  // --- Research and space (sim/research.ts, sim/space.ts) ---
  {
    pattern: /(?:set|raise|increase|boost|lift|cut|lower|reduce|double|halve|bring)\s+(?:the\s+|our\s+|national\s+)*(?:research|r\s*&\s*d|r\s+and\s+d|science)\s+(?:and\s+development\s+)?(?:budget|spending|funding|investment)(?:\s+to\s+([\d.]+)\s*percent)?/i,
    build: (m) => ok({ action: 'set_research_budget', percent: m[1] ? Number(m[1]) : null, note: /double/i.test(m[0]) ? 'double' : /halve/i.test(m[0]) ? 'halve' : null }),
  },
  {
    pattern: /(?:set|raise|increase|boost|lift|cut|lower|reduce|double|halve|bring)\s+(?:the\s+|our\s+|national\s+)*space\s+(?:agency\s+|program(?:me)?\s+)?(?:budget|spending|funding)(?:\s+to\s+([\d.]+)\s*percent)?/i,
    build: (m) => ok({ action: 'set_space_budget', percent: m[1] ? Number(m[1]) : null, note: /double/i.test(m[0]) ? 'double' : /halve/i.test(m[0]) ? 'halve' : null }),
  },
  {
    pattern: /(?:found|establish|create|set\s+up|form|start)\s+(?:a\s+|an\s+|the\s+|our\s+)?(?:own\s+)?(?:national\s+)?space\s+(?:agency|program(?:me)?)(?:\s+(?:called|named)\s+(.+))?/i,
    build: (m) => ok({ action: 'found_space_agency', note: m[1]?.trim() ?? null }),
  },
  {
    pattern: /(?:launch|send|put|start|begin|build|deploy|land)\s+(?:a\s+|an\s+|the\s+|our\s+|first\s+)*(.*?(?:satellites?|space\s+mission|probe|orbiter|lander|telescope|astronauts?|cosmonauts?|taikonauts?|space\s+station|constellation|humans?\s+(?:on|to)|(?:a\s+)?man\s+on|crew\w*\s+(?:mission|flight)|manned\s+(?:mission|flight)).*)$/i,
    build: (m) => {
      const mission = findMission(m[0])
      return mission ? ok({ action: 'launch_space_mission', note: mission.id }) : null
    },
  },
  // --- International organizations and conferences (sim/organizations.ts, sim/conferences.ts) ---
  {
    pattern: /^(?:join|apply\s+(?:to\s+join|for\s+membership\s+(?:of|in))|seek\s+(?:membership\s+(?:of|in)|to\s+join)|become\s+(?:a\s+)?(?:full\s+)?member\s+of|accede\s+to)\s+(.+)$/i,
    build: (m, _idx, ctx) => {
      const id = findOrg(ctx.worldState, m[1])?.id ?? matchOrgName(m[1])
      return id ? ok({ action: 'join_organization', note: id }) : null
    },
  },
  {
    pattern: /^(?:leave|quit|exit|withdraw\s+(?:\w+\s+)?from|pull\s+(?:\w+\s+)?out\s+of|secede\s+from|end\s+(?:our\s+)?membership\s+(?:of|in))\s+(.+)$/i,
    build: (m, _idx, ctx) => {
      const id = findOrg(ctx.worldState, m[1])?.id ?? matchOrgName(m[1])
      return id ? ok({ action: 'leave_organization', note: id }) : null
    },
  },
  {
    pattern: /^(?:host|hold|convene|organi[sz]e|call|arrange|stage|invite\s+(.+?)\s+to)\s+(?:a\s+|an\s+|the\s+)?(?:international\s+)?(.*?)\b(?:conference|summit|talks|negotiations|peace\s+process)\b\s*(.*)$/i,
    build: (m, idx) => {
      const kind = conferenceKindFrom(m[0])
      const list = (m[1] ?? m[3] ?? '').replace(/^(?:with|between|for|inviting|including|among|on|about)\s+/i, '').replace(/\b(?:in|at)\s+\w+$/i, '')
      const ids = list
        .split(/\s*,\s*(?:and\s+)?|\s+and\s+|\s*&\s*/)
        .map((p) => p.replace(/^(?:the|leaders of|representatives of)\s+/i, '').trim())
        .filter(Boolean)
        .map((p) => resolveEntity(p, idx))
        .filter((r) => r.id && r.confidence >= 0.8)
        .map((r) => r.id!)
      return ok({ action: 'organize_conference', note: `${kind}|${[...new Set(ids)].join(',')}` })
    },
  },
  {
    pattern: /^(?:found|create|establish|form|launch|set\s+up|start)\s+(?:a\s+|an\s+|the\s+|our\s+)?(?:new\s+)?(.*?\b(?:organi[sz]ation|union|bloc|council|league|community|pact|development\s+bank|forum|association|free[- ]trade\s+(?:area|zone|bloc)|common\s+market|alliance\s+(?:called|named))\b.*)$/i,
    build: (m) => (/^(?:military\s+|defen[cs]e\s+)?(?:alliance|coalition)\s+with/i.test(m[1]) ? null : ok({ action: 'found_organization', note: m[1].trim() })),
  },
  {
    pattern: /reshuffle\s+(?:the\s+|my\s+|our\s+)?(?:cabinet|government)/i,
    build: () => ok({ action: 'reshuffle_cabinet', percent: 3 }),
  },
  {
    pattern: /appoint\s+(?:a\s+)?new\s+minister/i,
    build: () => ok({ action: 'reshuffle_cabinet', percent: 1 }),
  },
  {
    pattern: /(?:introduce|pass|enact)\s+(?:a\s+)?new\s+(?:national\s+)?laws?/i,
    build: (_m, _idx, ctx) =>
      ok({
        action: 'reform_program',
        quantity: currentEntity(ctx).economy.gdpUsd * 0.001,
        note: 'a new national law',
      }),
  },
  {
    pattern:
      /(?:launch|start|begin|establish|create)\s+(?:an?\s+)?(?:[\w-]+\s+){0,3}?(reform program(?:me)?|development plan|industrial expansion program(?:me)?)(.*)/i,
    build: (m, _idx, ctx) => {
      const amount = parseMoney(m[2])
      const kind = m[1].toLowerCase().startsWith('reform')
        ? 'a reform program'
        : m[1].toLowerCase().startsWith('development')
          ? 'a national development plan'
          : 'an industrial expansion program'
      return ok(
        {
          action: 'reform_program',
          quantity: amount ?? currentEntity(ctx).economy.gdpUsd * 0.005,
          note: kind,
        },
        amount === null,
      )
    },
  },
  {
    pattern:
      /(?:conduct|hold|run|stage|carry out)\s+(?:a\s+)?(?:national\s+|large-scale\s+|joint\s+)?military\s+(?:exercises?|drills?)/i,
    build: () => ok({ action: 'military_exercise' }),
  },
  {
    pattern:
      /nationali[sz]e\s+(?:the\s+|our\s+)?(?:strategic\s+)?(?:industries|industry|companies|sector)/i,
    build: () => ok({ action: 'nationalize' }),
  },
  {
    pattern:
      /privati[sz]e\s+(?:the\s+|our\s+)?(?:state[- ]owned\s+)?(?:industries|industry|companies|enterprises|sector)/i,
    build: () => ok({ action: 'privatize' }),
  },

  // --- Action library: diplomacy, aid, money ---
  {
    pattern:
      /(?:establish|form|build)\s+(?:a\s+)?strategic\s+partnership\s+with\s+(.+?)(?:,\s*including\s+(?:an?\s+)?(\$\s*[\d.,]+\s*\w*)\s+investment.*|\s+aimed\s+at.*|,.*)?$/i,
    build: (m, idx, ctx) => {
      const r = targetOutcome(resolveEntityLike(m[1], ctx, idx))
      if (!r) return null
      if (isClarify(r)) return r
      const amount = parseMoney(m[2])
      const more: Partial<StructuredAction>[] = [
        { action: 'sign_treaty', target: r.target, treatyType: 'non_aggression' },
      ]
      if (amount) more.push({ action: 'invest_abroad', target: r.target, quantity: amount })
      return ok({ action: 'improve_relations', target: r.target }, r.fuzzy, more)
    },
  },
  {
    pattern:
      /(?:negotiate|strike|make)\s+(?:a\s+)?(?:major\s+|big\s+)?trade\s+deal\s+with\s+(.+?)(?:\s+worth\s+.*)?$/i,
    build: (m, idx, ctx) => {
      const r = targetOutcome(resolveEntityLike(m[1], ctx, idx))
      if (!r) return null
      if (isClarify(r)) return r
      return ok({ action: 'improve_relations', target: r.target }, r.fuzzy, [
        { action: 'sign_treaty', target: r.target, treatyType: 'trade_agreement' },
      ])
    },
  },
  {
    pattern:
      /(?:establish|form|build)\s+(?:an?\s+)?(?:foreign\s+)?economic\s+partnership\s+with\s+(.+?)(?:,\s*including\s+.*?(\$\s*[\d.,]+\s*\w*).*|,.*)?$/i,
    build: (m, idx, ctx) => {
      const r = targetOutcome(resolveEntityLike(m[1], ctx, idx))
      if (!r) return null
      if (isClarify(r)) return r
      const amount = parseMoney(m[2])
      return ok(
        { action: 'sign_treaty', target: r.target, treatyType: 'trade_agreement' },
        r.fuzzy,
        amount ? [{ action: 'invest_abroad', target: r.target, quantity: amount }] : [],
      )
    },
  },
  {
    pattern:
      /(?:begin|start|launch|establish)\s+(?:a\s+)?military\s+cooperation\s+program(?:me)?\s+with\s+(.+?)(?:,\s*contributing\s+(\$\s*[\d.,]+\s*\w*).*|,.*)?$/i,
    build: (m, idx, ctx) => {
      const r = targetOutcome(resolveEntityLike(m[1], ctx, idx))
      if (!r) return null
      if (isClarify(r)) return r
      const amount = parseMoney(m[2])
      return ok({ action: 'improve_relations', target: r.target }, r.fuzzy, [
        { action: 'research_tech', quantity: amount, note: 'joint military programs' },
      ])
    },
  },
  {
    pattern:
      /send\s+(\$\s*[\d.,]+\s*\w*)\s+(?:in|of|worth\s+of)\s+(?:humanitarian\s+|financial\s+|economic\s+)?aid\s+to\s+(.+?)$/i,
    build: (m, idx, ctx) => {
      const r = targetOutcome(resolveEntityLike(m[2], ctx, idx))
      if (!r) return null
      if (isClarify(r)) return r
      return ok({ action: 'send_aid', target: r.target, quantity: parseMoney(m[1]) }, r.fuzzy)
    },
  },
  {
    pattern: /send\s+(?:humanitarian\s+)?aid\s+to\s+(.+?)$/i,
    build: (m, idx, ctx) => {
      const r = targetOutcome(resolveEntityLike(m[1], ctx, idx))
      if (!r) return null
      if (isClarify(r)) return r
      return ok({ action: 'send_aid', target: r.target }, r.fuzzy)
    },
  },
  {
    pattern:
      /(?:fund|launch|start|begin)\s+(?:a\s+)?military\s+moderni[sz]ation(?:\s+program(?:me)?)?(.*)$/i,
    build: (m) =>
      ok({ action: 'research_tech', quantity: parseMoney(m[1]), note: 'military modernization' }),
  },
  {
    pattern: /(?:establish|build|create)\s+(?:a\s+)?national\s+defen[cs]e\s+industry(.*)$/i,
    build: (m) =>
      ok({
        action: 'research_tech',
        quantity: parseMoney(m[1]),
        note: 'a national defence industry',
      }),
  },
  {
    pattern: /train\s+([\d.,]+\s*k?)\s+(?:new\s+)?(?:troops|soldiers|recruits)/i,
    build: (m) => {
      const qty = parseAnyNumber(m[1].replace(/\s+/g, ''))
      return qty === null ? null : ok({ action: 'build_units', unit: 'troops', quantity: qty })
    },
  },
  {
    pattern:
      /recall\s+(?:our\s+|the\s+|my\s+)?ambassador\s+(?:from|to|in)\s+(.+?)(?:\s+in\s+protest.*)?$/i,
    build: (m, idx, ctx) => {
      const r = targetOutcome(resolveEntityLike(m[1], ctx, idx))
      if (!r) return null
      if (isClarify(r)) return r
      return ok({ action: 'downgrade_relations', target: r.target, percent: 15 }, r.fuzzy)
    },
  },
  {
    pattern:
      /expel\s+(?:the\s+)?(?:(.+?)(?:'s|’s)\s+diplomats|diplomats\s+(?:of|from)\s+(.+?))(?:\s+over\s+.*)?$/i,
    build: (m, idx, ctx) => {
      const r = targetOutcome(resolveEntityLike(m[1] ?? m[2], ctx, idx))
      if (!r) return null
      if (isClarify(r)) return r
      return ok({ action: 'downgrade_relations', target: r.target, percent: 30 }, r.fuzzy)
    },
  },
  {
    pattern:
      /send\s+([\d.,]+\s*k?)\s+(tanks?|aircraft|planes|jets|fighter jets|ships|warships|artillery(?:\s+pieces)?)\s+to\s+(.+?)(?:\s+as\s+military\s+aid)?$/i,
    build: (m, idx, ctx) => {
      const qty = parseAnyNumber(m[1].replace(/\s+/g, ''))
      const unitWord = m[2].toLowerCase()
      const unit = unitWord.startsWith('tank')
        ? 'tanks'
        : unitWord.startsWith('artillery')
          ? 'artillery'
          : /ship/.test(unitWord)
            ? 'ships'
            : 'aircraft'
      const r = targetOutcome(resolveEntityLike(m[3], ctx, idx))
      if (!r || qty === null) return null
      if (isClarify(r)) return r
      return ok({ action: 'transfer_equipment', target: r.target, unit, quantity: qty }, r.fuzzy)
    },
  },
  {
    pattern:
      /(?:request|ask for|seek)\s+military\s+(?:assistance|help|aid)\s+from\s+(.+?)(?::\s*(?:([\d.,]+)\s+)?(tanks|aircraft|ships|artillery))?$/i,
    build: (m, idx, ctx) => {
      const r = targetOutcome(resolveEntityLike(m[1], ctx, idx))
      if (!r) return null
      if (isClarify(r)) return r
      return ok(
        {
          action: 'request_assistance',
          target: r.target,
          unit: (m[3]?.toLowerCase() ?? 'artillery') as StructuredAction['unit'],
          quantity: m[2] ? parseAnyNumber(m[2]) : null,
        },
        r.fuzzy,
      )
    },
  },
  {
    pattern:
      /invest\s+(\$?\s*[\d.,]+\s*(?:trillion|billion|million|bn|[tbm])?)\s+(?:dollars\s+)?in(?:to)?\s+(.+?)(?:(?:'s|’s)\s+.*|\s+to\s+build.*|\s*\(.*)?$/i,
    build: (m, idx, ctx) => {
      const amount = parseMoney(m[1])
      const r = targetOutcome(resolveEntityLike(m[2], ctx, idx))
      if (!r || amount === null) return null
      if (isClarify(r)) return r
      return ok({ action: 'invest_abroad', target: r.target, quantity: amount }, r.fuzzy)
    },
  },
  {
    pattern:
      /(?:lend|loan)\s+(\$?\s*[\d.,]+\s*(?:trillion|billion|million|bn|[tbm])?)\s+(?:dollars\s+)?to\s+(.+?)(?:\s+over\s+.*)?$/i,
    build: (m, idx, ctx) => {
      const amount = parseMoney(m[1])
      const r = targetOutcome(resolveEntityLike(m[2], ctx, idx))
      if (!r || amount === null) return null
      if (isClarify(r)) return r
      return ok({ action: 'provide_loan', target: r.target, quantity: amount }, r.fuzzy)
    },
  },
  {
    pattern:
      /(?:(?:request|take out|seek|apply for|get)\s+(?:an?\s+)?(?:international\s+|imf\s+|foreign\s+)?loan(?:\s+of)?|borrow)\s+(\$?\s*[\d.,]+\s*(?:trillion|billion|million|bn|[tbm])?)/i,
    build: (m) => {
      const amount = parseMoney(m[1])
      return amount === null ? null : ok({ action: 'request_loan', quantity: amount })
    },
  },
  {
    pattern: /(?:establish|form|build)\s+(?:a\s+)?strategic\s+partnership\s+with\s+(.+?)$/i,
    build: (m, idx, ctx) => {
      const r = targetOutcome(resolveEntityLike(m[1], ctx, idx))
      if (!r) return null
      if (isClarify(r)) return r
      return ok({ action: 'improve_relations', target: r.target }, r.fuzzy)
    },
  },
  {
    pattern: /establish\s+diplomatic\s+relations\s+with\s+(.+?)$/i,
    build: (m, idx, ctx) => {
      const r = targetOutcome(resolveEntityLike(m[1], ctx, idx))
      if (!r) return null
      if (isClarify(r)) return r
      return ok({ action: 'recognize', target: r.target }, r.fuzzy)
    },
  },

  // --- Preparation vs. execution (spec: "prepare" must NOT auto-declare war) ---
  {
    pattern:
      /prepar\w*\s+(?:us|our\s+(?:military|forces|army|nation|country))?\s*for\s+(?:a\s+)?(?:possible\s+|potential\s+|major\s+)?war(?:\s+with\s+(.+))?/i,
    build: (m, _idx, ctx) => {
      const target = m[1]?.trim()
      const entity = currentEntity(ctx)
      const percent = Math.min(100, entity.military.mobilizationLevel + 20)
      return ok(
        {
          action: 'set_readiness',
          percent,
          note: target
            ? `Preparing for possible conflict with ${target} -- readiness raised, not a declaration of war.`
            : 'Preparing for possible conflict -- readiness raised, not a declaration of war.',
        },
        false,
      )
    },
  },
  {
    pattern: /prepar\w*\s+(?:an?\s+)?invasion\s+of\s+(.+)/i,
    build: (_m, _idx, ctx) => {
      const entity = currentEntity(ctx)
      const percent = Math.min(100, entity.military.mobilizationLevel + 25)
      return ok({
        action: 'set_readiness',
        percent,
        note: `Invasion preparations underway -- forces are massing, but no war has been declared. Say "attack" or "launch the invasion" to actually go to war.`,
      })
    },
  },
  {
    pattern:
      /(?:want|need)\s+(?:our\s+)?(?:army|military|forces)\s+ready\s+for\s+something\s+big|get\s+(?:our\s+)?(?:army|military|forces)\s+ready|gear\s+up\s+the\s+(?:army|military)/i,
    build: (_m, _idx, ctx) => {
      const entity = currentEntity(ctx)
      return ok({
        action: 'set_readiness',
        percent: Math.min(100, entity.military.mobilizationLevel + 20),
      })
    },
  },

  // --- Military: air campaigns ---
  {
    pattern: /^(?:bomb|carpet[- ]bomb|bombard|shell|air[- ]?strike(?:s)?(?:\s+on)?|(?:launch|order|conduct)\s+(?:an?\s+)?(?:air\s*strikes?|air\s+(?:campaign|strike|raid)s?|bombing\s+(?:campaign|raid)s?)\s+(?:on|against)|air\s+raids?\s+on)\s+(.+)$/i,
    build: (m, idx, ctx) => {
      const r = targetOutcome(resolveWarTarget(m[1], ctx, idx))
      if (!r) return null
      if (isClarify(r)) return r
      return ok({ action: 'declare_war', target: r.target, note: 'air' }, r.fuzzy)
    },
  },
  {
    pattern: /^(?:bomb|bombard|shell)\s+(?:them|the enemy|their (?:positions|lines|forces|army))$/i,
    build: (_m, _idx, ctx) => {
      const r = currentWarEnemy(ctx)
      if (!r || isClarify(r)) return r
      return ok({ action: 'declare_war', target: r.target, note: 'air' })
    },
  },

  // --- Military: keep the war going (no target named: the current war) ---
  {
    pattern: /^(?:(?:keep|continue|carry\s+on|go\s+on)\s+(?:with\s+)?(?:advancing|attacking|pushing|fighting|the\s+(?:offensive|attack|advance|push|invasion|assault))|(?:invade|push|advance|go|move|drive|attack)\s+(?:deeper|further|farther|forward|on|ahead)|advance|attack|charge|press\s+(?:on|forward|the\s+(?:attack|advantage|offensive))|resume\s+the\s+(?:offensive|attack|advance)|(?:launch|start|begin)\s+(?:an?\s+new\s+|an?\s+|the\s+|another\s+)?(?:offensive|attack|assault|push)|(?:all[- ]out|full[- ]scale|general)\s+(?:attack|offensive|assault))(?:\s+(?:in|into|on|against|toward|towards)\s+(.+?))?$/i,
    build: (m, idx, ctx) => {
      const r = m[1] ? targetOutcome(resolveWarTarget(m[1], ctx, idx)) : currentWarEnemy(ctx)
      if (!r || isClarify(r)) return r
      return ok({ action: 'declare_war', target: r.target, note: 'invade' }, r.fuzzy)
    },
  },
  {
    // More of the army: a bigger share committed to the offensive.
    pattern: /^(?:escalate|intensify|step\s+up)\s+(?:the\s+)?(?:war|offensive|attack|fighting|assault|invasion)(?:\s+(?:in|on|against|with)\s+(.+?))?$|^(?:send|commit|throw|deploy|bring)\s+(?:in\s+)?(?:more|extra|additional)\s+(?:troops|forces|soldiers|divisions|units|tanks)(?:\s+(?:in|into|to|on|against|toward|towards)\s+(?:the\s+(?:front|war)\s+(?:in|with|against)\s+)?(.+?))?$/i,
    build: (m, idx, ctx) => {
      const named = m[1] ?? m[2]
      const r = named && !/^(?:the\s+)?(?:front|war|fight|battle)$/i.test(named) ? targetOutcome(resolveWarTarget(named, ctx, idx)) : currentWarEnemy(ctx)
      if (!r || isClarify(r)) return r
      const target = r.target
      const me = ctx.playerEntityId
      const w = Object.values(ctx.worldState.wars).find((x) => x.active && x.offensive?.byId === me && (x.attackerIds.includes(target ?? '') || x.defenderIds.includes(target ?? '')))
      const pct = Math.min(100, (w?.offensive?.commitmentPct ?? 50) + 25)
      return ok({ action: 'declare_war', target, note: 'invade', percent: pct }, r.fuzzy)
    },
  },
  {
    // Taking a place by force: a region becomes the objective; a country is invaded.
    pattern: /^(?:capture|seize|conquer|occupy|take(?:\s+over)?|storm|besiege|siege|lay\s+siege\s+to|encircle|surround|overrun|liberate|retake|recapture|take\s+back)\s+(?:the\s+(?:city|region|province|capital)\s+of\s+)?(.+)$/i,
    build: (m, idx, ctx) => {
      const r = targetOutcome(resolveWarTarget(m[1], ctx, idx))
      if (!r || isClarify(r)) return r
      if (r.fuzzy && /^take/i.test(m[0])) return null // "take" is common: only an exact place name
      const t = r.target ?? ''
      if (ctx.worldState.regions[t] || ctx.worldState.entities[t]) return ok({ action: 'declare_war', target: t, note: 'invade' }, r.fuzzy)
      return null
    },
  },

  // --- Military: declarations of war ---
  {
    pattern:
      /(declare war on|invade|attack|launch\s+(?:the\s+|an?\s+)?(?:full[- ]scale\s+|ground\s+|military\s+)?invasion\s+(?:of|into)|launch\s+(?:the\s+|an?\s+)?(?:military\s+|ground\s+)?offensive\s+(?:against|on|into)|begin military operations against|(?:advance|push|march|move|drive|roll|press|storm|charge|sweep)\s+(?:on\s+)?(?:further\s+|deeper\s+)?(?:into|on|toward|towards|through|across)|go\s+into|send\s+(?:the\s+)?(?:army|troops|forces|tanks)\s+into|take\s+(?:more\s+)?(?:ground|territory|land)\s+(?:in|from))\s+(.+)/i,
    build: (m, idx, ctx) => {
      const r = targetOutcome(resolveWarTarget(m[2], ctx, idx))
      if (!r) return null
      if (isClarify(r)) return r
      // Anything but a formal declaration is an order to attack: war, then the push.
      const invade = !/^declare war on$/i.test(m[1])
      return ok({ action: 'declare_war', target: r.target, note: invade ? 'invade' : null }, r.fuzzy)
    },
  },
  {
    pattern:
      /(?:hit|strike)\s+(?:the\s+)?(?:military bases|bases|targets|military installations) of\s+(.+)|(?:hit|strike)\s+(their|its|them)\s+(?:military bases|bases|targets|military installations)/i,
    build: (m, idx, ctx) => {
      const raw = m[1] ?? m[2]
      const r = targetOutcome(resolveWarTarget(raw, ctx, idx))
      if (!r) return null
      if (isClarify(r)) return r
      return ok(
        {
          action: 'declare_war',
          target: r.target,
          note: 'This simulation does not target individual facilities -- interpreted as a military strike (an act of war).',
        },
        true,
      )
    },
  },

  // --- Military: peace ---
  {
    pattern:
      /(?:start|begin)\s+peace\s+talks(?:\s+with\s+(.+))?|stop\s+fighting(?:\s+with\s+(.+))?|cease\s*fire(?:\s+with\s+(.+))?|end (?:the )?war(?: with (.+))?|(?:propose|make|seek|negotiate|start) peace(?: with (.+))?/i,
    build: (m, idx, ctx) => {
      const raw = m[1] ?? m[2] ?? m[3] ?? m[4] ?? m[5]
      if (!raw) return ok({ action: 'propose_peace', target: null })
      const r = targetOutcome(resolveEntityLike(raw, ctx, idx))
      if (!r) return ok({ action: 'propose_peace', target: null })
      if (isClarify(r)) return r
      return ok({ action: 'propose_peace', target: r.target }, r.fuzzy)
    },
  },

  // --- Military: mobilization / demobilization / readiness ---
  {
    pattern: /(?:mobilize|call up|raise|recruit)\s+(.+?)\s*(?:troops|soldiers)?$/i,
    build: (m) => {
      const qty = resolveNumberPhrase(m[1])
      if (qty === null) return null
      return ok({ action: 'mobilize', quantity: qty, unit: 'troops' })
    },
  },
  {
    pattern: /demobilize\s+(.+?)\s*(?:troops|soldiers)?$/i,
    build: (m) => {
      const qty = resolveNumberPhrase(m[1])
      if (qty === null) return null
      return ok({ action: 'demobilize', quantity: qty, unit: 'troops' })
    },
  },
  {
    pattern:
      /make\s+the\s+(?:army|military)\s+(?:much\s+)?bigger|grow\s+the\s+(?:army|military)|expand\s+(?:the\s+)?(?:army|military)|(?:need|want)\s+(?:a\s+)?(?:much\s+)?(?:bigger|larger)\s+(?:army|military)/i,
    build: (_m, _idx, ctx) => {
      const entity = currentEntity(ctx)
      const qty = Math.max(20000, Math.round(entity.military.personnelActive * 0.1))
      return ok(
        {
          action: 'mobilize',
          quantity: qty,
          unit: 'troops',
          note: `Assumed an increase of ${qty.toLocaleString()} troops -- specify a number for a different amount.`,
        },
        true,
      )
    },
  },
  {
    pattern: /(?:set|raise|increase|reduce|lower)\s+(?:military\s+)?readiness\s+(?:to\s+)?(.+)/i,
    build: (m, _idx, ctx) => {
      const val = resolveNumberPhrase(m[1], currentEntity(ctx).military.mobilizationLevel)
      if (val === null) return null
      return ok({ action: 'set_readiness', percent: val })
    },
  },

  // --- Military: positioning (honestly unsupported -- no border-level troop tracking) ---
  {
    pattern:
      /(?:move|reposition|redeploy|deploy|send|put|get)\s+(?:[\d,]+\s*(?:troops|soldiers)|them|it|the troops|those troops|troops|soldiers|more soldiers|more troops)?\s*(?:to|toward|towards|near)?\s*(?:the\s+)?(?:northern|southern|eastern|western|north|south|east|west|.+?\s*(?:border|front|frontier))/i,
    build: () =>
      ok({
        action: 'unsupported',
        note: 'Say where the troops should go: a border ("deploy 10,000 troops to the border with ..."), a region of ours, or a friendly country.',
      }),
  },
  {
    pattern: /establish\s+(?:a\s+)?(?:military\s+)?base/i,
    build: () =>
      ok({
        action: 'unsupported',
        note: 'Military bases are not modeled as discrete objects in this simulation. Military presence is reflected through mobilization, readiness, and unit counts instead.',
      }),
  },

  // --- Military: spending ---
  {
    pattern: /(increase|raise|hike)\s+military\s+spending\s+by\s+(.+)/i,
    build: (m, _idx, ctx) => {
      const current = currentEntity(ctx).economy.militarySpendingPctOfGdp
      const delta = parseAnyNumber(m[2])
      if (delta === null) return null
      return ok({ action: 'set_military_spending', percent: current + delta })
    },
  },
  {
    pattern: /(reduce|decrease|lower|cut)\s+military\s+spending\s+by\s+(.+)/i,
    build: (m, _idx, ctx) => {
      const current = currentEntity(ctx).economy.militarySpendingPctOfGdp
      const delta = parseAnyNumber(m[2])
      if (delta === null) return null
      return ok({ action: 'set_military_spending', percent: current - delta })
    },
  },
  {
    pattern: /(?:double|triple)\s+military\s+spending/i,
    build: (m, _idx, ctx) => {
      const current = currentEntity(ctx).economy.militarySpendingPctOfGdp
      const mult = MULTIPLIER_WORDS[m[0].split(/\s+/)[0].toLowerCase()]
      return ok({ action: 'set_military_spending', percent: current * mult })
    },
  },
  {
    pattern:
      /(increase|raise|set|reduce|decrease|lower|cut)\s+military\s+spending\s+(?:to\s+)?(.+)/i,
    build: (m) => {
      const val = parseAnyNumber(m[2])
      if (val === null) return null
      return ok({ action: 'set_military_spending', percent: val })
    },
  },
  {
    pattern: /(?:increase|raise|hike)\s+military\s+spending\s*$/i,
    build: (_m, _idx, ctx) =>
      ok({
        action: 'set_military_spending',
        percent: Math.min(100, currentEntity(ctx).economy.militarySpendingPctOfGdp + 2),
      }),
  },
  {
    pattern: /(?:reduce|decrease|lower|cut)\s+military\s+spending\s*$/i,
    build: (_m, _idx, ctx) =>
      ok({
        action: 'set_military_spending',
        percent: Math.max(0, currentEntity(ctx).economy.militarySpendingPctOfGdp - 2),
      }),
  },
  {
    pattern:
      /spend\s+more\s+(?:money\s+)?on\s+(?:the\s+)?(?:armed forces|military|defense|defence)/i,
    build: (_m, _idx, ctx) =>
      ok({
        action: 'set_military_spending',
        percent: Math.min(100, currentEntity(ctx).economy.militarySpendingPctOfGdp + 2),
      }),
  },

  // --- Military: procurement ---
  {
    pattern:
      /build\s+(.+?)\s*(troops?|soldiers?|tanks?|ifvs?|apcs?|aircraft|planes?|jets?|fighters?|ships?|warships?|artillery|sams?|guns?)/i,
    build: (m) => {
      const qty = resolveNumberPhrase(m[1])
      if (qty === null) return null
      const unitWord = m[2].toLowerCase().replace(/s$/, '')
      return ok({
        action: 'build_units',
        quantity: qty,
        unit: UNIT_WORDS[unitWord] ?? UNIT_WORDS[m[2].toLowerCase()] ?? 'troops',
      })
    },
  },
  {
    pattern:
      /(?:we\s+need|need)\s+more\s+(tanks?|ifvs?|apcs?|aircraft|planes?|jets?|fighters?|ships?|warships?|artillery|sams?)/i,
    build: (m) => {
      const unitWord = m[1].toLowerCase().replace(/s$/, '')
      const unit = UNIT_WORDS[unitWord] ?? UNIT_WORDS[m[1].toLowerCase()] ?? 'tanks'
      return ok(
        {
          action: 'build_units',
          quantity: 20,
          unit,
          note: `Assumed procurement of 20 ${unit} -- specify a number for a different amount.`,
        },
        true,
      )
    },
  },

  // --- Territory ---
  {
    pattern:
      /(?:withdraw\s+(?:troops\s+)?from|return|give back|hand back|get\s+(?:our\s+)?(?:forces|troops)\s+out\s+of|pull\s+out\s+of)\s+(.+)/i,
    build: (m, idx, ctx) => {
      const r = targetOutcome(resolveRegionLike(m[1], ctx, idx))
      if (!r) return null
      if (isClarify(r)) return r
      const region = r.target ? ctx.worldState.regions[r.target] : null
      return ok(
        { action: 'cede_territory', target: r.target, organization: region?.countryId ?? null },
        r.fuzzy,
      )
    },
  },
  {
    pattern: /(?:annex|capture|seize)\s+(.+)/i,
    build: (m, idx, ctx) => {
      const r = targetOutcome(resolveRegionLike(m[1], ctx, idx))
      if (!r) return null
      if (isClarify(r)) return r
      return ok({ action: 'annex', target: r.target }, r.fuzzy)
    },
  },
  {
    pattern:
      /(?:want|take)\s+the\s+territory\s+(?:on|across|beyond)\s+the\s+(?:other\s+side\s+of\s+the\s+)?border/i,
    build: (_m, _idx, ctx) => {
      if (ctx.selectedRegionId) return ok({ action: 'annex', target: ctx.selectedRegionId })
      return clarify('Which region or territory do you mean? Click it on the map, or name it.')
    },
  },
  {
    pattern: /cede\s+(.+?)\s+to\s+(.+)/i,
    build: (m, idx, ctx) => {
      const region = targetOutcome(resolveRegionLike(m[1], ctx, idx))
      if (!region) return null
      if (isClarify(region)) return region
      const to = targetOutcome(resolveEntityLike(m[2], ctx, idx))
      if (!to) return null
      if (isClarify(to)) return to
      return ok(
        { action: 'cede_territory', target: region.target, organization: to.target },
        region.fuzzy || to.fuzzy,
      )
    },
  },
  {
    pattern: /(?:grant independence to|release|liberate)\s+(.+)/i,
    build: (m, idx, ctx) => {
      const r = targetOutcome(resolveRegionLike(m[1], ctx, idx))
      if (!r) return null
      if (isClarify(r)) return r
      return ok({ action: 'grant_independence', target: r.target }, r.fuzzy)
    },
  },

  // --- Diplomacy ---
  {
    pattern:
      /make\s+(.+?)\s+our\s+(?:closest\s+)?(?:military\s+)?(ally|allies|partner|buddy|friend)/i,
    build: (m, idx, ctx) => {
      const r = targetOutcome(resolveEntityLike(m[1], ctx, idx))
      if (!r) return null
      if (isClarify(r)) return r
      const strong = /ally|allies|partner/i.test(m[2])
      return ok(
        { action: strong ? 'form_alliance' : 'improve_relations', target: r.target },
        r.fuzzy,
      )
    },
  },
  {
    pattern: /(?:we need|i want|get)\s+(.+?)\s+on our side/i,
    build: (m, idx, ctx) => {
      const r = targetOutcome(resolveEntityLike(m[1], ctx, idx))
      if (!r) return null
      if (isClarify(r)) return r
      return ok({ action: 'improve_relations', target: r.target }, r.fuzzy)
    },
  },
  {
    pattern: /sign\s+(?:a\s+)?(.*?)\s*(?:treaty|pact|agreement)?\s*with\s+(.+)/i,
    build: (m, idx, ctx) => {
      let treatyType: TreatyKind = 'non_aggression'
      for (const [re, kind] of TREATY_WORDS) {
        if (re.test(m[0])) {
          treatyType = kind
          break
        }
      }
      const r = targetOutcome(resolveEntityLike(m[2], ctx, idx))
      if (!r) return null
      if (isClarify(r)) return r
      return ok({ action: 'sign_treaty', target: r.target, treatyType }, r.fuzzy)
    },
  },
  {
    pattern:
      /(?:form|propose|establish|create|forge|seek|offer|sign)\s+(?:an?\s+)?(?:military\s+|defen[cs]e\s+|formal\s+|mutual[- ]defen[cs]e\s+)?alliance\s+with\s+(.+)/i,
    build: (m, idx, ctx) => {
      const r = targetOutcome(resolveEntityLike(m[1], ctx, idx))
      if (!r) return null
      if (isClarify(r)) return r
      return ok({ action: 'form_alliance', target: r.target }, r.fuzzy)
    },
  },
  {
    pattern: /break\s+(?:the\s+)?alliance\s+with\s+(.+)/i,
    build: (m, idx, ctx) => {
      const r = targetOutcome(resolveEntityLike(m[1], ctx, idx))
      if (!r) return null
      if (isClarify(r)) return r
      return ok({ action: 'break_alliance', target: r.target }, r.fuzzy)
    },
  },
  {
    pattern: /recognize\s+(.+)/i,
    build: (m, idx, ctx) => {
      const r = targetOutcome(resolveEntityLike(m[1], ctx, idx))
      if (!r) return null
      if (isClarify(r)) return r
      return ok({ action: 'recognize', target: r.target }, r.fuzzy)
    },
  },
  {
    pattern: /withdraw\s+recognition\s+(?:of|from)\s+(.+)/i,
    build: (m, idx, ctx) => {
      const r = targetOutcome(resolveEntityLike(m[1], ctx, idx))
      if (!r) return null
      if (isClarify(r)) return r
      return ok({ action: 'withdraw_recognition', target: r.target }, r.fuzzy)
    },
  },
  {
    pattern: /improve\s+relations\s+with\s+(.+)/i,
    build: (m, idx, ctx) => {
      const r = targetOutcome(resolveEntityLike(m[1], ctx, idx))
      if (!r) return null
      if (isClarify(r)) return r
      return ok({ action: 'improve_relations', target: r.target }, r.fuzzy)
    },
  },
  // --- Trade: tariffs, embargoes, strategic reserves (sim/markets.ts) ---
  {
    pattern: /(?:remove|scrap|drop|lift|end|cancel|abolish)\s+(?:all\s+)?(?:the\s+)?tariffs?\s+(?:on|against)\s+(?:goods\s+from\s+|imports\s+from\s+)?(.+)/i,
    build: (m, idx, ctx) => {
      const r = targetOutcome(resolveEntityLike(m[1], ctx, idx))
      if (!r) return null
      if (isClarify(r)) return r
      return ok({ action: 'set_tariff', target: r.target, percent: 0 }, r.fuzzy)
    },
  },
  {
    pattern: /(?:impose|put|place|slap|set|levy|introduce|raise|apply)\s+(?:an?\s+)?(?:new\s+)?(?:([\d.]+)\s*percent\s+)?(?:import\s+)?(?:tariffs?|duties|duty|customs duties)\s+(?:of\s+([\d.]+)\s*percent\s+)?(?:on|against)\s+(?:all\s+)?(?:goods\s+from\s+|imports\s+from\s+|products\s+from\s+)?(.+?)(?:\s+(?:of|at)\s+([\d.]+)\s*percent)?$/i,
    build: (m, idx, ctx) => {
      const raw = m[3].trim()
      if (/^(all\s+)?imports$/i.test(raw)) {
        const p = Number(m[1] ?? m[2] ?? m[4] ?? NaN)
        return Number.isFinite(p) ? ok({ action: 'set_tariff', percent: p }) : null
      }
      const r = targetOutcome(resolveEntityLike(raw, ctx, idx))
      if (!r) return null
      if (isClarify(r)) return r
      const p = Number(m[1] ?? m[2] ?? m[4] ?? 25)
      return ok({ action: 'set_tariff', target: r.target, percent: p }, r.fuzzy || (m[1] ?? m[2] ?? m[4]) === undefined)
    },
  },
  {
    pattern: /(?:set|raise|increase|lower|reduce|cut)\s+(?:the\s+|our\s+)?(?:general\s+|national\s+)?(?:import\s+)?tariffs?(?:\s+rate)?\s+(?:to|at)\s+([\d.]+)\s*percent/i,
    build: (m) => ok({ action: 'set_tariff', percent: Number(m[1]) }),
  },
  {
    pattern: /(?:lift|end|remove|cancel)\s+(?:the\s+)?(?:trade\s+)?embargo\s+(?:on|against)\s+(.+)/i,
    build: (m, idx, ctx) => {
      const r = targetOutcome(resolveEntityLike(m[1], ctx, idx))
      if (!r) return null
      if (isClarify(r)) return r
      return ok({ action: 'lift_embargo', target: r.target }, r.fuzzy)
    },
  },
  {
    pattern: /(?:impose|declare|place|put|enforce)\s+(?:a\s+|an\s+)?(?:full\s+|total\s+|complete\s+)?(?:trade\s+)?embargo\s+(?:on|against)\s+(.+)|^embargo\s+(.+)|(?:ban|stop|halt|end)\s+all\s+trade\s+with\s+(.+)/i,
    build: (m, idx, ctx) => {
      const r = targetOutcome(resolveEntityLike(m[1] ?? m[2] ?? m[3], ctx, idx))
      if (!r) return null
      if (isClarify(r)) return r
      return ok({ action: 'impose_embargo', target: r.target }, r.fuzzy)
    },
  },
  {
    pattern: /(?:release|tap|open|draw\s+(?:down|on))\s+(?:our\s+|the\s+)?(?:strategic\s+)?(?:(\w+(?:\s+\w+)?)\s+)?(?:reserves?|stockpiles?)/i,
    build: (m) => ok({ action: 'release_reserves', note: m[1] && !/strategic|national|emergency/i.test(m[1]) ? m[1].toLowerCase() : 'oil' }),
  },
  {
    pattern: /(?:stockpile|stock\s+up\s+on|buy\s+up|hoard)\s+(?:(\$\s*[\d.,]+\s*\w*)\s+(?:of|in|worth\s+of)\s+)?(.+?)(?:\s+(?:for|in)\s+(?:the\s+|our\s+)?(?:strategic\s+)?reserves?)?$|(?:build|fill|expand|increase)\s+(?:up\s+)?(?:our\s+|the\s+)?(?:strategic\s+)?(\w+)\s+reserves?(?:\s+(?:with|by)\s+(\$\s*[\d.,]+\s*\w*))?/i,
    build: (m) => ok({ action: 'stockpile_reserves', note: (m[2] ?? m[3] ?? 'oil').toLowerCase(), quantity: parseMoney(m[1] ?? m[4]) }),
  },
  {
    pattern: /lift\s+sanctions?\s+(?:on\s+)?(.+)/i,
    build: (m, idx, ctx) => {
      const r = targetOutcome(resolveEntityLike(m[1], ctx, idx))
      if (!r) return null
      if (isClarify(r)) return r
      return ok({ action: 'lift_sanction', target: r.target }, r.fuzzy)
    },
  },
  {
    pattern:
      /(?:impose\s+)?sanctions?\s+(?:on\s+)?(.+)|shut\s+down\s+imports\s+from\s+(.+)|(?:ban|restrict|cut off)\s+(?:imports|trade)\s+(?:from|with)\s+(.+)/i,
    build: (m, idx, ctx) => {
      const raw = m[1] ?? m[2] ?? m[3]
      const r = targetOutcome(resolveEntityLike(raw, ctx, idx))
      if (!r) return null
      if (isClarify(r)) return r
      const isImportPhrase = m[2] !== undefined || m[3] !== undefined
      return ok(
        {
          action: 'sanction',
          target: r.target,
          note: isImportPhrase
            ? 'Interpreted as economic sanctions -- this simulation does not model individual trade flows separately.'
            : null,
        },
        r.fuzzy || isImportPhrase,
      )
    },
  },
  {
    pattern: /send\s+(?:military\s+)?aid\s+to\s+(.+)/i,
    build: (m, idx, ctx) => {
      const r = targetOutcome(resolveEntityLike(m[1], ctx, idx))
      if (!r) return null
      if (isClarify(r)) return r
      return ok({ action: 'send_aid', target: r.target }, r.fuzzy)
    },
  },

  // --- Economy ---
  {
    pattern: /(increase|raise|hike)\s+tax(?:es)?\s+by\s+(.+)/i,
    build: (m, _idx, ctx) => {
      const current = currentEntity(ctx).economy.taxRatePct
      const delta = parseAnyNumber(m[2])
      if (delta === null) return null
      return ok({ action: 'set_tax_rate', percent: current + delta })
    },
  },
  {
    pattern: /(reduce|decrease|lower|cut)\s+tax(?:es)?\s+by\s+(.+)/i,
    build: (m, _idx, ctx) => {
      const current = currentEntity(ctx).economy.taxRatePct
      const delta = parseAnyNumber(m[2])
      if (delta === null) return null
      return ok({ action: 'set_tax_rate', percent: current - delta })
    },
  },
  {
    pattern: /(?:cut|reduce|lower)\s+tax(?:es)?\s+(?:by\s+)?half/i,
    build: (_m, _idx, ctx) =>
      ok({ action: 'set_tax_rate', percent: currentEntity(ctx).economy.taxRatePct * 0.5 }),
  },
  {
    pattern: /(?:double|triple)\s+tax(?:es)?/i,
    build: (m, _idx, ctx) => {
      const mult = MULTIPLIER_WORDS[m[0].split(/\s+/)[0].toLowerCase()]
      return ok({
        action: 'set_tax_rate',
        percent: Math.min(80, currentEntity(ctx).economy.taxRatePct * mult),
      })
    },
  },
  {
    pattern:
      /(?:set|increase|raise|reduce|decrease|lower)\s+(?:the\s+|our\s+)?tax(?:es)?\s+(?:rate\s+)?(?:to\s+)?(.+)/i,
    build: (m) => {
      const val = parseAnyNumber(m[1])
      if (val === null) return null
      return ok({ action: 'set_tax_rate', percent: val })
    },
  },
  {
    pattern:
      /(?:fix|improve|strengthen|boost)\s+(?:the\s+|our\s+)?economy|make\s+(?:the\s+|our\s+)?economy\s+(?:stronger|better)/i,
    build: () =>
      ok({
        action: 'unsupported',
        note: 'The economy is not a single lever -- try a specific policy: adjust the tax rate, change military spending, or fund research (e.g. "set tax rate to 20 percent").',
      }),
  },
  {
    pattern:
      /(?:don'?t\s+want\s+to\s+)?depend(?:ent)?\s+on\s+foreign\s+(\w+)|reduce\s+(?:our\s+)?dependence\s+on\s+foreign\s+(\w+)/i,
    build: (m) =>
      ok({
        action: 'unsupported',
        note: `This simulation does not model a specific ${m[1] ?? m[2]} import/dependency system -- the closest available levers are research funding, tax rate, and sanctions/trade policy toward specific suppliers.`,
      }),
  },

  // --- Research ---
  {
    pattern: /(?:start\s+|begin\s+|focus\s+(?:on\s+)?|prioriti[sz]e\s+|invest\s+in\s+|develop\s+)?research(?:ing)?\s+(?:into\s+|on\s+)?(.+)/i,
    build: (m) => {
      const subject = m[1].replace(/\s+(?:with|for)\s+.*$/i, '').trim()
      const money = m[1].match(/\s+(?:with\s+(?:a\s+)?budget\s+of|with|for)\s+(\$\s*[\d.,]+\s*\w*)/i)
      const tech = findTech(subject)
      // A technology of the tree: research it (sim/research.ts).
      // Military research with a budget funds the armed forces' general research (research_tech).
      if (tech && !(money && tech.branch === 'military') && !/^(?:military|weapons?|defen[cs]e)\s*(?:tech\w*|research)?$/i.test(subject)) return ok({ action: 'start_research', note: tech.id, quantity: money ? parseMoney(money[1]) : null })
      const budget = m[1].match(
        /\s+(?:with\s+(?:a\s+)?budget\s+of|with|for)\s+(\$\s*[\d.,]+\s*\w*)/i,
      )
      return ok({
        action: 'research_tech',
        note: m[1].replace(/\s+(?:with|for)\s+.*$/i, '').trim(),
        quantity: budget ? parseMoney(budget[1]) : null,
      })
    },
  },

  // --- Politics / organizations ---
  {
    pattern: /^(?:dissolve|disband)\s+(.+)/i,
    build: (m, idx) => {
      const r = resolveOrganization(m[1], idx)
      if (r.ambiguous) return clarify(ambiguityQuestion(r))
      if (r.id === null) return null
      return ok({ action: 'dissolve_organization', organization: r.id }, r.confidence < 1)
    },
  },
  {
    pattern: /(?:call|hold)\s+(?:a\s+)?(?:snap\s+)?election/i,
    build: () => ok({ action: 'call_election' }),
  },
]

// ---------------------------------------------------------------------------
// Negation ("don't attack Iran") -- acknowledge without executing. Detected
// BEFORE the rules above run, on the clause with the negation marker
// stripped, so we can still describe (honestly, without doing it) what was
// being negated.
// ---------------------------------------------------------------------------
const SUBJECT_LEAD =
  /^\s*(?:the\s+)?([A-Za-z][\w .'-]{1,60}?)\s+(?:will|shall|is\s+going\s+to|plans\s+to|intends\s+to|must|is\s+to)\s+(.+)$/i
const NEGATION_LEAD = /^(?:don'?t|do\s+not|never|avoid|prevent(?:ing)?)\s+/i
const STOP_CANCEL_LEAD = /^(?:stop|cancel)\s+(.+)/i

function describeNegated(clause: string, index: ResolverIndex, ctx: ParseContext): string {
  const inner = parseClause(clause, index, ctx)
  if (inner && !('clarification' in inner)) {
    const a = inner.partial.action
    if (a && a !== 'unknown' && a !== 'unsupported') return `${a.replace(/_/g, ' ')}`
  }
  return clause.trim()
}

// ---------------------------------------------------------------------------
// Compound-command clause splitting.
// ---------------------------------------------------------------------------
const LEAD_VERBS =
  'advance|push|march|storm|commission|order|introduce|implement|enact|adopt|repeal|abolish|invest|recall|expel|invest|lend|loan|borrow|nationali[sz]e|privati[sz]e|impose|embargo|stockpile|tap|reshuffle|appoint|fire|dismiss|sack|abolish|conduct|request|introduce|declare|invade|attack|launch|begin|prepar\\w*|propose|make|seek|negotiate|start|stop|cease|end the war|mobilize|call up|recruit|demobilize|grow|expand|build|annex|capture|seize|withdraw|return|give back|hand back|get|pull|cede|grant|release|liberate|sign|form|break|recognize|improve relations|lift sanctions|sanction|impose sanctions|shut down|ban|restrict|cut off|send|want|need|set|increase|raise|hike|reduce|decrease|lower|cut|double|triple|spend|establish|move|reposition|redeploy|deploy|put|research|found|join|spy on|hack|sabotage|steal|mediate|de-?escalate|defuse|hunt|apply to join|leave|quit|host|convene|organi[sz]e|hold|invite|dissolve|disband|call an election|hold an election|call a snap election|fix|improve|strengthen|boost|gear up'
const CLAUSE_SPLIT = new RegExp(
  `\\s*(?:,\\s*)?(?:and then|and|then)\\s+(?=(?:${LEAD_VERBS})\\b)` +
    `|,\\s+(?=(?:${LEAD_VERBS})\\b)` +
    `|;\\s*(?=\\S)`,
  'gi',
)

/** Details in brackets are context for people ("(partial mobilization for
 *  30 days)"), not commands; "35%" means "35 percent"; "% of GDP" is implied
 *  for spending. */
function normalizeInput(text: string): string {
  return text
    .replace(/\s*\([^)]*\)/g, '')
    .replace(/(\d)\s*%/g, '$1 percent')
    .replace(/percent\s+of\s+(?:our\s+|the\s+)?gdp/gi, 'percent')
    .replace(
      /\b(?:defen[cs]e|military)\s+(?:spending|budget|expenditures?)\b/gi,
      'military spending',
    )
    .replace(
      /^\s*(?:we|i|our\s+(?:country|government|nation))\s+(?:will|shall|must|are\s+going\s+to|am\s+going\s+to|want\s+to|plan\s+to)\s+/i,
      '',
    )
}

/** "Form an alliance with Poland and Estonia" -> one clause per country, so
 *  every country gets its own step. Names that contain "and" (Bosnia and
 *  Herzegovina, Trinidad and Tobago...) still resolve as one country. */
const LIST_VERBS =
  /^((?:form|propose|establish|create|forge)\s+(?:an?\s+)?(?:military\s+|defen[cs]e\s+)?(?:alliance|coalition)\s+with|impose\s+(?:[\w-]+\s+){0,3}?sanctions?\s+on|sanction|lift\s+sanctions?\s+(?:on|against))\s+(.+)$/i
function expandCountryList(clause: string, index: ResolverIndex): string[] {
  const m = clause.match(LIST_VERBS)
  if (!m) return [clause]
  const whole = resolveEntity(m[2], index)
  const wholeName = whole.id ? (index.displayNames.get(whole.id) ?? '') : ''
  if (whole.id && whole.confidence >= 0.95 && /\band\b|&/i.test(wholeName)) return [clause]
  const parts = m[2]
    .split(/\s*,\s*(?:and\s+)?|\s+and\s+/)
    .map((p) => p.trim())
    .filter(Boolean)
  if (parts.length < 2 || !parts.every((p) => resolveEntity(p, index).id)) return [clause]
  const verb = /coalition/i.test(m[1])
    ? 'form an alliance with'
    : /^lift/i.test(m[1])
      ? 'lift sanctions on'
      : /alliance/i.test(m[1])
        ? 'form an alliance with'
        : 'impose sanctions on'
  return parts.map((p) => `${verb} ${p}`)
}

function splitClauses(text: string): string[] {
  return text
    .split(CLAUSE_SPLIT)
    .map((s) =>
      s
        .trim()
        .replace(/[.!?]+$/, '')
        .trim(),
    )
    .filter(Boolean)
}

/** "... with 70 percent of our troops": the share of the armed forces, wherever it is said. */
const FORCE_SHARE = /\s+(?:with|using)\s+([\d.]+)\s*percent\s+of\s+(?:our\s+|the\s+|my\s+)?(?:troops|forces|army|armed\s+forces|military|soldiers)\b/i
const WAR_ACTIONS = new Set(['declare_war', 'launch_offensive'])

function parseClause(text: string, index: ResolverIndex, ctx: ParseContext): BuildOutcome {
  const share = text.match(FORCE_SHARE)
  const core = share ? text.replace(FORCE_SHARE, '').trim() : text
  const outcome = parseRules(core, index, ctx)
  if (share && outcome && !isClarify(outcome) && WAR_ACTIONS.has(outcome.partial.action ?? '')) {
    outcome.partial = { ...outcome.partial, percent: Number(share[1]), note: outcome.partial.note === 'air' ? 'air' : 'invade' }
  }
  if (outcome || !share) return outcome
  return parseRules(text, index, ctx)
}

function parseRules(text: string, index: ResolverIndex, ctx: ParseContext): BuildOutcome {
  for (const rule of RULES) {
    const match = text.match(rule.pattern)
    if (!match) continue
    const outcome = rule.build(match, index, ctx)
    if (outcome) return outcome
  }
  return null
}

interface ParsedStep {
  action: StructuredAction
  fuzzy: boolean
}

/** Splits an "actually, I meant X" / "sorry I meant X" self-correction out
 *  of the input. If the trailing clause is a complete command on its own, it
 *  simply replaces everything before it. If it's just a bare name (the
 *  common case -- "attack Iran, actually I meant Iraq"), the name replaces
 *  the target of the last thing parsed before the correction marker. */
const CORRECTION_MARK = /\b(?:actually|i mean|i meant|sorry,?\s*i meant|no wait|scratch that)\b/i

function splitCorrection(input: string): { before: string; after: string } | null {
  const match = input.match(CORRECTION_MARK)
  if (!match || match.index === undefined) return null
  const before = input
    .slice(0, match.index)
    .trim()
    .replace(/[-,.\s]+$/, '')
  const after = input
    .slice(match.index + match[0].length)
    .trim()
    .replace(/^[-,.\s]+/, '')
  if (!before || !after) return null
  return { before, after }
}

/** Every step is a real action (or an honest refusal), nothing was skipped. */
const MISSED = /^Didn't recognize "|no action taken regarding|^The economy is not a single lever/
const understood = (r: ParseResult) => r.ok && !!r.plan?.steps.length && r.plan.steps.every((s) => s.action !== 'unknown' && !(s.action === 'unsupported' && MISSED.test(s.note ?? '')))
/** Not carried out, but the player gets a real answer. */
const isAnswer = (r: ParseResult) => !r.ok && !!r.error && !r.error.startsWith("Didn't recognize")
const PLAIN_SPLIT = new RegExp(`\\s*(?:;|\\.\\s|,?\\s*\\band then\\b|,?\\s*\\bthen\\b|,\\s*and\\b|\\band\\b|,)\\s*(?=(?:${LEAD_VERBS}|${SPLIT_VERBS})\\b)`, 'i')

export class FallbackParser implements CommandParser {
  readonly id = 'fallback' as const

  isAvailable(): boolean {
    return true
  }

  /** Reads an order in everyday words: exact rules first, plain wording
   *  (plainWords.ts) for what they miss or would misread. */
  async parse(input: string, ctx: ParseContext): Promise<ParseResult> {
    // The button of an event sends its id, which is not to be read as words
    // or money ("EV26bt" is not 26 billion tanks).
    if (/^\s*event response \S+ \w+\s*$/i.test(input)) {
      const me = ctx.worldState.entities[ctx.playerEntityId]
      const said = me ? parseCivic(input, { world: ctx.worldState, me, country: () => null }) : null
      if (said) return { ok: true, plan: { steps: [emptyAction({ actor: ctx.playerEntityId, ...said })] }, confidence: 1, raw: input, error: null, clarificationQuestion: null, interpretedSummary: null }
    }
    const text = tidy(input)
    const index = buildResolverIndex(ctx.worldState)
    const around: Around = { world: ctx.worldState, me: ctx.playerEntityId, country: (t) => {
      const group = groupTerritory(ctx.worldState, t) // "tell Hamas ...": the territory it governs
      if (group) return group
      const named = countriesIn(ctx.worldState, t)[0]
      if (named || t.split(/\s+/).length > 6) return named ?? null
      const r = resolveEntity(t, index)
      // "and" is not Andorra: a code only counts in capitals.
      return r.id && ctx.worldState.entities[r.id] && r.confidence >= 0.85 && !new RegExp(`\\b${r.id.toLowerCase()}\\b`).test(t) ? r.id : null
    } }
    // Messages, questions, refusals ("don't ...") and corrections have their own rules.
    if (/^[^:]{4,60}:/.test(text) || isQuestion(text) || NEGATION_LEAD.test(text) || CORRECTION_MARK.test(text)) return this.parseExact(text, ctx)
    const clauses = text.split(PLAIN_SPLIT).map((c) => c.trim()).filter(Boolean)
    const first = clauses.map((c) => plainOrder(c, around))
    let exact: ParseResult | null = null
    if (first.every((r) => !r)) {
      exact = await this.parseExact(text, ctx)
      if (understood(exact) || isAnswer(exact)) return exact
    }
    const place = new Set([...index.entities.keys(), ...index.regions.keys(), ...index.organizations.keys()].flatMap((n) => n.split(' ')))
    const steps: StructuredAction[] = []
    let confidence = 0.92
    for (const [i, clause] of clauses.entries()) {
      let got = first[i]
      let spelled = false
      if (!got) {
        const r = clauses.length > 1 ? await this.parseExact(clause, ctx) : exact
        if (r && understood(r)) { steps.push(...r.plan!.steps); confidence = Math.min(confidence, r.confidence); continue }
        // Peoples and capitals as country names, then the spelling.
        const named = nameCountries(ctx.worldState, clause, ctx.playerEntityId)
        const fixed = respell(named, (w) => place.has(w))
        for (const t of new Set([named, fixed])) {
          if (t === clause) continue
          spelled = t !== named
          got = plainOrder(t, around)
          if (got) break
          const again = await this.parseExact(t, ctx)
          if (understood(again)) { got = { actions: again.plan!.steps, sure: again.confidence >= 0.8 }; break }
        }
        if (!got) {
          got = lastResort(named, around)
          if (!got || isVague(got) || got.actions?.some((x) => x.note?.startsWith('say_to|'))) got = lastResort(fixed, around) ?? got
        }
      }
      if (got?.answer) return { ok: false, plan: null, confidence: 0.9, raw: input, error: got.answer, clarificationQuestion: got.answer, interpretedSummary: null }
      if (got?.text) {
        const r = await this.parseExact(got.text, ctx)
        if (!understood(r) && got.or) return { ok: false, plan: null, confidence: 0.9, raw: input, error: got.or, clarificationQuestion: got.or, interpretedSummary: null }
        if (!understood(r)) got = lastResort(clause, around)
        else got = { actions: r.plan!.steps, sure: got.sure !== false }
      }
      if (!got?.actions) {
        if (clauses.length === 1) break
        steps.push(emptyAction({ actor: ctx.playerEntityId, action: 'unsupported', note: `Didn't recognize "${clause}" as a command I know how to execute.` }))
        continue
      }
      steps.push(...got.actions.map((x) => emptyAction({ actor: ctx.playerEntityId, ...x })))
      // A programme standing in for the order lets the AI, if loaded, try first.
      if (got.sure === false || spelled) confidence = Math.min(confidence, got.actions.some((x) => x.note?.startsWith('initiative|')) ? 0.55 : 0.65)
    }
    if (!steps.some((s) => s.action !== 'unsupported')) return exact ?? this.parseExact(text, ctx)
    return { ok: true, plan: { steps: steps.slice(0, 8) }, confidence, raw: input, error: null, clarificationQuestion: null, interpretedSummary: null }
  }

  private async parseExact(input: string, ctx: ParseContext): Promise<ParseResult> {
    // A message to another government is one order, whatever it says.
    if (/^(?:please\s+)?(?:(?:tell|message|write\s+to|say\s+to|inform)|(?:offer|propose|demand)\s+(?:a\s+)?peace\s+(?:to|with|from))\s+[^:]{3,40}:/i.test(input.trim())) {
      const me = ctx.worldState.entities[ctx.playerEntityId]
      const idx = buildResolverIndex(ctx.worldState)
      const said = me ? parseCivic(input.trim().replace(/^please\s+/i, ''), { world: ctx.worldState, me, country: (t) => { const g = groupTerritory(ctx.worldState, t); if (g) return g; const r = resolveEntity(t, idx); return r.confidence >= 0.85 ? r.id : null } }) : null
      if (said) {
        const step = emptyAction({ actor: ctx.playerEntityId, ...said })
        return { ok: true, plan: { steps: [step] }, confidence: 1, raw: input, error: null, clarificationQuestion: null, interpretedSummary: null }
      }
    }

    if (isQuestion(input)) {
      return {
        ok: false,
        plan: null,
        confidence: 0.9,
        raw: input,
        error:
          'That reads as a question, not an instruction -- ask the AI Advisor (top bar) for analysis, or phrase it as a command (e.g. "attack Iran") to execute it.',
        clarificationQuestion: null,
        interpretedSummary: null,
      }
    }

    const index = buildResolverIndex(ctx.worldState)
    const correction = splitCorrection(input)

    let workingInput = input
    let correctionOverride: { entityText: string } | null = null
    if (correction) {
      const afterOutcome = parseClause(correctText(correction.after), index, ctx)
      if (
        afterOutcome &&
        !('clarification' in afterOutcome) &&
        afterOutcome.partial.action &&
        afterOutcome.partial.action !== 'unknown'
      ) {
        // The correction is itself a full command -- it replaces everything before it.
        workingInput = correction.after
      } else {
        // Bare replacement name -- keep the earlier clause(s) but swap in the new target later.
        workingInput = correction.before
        correctionOverride = { entityText: correction.after }
      }
    }

    // "<Country> will <do something>": fine when it's the player's country
    // (the subject is dropped); otherwise the player cannot order another
    // government around, and must be told so rather than have the order
    // silently re-attributed.
    const subject = workingInput.match(SUBJECT_LEAD)
    if (subject && new RegExp(`^(?:${LEAD_VERBS})\\b`, 'i').test(subject[2].trim())) {
      const who = resolveEntity(subject[1], index)
      if (who.id && who.confidence >= 1) {
        if (who.id === ctx.playerEntityId) workingInput = subject[2]
        else {
          const player = ctx.worldState.entities[ctx.playerEntityId]?.name ?? 'your country'
          const other = ctx.worldState.entities[who.id]?.name ?? who.id
          const msg = `You lead ${player}, so you can only give orders to your own government -- ${other} makes its own decisions. To influence ${other}, use diplomacy (e.g. "propose a trade agreement with ${other}") or rephrase the order for ${player}.`
          return {
            ok: false,
            plan: null,
            confidence: 0.9,
            raw: input,
            error: msg,
            clarificationQuestion: msg,
            interpretedSummary: null,
          }
        }
      }
    }

    const corrected = correctText(normalizeInput(workingInput))
    const anySpellingFixed = corrected.toLowerCase() !== workingInput.toLowerCase()
    const clauses = splitClauses(corrected).flatMap((c) => expandCountryList(c, index))
    const steps: ParsedStep[] = []
    let clarificationQuestion: string | null = null
    // Orders of the newer systems are read as typed: spelling correction only
    // knows the older vocabulary and would turn their words into others.
    const asTyped = splitClauses(normalizeInput(workingInput))
    const countryIn = (t: string) => { const r = resolveEntity(t, index); return r.confidence >= 0.85 ? r.id : null }

    for (const [i, clause] of clauses.entries()) {
      const me = ctx.worldState.entities[ctx.playerEntityId]
      const civic = asTyped.length === clauses.length && me && !NEGATION_LEAD.test(asTyped[i]) ? parseCivic(asTyped[i].replace(/[.!]+$/, ''), { world: ctx.worldState, me, country: countryIn }) : null
      if (civic) {
        steps.push({ action: emptyAction({ actor: ctx.playerEntityId, ...civic }), fuzzy: false })
        continue
      }
      const negated = clause.match(NEGATION_LEAD)
      if (negated) {
        const rest = clause.slice(negated[0].length)
        const description = describeNegated(rest, index, ctx)
        steps.push({
          action: emptyAction({
            actor: ctx.playerEntityId,
            action: 'unsupported',
            note: `Understood -- not going to ${description}.`,
          }),
          fuzzy: false,
        })
        continue
      }
      const stopMatch = clause.match(STOP_CANCEL_LEAD)
      // "cancel the aircraft carrier" / "cancel universal healthcare" are real orders.
      if (stopMatch && !/^fighting\b/i.test(stopMatch[1]) && !/^peace/i.test(stopMatch[1]) && !projectTypeIn(stopMatch[1]) && !policyIn(stopMatch[1])) {
        steps.push({
          action: emptyAction({
            actor: ctx.playerEntityId,
            action: 'unsupported',
            note: `Understood -- no action taken regarding "${stopMatch[1].trim()}".`,
          }),
          fuzzy: false,
        })
        continue
      }

      const outcome = parseClause(clause, index, ctx)
      if (!outcome) {
        steps.push({
          action: emptyAction({
            actor: ctx.playerEntityId,
            action: 'unsupported',
            note: `Didn't recognize "${clause}" as a command I know how to execute.`,
          }),
          fuzzy: false,
        })
        continue
      }
      if ('clarification' in outcome) {
        clarificationQuestion = outcome.clarification
        continue
      }
      steps.push({
        action: emptyAction({ actor: ctx.playerEntityId, ...outcome.partial }),
        fuzzy: !!outcome.fuzzy,
      })
      for (const extra of outcome.more ?? [])
        steps.push({
          action: emptyAction({ actor: ctx.playerEntityId, ...extra }),
          fuzzy: !!outcome.fuzzy,
        })
    }

    // Apply a trailing self-correction's replacement name to the last
    // resolved step's target, if one is pending.
    if (correctionOverride && steps.length > 0) {
      const last = steps[steps.length - 1]
      const replacement = resolveRegionOrOrganizationOrEntity(correctionOverride.entityText, index)
      if (replacement.ambiguous) {
        clarificationQuestion = ambiguityQuestion(replacement)
      } else if (replacement.id) {
        last.action = { ...last.action, target: replacement.id }
        last.fuzzy = last.fuzzy || replacement.confidence < 1
      }
    }

    if (clarificationQuestion) {
      return {
        ok: false,
        plan: null,
        confidence: 0.3,
        raw: input,
        error: clarificationQuestion,
        clarificationQuestion,
        interpretedSummary: null,
      }
    }

    const whollyUnrecognized = (s: StructuredAction) =>
      s.action === 'unsupported' && s.note?.startsWith('Didn\'t recognize "')
    const meaningfulSteps = steps.filter((s) => !whollyUnrecognized(s.action))

    if (meaningfulSteps.length === 0) {
      return {
        ok: false,
        plan: null,
        confidence: 0,
        raw: input,
        error:
          'Didn\'t recognize that command. Try things like: "declare war on Iran", "mobilize 100000 troops", "increase military spending to 5 percent", "sign a treaty with France", "build 100 tanks", "annex Gaza".',
        clarificationQuestion: null,
        interpretedSummary: null,
      }
    }

    const plan: StructuredPlan = { steps: steps.map((s) => s.action).slice(0, 8) }
    const anyRecognized = steps.some(
      (s) => s.action.action !== 'unsupported' && s.action.action !== 'unknown',
    )
    const anyFuzzy = steps.some((s) => s.fuzzy)

    let confidence: number
    if (!anyRecognized) confidence = 0.6
    // Civic orders are read as typed, so spelling fixes don't touch them.
    else if (anyFuzzy || (anySpellingFixed && steps.some((s) => s.action.action !== 'civic_order'))) confidence = 0.65
    else confidence = 0.92

    return {
      ok: true,
      plan,
      confidence,
      raw: input,
      error: null,
      clarificationQuestion: null,
      interpretedSummary: null,
    }
  }
}

export const fallbackParser = new FallbackParser()
