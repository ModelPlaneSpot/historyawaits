import type { PoliticalParty, WorldEntity } from '@/domain/schemas'
import { registerNationUpgrade } from './core'
import { clamp, hash01 } from './ids'
import { politicalSystem } from './people'

/**
 * Where parties stand. The source data has names and seats but no ideology,
 * so positions are ESTIMATED: a hand-made list for well-known parties, words
 * in the name for the rest ("labour", "conservative", "green"), and close to
 * the middle where the name says nothing. The interface calls them estimates.
 */
// [pattern, economic left (0 right - 100 left), socially liberal, nationalist]
const KNOWN: [RegExp, number, number, number][] = [
  [/republican party \(gop|^republican party$/i, 22, 25, 70], [/^democratic party$/i, 62, 78, 35], [/likud/i, 30, 35, 78], [/yashar|beyachad/i, 45, 60, 55], [/democratim/i, 72, 85, 30], [/joint list|ra.am/i, 72, 45, 45], [/yisrael beiteinu/i, 28, 60, 80], [/otzma|religious zion/i, 28, 8, 98], [/torah|shas/i, 60, 8, 70],
  [/\(PP\)$|partido popular/i, 32, 36, 60], [/austrian people|\bÖVP\b/i, 34, 30, 60], [/swiss people|\bSVP\b/i, 20, 18, 88],
  [/\bAfD\b|alternative for germany/i, 22, 12, 92], [/\bCDU\b|\bCSU\b/i, 34, 40, 52], [/\bSPD\b.*|social democratic party \(spd\)/i, 68, 72, 32], [/national rally|\bRN\b/i, 48, 22, 92], [/ensemble/i, 36, 72, 38], [/new popular front/i, 85, 82, 22], [/brothers of italy|lega\b/i, 34, 18, 86], [/five star/i, 64, 58, 50], [/reform uk/i, 24, 22, 90], [/\bvox\b/i, 20, 12, 94], [/\bsumar\b/i, 85, 88, 20],
  [/bharatiya janata/i, 40, 22, 90], [/indian national congress/i, 64, 60, 45], [/liberal democratic party \(ldp\)/i, 36, 35, 66], [/sanseito/i, 36, 12, 94], [/ishin/i, 24, 48, 64], [/people power/i, 28, 30, 62], [/democratic party of korea/i, 62, 60, 48], [/fidesz/i, 45, 12, 90], [/tisza/i, 40, 50, 58], [/workers' party \(pt\)/i, 80, 65, 45], [/liberal party \(pl\)$/i, 25, 20, 78],
  [/morena/i, 76, 58, 66], [/freedom advances/i, 6, 45, 55], [/homeland force|peronis/i, 78, 62, 64], [/finns party|danish people|sweden democrats|vlaams belang|fpö|freedom party/i, 42, 15, 92], [/n-va|flemish alliance/i, 26, 42, 72], [/australian labor|labour party/i, 68, 70, 36], [/liberal national/i, 28, 38, 56], [/fianna|fine gael/i, 38, 58, 46], [/sinn f/i, 76, 72, 68], [/scottish national|esquerra|republican left/i, 70, 80, 58], [/justice and development|\bAKP\b/i, 42, 12, 82], [/\bCHP\b/i, 64, 70, 58], [/venstre\b/i, 28, 60, 46],
]
const WORDS: [RegExp, number, number, number][] = [
  [/communis|marxis|workers.? (?:left|party of)/i, 40, 5, 0], [/socialis/i, 28, 8, 0], [/labou?r|workers|trade union/i, 22, 6, 0], [/social democra/i, 18, 14, -6], [/\bleft\b|linke|izquierda/i, 30, 18, -8], [/green|ecolog/i, 18, 30, -20], [/progressi/i, 12, 18, -5],
  [/liberal|freedom|libert/i, -16, 14, 0], [/conservative|tory|traditional/i, -20, -24, 14], [/christian|islam|muslim|torah|catholic/i, -4, -28, 10], [/national|patriot|homeland|motherland|fatherland/i, -4, -12, 24], [/far right|right\b/i, -20, -25, 25], [/republican/i, -10, -8, 6], [/farmer|agrarian|peasant/i, 4, -12, 10], [/pirate/i, 4, 32, -15], [/people'?s/i, 5, -2, 4],
]

export function estimateIdeology(country: string, name: string): PoliticalParty['ideology'] {
  const jitter = (k: string) => (hash01(`${country}|${name}|${k}`) - 0.5) * 12
  const known = KNOWN.find(([re]) => re.test(name))
  const v = known ? [known[1], known[2], known[3]] : [50 + jitter('e'), 50 + jitter('s'), 50 + jitter('n')]
  if (!known) for (const [re, a, b, c] of WORDS) if (re.test(name)) { v[0] += a; v[1] += b; v[2] += c }
  const f = (x: number) => Math.round(clamp(x, 2, 98))
  return { economicLeft: f(v[0]), socialLiberal: f(v[1]), nationalism: f(v[2]) }
}

export function ideologyDistance(a: PoliticalParty, b: PoliticalParty): number {
  // Mainstream parties avoid governing with the far right, and it with them.
  const far = (p: PoliticalParty) => p.ideology.nationalism > 84
  const wall = far(a) !== far(b) && Math.min(a.ideology.nationalism, b.ideology.nationalism) < 72 ? 60 : 0
  return wall + Math.abs(a.ideology.economicLeft - b.ideology.economicLeft) + Math.abs(a.ideology.socialLiberal - b.ideology.socialLiberal) + Math.abs(a.ideology.nationalism - b.ideology.nationalism) * 0.6
}

/** "centre-left", "right-wing"... for the interface. */
export function leaning(p: PoliticalParty): string {
  const v = p.ideology.economicLeft
  return v >= 75 ? 'left' : v >= 58 ? 'centre-left' : v > 42 ? 'centre' : v > 25 ? 'centre-right' : 'right'
}

registerNationUpgrade(13, (_s, e: WorldEntity, n) => {
  for (const p of e.parties) {
    const i = p.ideology
    if (i.economicLeft === 50 && i.socialLiberal === 50 && i.nationalism === 50) p.ideology = estimateIdeology(e.id, p.name)
  }
  // The data names only the leading party. A parliamentary government needs
  // the support of a majority: add the parties closest to it.
  const pol = n.politics
  const lead = e.parties.find((p) => p.id === e.government.rulingPartyId)
  if (!lead || e.government.type !== 'democracy' || politicalSystem(e) === 'presidential' || pol.coalition.length > 1) return
  let held = pol.seats[lead.id] ?? 0
  for (const p of e.parties.filter((x) => x.id !== lead.id && (pol.seats[x.id] ?? 0) >= 1).sort((a, b) => ideologyDistance(lead, a) - ideologyDistance(lead, b))) {
    if (held > 50) break
    pol.coalition.push(p.id)
    held += pol.seats[p.id]
  }
})
