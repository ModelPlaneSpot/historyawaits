import type { Chat, ChatSubject, ChatTopic, WorldState } from '@/domain/schemas'
import { countriesIn } from '../../validators/diplomacyActions'
import { nameCountries } from '../mentions'
import { groupTerritory } from '../talkPartners'
import { COMPLAINT, INTERESTS, WHY } from './account'
import { activeMembers } from './store'

/** What a message is about, read from its words and the state of the world. */
export interface Matter extends ChatTopic {
  /** Members spoken to by name. */
  addressed: string[]
  /** Other countries named. */
  named: string[]
  ask: 'question' | 'proposal' | 'accusation' | 'praise' | 'thanks' | 'greeting' | 'threat' | 'complaint' | 'why' | 'statement'
  /** "What does each of you think?" */
  everyone: boolean
  /** "I want to hear those who have not spoken yet." */
  rest: boolean
  /** Asked for a view or an idea, not for a yes or no. */
  open: boolean
  /** The subject was named in this message, not carried over. */
  fresh: boolean
}

const SUBJECTS: [RegExp, ChatSubject][] = [
  [/\bsanction|\bembargo/i, 'sanctions'],
  [/\bnuclear|\batomic|\bwarheads?|\bproliferation|\bnukes?/i, 'nuclear'],
  [/\bclimate|\bemission|\bglobal warming|\bcarbon|\brenewable/i, 'climate'],
  [/\bwars?\b|\binvasion|\binvad|\bfighting|\bcease\s*-?fire|\bfront ?line|\boffensive\b|\bpeace\b|\btruce/i, 'war'],
  [/\bterror|\bextremis|\bjihad/i, 'terror'],
  [/\brefugee|\bmigra|\basylum/i, 'migration'],
  [/\bpandemic|\bepidemic|\bvirus|\bvaccin|\bdisease|\bpublic health/i, 'health'],
  [/\bdisarm|\barms (?:control|race|limit)|\bmissiles?\b|\bmilitary (?:spending|budget|build)/i, 'arms'],
  [/\benergy\b|\boil\b|\bnatural gas\b|\bgas (?:supply|supplies|price|pipeline)|\bpipeline|\bopec/i, 'energy'],
  [/\btariff|\bfree trade|\btrade\b|\bexports?\b|\bimports?\b|\bmarkets?\b|\beconom|\binflation|\brecession|\binvest/i, 'trade'],
  [/\bborders?\b|\bterritor|\bdisputed|\bannex|\bsovereignty over|\bclaims?\b/i, 'border'],
  [/\btechnolog|\bartificial intelligence|\b(?:ai|cyber\w*)\b|\bspace\b|\bresearch/i, 'technology'],
  [/\baid\b|\bhumanitarian|\bhunger|\bfamine|\bpoverty|\brelief|\bdebt relief|\breconstruction/i, 'aid'],
  [/\bsecurity\b|\bdefen[cs]e\b|\balliance|\bnato\b|\bthreat\b|\bprotect|\bstability/i, 'security'],
]
export const SUBJECT_NAME: Record<ChatSubject, string> = {
  war: 'the war', crisis: 'the crisis', sanctions: 'sanctions', trade: 'trade and the economy', climate: 'climate protection', nuclear: 'nuclear weapons', arms: 'arms control', security: 'security',
  aid: 'aid', border: 'borders and territory', energy: 'energy', migration: 'migration', health: 'public health', terror: 'terrorism', technology: 'technology', general: 'the situation',
}
const CALM = /\bpeace\b|\bcease\s*-?fire|\btruce|\bde-?escalat|\bnegotiat|\bcalm\b|\bstop (?:the )?(?:war|fighting|killing|violence)|\bend (?:the|this) (?:war|fighting|conflict|crisis)|\bdialogue|\bdiplomatic solution|\bpeaceful/i
const PRESS = /\bsanctions?\b(?!\s+relief)(?<!(?:lift|end|ease|remove|drop|without|against)\s+(?:the |our |your |all )?sanctions?)|\bcondemn|\bpunish|\bisolat|\bpressure (?:on|against)|\bstand up to|\bhold .{2,30} (?:responsible|accountable)|\bact against|\bagainst\b.*\baggression|\bimpose|\bunacceptable|\bwar crimes?|\bblame|\baggressor|\bmust be stopped|\bresponsible for/i
const HELP = /\bsupport(?!s? (?:for|of) (?:sanction|a ceasefire|peace))\b|\bhelp\b|\bstand (?:by|with)\b|\bdefend\b|\bprotect\b|\bsolidarity|\baid (?:to|for)\b|\barm\b|\bbacks?\b/i
const THREAT = /\bor else\b|\bface (?:the )?(?:consequences|war)|\bwe (?:will|shall) (?:attack|invade|destroy|bomb|crush|annex)|\bultimatum\b|\blast warning\b|\byou will regret/i

const plain = (s: string) => s.toLowerCase()
const activeWar = (state: WorldState, a: string, b?: string) => Object.values(state.wars).filter((w) => w.active && !w.isCivilWar && state.entities[w.attackerIds[0]] && state.entities[w.defenderIds[0]]).find((w) => {
  const all = [...w.attackerIds, ...w.defenderIds]
  return b ? (w.attackerIds.includes(a) && w.defenderIds.includes(b)) || (w.attackerIds.includes(b) && w.defenderIds.includes(a)) : all.includes(a)
})

/** The countries a message speaks to, not those it speaks about: "Germany,
 *  France and Japan, what...", "What does Poland think?", but not "the war
 *  between Russia and Ukraine?". */
function spokenTo(state: WorldState, text: string, ids: string[]): Set<string> {
  let t = text
  for (const id of [...ids].sort((a, b) => state.entities[b].name.length - state.entities[a].name.length)) t = t.replace(new RegExp(`(?:\\bthe\\s+)?(?<![\\w<])${state.entities[id].name.replace(/^the\s+/i, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w>])`, 'gi'), `<${id}>`)
  const ONE = '<[^<>]+>'
  const LIST = `(${ONE}(?:(?:\\s*,\\s*(?:and\\s+)?|\\s+and\\s+|\\s+or\\s+)${ONE})*)`
  const ASK = '(?:what|how|why|where|when|who|do|does|did|will|would|could|can|are|is|have|has|should|please|tell|explain|you|your|we)\\b'
  const out = new Set<string>()
  for (const re of [
    `(?:^|[.!?;]\\s+|@|\\b(?:dear|hello|hi|and you|what about you)\\s*,?\\s+)${LIST}\\s*(?:[,:!?]|(?=\\s${ASK}))`,
    `[^>\\s]\\s*,\\s*${LIST}\\s*[?.!]*\\s*$`,
    `\\b(?:what|how|why|do|does|did|will|would|could|can|is|are|should)\\s+(?:about\\s+)?${LIST}\\s+(?:think|say|see|feel|want|agree|support|accept|need|prepared|ready|willing|position|join|help|respond|explain|do\\b|be\\b)`,
    `\\bwhy\\s+(?:do|does|did|is|are|was|were|has|have|won't|doesn't|will)\\s+${LIST}`,
    `\\b(?:ask|asking|question (?:to|for)|hear from|turn to|behaviou?r of|conduct of|(?:position|view|opinion|answer|stance|reaction)s? of|(?:disappointed|unhappy|angry|frustrated|displeased|not (?:happy|satisfied|pleased)) (?:with|by|in|at|about))\\s+${LIST}`,
    `${LIST}(?:'s?|’s?)\\s+(?:position|view|opinion|answer|stance|reaction)`,
  ]) for (const m of t.matchAll(new RegExp(re, 'gi'))) for (const x of m[1].matchAll(/<([^<>]+)>/g)) out.add(x[1])
  return out
}

export function readMatter(state: WorldState, chat: Chat, raw: string): Matter {
  const me = state.playerEntityId
  // "with us" is not the United States.
  const text = nameCountries(state, raw.replace(/\bus\b/g, 'ourselves'), me, true)
  const members = activeMembers(state, chat)
  const ids = countriesIn(state, text).filter((x) => x !== me)
  // Hamas and the like, by their own name.
  for (const w of text.match(/\b[A-Z][a-z]{3,}\b/g) ?? []) { const g = groupTerritory(state, w); if (g && !ids.includes(g)) ids.push(g) }
  const said = spokenTo(state, text, ids)
  const addressed = chat.group ? ids.filter((x) => members.includes(x) && said.has(x)) : members
  const others = ids.filter((x) => chat.group ? !addressed.includes(x) : !members.includes(x))
  const t = plain(text)
  let subject = SUBJECTS.find(([re]) => re.test(text))?.[1] ?? null
  let war = null as ReturnType<typeof activeWar> | null
  const about = others.length ? others : []
  if (!subject || ['war', 'security', 'sanctions', 'border', 'aid', 'general'].includes(subject)) {
    for (let i = 0; i < ids.length && !war; i++) for (let j = i + 1; j < ids.length && !war; j++) war = activeWar(state, ids[i], ids[j]) ?? null
    if (!war && about.length) war = about.map((x) => activeWar(state, x)).find(Boolean) ?? null
    if (!war && subject === 'war') war = activeWar(state, me) ?? members.map((x) => activeWar(state, x)).find(Boolean) ?? null
    if (war && !subject) subject = 'war'
  }
  if (!subject && about.length) {
    const c = Object.values(state.sim!.crises).find((x) => x.status === 'active' && about.some((y) => x.partyIds.includes(y)))
    if (c) subject = 'crisis'
  }
  if (!subject && /\bcris[ei]s\b|\btensions?\b|\bsituation in\b/i.test(text)) subject = about.length ? 'crisis' : 'general'
  const fresh = !!subject || about.length > 0
  const last = chat.topic
  const carry = !fresh && last ? last : null
  const aim = CALM.test(text) ? 'calm' : PRESS.test(text) ? 'press' : HELP.test(text) && (about.length || war) ? 'help' : carry?.aim ?? null
  // Pressure is put on whoever is named as the culprit; help goes to the other side.
  let targetId = aim === 'press' || aim === 'help' ? (about[0] ?? null) : null
  if (aim === 'press' && war && about.length > 1) {
    const m = t.match(/\b(?:against|condemn|punish|sanction|isolate|on|blame|stop)\s+(?:the\s+)?([a-z' -]{3,24})/)
    const hit = m ? about.find((x) => m[1].startsWith(plain(state.entities[x].name))) : null
    targetId = hit ?? about.find((x) => war!.attackerIds.includes(x)) ?? about[0]
  }
  if ((aim === 'press' || aim === 'help') && !targetId) targetId = carry?.targetId ?? (war ? (aim === 'press' ? war.attackerIds[0] : war.defenderIds[0]) : null)
  if (targetId === me) targetId = null
  const ask: Matter['ask'] = THREAT.test(text) ? 'threat'
    : COMPLAINT.test(text) && (addressed.length || !chat.group) ? 'complaint'
    : (WHY.test(text) || INTERESTS.test(text)) && (addressed.length || !chat.group) ? 'why'
    : /^\s*(?:thank|many thanks|we appreciate|we are grateful)/i.test(text) ? 'thanks'
      : /^\s*(?:hello|hi|good (?:morning|day|evening|afternoon)|greetings|welcome|dear)\b/i.test(text) && text.length < 110 && !/\?/.test(text) && !fresh ? 'greeting'
        : /\b(?:we|i) (?:formally )?(?:propose|suggest|recommend|offer)|\blet us\b|\blet's\b|\bshould (?:we|all)\b|\bwe should\b|\bshall we\b|\bwe call (?:on|for)\b|\bour proposal\b|\bjoin us\b/i.test(text) ? 'proposal'
          : /\byou (?:have )?(?:attack|invad|lied|betray|broke|violat|provok)|\byour (?:aggression|provocation|troops must)|\bshame\b|\baccuse/i.test(text) ? 'accusation'
            : /\?\s*$|\?/.test(text) || /^\s*(?:what|how|why|do|does|would|will|can|could|who|which)\b/i.test(text) ? 'question'
              : /\bwe (?:admire|respect|welcome|congratulate|applaud)/i.test(text) ? 'praise' : 'statement'
  return {
    subject: subject ?? carry?.subject ?? 'general', ids: war ? [...new Set([war.attackerIds[0], war.defenderIds[0], ...about])] : fresh ? about : carry?.ids ?? [], warId: war?.id ?? (fresh ? null : carry?.warId ?? null),
    aim, targetId, turn: state.turn, addressed, named: others, ask, rest: /\b(?:(?:has|have) ?n[o']t (?:yet )?(?:spoken|answered|said|replied)|(?:hear|what about|and) (?:from )?(?:all )?the (?:others|rest)|others who|who (?:is|are) (?:still )?silent|everyone else)\b/i.test(text), everyone: /\b(?:all of you|each of you|every(?:one|body|\s+country)|all (?:countries|governments|participants|members)|your positions|everyone's|one by one)\b/i.test(text), open: /\b(?:what|how|which|where|why|your (?:position|view|opinion|proposal))\b/i.test(text), fresh,
  }
}
