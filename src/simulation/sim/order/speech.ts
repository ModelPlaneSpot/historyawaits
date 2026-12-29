import type { Chat, ChatSubject, UnResolution, UnSession, UnStance, WorldState } from '@/domain/schemas'
import { doctrineFor } from '@/igpt/doctrines'
import { withArticles } from '../../modules/news'
import { factsFor } from '../chat/positions'
import type { Matter } from '../chat/topic'
import { hash01 } from '../ids'
import { nameOf } from './base'
import { presidentTitle, chairOf, AMENDMENT } from './assembly'
import type { Position } from './un'

/**
 * What a government says in the hall. The arguments are the same facts it
 * uses in talks (chat/positions.ts): its trade, wars, allies, debts and
 * neighbours as they are today. Nothing is said that is not so.
 */
export const stanceOf = (score: number): UnStance => (score > 0.1 ? 'for' : score < -0.12 ? 'against' : 'neutral')
const SUBJECT: Record<UnResolution['kind'], ChatSubject> = { condemn: 'crisis', ceasefire: 'war', sanctions: 'sanctions', peacekeepers: 'war', humanitarian: 'aid', nonproliferation: 'nuclear', health: 'health', passage: 'trade', talks: 'border', climate: 'climate', development: 'aid' }

export function compose(state: WorldState, x: UnSession, q: UnResolution, id: string, stance: UnStance, p: Position): string {
  const e = state.entities[id]
  const d = doctrineFor(e)
  // Arguments already heard in this meeting are not repeated word for word.
  const heard = x.speeches.map((s) => s.text).join(' ')
  const pick = (key: string, l: string[]) => { const fresh = l.filter((t) => t.length < 14 || !heard.includes(withArticles(t))); const use = fresh.length ? fresh : l; return use[Math.floor(hash01(`${x.id}|${id}|${key}|${x.speeches.length}`) * use.length)] }
  const N = (i: string) => nameOf(state, i)
  const about = q.subjectIds.filter((i) => state.entities[i])
  const [a, b] = about
  const own = about.includes(id)
  const war = Object.values(state.wars).find((w) => w.active && !w.isCivilWar && (about.length ? about : [id]).every((i) => w.attackerIds.includes(i) || w.defenderIds.includes(i)))
  const mine = Object.values(state.wars).find((w) => w.active && !w.isCivilWar && (w.attackerIds.includes(id) || w.defenderIds.includes(id)))
  const general = x.kind === 'general'
  const w = general ? mine : war
  const m: Matter = { subject: general ? (mine ? 'war' : e.economy.growthRatePct < 1 ? 'trade' : 'security') : SUBJECT[q.kind], ids: general && w ? [w.attackerIds[0], w.defenderIds[0]].filter((i) => i !== id) : about, warId: w?.id ?? null, aim: null, targetId: ['condemn', 'sanctions', 'nonproliferation'].includes(q.kind) && !general ? (a ?? null) : null, turn: state.turn, addressed: [], named: [], ask: 'statement', everyone: false, rest: false, open: false, fresh: true }
  const chat = { id: `UN|${x.id}`, views: {}, marks: {}, memberIds: [], messages: [] } as unknown as Chat
  // Friendly remarks do not belong in an attack, nor the other way round.
  const clash = /^(?:press|help|org|small|before)/
  const raw = factsFor(state, chat, id, m, p.score)
  const met = raw.some((f) => /^(?:threat|rival|own|war)/.test(f.key))
  const facts = raw.filter((f) => !(f.key === 'fear' && (!general || met)) && !clash.test(f.key) && !heard.includes(withArticles(f.text)) && !(stance === 'for' && m.targetId && /^(?:ally|trade|export|protects)/.test(f.key)) && !(stance === 'against' && m.targetId && /^(?:aggr|sanc|rival|threat|mem)/.test(f.key) && !own))
  const chair = presidentTitle(chairOf(state, x.council))
  const out: string[] = [`${chair}${pick('open', [',', ', distinguished delegates,', ', excellencies,'])}`]
  if (general) {
    out[0] += ` ${pick('g', [`I bring you the greetings of the people of ${e.name}`, `${e.name} comes to this hall with respect for what it stands for`, `it is an honour to speak here for ${e.name}`, `the people of ${e.name} are watching what we do here`, `a year has passed since we last met, and it has not been a quiet one for ${e.name}`])}.`
    out.push(...facts.slice(0, 3).map((f) => f.text))
    // The war everybody talks about, if it is not their own.
    const big = Object.values(state.wars).filter((z) => z.active && !z.isCivilWar && !z.attackerIds.includes(id) && !z.defenderIds.includes(id)).sort((y, z) => state.entities[z.attackerIds[0]].economy.gdpUsd - state.entities[y.attackerIds[0]].economy.gdpUsd)[0]
    if (!mine && big && d.diplomacy > 0.35) out.push(`${pick('war', ['We cannot stay silent on', 'Too many people have died in', 'Nobody here can look away from'])} the war between ${N(big.attackerIds[0])} and ${N(big.defenderIds[0])}.`)
    const g = e.economy.growthRatePct
    if (out.length < 4) out.push(g < 0.5 ? 'Our economy needs open markets and calm neighbours.' : `Our economy is growing by ${g.toFixed(1)}% a year, and we want others to share in it.`)
    const worst = mine ? null : e.population.unrest > 55 ? 'At home, our people are impatient, and they are right to be.' : e.economy.inflationPct > 8 ? `Prices at home have risen by ${e.economy.inflationPct.toFixed(0)}% in a year.` : null
    if (worst) out.push(worst)
    out.push(pick('end', d.diplomacy > 0.6 ? ['This organization is only as strong as our will to use it.', 'Let us leave this hall with fewer enemies than we came with.'] : d.aggression > 0.55 ? ['We want respect, and we will accept nothing less.', 'Nobody should mistake our patience for weakness.'] : ['We ask for fairness, and we offer our cooperation.', 'We will be judged by what we do after we leave this hall.']))
    return withArticles(out.join(' '))
  }
  const draft = q.id !== x.id
  const topic = q.kind === 'ceasefire' || q.kind === 'peacekeepers' ? (a && b ? `the war between ${N(a)} and ${N(b)}` : 'this war') : q.kind === 'climate' ? 'climate change' : q.kind === 'development' ? (a ? `the development of ${N(a)}` : 'the poorest countries') : q.kind === 'talks' && a && b ? `the dispute between ${N(a)} and ${N(b)}` : q.kind === 'health' ? 'the epidemic' : q.kind === 'passage' ? 'free passage for ships' : q.kind === 'nonproliferation' ? (a ? `the nuclear programme of ${N(a)}` : 'the spread of nuclear weapons') : q.kind === 'sanctions' && a ? `sanctions against ${N(a)}` : q.kind === 'humanitarian' && a ? `the people of ${N(a)}` : a ? `the conduct of ${N(a)}` : 'this question'
  const targeted = own && ['condemn', 'sanctions', 'nonproliferation'].includes(q.kind)
  if (targeted) out.push(pick('t', [`we are here today to be judged by others, and we reject it.`, `this meeting is about ${e.name}, so hear it from ${e.name}.`, `those who wrote this text did not ask us a single question.`]))
  else if (own) out.push(pick('t', [`nobody in this room has more at stake than ${e.name}.`, `for you this is an item on the agenda. For us it is our life.`]))
  else if (q.proposerId === id) out.push(draft ? `we have put this text before you because ${topic} cannot wait.` : `we asked for this meeting because ${topic} cannot wait.`)
  else out.push(pick('t', [`we have listened carefully. Let me say where we stand on ${topic}.`, `our position on ${topic} is well known to some of you, and I will state it plainly.`, `we speak today about ${topic}, and we do not do so lightly.`, `we asked for the floor because ${topic} ${q.kind === 'humanitarian' || (q.kind === 'development' && !a) ? 'concern' : 'concerns'} us too.`]))
  out.push(...facts.slice(0, targeted || own ? 3 : 2).map((f) => f.text))
  // Who is speaking, when there is little else to say.
  if (facts.length < 2 && !own) { const m_ = e.population.total / 1e6; out.push(pick('who', [`I speak for ${m_ >= 1 ? `${Math.round(m_)} million people` : `${Math.max(1, Math.round(m_ * 1000))} thousand people`}, and they follow this debate.`, `In ${e.capital}, this has been discussed at the highest level.`, `Our government in ${e.capital} has looked at this from every side.`, `People in ${e.name} ask me what this organization is for. This is a chance to answer them.`])) }
  const reason = q.kind === 'climate' && stance === 'for' ? 'The targets must be common, and the bill must be shared fairly.' : q.kind === 'development' ? (stance === 'for' ? (e.economy.gdpPerCapitaUsd < 12000 ? 'We do not ask for charity. We ask for a start.' : 'Money spent on development today saves money on crises tomorrow.') : 'Good intentions need a budget, and ours is limited.') : q.kind === 'sanctions' && stance === 'against' && !targeted ? 'Sanctions hit families first and governments last.' : q.kind === 'talks' && stance === 'for' ? 'The two sides must sit down together, without conditions.' : q.kind === 'condemn' && stance === 'for' ? 'What is wrong must be called wrong, whoever does it.' : q.kind === 'nonproliferation' && stance === 'for' ? 'Inspectors must be able to see everything, everywhere.' : (q.kind === 'ceasefire' || q.kind === 'peacekeepers') && stance === 'for' ? 'The guns must fall silent first. Everything else can be discussed after that.' : null
  if (reason && !heard.includes(reason)) out.push(reason)
  const soft = q.amendments?.find((z) => z.accepted)
  if (soft && stance !== 'against' && hash01(`${id}|${q.id}|am`) < 0.3) out.push(`The amendment to the text (${AMENDMENT[soft.kind].name.toLowerCase()}) made a difference to us.`)
  out.push(draft
    ? stance === 'for' ? pick('v', [`${e.name} will vote in favour.`, 'We support this draft, and we ask others to do the same.', 'You can count on our vote.']) : stance === 'against' ? (x.council && state.sim?.orgs.UN?.vetoIds.includes(id) ? 'We cannot let this text pass, and we will vote against it.' : pick('v', [`${e.name} cannot support this text.`, 'We will vote against this draft.', 'This draft does not have our vote.'])) : pick('v', ['As the text stands, we will abstain.', 'We are not convinced yet, in either direction.'])
    : stance === 'for' ? pick('c', ['We are ready to do our part.', 'We urge this body to act.']) : stance === 'against' ? pick('c', ['We do not believe that this is a matter for this body.', 'We advise against any hasty step.']) : pick('c', ['We will listen before we decide.', 'We offer our help to both sides.']))
  return withArticles(out.join(' ')).replace(/^([^,]+,(?: [a-z ]+,)?) (\w)/, (_m, h: string, c: string) => `${h} ${c}`)
}
