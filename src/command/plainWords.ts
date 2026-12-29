import type { StructuredAction, WorldState } from '@/domain/schemas'
import { budgetLinePct } from '@/simulation/sim/finance'
import { moneyIn, percentIn } from '@/simulation/sim/civicOrders'
import { nameCountries } from '@/simulation/sim/mentions'
import { countriesIn } from '@/simulation/validators/diplomacyActions'
import { findOrg } from '@/simulation/sim/organizations'
import { gestureIn, lawIn, themeOf } from '@/simulation/sim/publicOrders'
import { diaryOrder } from '@/simulation/sim/diary/orders'
import { affairsOrder } from '@/simulation/sim/affairs/orders'
import { opsOrder } from '@/simulation/sim/ops/orders'
import { levenshtein } from './fuzzyMatch'

/**
 * Orders the way people type them. The exact rules in fallbackParser.ts know
 * fixed sentences; this file stands around them: tidy() removes politeness
 * and settles money and spelling, plainOrder() reads everyday wording that
 * the rules miss or would misread, and lastResort() turns any remaining
 * domestic order into a government programme (always shown for confirmation).
 */
export interface Reading {
  /** The same order in words the exact rules know... */
  text?: string
  /** ...or the finished actions... */
  actions?: Partial<StructuredAction>[]
  /** ...or what to tell the player: understood, but it needs something. */
  answer?: string
  /** False: show what was understood and ask first. */
  sure?: boolean
  /** What to say when `text` turns out not to be possible. */
  or?: string
}

// ------------------------------------------------------------------ tidying
/** US dollars for one unit; rounded long-run rates, only for reading orders. */
const CURRENCY: [RegExp, number][] = [[/^(?:€|euros?|eur)$/i, 1.1], [/^(?:£|pounds?|gbp|sterling|quid)$/i, 1.3], [/^(?:¥|yen|jpy)$/i, 0.0068], [/^(?:yuan|rmb|cny)$/i, 0.14], [/^(?:rubles?|roubles?|rub)$/i, 0.011], [/^(?:rupees?|inr)$/i, 0.0118], [/^(?:shekels?|₪|nis|ils)$/i, 0.28], [/^(?:francs?|chf)$/i, 1.15], [/^(?:\$|dollars?|usd|bucks)$/i, 1]]
const SIZE: Record<string, number> = { t: 1e12, tn: 1e12, trn: 1e12, trillion: 1e12, trillions: 1e12, b: 1e9, bn: 1e9, bln: 1e9, bil: 1e9, billion: 1e9, billions: 1e9, m: 1e6, mn: 1e6, mln: 1e6, mil: 1e6, million: 1e6, millions: 1e6, k: 1e3, thousand: 1e3 }
const SYM = '€|£|¥|₪|\\$'
const NAMES = 'euros?|eur|pounds?|gbp|sterling|quid|yen|jpy|yuan|rmb|cny|rubles?|roubles?|rub|rupees?|inr|shekels?|nis|ils|francs?|chf|dollars?|usd|bucks'
const MONEY = new RegExp(`(${SYM})?\\s*(\\d[\\d,]*(?:\\.\\d+)?)\\s*(${Object.keys(SIZE).sort((a, b) => b.length - a.length).join('|')})?(?:\\s*(?:of\\s+)?(${NAMES}))?(?![\\w%])`, 'gi')
const dollars = (v: number) => (v >= 1e12 ? `$${+(v / 1e12).toFixed(3)} trillion` : v >= 1e9 ? `$${+(v / 1e9).toFixed(2)} billion` : v >= 1e6 ? `$${+(v / 1e6).toFixed(2)} million` : `$${Math.round(v)}`)

/** "500b euros", "€20bn", "500 billion" -> "$550 billion", "$22 billion"... */
export function settleMoney(text: string): string {
  return text
    .replace(/\bhalf a (trillion|billion|million)\b/gi, '0.5 $1').replace(/\b(?:a|one) (trillion|billion|million)\b/gi, '1 $1')
    .replace(/\b(two|three|four|five|ten|twenty|fifty|hundred) (trillion|billion|million)\b/gi, (_m, n: string, u: string) => `${{ two: 2, three: 3, four: 4, five: 5, ten: 10, twenty: 20, fifty: 50, hundred: 100 }[n.toLowerCase()]} ${u}`)
    .replace(MONEY, (whole, sym: string | undefined, num: string, size: string | undefined, name: string | undefined, at: number, all: string) => {
      const unit = sym ?? name
      const big = size && !/^(?:k|thousand)$/i.test(size)
      if (!unit && !(big && /^(?:t|b)/i.test(size))) return whole // 100k troops, 5 million people
      if (!unit && /^\s*(?:troops|soldiers|people|men|trees|barrels|tons?|tonnes|homes|houses|citizens|refugees|immigrants)/i.test(all.slice(at + whole.length))) return whole
      const rate = unit ? (CURRENCY.find(([re]) => re.test(unit))?.[1] ?? 1) : 1
      return `${/^\s/.test(whole) ? ' ' : ''}${dollars(Number(num.replace(/,/g, '')) * (size ? SIZE[size.toLowerCase()] : 1) * rate)}`
    })
}

const LEADS = [
  /^(?:hey|hi|hello|ok|okay|so|now|well|alright|right|and|also|please|pls|plz|kindly|sir|quickly|immediately|finally|just|maybe|actually)\b[,!]?\s+/i,
  /^(?:can|could|would|will)\s+you\s+(?:please\s+|just\s+|also\s+)?/i,
  /^(?:i|we)(?:'d| would)\s+(?:like|love|prefer)\s+(?:you\s+|us\s+|the\s+government\s+)?to\s+/i,
  /^(?:i|we)\s+(?:want|need|wish|order|command|demand|decided|have|ought|intend|plan|am\s+going|are\s+going|'?re\s+going)\s+(?:you\s+|us\s+|(?:the|our|my)\s+(?:government|country|army|military|ministers?|nation)\s+)?to\s+/i,
  /^(?:i|we)\s+(?:should|must|will|shall|gotta|wanna)\s+/i, /^i'?m\s+going\s+to\s+/i, /^(?:i|we)'(?:ll|re going to)\s+/i,
  /^(?:let'?s|let\s+us)\s+/i, /^(?:go\s+ahead\s+and|try\s+to|make\s+sure\s+(?:to|we)|it(?:'s|\s+is)\s+time\s+to|time\s+to|proceed\s+to|start\s+to|begin\s+to|do\s+it\s+and)\s+/i,
  /^(?:the|our|my)\s+(?:government|country|nation)\s+(?:should|must|will|shall|needs?\s+to|has\s+to)\s+/i,
]
export function tidy(input: string): string {
  let t = input.trim().replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/\s+/g, ' ')
  const asked = /^(?:please\s+)?(?:can|could|would|will)\s+you\b/i.test(t)
  if (asked) t = t.replace(/\?+$/, '')
  for (let i = 0; i < 5; i++) {
    const before = t
    for (const re of LEADS) { const next = t.replace(re, ''); if (next.length >= 3) t = next }
    if (t === before) break
  }
  t = t.replace(/[\s,]+(?:please|pls|plz|now|right now|immediately|asap|at once|today|for me|thanks|thank you)[.!]*$/i, '')
  return settleMoney(t).replace(/[.!]+$/, '').trim()
}

// ------------------------------------------------------------------- orders
export interface Around {
  world: WorldState
  me: string
  /** The country named in a piece of text. */
  country: (t: string) => string | null
}
/** English names of regions the map names in their own language. */
const GERMAN: Record<string, string> = { bavaria: 'bayern', saxony: 'sachsen', thuringia: 'thüringen', hesse: 'hessen', 'lower saxony': 'niedersachsen', catalonia: 'cataluña', sicily: 'sicilia', lombardy: 'lombardia', tuscany: 'toscana', brittany: 'bretagne', normandy: 'normandie', corsica: 'corse' }
const LINES: [RegExp, 'education' | 'healthcare' | 'pensions' | 'infrastructure'][] = [[/educ|school/i, 'education'], [/health|hospital/i, 'healthcare'], [/pension/i, 'pensions'], [/infra/i, 'infrastructure']]
type Rule = [RegExp, (m: RegExpMatchArray, a: Around, t: string) => Reading | null]
const say = (target: string, detail: string): Reading => ({ actions: [{ action: 'civic_order', note: `say_to|${detail}`, target }] })
const civic = (note: string, extra: Partial<StructuredAction> = {}): Reading => ({ actions: [{ action: 'civic_order', note, ...extra }] })
const name = (a: Around, id: string) => a.world.entities[id]?.name ?? id
/** A rule about another country: `$` in the text is its name. */
const to = (text: string, sure = true) => (m: RegExpMatchArray, a: Around): Reading | null => { const id = a.country(m[m.length - 1]); return id && id !== a.me ? { text: text.replace(/\$/g, name(a, id)), sure } : null }
const tell = (text: string) => (m: RegExpMatchArray, a: Around): Reading | null => { const id = a.country(m[m.length - 1]); return id && id !== a.me ? say(id, text) : null }
/** The countries of a list: "Iran, Cuba and Venezuela". */
const all = (t: string, a: Around): string[] => { const l = countriesIn(a.world, t).filter((x) => x !== a.me); const one = l.length ? null : a.country(t); return l.length ? l.slice(0, 8) : one && one !== a.me ? [one] : [] }
const act = (action: StructuredAction['action'], extra: Partial<StructuredAction> = {}, sure = true) => (m: RegExpMatchArray, a: Around): Reading | null => { const l = all(m[m.length - 1], a); return l.length ? { actions: l.map((target) => ({ action, target, ...extra })), sure } : null }
const mine = (a: Around) => a.world.entities[a.me]
const pctOfGdp = (usd: number, a: Around) => Math.round((usd / Math.max(1, mine(a).economy.gdpUsd)) * 1e4) / 100
const enemies = (a: Around) => [...new Set(Object.values(a.world.wars).filter((w) => w.active && [...w.attackerIds, ...w.defenderIds].includes(a.me)).map((w) => (w.attackerIds.includes(a.me) ? w.defenderIds[0] : w.attackerIds[0])))]
const UNIT: [RegExp, string][] = [[/tank/i, 'tanks'], [/jet|plane|aircraft|fighter|bomber/i, 'aircraft'], [/ship|frigate|destroyer|navy|boat/i, 'ships'], [/artiller|gun|howitzer/i, 'artillery']]
const unitOf = (t: string) => UNIT.find(([re]) => re.test(t))?.[1] ?? null
const count = (t: string) => { const m = t.match(/(?<![$\d.,])(\d[\d,]*)\s*(k|thousand|million)?\b(?!\s*(?:percent|%|billion|trillion))/i); return m ? Number(m[1].replace(/,/g, '')) * (m[2] ? (/^m/i.test(m[2]) ? 1e6 : 1e3) : 1) : null }
const ARMED = '(?:defen[cs]e|military|armed forces|army|armaments|arms|navy|air force)'

const RULES: Rule[] = [
  [/^(?:conduct|launch|start|begin|carry out|order)\s+(?:an?\s+)?air\s+(?:operations?|campaigns?|offensive)\s+(?:against|on|over)\s+(.+)$/i, (m) => ({ text: `launch airstrikes on ${m[1]}` })],
  // --- what the exact rules would misread
  [/^(?:bring back|introduce|start|restore|impose|declare)\s+(?:the\s+)?prohibition$/i, () => civic('social_law|ban alcohol')],
  [/^(?:create|make|sign|start|get|do|want|propose|seek|negotiate)\s+(?:a\s+|an\s+)?(?:new\s+|free\s+|better\s+)*trade\s+(?:deal|agreement|pact|treaty)\s+(?:with|for)\s+(.+)$/i, to('sign a trade agreement with $')],
  [/^(?:remove|abolish|scrap|end|drop|lift|cancel|get rid of|eliminate)\s+(?:all\s+)?(?:the\s+|our\s+)?tariffs?$/i, () => ({ actions: [{ action: 'set_tariff', percent: 0 }] })],
  [/^(?:(?:put|place|impose|set|raise)\s+)?(?:a\s+)?(?:([\d.]+)\s*(?:percent|%)\s+)?tariffs?\s+(?:on\s+)?(?:everyone|everybody|everything|all(?: \w+)?|the (?:whole )?world|every country)(?:\s+(?:of|at|to)\s+([\d.]+)\s*(?:percent|%))?$/i, (m) => ({ actions: [{ action: 'set_tariff', percent: Number(m[1] ?? m[2] ?? 25) }], sure: !!(m[1] ?? m[2]) })],
  [/^tariff\s+(.+)$/i, (m, a) => { const l = /europe|\beu\b/i.test(m[1]) ? (a.world.sim?.orgs.EU?.memberIds ?? []).filter((x) => x !== a.me).sort((x, y) => a.world.entities[y].economy.gdpUsd - a.world.entities[x].economy.gdpUsd).slice(0, 8) : all(m[1], a); return l.length ? { actions: l.map((target) => ({ action: 'set_tariff' as const, target, percent: 25 })), sure: false } : null }],
  [/^(?:raise|set|increase|lower|make)\s+(?:the\s+)?minimum\s+wage\s+(?:to|at)?\s*(\$[\d.]+)(?:\s*(?:an|per|\/)\s*hour)?$/i, (m, a) => ({ text: `set the minimum wage to ${Math.round(Math.min(100, (Number(m[1].slice(1)) / ((mine(a).economy.gdpPerCapitaUsd * 0.5) / 1800)) * 100))}% of the median wage` })],
  [/^(?:run for|serve|seek|give me|allow)\s+(?:a\s+)?(?:third|another|unlimited|new)\s+terms?$|^(?:abolish|end|remove|scrap)\s+term\s+limits$/i, () => ({ actions: [{ action: 'constitutional_reform', note: 'abolish_term_limits' }], sure: false })],
  [/^(?:appoint|hire|get|name|pick|choose|find|replace|change)\s+(?:a\s+|the\s+|my\s+|our\s+)?(?:new\s+)?(secretary of state|foreign secretary|secretary of defen[cs]e|treasury secretary|secretary of the treasury|(?:foreign|finance|defen[cs]e|interior|economy|health|education|energy|justice)\s+(?:minister|secretary))$/i, (m) => ({ actions: [{ action: 'dismiss_minister', note: /state|foreign/i.test(m[1]) ? 'foreign' : /treasury|financ/i.test(m[1]) ? 'finance' : /defen/i.test(m[1]) ? 'defense' : m[1].split(' ')[0].toLowerCase() }], sure: false })],
  [/^(?:move|get|take|bring|pull)\s+(?:all\s+)?(?:our\s+|the\s+)?(?:troops|soldiers|forces|army|men)\s+(?:home\s+|back\s+)?(?:out of|from|out from)\s+(.+)$|^close\s+(?:all\s+)?(?:our\s+|the\s+)?(?:foreign\s+|military\s+|overseas\s+)*bases?(?:\s+(?:in|abroad)\s*(.*))?$/i, (m, a) => {
    const id = a.country(m[1] ?? m[2] ?? '')
    if (id && Object.values(a.world.regions).some((r) => r.controllerId === a.me && r.countryId === id)) return { actions: [{ action: 'civic_order', note: 'return_land', target: id }] }
    const bases = Object.values(a.world.treaties).filter((t) => t.active && t.type === 'military_base' && t.memberIds.includes(a.me) && (!id || t.memberIds.includes(id)))
    return bases.length ? { actions: bases.slice(0, 8).map((t) => ({ action: 'civic_order' as const, note: 'end_treaty|military_base', target: t.memberIds.find((x) => x !== a.me)! })) } : { answer: `We have no base agreement and no occupied land ${id ? `in ${name(a, id)}` : 'abroad'} on record, so there are no troops to bring home.` }
  }],
  [/^(?:blow up|destroy|hit|take out|attack)\s+(.+?)\s+(?:nuclear|military|oil|air|naval|missile|power)\s*(?:sites?|facilit\w+|bases?|plants?|targets?|program\w*|installations?|refiner\w+)$|^attack\s+(.+?)\s+with\s+(?:missiles|bombs|drones|planes|jets|air ?strikes|rockets)$/i, (m, a) => { const l = all(m[1] ?? m[2], a); return l.length ? { text: `launch airstrikes on ${name(a, l[0])}` } : null }],
  [/^make\s+(.+?)\s+(?:(?:the|a|an|our)\s+)?(?:\w+\s+)?(?:state|province|part of .+|ours|colony|territory)$/i, tell('We propose that your country becomes part of ours.')],
  [/^(?:send|give|ship|deliver|supply)\s+(?:some\s+|more\s+)?(?:weapons|arms|guns|military equipment)\s+to\s+(.+)$/i, act('transfer_equipment', { unit: 'artillery', quantity: 20 }, false)],
  [/^(?:build|construct|put up|finish)\s+(?:a\s+|the\s+)?(?:border\s+)?(?:wall|fence)\b.*$/i, (_m, _a, t) => civic(`initiative|border|${t}`)],
  [/^(?:deport|expel|kick out|remove|arrest)\s+(?:all\s+)?(?:the\s+)?(?:illegals?|foreigners|undocumented\w*)(?:\s+\w+)?$/i, () => ({ actions: [{ action: 'set_immigration_policy', percent: 5 }] })],
  [/^(?:make|arrange|negotiate|broker|bring|create)\s+(?:a\s+)?(?:peace|cease ?fire)(?:\s+(?:deal|agreement|treaty))?\s+between\s+(.+)$/i, (m) => ({ text: `mediate between ${m[1]}` })],
  [/^(?:negotiate|(?:hold|open|start|have)\s+(?:wage\s+|pay\s+)?(?:talks|negotiations)|talk)\s+(?:with|to)\s+(?:the\s+|our\s+)?(?:trade\s+|labou?r\s+)?unions?$/i, () => civic('strike_settle')],
  [/^(?:negotiate|hold talks|open talks|start talks|have talks)\s+with\s+(.+)$/i, act('civic_order', { note: 'gesture|call' })],
  [/^free\s+palestine$/i, (_m, a) => (a.world.entities.PSE ? { actions: [{ action: 'recognize', target: 'PSE' }], sure: false } : null)],
  [/^sell\s+(.+?)\s+to\s+(.+)$/i, (m, a) => { const id = a.country(m[2]); const r = Object.values(a.world.regions).find((x) => x.countryId === a.me && x.name.toLowerCase() === m[1].toLowerCase()); return id && id !== a.me && r ? { answer: `Understood, but land of our own cannot be sold here. You can hand it over ("cede ${r.name} to ${name(a, id)}") or let it go ("grant independence to ${r.name}").` } : null }],
  [/^(?:leave|quit|exit|join)\s+(?:the\s+)?(who|world health organi[sz]ation|paris (?:agreement|climate \w+)|unesco|icc|international criminal court|schengen|imf|world bank)$/i, (m, a) => (findOrg(a.world, m[1]) ? null : { answer: `Understood, but ${m[1].toUpperCase()} is not part of this world. The organizations here are: ${Object.values(a.world.sim?.orgs ?? {}).filter((o) => o.active).map((o) => o.abbrev).join(', ')}.` })],
  [/^(?:get rid of|remove|lift|drop|end|cancel|stop|ease|undo|take off|scrap)\s+(?:all\s+)?(?:the\s+|our\s+)?(?:economic\s+)?sanctions?(?:\s+(?:on|against|from|for|towards?)\s+(.+))?$/i, (m, a) => { const id = m[1] ? a.country(m[1]) : null; if (id) return { actions: [{ action: 'lift_sanction', target: id }] }; const l = Object.values(a.world.sanctions).filter((s) => s.actorId === a.me).slice(0, 8); return !m[1] ? (l.length ? { actions: l.map((s) => ({ action: 'lift_sanction' as const, target: s.targetId })) } : { answer: 'We have no sanctions in force against anyone.' }) : null }],
  [/^(?:put|place|raise|increase|impose|set|add|slap|hike|lower|cut|reduce)\s+(?:a\s+|the\s+|our\s+|new\s+|higher\s+|import\s+)*(?:([\d.]+)\s*(?:percent|%)\s+)?(?:tariffs?|duties|import tax(?:es)?|customs)\b.*?\b(?:on|for|against|from)\s+(.+?)(?:\s+(?:to|at|by|of)\s+([\d.]+)\s*(?:percent|%))?$/i, (m, a) => { const id = a.country(m[2]); if (!id || id === a.me) return null; const p = m[1] ?? m[3]; const cur = a.world.sim?.nations[a.me]?.trade.tariffsOn[id] ?? 0; const down = /^(?:lower|cut|reduce)/i.test(m[0]); return { actions: [{ action: 'set_tariff', target: id, percent: p ? Number(p) : down ? Math.max(0, cur - 10) : cur + 25 }] } }],
  [/^(?:make|sign|negotiate|seek|offer|propose|ask for|sue for|beg for)\s+(?:for\s+)?(?:a\s+)?(?:peace|cease ?fire|truce)(?:\s+(?:with|to)\s+(?:everyone|everybody|all.*|our enem\w+|the enemy|them))?$|^(?:end|stop|finish|get out of|leave|quit)\s+(?:the|this|all|our|these)\s+(?:war|wars|fighting)$|^(?:surrender|capitulate|give up)$/i, (_m, a) => { const l = enemies(a); return l.length ? { actions: l.slice(0, 8).map((target) => ({ action: 'propose_peace' as const, target })) } : { answer: 'We are not at war with anyone, so there is no peace to make.' } }],
  [/^(?:surrender|capitulate|give up|yield)\s+to\s+(.+)$/i, act('propose_peace', {}, false)],
  [/^(?:end|stop|finish)\s+(?:the|our|this)\s+war\s+(?:with|against|in|on)\s+(.+)$/i, act('propose_peace')],
  [/^(?:stop|end|cut|halt|ban|quit|cease|block)\s+(?:all\s+)?(?:our\s+)?(?:trading|trade|commerce|business|imports?(?: and exports?)?|exports?|buying|importing)\s*(?:.*?)\b(?:with|from|to)\s+(.+)$/i, act('impose_embargo')],
  [/^(?:boycott|blockade|starve|cut off|isolate)\s+(.+)$/i, (m, a, t) => { const id = a.country(m[1]); return id && id !== a.me ? { actions: [{ action: 'impose_embargo', target: id }], sure: !/^(?:blockade|starve)/i.test(t) } : null }],
  [/^(?:hold|conduct|do|run|organi[sz]e|carry out|start)\s+(?:joint\s+|military\s+|war\s+|naval\s+)*(?:exercises?|drills?|games|manoeuv\w+|maneuv\w+)\s+(?:together\s+)?with\s+(.+)$/i, tell('We propose joint military exercises.')],
  // --- war
  [/^(?:go to|start a|begin a|wage|launch a|make|enter a|open|be at)\s*war\s+(?:with|against|on|upon)\s+(.+)$/i, to('declare war on $')],
  [/^(?:fight|destroy|crush|conquer|defeat|wipe out|obliterate|flatten|beat|smash|raid|march (?:on|into)|roll into|take down|eliminate)\s+(.+)$/i, (m, a) => { const id = a.country(m[1]); return id && id !== a.me ? { text: `invade ${name(a, id)}`, sure: false } : null }],
  [/^(?:bomb|air ?strike|shell|bombard|strike|fire (?:missiles|rockets) (?:at|on|into)|launch (?:missiles|rockets) (?:at|on|into|against)|carpet bomb)\s+(.+)$/i, to('launch airstrikes on $')],
  [/^(?:nuke|use (?:a |our )?(?:nukes?|nuclear (?:weapons?|bombs?)) (?:on|against)|drop (?:a |the )?(?:nuke|nuclear bomb|atom(?:ic)? bomb|bomb) on|launch (?:a )?(?:nukes?|nuclear (?:strike|attack|missiles?)) (?:on|at|against))\s+(.+)$/i, (m, a) => { const id = a.country(m[1]); return { answer: `Understood, but nuclear weapons only deter in this game: nobody can fire them. Against ${id ? name(a, id) : 'an enemy'} you can order "launch airstrikes on ${id ? name(a, id) : 'Iran'}", "invade ${id ? name(a, id) : 'Iran'}" or "threaten ${id ? name(a, id) : 'Iran'}".` } }],
  [/^(?:assassinate|kill|murder|poison|take out|eliminate|execute)\s+(.+)$/i, (m, a) => { const id = a.country(m[1]); return id && id !== a.me ? { answer: `Understood, but the game has no killings of leaders. To weaken the government of ${name(a, id)} you can order "run an influence campaign against ${name(a, id)}", "support the opposition in ${name(a, id)}" or "impose sanctions on ${name(a, id)}".` } : null }],
  [/^(?:overthrow|topple|destabili[sz]e|bring down|undermine|depose|oust|regime change in|start a (?:coup|revolution|rebellion) in|coup)\s+(.+)$/i, act('intel_operation', { note: 'influence' })],
  [/^(?:support|back|arm|fund|help|finance)\s+(?:the\s+)?(?:rebels?|opposition|protest\w*|dissidents|resistance|separatists|insurgents)\s+(?:in|of|against)\s+(.+)$/i, act('civic_order', { note: 'back_opposition' })],
  [/^(?:spy|snoop|keep an eye|eavesdrop)\s+on\s+(.+)$/i, to('spy on $')],
  [/^(?:hack|cyber ?attack|launch (?:a )?cyber ?attack (?:on|against))\s+(.+)$/i, act('intel_operation', { note: 'cyber_attack' })],
  [/^(?:station|send|move|deploy|put)\s+(?:some\s+|more\s+|our\s+|([\d,.]+\s*k?)\s+)?(?:troops|soldiers|forces|the army|army)\s+(?:to|in)\s+(?!the\s+border|our\s+border)(.+)$/i, (m, a) => { const id = a.country(m[2]); if (!id || id === a.me) return null; return enemies(a).includes(id) ? { text: `launch an offensive against ${name(a, id)}` } : say(id, 'We want to station troops in your country at a military base.') }],
  [/^(?:send|deploy)\s+(?:the\s+|our\s+|[\d,]+\s+)*(?:peace ?keep\w*|blue helmets)(?:\s+(?:forces|troops))?\s+(?:to|in)\s+(.+)$/i, act('civic_order', { note: 'peacekeepers' })],
  [/^(?:defend|protect|guard|secure|reinforce|fortify|strengthen|send troops to|move troops to|man)\s+(?:the\s+|our\s+)?borders?\b.*$/i, (_m, a) => ({ actions: [{ action: 'set_readiness', percent: Math.min(100, Math.round(mine(a).military.mobilizationLevel) + 20) }] })],
  [/^(?:put|set|place|bring)\s+(?:the\s+|our\s+)?(?:army|military|troops|forces|armed forces|air force|navy)\s+(?:on|to|in|at)\s+(?:high\s+|full\s+|maximum\s+|red\s+|combat\s+)*(?:alert|readiness|standby)$|^(?:be|get)\s+ready\s+for\s+war$|^(?:raise|go (?:to|on))\s+(?:high\s+)?(?:the\s+)?alert(?:\s+level)?$/i, () => ({ actions: [{ action: 'set_readiness', percent: 80 }] })],
  [/^(?:stand down|calm down|relax the army|lower (?:the )?alert(?: level)?)$/i, () => ({ actions: [{ action: 'set_readiness', percent: 15 }] })],
  [/^(?:withdraw|pull (?:out|back)|bring (?:home|back)|retreat)\s*(?:all\s+)?(?:the\s+|our\s+)?(?:troops|soldiers|forces|army)?(?:\s+home)?(?:\s+from\s+(?:everywhere|abroad|all.*))?$/i, (_m, a) => { const l = [...new Set(Object.values(a.world.regions).filter((r) => r.controllerId === a.me && r.countryId !== a.me).map((r) => r.countryId))]; return l.length ? { actions: l.slice(0, 8).map((target) => ({ action: 'civic_order' as const, note: 'return_land', target })) } : { answer: 'We have no troops on foreign land to bring home. To make the army smaller, order "demobilize 20,000 troops" or "lower readiness to 10%".' } }],
  // --- the army
  [new RegExp(`^(?:(double|triple|halve)\\s+(?:the\\s+|our\\s+)?(?:size of (?:the|our) )?(?:army|military|armed forces|troops|soldiers))$`, 'i'), (m, a) => { const p = mine(a).military.personnelActive; return /halve/i.test(m[1]) ? { actions: [{ action: 'demobilize', quantity: Math.round(p / 2) }], sure: false } : { actions: [{ action: 'mobilize', quantity: Math.round(p * (/double/i.test(m[1]) ? 1 : 2)) }], sure: false } }],
  [/^(?:get|hire|recruit|enlist|draft|add|conscript|call up|mobili[sz]e|raise|find|we need)\s+(?:(?:some|more|new|extra|additional|a lot of|lots of|many|everyone|everybody|all|the|our|reserv\w*|men|people|population|army)\s*)*([\d,.]+\s*(?:k|thousand|million)?)?\s*(?:more\s+|new\s+|extra\s+)*(?:troops|soldiers|recruits|men|people|reservists|reserves|everyone|everybody|army)?$/i, (m, a, t) => { if (!/troop|soldier|recruit|\bmen\b|reserv|everyone|everybody|army|population|draft|conscript|mobili/i.test(t)) return null; const p = mine(a); const n = m[1] ? count(m[1]) : /everyone|everybody|all|population/i.test(t) ? Math.round(p.population.total * 0.01) : Math.round(p.military.personnelActive * 0.1); return n ? { actions: [{ action: 'mobilize', quantity: n, unit: 'troops' }], sure: !!m[1] } : null }],
  [/^(?:make|have|shrink|reduce|cut|downsize)\s+(?:the\s+|our\s+)?(?:size of (?:the|our) )?(?:army|military|armed forces|troops|soldiers)(?:\s+smaller)?$/i, (_m, a, t) => (/bigger|larger|stronger/i.test(t) ? null : { actions: [{ action: 'demobilize', quantity: Math.round(mine(a).military.personnelActive * 0.1) }], sure: false })],
  [/^(?:build|buy|make|produce|manufacture|get|order|purchase|acquire|we need|procure)\s+(?:(?:some|more|new|modern|extra|additional|a lot of|lots of|many|better|[\d,.]+(?:\s*(?:k|thousand))?)\s+)*(?:battle ?|main battle |fighter ?|war ?|combat )?(tanks?|jets?|planes?|aircraft|fighters?|bombers?|ships|warships?|frigates?|destroyers|artillery|howitzers?)$/i, (m, a, t) => { const unit = unitOf(m[1]) as 'tanks' | null; if (!unit) return null; const have = mine(a).military.equipment[unit]; const n = count(t); return { actions: [{ action: 'build_units', unit, quantity: n ?? Math.max((unit as string) === 'ships' ? 1 : 10, Math.round(have * 0.05)) }], sure: !!n } }],
  [/^(?:build|buy|make|produce|get|order|purchase|acquire|develop|procure)\s+(?:(?:some|more|new|modern|[\d,.]+)\s+)*(?:(air ?-?defen[cs]es?\w*(?: systems?)?|anti-?air\w*(?: systems?)?|patriots?|iron dome)|(helicopters?)|(rocket artillery|rocket launchers?|himars)|(ammunition|ammo|munitions|shells|bullets)|(ifvs?|infantry fighting vehicles?)|(apcs?|armou?red (?:carriers?|vehicles?)))$/i, (m, a, t) => { const n = count(t); const e = mine(a); const k = m[1] ? 'airDefence' : m[2] ? 'helicopters' : m[3] ? 'rocketArtillery' : m[4] ? 'munitions' : m[5] ? 'ifv' : 'apc'; const def = k === 'munitions' ? Math.round((e.economy.gdpUsd * 0.0005) / 1e8) * 1e8 || 1e8 : Math.max(5, Math.round(((e.military.forces as unknown as Record<string, number>)?.[k] ?? 50) * 0.1)); return { actions: [{ action: 'civic_order', note: `procure|${k}`, quantity: k === 'munitions' ? (moneyIn(t) ?? def) : (n ?? def) }], sure: !!n || (k === 'munitions' && !!moneyIn(t)) } }],
  [/^(?:make|build|get|develop|acquire|produce|obtain|create|have)\s+(?:our\s+own\s+|some\s+|a\s+|an\s+|more\s+)*(?:nukes?|nuclear (?:weapons?|bombs?|arsenal|warheads?|missiles?)|atom(?:ic)? bombs?|a-bomb|h-bomb)$/i, () => civic('nuclear|start')],
  [/^(?:moderni[sz]e|upgrade|improve|update|strengthen|reform)\s+(?:the\s+|our\s+)?(?:army|military|armed forces|air force|navy|weapons|equipment|forces)$|^(?:develop|build|make|design|invent)\s+(?:(?:new|better|advanced|modern|our own)\s+)*(?:hypersonic|stealth|cruise|ballistic|laser|smart|combat|military|missiles?|drones?|weapons?|bombers?|submarines?)(?:\s+\w+)?$/i, (_m, _a, t) => ({ actions: [{ action: 'research_tech', note: t.replace(/^(?:develop|research|build|make|design|invent)\s+/i, '').replace(/^(?:moderni[sz]e|upgrade|improve|update|strengthen|reform).*/i, 'military modernization') }] })],
  // Defence spending in money or in words.
  [new RegExp(`\\b${ARMED}\\b`, 'i'), (_m, a, t) => {
    if (!/\b(?:budget|spend\w*|expenditures?|funding|funds|money|invest\w*)\b/i.test(t) || /\b(?:aid|help|assistance|industry|missile|air defen[cs]e|companies)\b|^(?:research|develop|establish|build|found|create|launch)\b/i.test(t) || a.country(t.replace(new RegExp(ARMED, 'gi'), ''))) return null
    const cur = mine(a).economy.militarySpendingPctOfGdp
    const down = /^(?:cut|reduc|lower|decreas|slash|trim|halve|shrink|spend\s+less|take)/i.test(t) || /\bless\b/i.test(t)
    const usd = moneyIn(t)
    const p = percentIn(t)
    const by = /\bby\b|\bmore\b|\bless\b|\bextra\b|\badditional\b|^add\b|^put\b|^invest\b/i.test(t) && !/\bto\s+(?:\$|\d)/i.test(t)
    const set = (v: number, sure = true): Reading => ({ actions: [{ action: 'set_military_spending', percent: Math.round(Math.max(0, v) * 100) / 100 }], sure })
    // "Increase it to $X" when it already is more: say so rather than cut it.
    if (usd && !by && !down && /^(?:increas|rais|boost|expand|grow|hike)/i.test(t) && pctOfGdp(usd, a) < cur) return { answer: `We already spend ${dollars((cur / 100) * mine(a).economy.gdpUsd)} a year on defence (${cur.toFixed(2)}% of GDP), which is more than ${dollars(usd)}. To cut it to that sum, order "cut the defence budget to ${dollars(usd)}".` }
    if (usd) return set(by ? cur + (down ? -1 : 1) * pctOfGdp(usd, a) : pctOfGdp(usd, a))
    if (p != null) return null
    if (/^double|\btwice\b/i.test(t)) return set(cur * 2)
    if (/^triple/i.test(t)) return set(cur * 3)
    if (/^halve|\b(?:in|by) half\b/i.test(t)) return set(cur / 2)
    if (down) return set(Math.max(cur / 2, cur - 2))
    if (/^(?:increas|rais|boost|expand|grow|hike|spend|more|put|add|invest|up\b)/i.test(t)) return set(cur + 2)
    return null
  }],
  // --- other countries
  [/^(?:be|become|make|get|stay)\s+(?:(?:good|best|better|closer|great)\s+)*(?:friends?|friendly|buddies|closer|close)\s+(?:with|to)\s+(.+)$|^(?:befriend|get closer to|get along with|improve ties with|be nice to|make up with|reconcile with|build trust with|warm up to|strengthen ties with|normali[sz]e relations with)\s+(.+)$/i, (m, a) => { const id = a.country(m[1] ?? m[2]); return id && id !== a.me ? { text: `improve relations with ${name(a, id)}` } : null }],
  [/^(?:be|become|make|get)\s+(?:an?\s+)?all(?:y|ies)\s+(?:of|with|to|out of)\s+(.+)$|^(?:ally|team up|join forces|partner up|unite forces|side)\s+with\s+(.+)$|^make\s+(.+?)\s+(?:our|an)\s+ally$/i, (m, a) => { const id = a.country(m[1] ?? m[2] ?? m[3]); return id && id !== a.me ? { text: `form an alliance with ${name(a, id)}` } : null }],
  [/^(?:create|form|make|build|found|establish|start)\s+(?:an?\s+)?(?:new\s+|military\s+|defen[cs]e\s+)*(?:alliance|coalition|pact)\s+(?:with\s+(.+?)\s+)?against\s+(.+)$/i, (m, a) => { const foe = a.country(m[2]); if (!foe) return null; const with_ = m[1] ? m[1].split(/,|\band\b/).map((x) => a.country(x)).filter((x): x is string => !!x) : mine(a).relations.filter((r) => { const o = a.world.entities[r.otherEntityId]; return o && r.opinion >= 20 && (o.relations.find((x) => x.otherEntityId === foe)?.opinion ?? 0) < -20 && !o.allianceIds.some((x) => mine(a).allianceIds.includes(x)) }).sort((x, y) => y.opinion - x.opinion).slice(0, 3).map((r) => r.otherEntityId); return with_.length ? { actions: with_.map((target) => ({ action: 'form_alliance' as const, target })), sure: !!m[1] } : { answer: `The countries that both like us and fear ${name(a, foe)} are already our allies. Name others, for example "form an alliance with India".` } }],
  [/^(?:create|form|make|build|start)\s+(?:an?\s+)?(?:new\s+|military\s+|defen[cs]e\s+)*alliance\s+with\s+(.+)$/i, (m, a) => { const l = m[1].split(/,|\band\b/).map((x) => a.country(x)).filter((x): x is string => !!x && x !== a.me); return l.length ? { actions: l.slice(0, 8).map((target) => ({ action: 'form_alliance' as const, target })) } : null }],
  [/^(?:punish|hurt|squeeze|pressure|sanction|freeze (?:the )?assets of)\s+(?:the\s+economy\s+of\s+)?(.+?)(?:\s+economically|\s+with sanctions|\s+financially)?$/i, act('sanction')],
  [/^(?:cut|break(?: off)?|sever|end|downgrade|suspend)\s+(?:all\s+|off\s+)?(?:our\s+|the\s+|diplomatic\s+)*(?:ties|relations|contacts?|links)\s+(?:with|to)\s+(.+)$|^(?:expel|kick out|throw out|send home|declare persona non grata)\s+(?:the\s+)?(?:diplomats\s+(?:of|from)\s+)?(.+?)(?:'s)?\s*(?:ambassador|diplomats?|embassy(?: staff)?|envoys?)?$|^(?:close|shut(?: down)?)\s+(?:our\s+|the\s+)?embass(?:y|ies)\s+(?:in|to|of)\s+(.+)$/i, (m, a) => { if (/\b(?:from|out of)\b.*\b(?:nato|eu|un|union|organi[sz]ation|brics)\b/i.test(m[0])) return null; const id = a.country(m[1] ?? m[2] ?? m[3]); return id && id !== a.me ? { actions: [m[3] ? { action: 'civic_order', note: 'embassy_close', target: id } : { action: 'downgrade_relations', target: id, percent: 30 }] } : null }],
  [/^(?:trade|do (?:more )?business|sign a (?:trade )?deal|make a (?:trade )?deal|expand trade|increase trade|boost trade|open trade)\s*(?:more\s+|freely\s+)?with\s+(.+)$/i, to('sign a trade agreement with $')],
  [/^(?:buy|purchase|order|get|acquire|import)\s+(.+?)\s+(?:from|off)\s+(.+)$/i, (m, a) => { const id = a.country(m[2]); if (!id || id === a.me) return null; const u = unitOf(m[1]); return say(id, u ? `We want to buy ${count(m[1]) ?? 20} ${u === 'aircraft' ? 'fighter aircraft' : u === 'ships' ? 'warships' : u} from you${moneyIn(m[1]) ? ` for ${dollars(moneyIn(m[1])!)}` : ''}.` : `We want to buy ${m[1].replace(/^(?:some|more)\s+/i, '')} from you.`) }],
  [/^sell\s+(.+?)\s+to\s+(.+)$/i, (m, a) => { const id = a.country(m[2]); const u = unitOf(m[1]); if (!id || id === a.me) return null; return say(id, u ? `We offer to sell you ${count(m[1]) ?? 20} ${u === 'aircraft' ? 'fighter aircraft' : u === 'ships' ? 'warships' : u}.` : `We propose a trade agreement so that we can sell you ${m[1]}.`) }],
  [/^(?:give|send|donate|transfer|deliver|provide|ship|lend|loan|offer|grant)\s+(.+)$/i, (m, a, t) => {
    const id = a.country(m[1])
    if (!id || id === a.me || /\bindependence|autonomy|self[- ]rule\b|\bscholarships?\b|\b(?:aid|help) request\b|\brequest for (?:aid|help)\b/i.test(t)) return null
    const u = unitOf(t)
    const usd = moneyIn(t)
    if (u && !usd) return { actions: [{ action: 'transfer_equipment', target: id, unit: u as 'tanks', quantity: count(t) ?? 10 }], sure: !!count(t) }
    if (/^(?:lend|loan)/i.test(t)) return { actions: [{ action: 'provide_loan', target: id, quantity: usd ?? 1e9 }], sure: !!usd }
    if (usd) return { actions: [{ action: 'send_aid', target: id, quantity: usd }] }
    return /\b(?:money|aid|help|food|medicine|support|cash|assistance|supplies|doctors|vaccines|relief|funds|humanitarian)\b/i.test(t) ? { text: `send aid to ${name(a, id)}` } : null
  }],
  [/^(?:help|assist|aid|rescue|save|rebuild|feed)\s+(.+)$/i, (m, a) => { const id = a.country(m[1]); return id && id !== a.me ? { text: `send aid to ${name(a, id)}` } : null }],
  [/^(?:ask|tell|urge|beg|convince|persuade|pressure|force|get|warn|order|demand|request|encourage)\s+(?:that\s+)?(.+?)\s+(?:to|that|for|if|about|not to)\s+(.+)$/i, (m, a, t) => { const id = a.country(m[1]); if (!id || id === a.me || /\bUN draft\b/i.test(t) || /\b(?:speak|give a speech|make a statement|take the floor)\b.*\b(?:UN|United Nations|UNS\w+)\b/i.test(t) || m[1].split(' ').length > 5) return null; return say(id, /^warn/i.test(t) ? `Last warning: ${m[2]}` : / not to /i.test(t) ? `We ask you not to ${m[2]}.` : / for /i.test(t.slice(0, m[0].length - m[2].length)) ? `We ask you for ${m[2]}.` : `We ask you to ${m[2]}.`) }],
  [/^(?:demand|request|ask for|seek|claim)\s+(.+?)\s+(?:from|of)\s+(.+)$/i, (m, a) => { const id = a.country(m[2]); return id && id !== a.me ? say(id, `We ask you for ${m[1]}${/reparation|compensation/i.test(m[1]) && !moneyIn(m[1]) ? ' of $1 billion' : ''}.`) : null }],
  [/^(?:unite|merge|unify|reunite|form a union|join)\s+with\s+(.+)$/i, tell('We propose that your country becomes part of ours.')],
  [/^(?:buy|purchase)\s+(.+)$/i, (m, a) => { const l = Object.values(a.world.regions).find((r) => r.countryId !== a.me && r.name.toLowerCase() === m[1].toLowerCase().replace(/^the\s+/, '')); if (l) return say(l.countryId, `We want to buy ${l.name} for ${dollars(Math.max(1e9, (a.world.entities[l.countryId]?.economy.gdpUsd ?? 0) * l.gdpShare * 5))}.`); const id = a.country(m[1]); if (!id && /^(?:the\s+)?[A-Z]/.test(m[1]) && !unitOf(m[1])) return { answer: `There is no country or region called "${m[1]}" on this map, so it cannot be bought. For land that is on the map, try "buy Alsace" or write to its government with Talk.` }; return id && id !== a.me ? say(id, 'We propose that your country becomes part of ours.') : null }],
  // --- companies and regions of one's own
  [/^(?:sell(?: off)?|privati[sz]e|denationali[sz]e)\s+(?:the\s+|our\s+)?(?:state\s+)?(.+)$/i, (m, a) => (a.country(m[1]) ? null : { text: `privatize the ${m[1].replace(/^rail\w*$/i, 'transport')} industry` })],
  [/^(?:bail ?out|rescue|save)\s+(?!in\b|money|for\b|on\b|the (?:planet|world|environment|climate|economy|country|people|children|animals|forests?|oceans?)\b)(.+)$/i, (m, a) => { if (a.country(m[1])) return null; const l = Object.values(a.world.sim?.companies ?? {}).filter((c) => c.countryId === a.me).slice(0, 4).map((c) => c.name); return { text: `bail out ${m[1]}`, or: `There is no company called "${m[1]}" in this world. Companies here carry invented names, such as ${l.join(', ')}; the Economy screen lists them all. For example: "bail out ${l[0] ?? 'the largest bank'}".` } }],
  [/^(?:free|release|let go(?: of)?|give up|give independence to|give)\s+(.+?)(?:\s+(?:its\s+|their\s+)?independence|\s+go)?$/i, (m, a) => { const q = m[1].toLowerCase(); const own = GERMAN[q] ?? q; const r = Object.values(a.world.regions).find((x) => x.controllerId === a.me && (x.name.toLowerCase() === own || x.name.toLowerCase() === q || (q.length >= 5 && levenshtein(x.name.toLowerCase(), q) <= 2))); return r ? { actions: [{ action: 'grant_independence', target: r.id }], sure: false } : null }],
  // --- money
  [/^(?:lower|cut|reduce|decrease|slash|drop)\s+(?:the\s+|our\s+|all\s+)?(?:taxes|tax|tax rates?)$/i, (_m, a) => ({ actions: [{ action: 'set_tax_rate', percent: Math.round((mine(a).economy.taxRatePct - 2) * 10) / 10 }] })],
  [/^(?:raise|increase|hike)\s+(?:the\s+|our\s+|all\s+)?(?:taxes|tax|tax rates?)$/i, (_m, a) => ({ actions: [{ action: 'set_tax_rate', percent: Math.round((mine(a).economy.taxRatePct + 2) * 10) / 10 }] })],
  [/^(?:abolish|end|remove|scrap)\s+(?:all\s+)?tax(?:es|ation)$/i, () => ({ actions: [{ action: 'set_tax_rate', percent: 0 }], sure: false })],
  [/^(?:print|create)\s+(?:more\s+|some\s+)?money$/i, (_m, a) => ({ actions: [{ action: 'set_interest_rate', percent: Math.max(0, (a.world.sim?.nations[a.me]?.finance?.policyRatePct ?? 2) - 2) }], sure: false })],
  [/^(?:stop|fight|end|reduce|lower|control|beat|tackle|curb|bring down)\s+(?:the\s+)?inflation$/i, (_m, a) => ({ actions: [{ action: 'set_interest_rate', percent: Math.round(((a.world.sim?.nations[a.me]?.finance?.policyRatePct ?? 2) + 1) * 100) / 100 }], sure: false })],
  [/^(?:pay (?:off|back|down)|reduce|cut|lower|repay|eliminate|get rid of|shrink)\s+(?:the\s+|our\s+)?(?:national\s+|public\s+|government\s+)?(?:debt|deficit|loans?)(?:\s+by\s+.+)?$|^balance the budget$|^save money$/i, () => ({ actions: [{ action: 'enact_policy', note: 'austerity' }], sure: false })],
  [/^(?:default on|don't pay|stop paying|cancel|refuse to pay)\s+(?:the\s+|our\s+)?(?:national\s+)?debts?$/i, () => ({ answer: 'Understood, but a government cannot simply cancel its debt here: a default happens when nobody lends any more. You can order "ask the IMF for a rescue loan", "austerity program" or "raise taxes".' })],
  [/^(?:leave|quit|exit|drop|abandon)\s+(?:the\s+)?euro(?:zone)?$/i, () => ({ answer: 'Understood, but currencies cannot be swapped in this game. "Leave the EU" is possible, and so is "take control of the central bank" followed by an interest rate of your own.' })],
  [/^(?:make|provide|give|introduce|offer)\s+(?:people\s+|everyone\s+|everybody\s+|us\s+)*(?:free\s+)?(?:health ?care|hospitals?|medicine|doctors?)\s*(?:free|for (?:all|everyone|everybody))?(?:\s+for (?:all|everyone))?$/i, () => ({ actions: [{ action: 'enact_policy', note: 'universal_healthcare' }] })],
  [/^(?:make|provide|give|introduce|offer)\s+(?:free\s+)?(?:universit\w*|college|education|tuition|schools?)\s+(?:free|for (?:all|everyone))(?:\s+for (?:all|everyone))?$/i, () => ({ actions: [{ action: 'enact_policy', note: 'free_education' }] })],
  [/^(?:give|pay|send)\s+(?:everyone|everybody|people|all citizens|every citizen|each citizen|citizens|all adults|families)\s+(\$\d[\d.,]*(?:\s*\w+)?|money|cash)(?:\s+(?:a|per|each|every)\s+(?:month|year))?$/i, (m, a, t) => { const each = moneyIn(m[1]); return /month|year|basic income/i.test(t) ? { actions: [{ action: 'enact_policy', note: 'universal_basic_income' }], sure: false } : { actions: [{ action: 'civic_order', note: `initiative|${/famil/i.test(t) ? 'family' : 'poverty'}|${t}`, quantity: each ? each * mine(a).population.total : null }], sure: false } }],
  [/^(?:have\s+|introduce\s+|make\s+)?(?:a\s+|the\s+)?(?:four|4)[- ]day\s+(?:work(?:ing)?[- ]?)?week$/i, () => civic('work_week', { quantity: 32 })],
  [/\b(?:five|six|5|6)[- ]day (?:work(?:ing)?[- ]?)?week$/i, (_m, _a, t) => civic('work_week', { quantity: /six|6/i.test(t) ? 48 : 40 })],
  // --- people and borders
  [/^(?:close|shut|seal|lock)\s+(?:down\s+)?(?:the\s+|our\s+|all\s+)?borders?$|^(?:stop|end|ban|halt)\s+(?:all\s+)?(?:im)?migration$|^(?:deport|expel|kick out|throw out|remove|get rid of)\s+(?:all\s+)?(?:the\s+)?(?:illegal\s+|undocumented\s+)?(?:im)?migrants$|^(?:ban|stop|refuse)\s+(?:all\s+)?(?:refugees|immigrants|asylum seekers)$/i, () => ({ actions: [{ action: 'set_immigration_policy', percent: 5 }] })],
  [/^(?:open|reopen)\s+(?:up\s+)?(?:the\s+|our\s+|all\s+)?borders?$|^(?:accept|take in|welcome|let in|admit)\s+(?:more\s+|all\s+|the\s+)?(?:refugees|immigrants|migrants|foreigners|asylum seekers)$/i, () => ({ actions: [{ action: 'set_immigration_policy', percent: 80 }] })],
  [/^(?:get|form|pick|choose|appoint|name|make)\s+(?:a\s+|me\s+a\s+)?new\s+(?:cabinet|government|ministers|team)$|^(?:fire|sack|dismiss|replace)\s+(?:the\s+|my\s+|all\s+)*(?:ministers|cabinet|government|everyone)$/i, () => ({ actions: [{ action: 'reshuffle_cabinet' }] })],
  [/^(?:make|declare)\s+(.+?)\s+(?:the|our)\s+(?:only\s+|official\s+|national\s+|sole\s+)+language$/i, (m) => ({ text: `make ${m[1]} an official language` })],
  [/^(?:vaccinate|immuni[sz]e)\b.*$/i, () => civic('initiative|health|vaccinate everyone')],
  // --- space, science, energy
  [/^(?:go|fly|travel|send (?:a |an )?(?:man|woman|people|person|astronauts?|someone|crew|rocket|mission)|land|put (?:a |an )?(?:man|woman|person|people|astronauts?)|get|race)\b.*\b(?:moon|mars|space|orbit)\b.*$/i, (_m, a, t) => { const has = a.world.sim?.nations[a.me]?.space.agency; return !has ? { text: 'found a space agency' } : { actions: [{ action: 'launch_space_mission', note: /mars/i.test(t) ? 'mars_crewed' : /moon/i.test(t) ? 'lunar_landing' : 'crewed_flight' }] } }],
  [/^(?:invest|put money|spend(?: more)?|fund|promote|build|expand|develop|support|switch to|more|use)\b.*\b(?:solar|wind (?:power|energy|farms|turbines)|renewables?|renewable energy|clean energy|green energy)\b.*$|^(?:go|become|be)\s+(?:green|carbon free|eco[- ]friendly)$/i, (_m, a, t) => ({ actions: [{ action: 'civic_order', note: 'climate_spend|clean', percent: moneyIn(t) ? pctOfGdp(moneyIn(t)!, a) : 0.3 }] })],
  [/^(?:fight|stop|tackle|combat|do something about|solve|address|prevent|slow)\s+(?:the\s+)?(?:climate change|global warming|climate crisis)$/i, () => civic('net_zero', { quantity: 2045 })],
  [/^(?:fund|invest in|research|support|develop|build|focus on|advance)\s+(?:our\s+|the\s+|more\s+)?(?:ai|a\.i\.|artificial intelligence|machine learning)(?:\s+\w+)?$/i, () => ({ text: 'research artificial intelligence' })],
  [/^(?:fix|repair|improve|build|pave|expand|upgrade)\s+(?:the\s+|our\s+|more\s+|new\s+|better\s+)*(?:roads?|streets|highways?|motorways?|potholes)$/i, () => ({ text: 'increase infrastructure spending by 0.2 percent' })],
  [/^(?:hire|train|recruit|get|add|pay for)\s+(?:more\s+|new\s+|better\s+|[\d,]+\s+)*(police\w*(?:\s+officers)?|cops|judges|teachers|doctors|nurses)$/i, (m) => ({ text: `increase ${/teach/i.test(m[1]) ? 'education' : /doc|nurs/i.test(m[1]) ? 'healthcare' : 'police'} spending by 0.2 percent` })],
  [/^(?:build|construct|make)\s+(?:more\s+|new\s+|affordable\s+|cheap\s+|social\s+|[\d,]+\s+)*(?:houses|homes|housing|apartments|flats)$|^(?:end|fight|solve|fix)\s+(?:the\s+)?(?:homelessness|housing crisis)$/i, () => ({ text: 'increase housing spending by 0.3 percent' })],
  [/^(?:increase|raise|boost)\s+(?:the\s+)?birth ?rates?$|^(?:give|pay)\s+(?:more\s+money\s+to\s+)?(?:families|parents|mothers)(?:\s+more\s+money|\s+with children)?$|^(?:have|make) more babies$/i, () => ({ text: 'increase family spending by 0.3 percent' })],
  [/^(?:help|feed|support)\s+(?:the\s+)?(?:poor|needy|unemployed|homeless)(?:\s+people)?$|^(?:end|fight|reduce)\s+poverty$/i, () => ({ text: 'increase welfare spending by 0.4 percent' })],
  // Budget lines given in money.
  [/\b(?:education|schools?|health(?: ?care)?|hospitals?|pensions?|welfare|infrastructure|police|housing|famil(?:y|ies)|foreign aid)\b/i, (m, a, t) => { const usd = moneyIn(t); if (!usd || !/\b(?:budget|spend\w*|funding|expenditure|money)\b/i.test(t) || a.country(t)) return null; const down = /^(?:cut|reduc|lower|decreas|slash|trim|take)/i.test(t); const total = /\bto\s+\$/i.test(t) || /^set/i.test(t); const line = LINES.find(([re]) => re.test(m[0]))?.[1]; const n = a.world.sim?.nations[a.me]; const cur = line && n ? budgetLinePct(mine(a), n, line) : 0; if (total && /^(?:increas|rais|boost|expand|grow|hike)/i.test(t) && pctOfGdp(usd, a) < cur) return { answer: `We already spend ${dollars((cur / 100) * mine(a).economy.gdpUsd)} a year on ${m[0]} (${cur.toFixed(2)}% of GDP), which is more than ${dollars(usd)}. To cut it to that sum, order "cut ${m[0]} spending to ${pctOfGdp(usd, a)} percent".` }; return { text: `${down ? 'cut' : 'increase'} ${m[0]} spending ${total ? 'to' : 'by'} ${Math.max(0.01, pctOfGdp(usd, a))} percent` } }],
  [/^(?:do nothing|wait|pass|skip(?: (?:a |the )?turn)?|continue|carry on|next|advance time|pass the time)$/i, () => ({ actions: [{ action: 'end_turn' }] })],
]

/** Everyday wording the exact rules miss or would misread. */
export function plainOrder(clause: string, a: Around): Reading | null {
  const mine = a.world.entities[a.me]
  const help = { world: a.world, me: mine, country: a.country }
  const small = mine && a.world.sim ? (affairsOrder(clause, help) ?? diaryOrder(clause, help) ?? opsOrder(clause, help) ?? opsOrder(nameCountries(a.world, clause, a.me, false), help)) : null
  if (small) return { actions: [{ action: 'civic_order', ...small }] }
  for (const t of new Set([clause, nameCountries(a.world, clause, a.me, /\b(?:embass|visit|travel|fly|go to|trip)/i.test(clause))])) {
    for (const [re, build] of RULES) {
      const m = t.match(re)
      const r = m ? build(m, a, t) : null
      if (r) return r
    }
  }
  return null
}

const PROBLEM = /\b(?:crime|criminals?|corrupt\w*|gangs?|mafia|cartels?|drugs?|poverty|unemploy\w*|homeless\w*|disease|cancer|obesity|illiteracy|pollution|emissions|deforestation|climate|racis\w*|discriminat\w*|sexis\w*|inequality|traffic|potholes|drain|terror\w*|monopol\w*|big tech|red tape|bureaucra\w*|regulations?|waste|bull\w*|violence|smuggl\w*|abuse|hate|epidemic|addiction|recession|shortage\w*|slums?|costs?|prices?|dependen\w*)\b/i
const VERBS = /^(?:make|build|create|start|stop|ban|allow|give|take|change|introduce|abolish|end|help|support|fund|improve|increase|reduce|raise|lower|cut|open|close|hold|host|celebrate|organi[sz]e|plan|plant|clean|teach|protect|save|force|require|let|legali[sz]e|remove|add|find|fix|solve|fight|promote|encourage|discourage|regulate|tax|pay|hire|fire|train|prepare|establish|set|launch|develop|design|declare|order|write|rename|move|bring|turn|put|get|send|sell|buy|break|punish|reward|honou?r|pardon|investigate|monitor|inspect|expand|shrink|replace|restore|rebuild|renovate|paint|name|use|keep|provide|offer|guarantee|limit|restrict|forbid|outlaw|enforce|simplify|digiti[sz]e|moderni[sz]e|unite|attract|invest|spend|import|export|grow|produce|distribute|announce|publish|broadcast|deliver|tell|show|demolish|destroy|dig|drill|feed|house|educate|relocate|stimulate|boost|win|bid|apply|sponsor|adopt|implement|enact|pass|tackle|address|combat|counter|prevent|crack|dismantle|reform|review|study|test|convert|recycle|explore|colonize|mine|harvest|mandate|subsidi[sz]e|scrap|donate)\b/i

/** Nothing exact fits: a gesture towards a country, or a programme at home. */
export function lastResort(clause: string, a: Around): Reading | null {
  const t = nameCountries(a.world, clause, a.me, true)
  const id = a.country(t)
  if (id && id !== a.me) {
    const g = gestureIn(t)
    if (g) return { actions: [{ action: 'civic_order', note: `gesture|${g}`, target: id }] }
    // Whatever else concerns another country is for its government to hear.
    return VERBS.test(t) || t.split(/\s+/).length >= 3 ? { ...say(id, t[0].toUpperCase() + t.slice(1)), sure: false } : null
  }
  const lost = t.match(/^(?:invade|attack|bomb|seize|annex|conquer|capture|occupy|sanction|buy|tariff|visit|liberate|free)\s+(?:the\s+)?([\p{L}' -]{3,30})$/iu)
  if (lost && !themeOf(lost[1]) && !lawIn(t)) return { answer: `There is no country or region called "${lost[1]}" on this map. The search field finds every country, and clicking one shows its regions.` }
  const law = lawIn(t)
  if (law) return { ...civic(`social_law|${law.allow ? 'allow' : 'ban'} ${law.law.id}`), sure: false }
  // "Defund the police" is not a programme for the police.
  const theme = themeOf(t)
  const cut = !!theme && /^(?:defund|abolish|cut|close|shut(?: down)?|eliminate|scrap|dismantle|end|stop|reduce|ban|slash|fire|sack|get rid of|destroy|demolish|remove|neglect|stop funding)\b/i.test(t) && /^(?:crime|jobs|family|health|education|environment|housing|transport|technology|defence|culture|rights|business|event)$/.test(theme.id) && !PROBLEM.test(t)
  if (cut) return { ...civic(`initiative|cut_${theme!.id}|${t}`), sure: false }
  if ((theme && t.split(/\s+/).length >= 2) || VERBS.test(t)) return { ...civic(`initiative|${theme?.id ?? 'other'}|${t}`, { quantity: /\b(?:invest|spend|put|give|allocate|fund|pay|use|donate|for|into|on)\b/i.test(t) ? moneyIn(t) : null }), sure: false }
  return null
}
/** True when no known subject was found, only a verb. */
export const isVague = (r: Reading | null) => !!r?.actions?.some((x) => x.note?.startsWith('initiative|other|'))
export const SPLIT_VERBS = VERBS.source.replace(/^\^/, '')
