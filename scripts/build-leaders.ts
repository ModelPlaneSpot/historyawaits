/**
 * Builds scripts/data/leaders.json -- every country's head of state and head
 * of government, with titles -- which generate-baseline-data.ts reads. Starts
 * from Wikidata (CC0) officeholders on January 1, 2026, then applies two
 * reviewed correction lists below: MANUAL_OVERRIDES (vandalized, stale or
 * missing Wikidata entries) and CURRENT_LEADERS (changes during 2026 -- the
 * game starts with current officeholders). Edit those lists, not the JSON.
 *
 *   npm run gen:leaders   (then npm run gen:data)
 */
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
const OUT = process.env.LEADERS_OUT ?? path.join(ROOT, 'scripts/data/leaders.json')
// LEADERS_DATE=2026-12-22 compares against another date (e.g. today).
const START_DATE = process.env.LEADERS_DATE ? `${process.env.LEADERS_DATE}T00:00:00Z` : '2026-01-01T00:00:00Z'
const UA = 'HistoryAwaitsDataBuild/1.0 (offline game data pipeline; https://github.com/ModelPlaneSpot/historyawaits)'

/** Game entities without an ISO code of their own in Wikidata, or where the
 *  game's entity is a specific Wikidata item (Western Sahara is played as the
 *  Sahrawi Arab Democratic Republic). */
const QID_FOR: Record<string, string> = {
  TWN: 'Q865',
  XKX: 'Q1246',
  PSE: 'Q219060',
  // GAZ (Gaza, governed by Hamas) has no Wikidata head-of-state item: see MANUAL_OVERRIDES.
  ESH: 'Q40362',
  SOL: 'Q34754',
  CYN: 'Q23681',
}

/** How much real power an office carries:
 *  power -- holds executive power; shared -- real but secondary power (a
 *  prime minister under a strong president, a semi-presidential president);
 *  mostly_ceremonial -- formal reserve powers, rarely used; ceremonial --
 *  symbolic (constitutional monarchs, Israel's president). */
export type PowerRole = 'power' | 'shared' | 'mostly_ceremonial' | 'ceremonial'

export interface Leader {
  headOfState: string
  headOfStateTitle: string | null
  headOfGovernment: string | null
  headOfGovernmentTitle: string | null
  headOfStateRole?: PowerRole
  headOfGovernmentRole?: PowerRole | null
  /** Where real power differs from what the offices suggest. */
  powerNote?: string | null
}

/** Who holds power, by constitutional system and practice. Countries with
 *  no separate head of government: the head of state holds power (unless
 *  listed under a ceremonial group with a note). Countries with both and
 *  not listed here: the head of state holds power and the head of
 *  government shares it (presidential/executive systems with a PM). */
const CEREMONIAL_HEAD_OF_STATE = [
  // Constitutional monarchies.
  'GBR', 'CAN', 'AUS', 'NZL', 'JAM', 'BHS', 'BLZ', 'ATG', 'GRD', 'KNA', 'LCA', 'VCT', 'PNG', 'SLB', 'TUV',
  'SWE', 'JPN', 'ESP', 'NLD', 'BEL', 'DNK', 'NOR', 'LUX', 'KHM', 'LSO',
  // Parliamentary republics with figurehead presidents.
  'ISR', 'IRL', 'IND', 'GRC', 'MLT', 'SVN', 'EST', 'ALB', 'BGD', 'NPL', 'TTO', 'DMA', 'BRB', 'VUT', 'WSM', 'FJI', 'ETH', 'MUS', 'ARM', 'GEO', 'TGO',
]
const MOSTLY_CEREMONIAL_HEAD_OF_STATE = [
  'DEU', 'ITA', 'AUT', 'CZE', 'SVK', 'HUN', 'LVA', 'MKD', 'MNE', 'XKX', 'HRV', 'BGR', 'ISL', 'IRQ', 'PAK', 'SGP', 'MYS', 'THA', 'AND', 'CPV',
  'CHE', 'SMR',
]
/** Head of state shares real power; the head of government leads. */
const SHARED_HEAD_OF_STATE = ['POL', 'LTU', 'FIN', 'PRT', 'ROU', 'MDA', 'MNG', 'TLS', 'LBN', 'LIE', 'TON', 'BTN', 'CYN', 'STP', 'LBY', 'BIH', 'SAU']

const POWER_NOTES: Record<string, string> = {
  CHN: "Xi Jinping's power comes from leading the Communist Party (General Secretary) and the military, more than from the presidency.",
  VNM: 'Real power lies with the Communist Party leadership, headed by its General Secretary.',
  LAO: 'Real power lies with the ruling Lao People’s Revolutionary Party, which the president leads.',
  CUB: 'The Communist Party of Cuba is the leading force of state and society.',
  PRK: 'Kim Jong-un rules as leader of the Workers’ Party, the state and the military.',
  IRN: 'The Supreme Leader has the final say on all major policy, the military and the judiciary; the president runs the government under him.',
  AFG: 'The Taliban’s Supreme Leader rules by decree; the prime minister runs day-to-day government.',
  SAU: 'Crown Prince and Prime Minister Mohammed bin Salman runs the country day to day.',
  SRB: 'The presidency is limited on paper, but Aleksandar Vučić is the dominant political figure.',
  GEO: 'Bidzina Ivanishvili, founder of the ruling Georgian Dream party, is widely seen as holding real power without any office.',
  PAK: 'The military remains highly influential in politics.',
  THA: 'The monarchy is constitutional but highly influential, and protected by strict lèse-majesté laws.',
  CHE: 'Executive power is held collectively by the seven-member Federal Council; the president chairs it for one year.',
  SMR: 'The two Captains Regent serve six-month terms; the Congress of State runs the government.',
  BIH: 'Power is split between a three-member rotating Presidency and a Council of Ministers, under international oversight.',
  LBN: 'Power is shared under a confessional system: a Maronite president, Sunni prime minister and Shia speaker.',
  MMR: 'The military junta rules; the prime minister answers to it.',
  RUS: 'The president dominates; the prime minister runs the economy and government.',
  HTI: 'With no president since the transitional council ended, the prime minister leads the state.',
}

function powerRoles(id: string, hasGovernment: boolean): Pick<Leader, 'headOfStateRole' | 'headOfGovernmentRole' | 'powerNote'> {
  const note = POWER_NOTES[id] ?? null
  if (CEREMONIAL_HEAD_OF_STATE.includes(id)) return { headOfStateRole: 'ceremonial', headOfGovernmentRole: hasGovernment ? 'power' : null, powerNote: note }
  if (MOSTLY_CEREMONIAL_HEAD_OF_STATE.includes(id)) return { headOfStateRole: 'mostly_ceremonial', headOfGovernmentRole: hasGovernment ? 'power' : null, powerNote: note }
  if (SHARED_HEAD_OF_STATE.includes(id)) return { headOfStateRole: 'shared', headOfGovernmentRole: hasGovernment ? 'power' : null, powerNote: note }
  return { headOfStateRole: 'power', headOfGovernmentRole: hasGovernment ? 'shared' : null, powerNote: note }
}

/** Hand corrections (same shape), applied last: Wikidata entries that were
 *  vandalized, stale (a successor not yet recorded, or a past officeholder
 *  with no end date), mislabeled, or missing, as reviewed for the game's
 *  January 1, 2026 start. A null field clears it (e.g. presidential systems
 *  where Wikidata still lists an ex-president as head of government). */
const MANUAL_OVERRIDES: Record<string, Partial<Leader>> = {
  GAZ: { headOfState: 'Hamas leadership council', headOfStateTitle: 'De facto governing authority of Gaza', headOfGovernment: null, headOfGovernmentTitle: null },
  // Missing from the query (Wikidata models these items differently).
  DNK: { headOfState: 'Frederik X', headOfStateTitle: 'King of Denmark', headOfGovernment: 'Mette Frederiksen', headOfGovernmentTitle: 'Prime Minister of Denmark' },
  MEX: { headOfState: 'Claudia Sheinbaum', headOfStateTitle: 'President of Mexico', headOfGovernment: null, headOfGovernmentTitle: null },
  VEN: { headOfState: 'Nicolás Maduro', headOfStateTitle: 'President of Venezuela', headOfGovernment: null, headOfGovernmentTitle: null },
  // Vandalized.
  GUY: { headOfGovernment: 'Mark Phillips', headOfGovernmentTitle: 'Prime Minister of Guyana' },
  TUV: { headOfGovernment: 'Feleti Teo' },
  // Missing head of government.
  MAR: { headOfGovernment: 'Aziz Akhannouch', headOfGovernmentTitle: 'Head of Government of Morocco' },
  CYP: { headOfStateTitle: 'President of Cyprus' },
  SWZ: { headOfStateTitle: 'King of Eswatini', headOfGovernment: 'Russell Dlamini', headOfGovernmentTitle: 'Prime Minister of Eswatini' },
  // Stale: a successor took office before 2026.
  THA: { headOfGovernment: 'Anutin Charnvirakul' },
  NPL: { headOfGovernment: 'Sushila Karki', headOfGovernmentTitle: 'Interim Prime Minister of Nepal' },
  VUT: { headOfGovernment: 'Jotham Napat' },
  WSM: { headOfGovernment: 'Laʻauli Leuatea Schmidt' },
  KWT: { headOfGovernment: 'Ahmad Al-Abdullah Al-Sabah' },
  MUS: { headOfGovernment: 'Navin Ramgoolam' },
  COD: { headOfGovernment: 'Judith Suminwa' },
  BFA: { headOfGovernment: 'Rimtalba Jean Emmanuel Ouédraogo' },
  BDI: { headOfGovernment: 'Nestor Ntahontuye' },
  BRB: { headOfState: 'Jeffrey Bostic' },
  SDN: { headOfStateTitle: 'Chairman of the Transitional Sovereignty Council', headOfGovernment: 'Kamil Idris' },
  MMR: { headOfState: 'Min Aung Hlaing', headOfStateTitle: 'Acting President of Myanmar', headOfGovernment: 'Nyo Saw', headOfGovernmentTitle: 'Prime Minister of Myanmar' },
  GNB: { headOfState: "Horta N'Tam", headOfStateTitle: 'Transitional President of Guinea-Bissau', headOfGovernment: 'Ilídio Vieira Té' },
  IRQ: { headOfState: 'Abdul Latif Rashid' },
  // Ex-presidents left listed as head of government in presidential systems.
  GHA: { headOfGovernment: null, headOfGovernmentTitle: null },
  MWI: { headOfGovernment: null, headOfGovernmentTitle: null },
  ZMB: { headOfGovernment: null, headOfGovernmentTitle: null },
  GAB: { headOfGovernment: null, headOfGovernmentTitle: null },
  // Wrong person for the role, or wrong title.
  SRB: { headOfState: 'Aleksandar Vučić', headOfStateTitle: 'President of Serbia' },
  VNM: { headOfState: 'Lương Cường' },
  IRN: { headOfStateTitle: 'Supreme Leader of Iran' },
  LKA: { headOfGovernmentTitle: 'Prime Minister of Sri Lanka' },
  BGD: { headOfGovernmentTitle: 'Chief Adviser of Bangladesh' },
  ATG: { headOfStateTitle: 'King of Antigua and Barbuda' },
  JAM: { headOfStateTitle: 'King of Jamaica' },
  CHE: { headOfState: 'Guy Parmelin', headOfStateTitle: 'President of the Swiss Confederation (2026)' },
  AND: { headOfState: 'Emmanuel Macron & Josep-Lluís Serrano Pentinat', headOfStateTitle: 'Co-Princes of Andorra' },
  NIC: { headOfState: 'Daniel Ortega & Rosario Murillo', headOfStateTitle: 'Co-Presidents of Nicaragua' },
  // Heads of government missing from Wikidata's statements.
  ITA: { headOfGovernment: 'Giorgia Meloni', headOfGovernmentTitle: 'President of the Council of Ministers of Italy' },
  SAU: { headOfGovernment: 'Mohammed bin Salman', headOfGovernmentTitle: 'Prime Minister of Saudi Arabia' },
  SEN: { headOfGovernment: 'Ousmane Sonko', headOfGovernmentTitle: 'Prime Minister of Senegal' },
  KOR: { headOfGovernment: 'Kim Min-seok', headOfGovernmentTitle: 'Prime Minister of South Korea' },
  TCD: { headOfGovernment: 'Allah-Maye Halina', headOfGovernmentTitle: 'Prime Minister of Chad' },
  UZB: { headOfGovernment: 'Abdulla Aripov', headOfGovernmentTitle: 'Prime Minister of Uzbekistan' },
}

/** The game starts with *current* officeholders (the owner's decision,
 *  December 2026), not strictly those of January 1, 2026: these are the
 *  changes during 2026, from the owner's reviewed list. Applied after
 *  MANUAL_OVERRIDES. Kept as-is where that list said "verify": Morocco,
 *  Romania, Ukraine, the UK, Mongolia's president; Costa Rica's 2026
 *  president-elect is filled in. Barbados keeps Jeffrey Bostic (president
 *  since Nov 30, 2025; the list had his predecessor). */
const CURRENT_LEADERS: Record<string, Partial<Leader>> = {
  BEN: { headOfState: 'Romuald Wadagni' },
  CPV: { headOfGovernment: 'Francisco Carvalho' },
  GNB: { headOfState: 'Horta Inta-A Na Man' },
  MDG: { headOfGovernment: 'Mamitiana Rajaonarison' },
  SEN: { headOfGovernment: 'Ahmadou Al Aminou Lo' },
  BGD: { headOfState: 'Mirza Fakhrul Islam Alamgir', headOfStateTitle: 'President of Bangladesh', headOfGovernment: 'Tarique Rahman', headOfGovernmentTitle: 'Prime Minister of Bangladesh' },
  IRN: { headOfState: 'Mojtaba Khamenei' },
  IRQ: { headOfState: 'Nizar Amidi', headOfGovernment: 'Ali al-Zaidi' },
  KOR: { headOfGovernment: 'Han Seong-sook' },
  LAO: { headOfGovernment: 'Saleumxay Kommasith' },
  MNG: { headOfGovernment: 'Nyam-Osoryn Uchral' },
  NPL: { headOfGovernment: 'Balendra Shah', headOfGovernmentTitle: 'Prime Minister of Nepal' },
  VNM: { headOfState: 'Tô Lâm', headOfGovernment: 'Lê Minh Hưng' },
  YEM: { headOfStateTitle: 'Chairman of the Presidential Leadership Council', headOfGovernment: 'Shaya al-Zindani' },
  BGR: { headOfState: 'Iliana Iotova', headOfGovernment: 'Rumen Radev' },
  HUN: { headOfState: 'András Baka', headOfGovernment: 'Péter Magyar' },
  LVA: { headOfGovernment: 'Andris Kulbergs' },
  LTU: { headOfGovernment: 'Mindaugas Sinkevičius' },
  MDA: { headOfGovernment: 'Vasile Tofan' },
  NLD: { headOfState: 'Willem-Alexander', headOfGovernment: 'Rob Jetten' },
  PRT: { headOfState: 'António José Seguro' },
  SMR: { headOfState: 'Gerardo Giovagnoli & William Casali', headOfStateTitle: 'Captains Regent of San Marino' },
  SVN: { headOfGovernment: 'Janez Janša' },
  HTI: { headOfState: 'Alix Didier Fils-Aimé', headOfStateTitle: 'Prime Minister of Haiti (acting head of government)', headOfGovernment: null, headOfGovernmentTitle: null },
  HND: { headOfState: 'Nasry Asfura' },
  CRI: { headOfState: 'Laura Fernández' },
  CHL: { headOfState: 'José Antonio Kast' },
  COL: { headOfState: 'Abelardo de la Espriella' },
  PER: { headOfState: 'Keiko Fujimori' },
  VEN: { headOfState: 'Delcy Rodríguez', headOfStateTitle: 'Acting President of Venezuela' },
  FJI: { headOfState: 'Naiqama Lalabalavu' },
  SLB: { headOfGovernment: 'Matthew Wale' },
  // Common English names, as in the owner's list.
  THA: { headOfState: 'Maha Vajiralongkorn' },
  BHR: { headOfState: 'Hamad bin Isa Al Khalifa', headOfGovernment: 'Salman bin Hamad Al Khalifa' },
  BLR: { headOfState: 'Alexander Lukashenko' },
  BRN: { headOfState: 'Hassanal Bolkiah' },
  // Verified against news reports, December 2026 (changes neither the owner's
  // list nor the earlier pass had).
  ISR: { headOfGovernment: 'Gadi Eisenkot' }, // sworn in Dec 10, 2026
  GBR: { headOfGovernment: 'Andy Burnham' }, // Jul 20, 2026
  NOR: { headOfState: 'Haakon VIII' }, // Harald V died Aug 28, 2026
  PRY: { headOfState: 'Pedro Alliana' }, // Peña impeached, Nov 2026
  EST: { headOfState: 'Ülle Madise' }, // took office Oct 12, 2026
  XKX: { headOfState: 'Justina Shiroka Pula', headOfGovernment: 'Albin Kurti' }, // Oct / Sep 2026
  MAR: { headOfGovernment: 'Fatima Ezzahra El Mansouri' }, // Sep 29, 2026
  ROU: { headOfGovernment: 'Luca Niculescu' }, // Oct 20, 2026
  UKR: { headOfGovernment: 'Serhii Koretskyi' }, // Jul 16, 2026
  BIH: { headOfState: 'Željka Cvijanović & Denis Bećirović & Darijana Filipović' }, // took office Nov 16, 2026
}

type Row = Record<string, string>

async function sparql(query: string): Promise<Row[]> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await sparqlOnce(query)
    } catch (err) {
      // Wikidata's query service has transient 502/503/429s; back off and retry.
      if (attempt >= 5 || !/Wikidata (429|5\d\d)/.test(String(err))) throw err
      await new Promise((r) => setTimeout(r, 5000 * attempt))
    }
  }
}

async function sparqlOnce(query: string): Promise<Row[]> {
  // POST: the query lists ~200 country codes, too long for a GET URL.
  const res = await fetch('https://query.wikidata.org/sparql', {
    method: 'POST',
    headers: { Accept: 'application/sparql-results+json', 'User-Agent': UA, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `query=${encodeURIComponent(query)}`,
  })
  if (!res.ok) {
    const body = await res.text()
    // The server echoes the whole query first; the cause is at the end.
    throw new Error(`Wikidata ${res.status}: ${body.slice(body.lastIndexOf('Exception') - 200)}`)
  }
  const json = (await res.json()) as { results: { bindings: Record<string, { value: string }>[] } }
  return json.results.bindings.map((b) => Object.fromEntries(Object.entries(b).map(([k, v]) => [k, v.value])))
}

function inOffice(r: Row): boolean {
  if (r.start && r.start > START_DATE) return false
  if (r.end && r.end <= START_DATE) return false
  return true
}

/** Several statements can look "in office": genuine co-heads (Andorra's two
 *  co-princes, San Marino's two Captains Regent) and stale entries missing
 *  an end date. Keep explicitly dated terms covering the start date; else
 *  the most recent start; preferred-rank statements first. */
function pick(rows: Row[]): Row[] {
  const live = rows.filter(inOffice)
  if (live.length <= 1) return live
  const preferred = live.filter((r) => r.rank.endsWith('PreferredRank'))
  const pool = preferred.length ? preferred : live
  const dated = pool.filter((r) => r.start && r.end)
  if (dated.length) return dated
  const latest = pool.reduce((m, r) => ((r.start ?? '') > m ? (r.start ?? '') : m), '')
  return pool.filter((r) => (r.start ?? '') === latest)
}

function names(rows: Row[]): string | null {
  const unique = [...new Set(rows.map((r) => r.personLabel))].filter((n) => !/^Q\d+$/.test(n))
  return unique.length ? unique.join(' & ') : null
}

async function main() {
  const entities = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/generated/entities.json'), 'utf8')) as Record<string, { name: string }>
  const ids = Object.keys(entities)
  const isoIds = ids.filter((id) => !QID_FOR[id])
  // One role and ~40 countries per query: all at once times out on Wikidata.
  const roles = [
    { role: 'state', prop: 'P35', officeProp: 'P1906' },
    { role: 'government', prop: 'P6', officeProp: 'P1313' },
  ]
  const chunks: string[][] = []
  for (let i = 0; i < isoIds.length; i += 40) chunks.push(isoIds.slice(i, i + 40))
  const rows: Row[] = []
  for (const { role, prop, officeProp } of roles) {
    for (const [i, chunk] of [...chunks, []].entries()) {
      // The last pass (empty chunk) covers the entities matched by QID.
      const countries =
        i < chunks.length
          ? `VALUES ?id { ${chunk.map((c) => `"${c}"`).join(' ')} } ?country wdt:P298 ?id; wdt:P31 wd:Q3624078.`
          : `VALUES (?id ?country) { ${Object.entries(QID_FOR).map(([id, q]) => `("${id}" wd:${q})`).join(' ')} }`
      const query = `SELECT ?id ?person ?personLabel ?officeLabel ?start ?end ?rank WHERE {
        ${countries}
        ?country p:${prop} ?st. ?st ps:${prop} ?person; wikibase:rank ?rank.
        FILTER(?rank != wikibase:DeprecatedRank)
        OPTIONAL { ?country wdt:${officeProp} ?office }
        OPTIONAL { ?st pq:P580 ?start }
        OPTIONAL { ?st pq:P582 ?end }
        SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
      }`
      for (const r of await sparql(query)) rows.push({ ...r, role })
    }
  }
  const out: Record<string, Leader> = {}
  const missing: string[] = []
  for (const id of ids) {
    const mine = rows.filter((r) => r.id === id)
    const state = pick(mine.filter((r) => r.role === 'state'))
    const gov = pick(mine.filter((r) => r.role === 'government'))
    const headOfState = names(state)
    const headOfGovernment = names(gov)
    if (!headOfState && !headOfGovernment) {
      missing.push(id)
      continue
    }
    out[id] = {
      headOfState: headOfState ?? headOfGovernment!,
      headOfStateTitle: state[0]?.officeLabel ?? null,
      // Same person in both roles (US, most presidential systems): list once.
      headOfGovernment: headOfGovernment && headOfGovernment !== headOfState ? headOfGovernment : null,
      headOfGovernmentTitle: headOfGovernment && headOfGovernment !== headOfState ? (gov[0]?.officeLabel ?? null) : null,
    }
  }
  // LEADERS_RAW=1: plain Wikidata, for auditing the correction lists.
  const raw = !!process.env.LEADERS_RAW
  if (!raw) for (const [id, o] of Object.entries(MANUAL_OVERRIDES)) out[id] = { ...out[id], ...o } as Leader
  if (!raw) for (const [id, o] of Object.entries(CURRENT_LEADERS)) out[id] = { ...out[id], ...o } as Leader
  for (const [id, l] of Object.entries(out)) Object.assign(l, powerRoles(id, !!l.headOfGovernment))
  // Wikidata names monarchs encyclopedia-style ("Harald V of Norway",
  // "Albert II, Prince of Monaco"); the panel already shows the title.
  for (const l of Object.values(out)) {
    if (/king|queen|monarch|prince|sultan|emir|grand duke|emperor|yang di-pertuan/i.test(l.headOfStateTitle ?? '')) {
      l.headOfState = l.headOfState.replace(/,\s*(Crown )?(Prince|Grand Duke|Princess) of .+$/, '').replace(/ of [A-Z][^&]*$/, '')
    }
  }
  // Wikidata office labels are sometimes lowercase ("president of Germany").
  const cap = (t: string | null) => (t ? t[0].toUpperCase() + t.slice(1) : t)
  for (const l of Object.values(out)) {
    l.headOfStateTitle = cap(l.headOfStateTitle)
    l.headOfGovernmentTitle = cap(l.headOfGovernmentTitle)
  }
  const sorted = Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)))
  fs.writeFileSync(OUT, JSON.stringify(sorted, null, 2) + '\n')
  console.log(`Wrote ${Object.keys(sorted).length}/${ids.length} countries to ${OUT}; none found for: ${missing.join(', ') || 'none'}`)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
