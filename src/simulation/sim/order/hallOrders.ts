import type { UnResolution, UnSession, UnSessionKind, UnStance, WorldState } from '@/domain/schemas'
import { withArticles } from '../../modules/news'
import { adjustOpinion } from '../../modules/diplomacy'
import { formatGameDate } from '../../gameDate'
import { refuse, registerOrders, type ParseHelp } from '../civicOrders'
import { hash01 } from '../ids'
import { opinionOf } from '../negotiation'
import { changeConduct } from '../relations'
import { AMENDMENT, amend, chairOf, closeSession, draftsIn, MAX_SPEECHES, nextSpeaker, openSession, openSessions, SESSION, sessionsOf, speak, statusOf, takesPart, wantsFloor } from './assembly'
import { listed, living, nameOf, newRound } from './base'
import { countUp, hold, openDrafts, votersOf } from './un'

/** The player's orders in the hall of the United Nations. They take place
 *  within one sitting, so no days pass (HALL_ORDERS, state/gameStore.ts). */
export const HALL_ORDERS = ['un_close', 'un_next', 'un_speak', 'un_hear', 'un_floor', 'un_invite', 'un_amend', 'un_ballot', 'un_vote']
const UN = /\b(?:un|u\.n\.|united nations|security council|general assembly)\b/i
const WORD: [RegExp, UnSessionKind][] = [[/\bemergency\b/i, 'emergency'], [/\bsanction\w*/i, 'sanctions'], [/\b(?:nuclear|proliferation)\b/i, 'nuclear'], [/\bclimate\b/i, 'climate'], [/\b(?:humanitarian|aid|famine|refugees?)\b/i, 'humanitarian'], [/\b(?:territor\w*|border|dispute)\b/i, 'territory'], [/\b(?:econom\w*|development|debt|growth)\b/i, 'economy'], [/\b(?:security|peace|tension|war|crisis)\b/i, 'security']]
const AMEND: [RegExp, 'soften' | 'strengthen' | 'aid'][] = [[/\b(?:soften|milder|weaken|water down|tone down)\b/i, 'soften'], [/\b(?:strengthen|stricter|sharpen|toughen|tougher|stronger)\b/i, 'strengthen'], [/\baid\b/i, 'aid']]
const find = <T,>(l: [RegExp, T][], t: string): T | null => l.find(([re]) => re.test(t))?.[1] ?? null
const sessionIn = (w: WorldState, t: string): string | null => { const id = t.match(/\bUNS\w+/i)?.[0]; const l = openSessions(w); return (id ? l.find((x) => x.id.toLowerCase() === id.toLowerCase()) : l[l.length - 1])?.id ?? null }
const draftIn = (w: WorldState, t: string): string | null => { const id = t.match(/\bUNR\w+/i)?.[0]; const l = openDrafts(w); return (id ? l.find((x) => x.id.toLowerCase() === id.toLowerCase()) : l.length === 1 ? l[0] : l.find((x) => x.proposerId === w.playerEntityId))?.id ?? null }
const session = (w: WorldState, id: string): UnSession => openSessions(w).find((x) => x.id === id) ?? refuse(sessionsOf(w).some((x) => x.id === id) ? 'That meeting is over.' : 'There is no such meeting at the United Nations.')
const draft = (w: WorldState, id: string): UnResolution => openDrafts(w).find((x) => x.id === id) ?? refuse('There is no such draft before the United Nations.')
const without = (t: string) => t.replace(/\b(?:the\s+)?(?:un|united nations|security council|general assembly)\b/gi, ' ').replace(/\bUN[SR]\w+/g, ' ')
const countries = (t: string, h: ParseHelp): string[] => {
  const m = without(t).match(/\bbetween\s+(.+?)\s+and\s+(.+)$/i)
  if (m) return [h.country(m[1]), h.country(m[2])].filter((x): x is string => !!x)
  const id = h.country(without(t))
  return id && id !== h.me.id ? [id] : []
}
const STANCE: Record<UnStance, string> = { for: 'in favour', against: 'against', neutral: 'without taking a side' }
/** One of ours at a time keeps the calendar of the UN readable. */
const inHall = (d: WorldState, id: string) => { if (!d.sim?.orgs.UN?.active) refuse('The United Nations no longer exists.'); if (statusOf(d, id) === 'guest') refuse('Our country is not a member of the United Nations and may only watch.') }
const mayJoin = (d: WorldState, x: UnSession, id: string) => { inHall(d, id); if (!takesPart(d, x).includes(id)) refuse('We have no seat in the Security Council, and this meeting is not about us. A member of the Council would have to invite us.') }

registerOrders(
  {
    kind: 'un_session', category: 'diplomacy', importance: 'major', prompt: `un_session|${Object.keys(SESSION).filter((k) => k !== 'general').join(', ')} + country ids: call a meeting at the UN`,
    parse: (t, h) => {
      if (!UN.test(t) || !/\b(?:meeting|session|debate|conference|discussion)\b/i.test(t) || !/^(?:please\s+)?(?:call|open|convene|organi[sz]e|hold|start|request|ask for|demand|create|summon)\b/i.test(t) || /\bclose\b|\bUNS\w/i.test(t)) return null
      const ids = countries(t, h)
      const k = find(WORD, without(t)) ?? (/security council/i.test(t) ? 'emergency' : ids.length > 1 ? 'territory' : ids.length ? 'security' : null)
      return k ? { detail: [k, ...ids].join(' ') } : null
    },
    label: (p, w) => { const [k, ...ids] = p.detail.split(' '); return `Call a UN meeting: ${SESSION[k as UnSessionKind]?.name ?? k}${ids.length ? ` (${listed(ids.map((i) => nameOf(w, i)))})` : ''}` },
    headline: (p, w, A) => { const [k, ...ids] = p.detail.split(' '); return k === 'emergency' ? `${A} Calls an Emergency Meeting of the UN Security Council on ${nameOf(w, ids[0])}` : null },
    apply: (d, id, p, turn) => {
      inHall(d, id)
      const [k, ...rest] = p.detail.split(' ')
      const kind = k as UnSessionKind
      const t = SESSION[kind]
      if (!t || kind === 'general') refuse('That is not a meeting we can call.')
      if (openSessions(d).some((x) => x.callerId === id && x.kind !== 'general' && !draftsIn(d, x).length)) refuse('A meeting that we called is still open. It has to be closed first.')
      let ids = [...new Set(rest)].filter((i) => living(d, i))
      // Naming one side of a war is enough.
      if (kind === 'emergency' && ids.length === 1) { const w = Object.values(d.wars).find((z) => z.active && !z.isCivilWar && (z.attackerIds[0] === ids[0] || z.defenderIds[0] === ids[0])); if (w) ids = [w.attackerIds[0], w.defenderIds[0]] }
      if (ids.length < t.min) refuse(t.min === 2 ? 'Which two countries should the meeting be about?' : 'Which country should the meeting be about?')
      const x = openSession(d, kind, ids.slice(0, 2), id, turn)
      for (const a of x.aboutIds) if (a !== id && ['emergency', 'sanctions', 'security', 'nuclear'].includes(kind)) adjustOpinion(d, a, id, -2)
      const w = wantsFloor(d, x)
      return withArticles(`${x.title} is open. ${w.length ? `${w.length} countries want to speak, first of all ${listed(w.slice(0, 3).map((z) => nameOf(d, z.id)))}` : 'Nobody has asked for the floor yet'}. It ends by ${formatGameDate(x.closesTurn)}. Meeting ${x.id}.`)
    },
  },
  {
    kind: 'un_next', category: 'diplomacy', prompt: 'un_next|meeting id: let the president of the UN meeting call the next speaker',
    parse: (t, h) => { if (!/\bnext\b.*\bspeaker\b|\bcontinue\b.*\b(?:debate|session|meeting)\b/i.test(t)) return null; const s = sessionIn(h.world, t); return s ? { detail: s } : null },
    label: () => 'Hear the next speaker at the UN',
    apply: (d, id, p, turn) => {
      const x = session(d, p.detail)
      if (x.queue[0]?.id === id && !x.queue[0].text) refuse('The president has given us the floor. Our speech comes first.')
      const s = nextSpeaker(d, x, turn) ?? refuse(x.speeches.length >= MAX_SPEECHES ? 'The list of speakers is closed.' : 'Nobody else has asked for the floor.')
      return withArticles(`${s.speaker}, ${nameOf(d, s.countryId)}: “${s.text}”`)
    },
  },
  {
    kind: 'un_hear', category: 'diplomacy', prompt: 'un_hear|meeting id (target = country): ask a country to speak at the UN',
    parse: (t, h) => { if (!/^(?:ask|invite|request|let)\b/i.test(t) || !/\b(?:speak|speech|statement|take the floor)\b/i.test(t) || !(UN.test(t) || /\bUNS\w/i.test(t))) return null; const s = sessionIn(h.world, t); const c = countries(t.replace(/\b(?:to\s+)?(?:speak|give a speech|make a statement|take the floor)\b.*/i, ''), h)[0]; return s && c ? { detail: s, target: c } : null },
    label: (p, w) => `Ask ${nameOf(w, p.target)} to speak at the UN`,
    apply: (d, id, p, turn) => {
      const x = session(d, p.detail)
      const T = p.target && living(d, p.target) ? p.target : refuse('Which country should speak?')
      if (T === id) refuse('Then let us write our own speech.')
      const N = nameOf(d, T)
      if (statusOf(d, T) === 'guest' && !x.invited.includes(T)) refuse(`${N} is not represented at the United Nations. It has to be invited to the meeting first.`)
      if (!takesPart(d, x).includes(T)) refuse(`${N} has no seat in the Security Council. It has to be invited to the meeting first.`)
      if (x.speeches.filter((s) => s.countryId === T).length >= 2) refuse(`${N} has said what it had to say.`)
      if (opinionOf(d, T, id) < -70 && !x.aboutIds.includes(T) && !wantsFloor(d, x).some((z) => z.id === T)) refuse(`${N} does not take the floor because we ask for it.`)
      const s = speak(d, x, T, turn)
      return withArticles(`${s.speaker}, ${N}: “${s.text}”`)
    },
  },
  {
    kind: 'un_floor', category: 'diplomacy', prompt: 'un_floor|meeting id: ask for speaking time at the UN',
    parse: (t, h) => { if (!/\b(?:speaking time|the floor)\b/i.test(t) || !/^(?:ask|request|demand)\b/i.test(t) || countries(t, h).length) return null; const s = sessionIn(h.world, t); return s ? { detail: s } : null },
    label: () => 'Ask for the floor at the UN',
    apply: (d, id, p) => {
      const x = session(d, p.detail)
      mayJoin(d, x, id)
      if (x.queue.some((z) => z.id === id)) refuse('We are already on the list of speakers.')
      if (x.speeches.filter((s) => s.countryId === id).length >= 3) refuse('We have spoken three times. The president asks us to leave time for others.')
      x.queue.push({ id, text: null, stance: null })
      return x.queue.length === 1 ? 'The president gives us the floor.' : `We are on the list of speakers, number ${x.queue.length}.`
    },
  },
  {
    kind: 'un_speak', category: 'diplomacy', prompt: 'un_speak|meeting id + for, against or neutral + the speech: our own speech at the UN',
    parse: (t, h) => {
      const m = t.match(/^(?:speak|give a speech|deliver a speech|make a statement)\s+(?:at|before|in|to)\s+(?:the\s+)?(?:un|united nations|security council|general assembly)\b(.*)$/i)
      const s = m && sessionIn(h.world, t)
      if (!m || !s) return null
      const words = m[1].match(/[:“"][\s“"]*(.+?)["”]?$/)?.[1] ?? ''
      const lead = words ? m[1].slice(0, m[1].indexOf(words)) : m[1]
      return { detail: `${s} ${/\bagainst\b/i.test(lead) ? 'against' : /\b(?:for|favou?r|support)\b/i.test(lead) ? 'for' : 'neutral'} ${words}`.trim() }
    },
    label: (p) => `Speak at the UN ${STANCE[p.detail.split(' ')[1] as UnStance] ?? ''}`.trim(),
    apply: (d, id, p, turn) => {
      const [sid, st, ...words] = p.detail.split(' ')
      const x = session(d, sid)
      mayJoin(d, x, id)
      if (x.speeches.filter((s) => s.countryId === id).length >= 3) refuse('We have spoken three times. The president asks us to leave time for others.')
      const stance = (st in STANCE ? st : 'neutral') as UnStance
      const text = words.join(' ').trim().slice(0, 900) || null
      const at = x.queue.findIndex((z) => z.id === id)
      const ahead = at < 0 ? x.queue.length : at
      if (ahead > 0) { const q = { id, text: text ?? '', stance }; if (at < 0) x.queue.push(q); else x.queue[at] = q; if (!text) refuse('Others are on the list before us. Write the speech, and it will be read when our turn comes.'); return `Our speech is ready. ${ahead} ${ahead === 1 ? 'speaker is' : 'speakers are'} before us.` }
      const first = !x.speeches.some((s) => s.countryId === id)
      const s = speak(d, x, id, turn, text, stance)
      if (!first) return withArticles(`${s.speaker} spoke again. The hall already knew our position.`)
      changeConduct(d, id, { prestige: 0.4 })
      // Those who see it the same way like to hear it.
      const with_ = wantsFloor(d, x).filter((z) => stance !== 'neutral' && z.stance === stance).slice(0, 6)
      const not = wantsFloor(d, x).filter((z) => stance !== 'neutral' && z.stance !== stance && z.stance !== 'neutral').slice(0, 4)
      for (const z of with_) adjustOpinion(d, z.id, id, 0.8)
      for (const z of not) adjustOpinion(d, z.id, id, -0.6)
      const q = openDrafts(d).find((z) => z.id === s.draftId)
      return withArticles(`${s.speaker} spoke ${STANCE[stance]}.${with_.length ? ` ${listed(with_.slice(0, 3).map((z) => nameOf(d, z.id)))} applauded.` : ''}${not.length ? ` ${listed(not.slice(0, 2).map((z) => nameOf(d, z.id)))} listened in silence.` : ''}${q ? (() => { const c = countUp(d, q); return ` On “${q.title}” the count is now ${c.yes.length} for, ${c.no.length} against and ${c.abstain.length} undecided or abstaining.` })() : ''}`)
    },
  },
  {
    kind: 'un_invite', category: 'diplomacy', prompt: 'un_invite|meeting id (target = country): invite a country to a UN meeting',
    parse: (t, h) => { if (!/^invite\b/i.test(t) || !(/\bUNS\w/i.test(t) || (UN.test(t) && /\b(?:meeting|session|debate|discussion)\b/i.test(t)))) return null; const s = sessionIn(h.world, t); const c = countries(t, h)[0]; return s && c ? { detail: s, target: c } : null },
    label: (p, w) => `Invite ${nameOf(w, p.target)} to the UN meeting`,
    apply: (d, id, p) => {
      const x = session(d, p.detail)
      mayJoin(d, x, id)
      const T = p.target && living(d, p.target) && p.target !== id ? p.target : refuse('Which country should be invited?')
      const N = nameOf(d, T)
      if (x.invited.includes(T)) refuse(`${N} is already invited.`)
      if (x.invited.length >= 12) refuse('The president asks for no further guests.')
      if (opinionOf(d, T, id) < -75) refuse(`${N} does not accept an invitation from us.`)
      const member = takesPart(d, x).includes(T)
      x.invited.push(T)
      if (!x.speeches.some((s) => s.countryId === T) && !x.queue.some((q) => q.id === T)) x.queue.push({ id: T, text: null, stance: null })
      adjustOpinion(d, T, id, 1)
      return withArticles(`${N} accepts${member ? '' : ' and takes a seat as a guest, without a vote'}. It is on the list of speakers.`)
    },
  },
  {
    kind: 'un_amend', category: 'diplomacy', prompt: 'un_amend|draft id + soften, strengthen or aid: propose an amendment to a UN draft',
    parse: (t, h) => { if (!/\b(?:amend\w*|soften|strengthen|sharpen|water down|tone down|toughen)\b/i.test(t) || !(UN.test(t) || /\bUNR\w|\bdraft\b|\bresolution\b/i.test(t))) return null; const k = find(AMEND, t); const x = draftIn(h.world, t); return k && x ? { detail: `${x} ${k}` } : null },
    label: (p) => `Amendment at the UN: ${AMENDMENT[p.detail.split(' ')[1] as 'aid']?.name.toLowerCase() ?? ''}`,
    apply: (d, id, p, turn) => {
      const [did, k] = p.detail.split(' ')
      const x = draft(d, did)
      const kind = k as 'soften' | 'strengthen' | 'aid'
      if (!AMENDMENT[kind]) refuse('An amendment can soften the text, strengthen it, or add aid.')
      if (x.proposerId !== id && !votersOf(d, x).includes(id)) refuse('Only those who vote on a draft can propose changes to it.')
      const l = x.amendments ?? []
      if (l.some((z) => z.accepted && z.kind === kind)) refuse('The text already says so.')
      if (l.some((z) => z.byId === id && z.kind === kind)) refuse('The sponsor has already turned this down.')
      if (l.filter((z) => z.accepted).length >= 3) refuse('The text has been changed three times. The president wants to move on.')
      const before = countUp(d, x)
      const r = amend(d, x, id, kind, turn)
      const c = countUp(d, x)
      return withArticles(`${r.text}${r.accepted ? ` The count changes from ${before.yes.length} for and ${before.no.length} against to ${c.yes.length} for and ${c.no.length} against (${c.needed} needed).` : ''}`)
    },
  },
  {
    kind: 'un_ballot', category: 'diplomacy', importance: 'medium', prompt: 'un_ballot|draft id: ask for the vote on a UN draft now',
    parse: (t, h) => { if (!/\b(?:to (?:the|a) vote|call (?:the|a) vote|hold (?:the|a) vote|vote now)\b/i.test(t) || !(UN.test(t) || /\bUNR\w|\bdraft\b|\bresolution\b/i.test(t))) return null; const x = draftIn(h.world, t); return x ? { detail: x } : null },
    label: (p, w) => `Put to the vote at the UN: ${openDrafts(w).find((x) => x.id === p.detail)?.title ?? 'the draft'}`,
    apply: (d, id, p, turn) => {
      const x = draft(d, p.detail)
      const s = sessionsOf(d).find((z) => z.id === x.sessionId)
      if (x.proposerId !== id && s?.callerId !== id) {
        if (!votersOf(d, x).includes(id)) refuse('Only those who vote on a draft can ask for the vote.')
        if (turn - x.turn < 5) refuse(`${nameOf(d, x.proposerId)}, the sponsor, wants more time for the debate. We can ask again in two weeks.`)
      }
      let k = 0
      hold(newRound(d, turn, () => hash01(`${x.id}|ballot|${k++}`)), x)
      const n = (v: string) => Object.values(x.votes).filter((y) => y === v).length
      return withArticles(`${x.passed ? `Adopted as resolution ${x.no}` : x.vetoedBy.length ? `Vetoed by ${listed(x.vetoedBy.map((v) => nameOf(d, v)))}` : 'Not adopted'}: “${x.title}”. ${n('yes')} in favour, ${n('no')} against, ${n('abstain')} abstained${x.absent?.length ? `, ${x.absent.length} not present` : ''}.${x.passed ? ` The result: ${x.effect}.` : ''}`)
    },
  },
  {
    kind: 'un_close', category: 'diplomacy', prompt: 'un_close|meeting id: ask the president to close a UN meeting that we called',
    parse: (t, h) => { if (!/^(?:close|end|adjourn)\b/i.test(t) || !/\b(?:meeting|session|debate)\b/i.test(t) || !(UN.test(t) || /\bUNS\w/i.test(t))) return null; const s = sessionIn(h.world, t); return s ? { detail: s } : null },
    label: () => 'Close the UN meeting',
    apply: (d, id, p, turn) => {
      const x = session(d, p.detail)
      if (x.callerId !== id && chairOf(d, x.council).countryId !== id) refuse('Only the country that called the meeting, or the one that presides, can ask for it to be closed.')
      if (draftsIn(d, x).some((z) => z.passed === null)) refuse('A draft is still waiting for its vote.')
      let k = 0
      return withArticles(`The meeting is closed. ${closeSession(d, x, turn, newRound(d, turn, () => hash01(`${x.id}|${k++}`)))}.`)
    },
  },
)
