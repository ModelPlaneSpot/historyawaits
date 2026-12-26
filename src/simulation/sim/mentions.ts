import type { WorldState } from '@/domain/schemas'
import { levenshtein } from '@/command/fuzzyMatch'

/**
 * Countries as people really name them: "Chinese goods", "the French
 * president", "our embassy in Moscow", "call Macron". Turns those words into
 * the country's own name so every reader of plain text can find it.
 */
const PEOPLES: Record<string, string> = {
  french: 'FRA', german: 'DEU', germans: 'DEU', chinese: 'CHN', turkish: 'TUR', turks: 'TUR', polish: 'POL', poles: 'POL', dutch: 'NLD', holland: 'NLD', british: 'GBR', english: 'GBR', england: 'GBR', scottish: 'GBR', spanish: 'ESP',
  danish: 'DNK', danes: 'DNK', swedish: 'SWE', swedes: 'SWE', finnish: 'FIN', finns: 'FIN', greek: 'GRC', greeks: 'GRC', swiss: 'CHE', irish: 'IRL', norwegian: 'NOR', norwegians: 'NOR', ukrainian: 'UKR', ukrainians: 'UKR', italian: 'ITA', italians: 'ITA',
  portuguese: 'PRT', belgian: 'BEL', czech: 'CZE', hungarian: 'HUN', austrian: 'AUT', romanian: 'ROU', bulgarian: 'BGR', serbian: 'SRB', serbs: 'SRB', croatian: 'HRV', slovak: 'SVK', slovene: 'SVN', icelandic: 'ISL', american: 'USA', americans: 'USA',
  russian: 'RUS', russians: 'RUS', japanese: 'JPN', korean: 'KOR', indian: 'IND', pakistani: 'PAK', iranian: 'IRN', iraqi: 'IRQ', israeli: 'ISR', israelis: 'ISR', palestinian: 'PSE', palestinians: 'PSE', egyptian: 'EGY', saudi: 'SAU', saudis: 'SAU', syrian: 'SYR', lebanese: 'LBN',
  canadian: 'CAN', mexican: 'MEX', brazilian: 'BRA', argentine: 'ARG', argentinian: 'ARG', chilean: 'CHL', peruvian: 'PER', colombian: 'COL', venezuelan: 'VEN', cuban: 'CUB', australian: 'AUS', vietnamese: 'VNM', thai: 'THA', filipino: 'PHL', philippine: 'PHL', indonesian: 'IDN', malaysian: 'MYS',
  taiwanese: 'TWN', afghan: 'AFG', afghans: 'AFG', kazakh: 'KAZ', uzbek: 'UZB', belarusian: 'BLR', georgian: 'GEO', armenian: 'ARM', azeri: 'AZE', nigerian: 'NGA', kenyan: 'KEN', ethiopian: 'ETH', algerian: 'DZA', moroccan: 'MAR', libyan: 'LBY', tunisian: 'TUN', sudanese: 'SDN', somali: 'SOM', burmese: 'MMR', burma: 'MMR', yemeni: 'YEM', cypriot: 'CYP',
}
/** Movements and leaders that stand for a country. */
const ALIASES: [RegExp, string][] = [[/\b(?:the )?(?:houthis?|houti|huthis?)\b/gi, 'YEM'], [/\bkim jong[- ]?un\b/gi, 'PRK'], [/\b(?:the )?taliban\b/gi, 'AFG'], [/\bhe[zs]bollah\b/gi, 'LBN'], [/\bthe (?:kremlin|soviets?)\b/gi, 'RUS'], [/\b(?:the )?white house\b/gi, 'USA'], [/\bpalestine\b/gi, 'PSE']]
/** Languages and faiths share these words: "make German the only language". */
const NOT_A_COUNTRY = /\b(?:languages?|speak\w*|lessons|orthodox|state religion)\b/i
const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The text with peoples, capitals (`places`) and leaders written as country names. */
export function nameCountries(world: WorldState, text: string, me: string, places = false): string {
  let t = text
  for (const [re, id] of ALIASES) if (id !== me && world.entities[id]) t = t.replace(re, world.entities[id].name)
  if (!NOT_A_COUNTRY.test(t)) {
    t = t.replace(/[\p{L}]+(?:'s)?/gu, (w) => {
      const id = PEOPLES[plain(w).replace(/'s$/, '')]
      return id && id !== me && world.entities[id] ? world.entities[id].name : w
    })
  }
  const low = plain(t)
  for (const e of Object.values(world.entities)) {
    if (e.id === me || e.kind !== 'country') continue
    const g = e.government
    for (const leader of [g.headOfGovernment, g.headOfState]) {
      const last = leader ? plain(leader).split(/\s+/).slice(-1)[0] : ''
      if (last.length < 4 || !low.includes(last) || !new RegExp(`\\b${escaped(last)}\\b`).test(low)) continue
      // Only a name written as one, or after a word such as "president".
      const m = t.match(new RegExp(`(?:\\b(?:president|chancellor|king|queen|prime minister|premier|leader|minister)\\s+)?(?:\\p{Lu}[\\p{L}.-]+\\s+)*[\\p{L}]*`, 'u')) && plain(t).match(new RegExp(`(?:(?:president|chancellor|king|queen|prime minister|premier|leader)\\s+)?(?:${escaped(plain(leader!))}|${escaped(last)})\\b`))
      if (m && m.index != null && plain(t).length === t.length) { t = t.slice(0, m.index) + e.name + t.slice(m.index + m[0].length); break }
    }
    const cap = places ? (e.capital ?? '').replace(/,?\s*D\.C\.$/, '') : ''
    if (cap.length > 3 && !low.includes(plain(e.name)) && new RegExp(`\\b${escaped(plain(cap))}\\b`).test(low)) t = t.replace(new RegExp(`\\b${escaped(cap)}(?:,?\\s*D\\.?C\\.?)?(?=\\W|$)`, 'i'), e.name)
  }
  return t
}

// ----------------------------------------------------------------- spelling
const WORDS = new Set(('increase decrease reduce raise lower budget defence defense military spending education healthcare health welfare pensions pension taxes tax sanctions sanction tariff tariffs embargo trade agreement treaty alliance peace attack invade declare mobilize troops soldiers army navy weapons nuclear missiles aircraft fighter fighters tanks ships artillery drones submarine '
  + 'build establish create launch develop research invest investment support condemn threaten recognize apologize insult visit invite annex occupy withdraw return independence government parliament election elections minister cabinet constitution opposition protest protests protesters police corruption crime prisons borders border immigration immigrants refugees '
  + 'economy inflation unemployment interest rates central bank money billion million trillion percent euros dollars infrastructure railway railways highway highways hospital hospitals schools school university universities housing climate environment energy renewable solar abortion marijuana cannabis marriage religion internet media censor legalize abolish nationalize privatize '
  + 'subsidize intelligence sabotage embassy ambassador diplomats expel organization summit conference space satellite station program programme minimum retirement conscription corporate income wealth property citizens country countries people peacekeepers humanitarian assistance reparations surrender ceasefire offensive overthrow prisoners policy policies states state people water flood forest animals animal women children students'
).split(' '))
const SHORT: Record<string, string> = { deel: 'deal', bild: 'build', biuld: 'build', atak: 'attack', trad: 'trade', taks: 'tax', tanx: 'tanks', armi: 'army', wich: 'which', giv: 'give', giev: 'give', mony: 'money', moeny: 'money', dela: 'deal', peac: 'peace', nort: 'north', suth: 'south' }
/** Corrects misspelled order words; names of places are left alone. */
export function respell(text: string, known: (word: string) => boolean): string {
  return text.replace(/\b[a-z]{4}\b/gi, (w) => (known(w.toLowerCase()) ? w : SHORT[w.toLowerCase()] ?? w)).replace(/[A-Za-z]{5,}/g, (w) => {
    const low = w.toLowerCase()
    if (WORDS.has(low) || known(low)) return w
    let best = ''
    let dist = low.length >= 8 ? 3 : 2
    for (const c of WORDS) {
      if (Math.abs(c.length - low.length) >= dist || c[0] !== low[0]) continue
      const d = levenshtein(low, c)
      if (d < dist) { dist = d; best = c }
    }
    return best || w
  })
}
