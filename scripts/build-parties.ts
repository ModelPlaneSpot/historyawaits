/**
 * Builds scripts/data/parties.json -- each country's real parliamentary
 * parties and their seat shares from its latest lower-house election, and
 * which party governs -- which generate-baseline-data.ts reads.
 *
 *   npm run gen:parties   (then npm run gen:data)
 *
 * Sources:
 * - IPU Parline (Inter-Parliamentary Union, CC BY-NC-SA 4.0): parties and
 *   seats per party for each chamber's latest election.
 * - Wikidata (CC0): the party of the leader who holds power (P102), to mark
 *   the governing party -- which is not always the largest.
 * Corrections go in RULING_OVERRIDES / NO_PARTIES below.
 */
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
const CACHE = path.join(ROOT, 'scripts/geo-src/parties-cache')
const OUT = path.join(ROOT, 'scripts/data/parties.json')
const IPU = 'https://api.data.ipu.org/v1'
const UA = 'HistoryAwaitsDataBuild/1.0 (offline game data pipeline; https://github.com/ModelPlaneSpot/historyawaits)'
/** Parties beyond this many (by seats) are folded into "other". */
const MAX_PARTIES = 10

export interface PartyEntry {
  name: string
  /** Seat share of the lower house, 0-100. */
  seatShare: number
  ruling: boolean
}
export interface CountryParties {
  /** 'parties' -- seat shares are given; 'summary' -- described in words
   *  (one-party states, factional or clan-based systems), parties listed
   *  without shares; 'none' -- no parties operate (absolute monarchies,
   *  non-partisan legislatures, military rule). */
  system: 'parties' | 'summary' | 'none'
  parties: PartyEntry[]
  /** Shown instead of party support when system is 'none'. */
  note?: string
  /** e.g. "Bundestag election, February 2025". */
  source?: string
}

/** Countries without functioning party politics. */
const NO_PARTIES: Record<string, string> = {
  SAU: 'Absolute monarchy: political parties are banned.',
  ARE: 'Federal monarchy: no political parties; the Federal National Council is partly appointed.',
  QAT: 'Absolute monarchy: political parties are not permitted.',
  OMN: 'Absolute monarchy: political parties are not permitted.',
  KWT: 'Political parties are not legally recognized; the National Assembly is suspended.',
  BRN: 'Absolute monarchy ruled by decree; no elected legislature.',
  VAT: 'Absolute elective monarchy of the Pope; no parties.',
  SWZ: 'Absolute monarchy: candidates stand as individuals; parties cannot contest elections.',
  AFG: 'Taliban rule: political parties are banned.',
  MLI: 'Military rule: political parties were dissolved in 2025.',
  BFA: 'Military rule: political parties were dissolved in 2025.',
  NER: 'Military rule: political parties were dissolved in 2025.',
  GIN: 'Military-led transition; parliament replaced by an appointed council.',
  SDN: 'Military rule during the civil war; no elected parliament.',
  HTI: 'No elected parliament since 2023.',
  LBY: 'Divided government; parliament elected in 2014, mostly without party lists.',
  TUV: 'Non-partisan democracy: all members are elected as independents.',
  NRU: 'Non-partisan democracy: members are elected as independents.',
  PLW: 'Non-partisan democracy: no political parties.',
  FSM: 'Non-partisan democracy: no political parties.',
  MHL: 'Members are elected without formal parties.',
}

/** The governing party (a fragment of its IPU name), where Wikidata's
 *  leader-party link is missing, stale, or matches no IPU party; null when
 *  the leader holding power is non-partisan or rules through the military. */
const RULING_OVERRIDES: Record<string, string | null> = {
  AZE: 'New Azerbaidjan', BLR: 'Belaya Rus', BOL: 'Christian Democratic Party', CHL: 'Change for Chile', COG: 'Congolese Workers',
  DJI: 'Union for the Presidential Majority', DMA: 'Dominica Labor', DNK: 'Social Democratic Party', EGY: 'Future of the Nation', FRA: 'Ensemble',
  HUN: 'TISZA', IDN: 'Great Indonesia Movement', LIE: 'Patriotic Union', LTU: 'Lithuanian Social Democratic', MAR: 'Authenticity and Modernity',
  MCO: 'Monegasque National Union', MDA: 'Action and Solidarity', MEX: 'National Regeneration', MKD: 'Your Macedonia', MNG: "Mongolian People's Party",
  MUS: 'Alliance Du Changement', MYS: 'Pakatan Harapan', PRY: 'Colorado', ROU: 'Social Democratic Party (PSD)', RUS: 'United Russia',
  SEN: 'Pastef', SLV: 'New Ideas', SRB: 'Aleksandar Vučić', TZA: 'Revolutionary Party of Tanzania', UKR: 'Servant of the People',
  ZWE: 'ZANU-PF', CIV: 'Rally of Houphouetists', UZB: 'Movement of Entrepreneurs', BIH: 'HDZ BiH', SMR: 'Christian Democratic',
  BEN: 'Progressive Union for Renewal', CRI: 'Sovereign People',
  ITA: 'Brothers of Italy', KAZ: 'Ädilet', KGZ: 'Ata-Jurt', VUT: 'Leaders Party',
  // Non-partisan heads of government / presidents, or military rule.
  COL: null, CYP: null, DZA: null, IRQ: null, LBN: null, MDG: null, CHE: null,
}

/** Seat data where the IPU has none, or only an outdated or incomplete
 *  election (sources noted). Shares are of all seats. */
const MANUAL_SEATS: Record<string, { source: string; seats: [string, number][]; total: number; ruling: string | null; note?: string }> = {
  ZAF: { source: 'May 2024 National Assembly election', total: 400, ruling: 'African National Congress (ANC)', note: 'Governed by a coalition Government of National Unity.',
    seats: [['African National Congress (ANC)', 159], ['Democratic Alliance (DA)', 87], ['uMkhonto weSizwe (MK)', 58], ['Economic Freedom Fighters (EFF)', 39], ['Inkatha Freedom Party (IFP)', 17], ['Patriotic Alliance (PA)', 9], ['Freedom Front Plus (FF Plus)', 6]] },
  TWN: { source: 'January 2024 Legislative Yuan election', total: 113, ruling: 'Democratic Progressive Party (DPP)',
    seats: [['Kuomintang (KMT)', 52], ['Democratic Progressive Party (DPP)', 51], ["Taiwan People's Party (TPP)", 8]] },
  CPV: { source: 'May 2026 National Assembly election', total: 72, ruling: 'African Party for the Independence of Cape Verde (PAICV)',
    seats: [['African Party for the Independence of Cape Verde (PAICV)', 37], ['Movement for Democracy (MpD)', 33], ['Cape Verdean Independent and Democratic Union (UCID)', 2]] },
  MMR: { source: '2025-26 Pyithu Hluttaw election', total: 440, ruling: 'Union Solidarity and Development Party (USDP)',
    note: 'Held under military rule and widely denounced as a sham; the National League for Democracy was dissolved in 2023.',
    seats: [['Union Solidarity and Development Party (USDP)', 231], ['Military appointees (Tatmadaw)', 110], ['Shan and Nationalities Democratic Party', 7], ['Pa-O National Organisation', 5], ['Mon Unity Party', 5], ['Naga National Party', 4]] },
  VEN: { source: 'May 2025 National Assembly election (as announced)', total: 285, ruling: 'Great Patriotic Pole (PSUV-led)',
    note: 'Most of the opposition boycotted the election.', seats: [['Great Patriotic Pole (PSUV-led)', 256]] },
  STP: { source: 'September 2022 National Assembly election', total: 55, ruling: 'Independent Democratic Action (ADI)',
    seats: [['Independent Democratic Action (ADI)', 30], ['MLSTP/PSD', 18], ['MCI-PS/PUN', 5], ['Basta Movement', 2]] },
  XKX: { source: 'June 2026 Assembly election', total: 120, ruling: 'Vetëvendosje (VV)', note: 'Other parties’ seats are not itemized here.', seats: [['Vetëvendosje (VV)', 48]] },
}

/** Countries better described in words than by seat shares; `ruling` names
 *  the ruling party where there is one. */
const SYSTEM_SUMMARIES: Record<string, { note: string; ruling?: string }> = {
  CHN: { note: 'One-party state: the Communist Party rules; eight minor parties accept its leadership.', ruling: 'Chinese Communist Party (CCP)' },
  CUB: { note: 'One-party state: the Communist Party is constitutionally the leading force of society.', ruling: 'Communist Party of Cuba (PCC)' },
  ERI: { note: 'One-party state: no national elections have been held since independence.', ruling: 'People’s Front for Democracy and Justice (PFDJ)' },
  ESH: { note: 'The Sahrawi Republic is governed by a single movement.', ruling: 'Polisario Front' },
  SOL: { note: 'Three legally recognized parties: Waddani (governing since 2024), Kulmiye and UCID.', ruling: 'Waddani' },
  IRN: { note: 'Candidates run as individuals or loose factions, vetted by the Guardian Council; conservatives (Principlists) dominate parliament.' },
  SOM: { note: 'Parliament is selected indirectly through clan elders; direct party elections have not yet been held.' },
  SSD: { note: 'Transitional parliament appointed under the 2018 peace deal; the SPLM dominates.', ruling: 'Sudan People’s Liberation Movement (SPLM)' },
  TON: { note: 'Most elected MPs sit as independents; nine seats are reserved for nobles.' },
  GAZ: { note: 'Hamas has governed Gaza since taking control in 2007; there have been no elections since the 2006 legislative election.', ruling: 'Hamas' },
  PSE: { note: 'The last legislative election was in 2006 (Hamas 74 of 132 seats, Fatah 45); the Legislative Council was dissolved in 2018. Fatah leads the Palestinian Authority.', ruling: 'Fatah' },
  CYN: { note: 'Parliamentary system; the National Unity Party (UBP) leads the governing coalition.', ruling: 'National Unity Party (UBP)' },
  TUN: { note: 'The 2022-23 parliament was elected mostly as independents under the new constitution; parties play a minor role.' },
  SYR: { note: 'Transitional period: the 2025 People’s Assembly was partly indirectly selected and partly appointed, without party competition.' },
  BHR: { note: 'Political parties are banned; members sit as independents or for "political societies".' },
  JOR: { note: 'The Islamic Action Front won the most seats (31 of 138) in 2024; most other members are tribal independents or small pro-government parties.' },
  GAB: { note: 'President Oligui Nguema’s Democratic Union of Builders won a large majority in the 2025 legislative election.', ruling: 'Democratic Union of Builders (UDB)' },
  MRT: { note: 'The ruling El Insaf party (formerly UPR) has held a large majority since the 2023 election.', ruling: 'El Insaf' },
  YEM: { note: 'Parliament was last elected in 2003 (General People’s Congress majority); the civil war has frozen elections.' },
  GNB: { note: 'Parliament was dissolved in 2023; a military-led transition has governed since the November 2025 coup.' },
}

type Json = Record<string, unknown>

async function getCached(url: string, file: string): Promise<string> {
  const p = path.join(CACHE, file)
  if (fs.existsSync(p)) return fs.readFileSync(p, 'utf8')
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' } })
    const text = await res.text()
    if (res.ok && text.length > 0) {
      fs.mkdirSync(path.dirname(p), { recursive: true })
      fs.writeFileSync(p, text)
      return text
    }
    if (attempt >= 4) throw new Error(`${res.status} (${text.length} bytes) fetching ${url}`)
    await new Promise((r) => setTimeout(r, 4000 * attempt))
  }
}

async function partyNames(): Promise<Map<string, string>> {
  const names = new Map<string, string>()
  for (let page = 1; ; page++) {
    const json = JSON.parse(await getCached(`${IPU}/political_parties?page[size]=200&page[number]=${page}`, `parties-${page}.json`)) as { data: Json[] }
    for (const p of json.data) names.set(p.political_party_code as string, ((p.party_name as Json)?.en as string) ?? (p.political_party_code as string))
    if (json.data.length < 200) break
  }
  return names
}

/** "Committed Citizens (« Ciutadans compromesos »)" -> "Committed Citizens". */
function cleanName(name: string): string {
  return name
    .replace(/\s*\([^)]*[«»“”][^)]*\)/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

// Whole code segments only: a substring test would drop Italy's governing
// 'coalition_brothers_of_italy...' as 'others'.
const OTHER_CODE = /(^|[-_])(independents?|vacant|others?|non[-_]?partisans?|non[-_]party|unaffiliated|without[-_].*)([-_]|$)/i

async function latestElection(iso2: string): Promise<{ election: Json; chamber: string } | null> {
  for (const chamber of [`${iso2}-LC01`, `${iso2}-UC01`]) {
    const json = JSON.parse(await getCached(`${IPU}/elections/?filter=chamber:eq:${chamber}&sort=-election_date&page[size]=5`, `elections-${chamber}.json`)) as { data?: Json[] }
    // Latest election that actually reports seats per party.
    const withSeats = (json.data ?? []).find((e) => {
      const v = ((e.attributes as Json).seats_per_parties as Json | undefined)?.value
      return Array.isArray(v) ? v.length > 0 : !!v
    })
    if (withSeats) return { election: withSeats, chamber }
  }
  return null
}

function monthYear(iso: string): string {
  return new Date(iso).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })
}

function normalize(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim()
}

/** Does a Wikidata party label refer to this IPU party? Matches on the full
 *  name, the abbreviation in parentheses, or most of its significant words. */
function sameParty(wikidataLabel: string, ipuName: string): boolean {
  const a = normalize(wikidataLabel)
  const b = normalize(ipuName)
  if (!a || !b) return false
  if (a === b || b.includes(a) || a.includes(b.replace(/ \w+$/, ''))) return true
  const abbr = /\(([A-Za-z0-9-]{2,10})\)/.exec(ipuName)?.[1]?.toLowerCase()
  if (abbr && a.split(' ').includes(abbr)) return true
  const stop = new Set(['party', 'the', 'of', 'and', 'for', 'national', 'people', 'peoples', 'democratic', 'union', 'movement'])
  const wa = a.split(' ').filter((w) => w.length > 2 && !stop.has(w))
  const wb = new Set(b.split(' '))
  return wa.length > 0 && wa.filter((w) => wb.has(w)).length / wa.length >= 0.6
}

async function leaderParties(leaders: Record<string, { headOfState: string; headOfGovernment: string | null; headOfStateRole?: string; headOfGovernmentRole?: string | null }>): Promise<Map<string, string[]>> {
  // Party (or parties, over a career) of the leader who holds power.
  const powerName = (l: (typeof leaders)[string]) => (l.headOfGovernmentRole === 'power' ? l.headOfGovernment : l.headOfState)?.split(' & ')[0] ?? null
  const byName = new Map<string, string[]>()
  for (const [id, l] of Object.entries(leaders)) {
    const n = powerName(l)
    if (n) byName.set(n, [...(byName.get(n) ?? []), id])
  }
  const names = [...byName.keys()]
  const out = new Map<string, string[]>()
  for (let i = 0; i < names.length; i += 40) {
    const chunk = names.slice(i, i + 40)
    const query = `SELECT ?name ?partyLabel WHERE {
      VALUES ?name { ${chunk.map((n) => `"${n.replace(/"/g, '\\"')}"@en`).join(' ')} }
      ?person rdfs:label ?name; wdt:P31 wd:Q5; wdt:P102 ?party.
      SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
    }`
    const text = await getCached('https://query.wikidata.org/sparql?query=' + encodeURIComponent(query), `wd-leader-parties-${i}.json`)
    const rows = (JSON.parse(text) as { results: { bindings: Record<string, { value: string }>[] } }).results.bindings
    for (const r of rows) for (const id of byName.get(r.name.value) ?? []) out.set(id, [...(out.get(id) ?? []), r.partyLabel.value])
  }
  return out
}

async function main() {
  fs.mkdirSync(CACHE, { recursive: true })
  const entities = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/generated/entities.json'), 'utf8')) as Record<string, { name: string; cca2?: string; flagCode: string }>
  const leaders = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/data/leaders.json'), 'utf8'))
  const names = await partyNames()
  const leaderParty = await leaderParties(leaders)

  const out: Record<string, CountryParties> = {}
  const noData: string[] = []
  const unmatchedRuling: string[] = []
  for (const [id, e] of Object.entries(entities)) {
    if (NO_PARTIES[id]) {
      out[id] = { system: 'none', parties: [], note: NO_PARTIES[id] }
      continue
    }
    const summary = SYSTEM_SUMMARIES[id]
    if (summary) {
      out[id] = { system: 'summary', parties: summary.ruling ? [{ name: summary.ruling, seatShare: 0, ruling: true }] : [], note: summary.note }
      continue
    }
    const manual = MANUAL_SEATS[id]
    if (manual) {
      out[id] = {
        system: 'parties',
        parties: manual.seats.map(([name, n]) => ({ name, seatShare: Math.round((n / manual.total) * 1000) / 10, ruling: name === manual.ruling })),
        source: manual.source,
        ...(manual.note ? { note: manual.note } : {}),
      }
      continue
    }
    const iso2 = (e.cca2 ?? e.flagCode).toUpperCase()
    const found = await latestElection(iso2)
    if (!found) {
      noData.push(id)
      continue
    }
    const attrs = found.election.attributes as Json
    const raw = (attrs.seats_per_parties as Json).value
    // Seat counts come as numbers for some countries and strings for others.
    const rows = ((Array.isArray(raw) ? raw : [raw]) as { party: string; total_number_of_seats: number | string }[]).map((r) => ({ party: r.party, total_number_of_seats: Number(r.total_number_of_seats) || 0 }))
    const total = rows.reduce((s, r) => s + (r.total_number_of_seats ?? 0), 0)
    if (total <= 0) {
      noData.push(id)
      continue
    }
    const parties = rows
      .filter((r) => !OTHER_CODE.test(r.party) && r.total_number_of_seats > 0)
      .map((r) => ({ name: cleanName(names.get(r.party) ?? r.party), seatShare: Math.round((r.total_number_of_seats / total) * 1000) / 10, ruling: false }))
      .sort((a, b) => b.seatShare - a.seatShare)
      .slice(0, MAX_PARTIES)
    if (!parties.length) {
      noData.push(id)
      continue
    }
    const hasOverride = id in RULING_OVERRIDES
    const override = RULING_OVERRIDES[id]
    const labels = leaderParty.get(id) ?? []
    const ruling = hasOverride
      ? override === null
        ? null
        : parties.find((p) => normalize(p.name).includes(normalize(override)))
      : parties.find((p) => labels.some((l) => sameParty(l, p.name)))
    if (ruling) ruling.ruling = true
    else if (hasOverride && override !== null) throw new Error(`${id}: override "${override}" matches no party in [${parties.map((p) => p.name).join(' | ')}]`)
    else if (!hasOverride) {
      parties[0].ruling = true
      unmatchedRuling.push(`${id}: leader party ${JSON.stringify(labels)} not in [${parties.map((p) => p.name).join(' | ')}] -> using largest`)
    }
    const date = ((attrs.election_date as Json)?.value as Json)?.from as string | undefined
    out[id] = { system: 'parties', parties, source: `${date ? `${monthYear(date)} ` : ''}${found.chamber.endsWith('UC01') ? 'upper-house' : 'parliamentary'} election` }
  }
  const sorted = Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)))
  fs.writeFileSync(OUT, JSON.stringify(sorted, null, 2) + '\n')
  console.log(`Wrote ${Object.keys(sorted).length}/${Object.keys(entities).length} countries; no IPU seat data: ${noData.join(', ') || 'none'}`)
  console.log(`Ruling party not matched (${unmatchedRuling.length}):\n  ${unmatchedRuling.join('\n  ')}`)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
