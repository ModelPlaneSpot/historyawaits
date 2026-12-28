import type { Chat, WorldState } from '@/domain/schemas'
import { hash01 } from '../ids'
import { nameOf } from '../order/base'
import { styleOf, type Style } from '../talks'

/** How a position is put into words. The pools are shared by governments of
 *  the same manner; which country says what follows from its position and
 *  its facts (positions.ts), never from its name. {X} speaker, {P} player,
 *  {Y} the country referred to, {T} the subject. */
type Pool = Partial<Record<Style, string[]>> & { any: string[] }
const POOLS: Record<string, Pool> = {
  yes: {
    any: ['{X} supports this.', 'This is the right step, and we are ready to take it.', 'You can count on {X} here.', 'We agree, and we would like to see it done soon.', 'Our answer to this is yes.', '{X} is prepared to do its part.'],
    formal: ['After weighing the arguments, {X} supports this course.', 'We consider this sound, provided that it is carried through properly.'], confident: ["We're on board with this.", 'This is the kind of leadership we want to see.'], diplomatic: ['{X} will lend its voice to this.', 'This is worthy of support, and {X} gives it.'],
    strategic: ['{X} regards this as constructive.', 'This serves stability, and we can support it.'], assertive: ['On this our interests coincide.', 'We have no objection. On the contrary.'], sovereign: ['This is compatible with our principles, and we support it.'], democratic: ['We can defend this in front of our parliament, and we will.'], royal: ['We are pleased to give this our support.'],
    authoritarian: ['The leadership takes a favourable view.'], revolutionary: ['For once, we find ourselves in agreement.'],
  },
  mild: {
    any: ['In principle we can go along with this, with some reservations.', 'We are open to it. The details will decide.', 'We see more in favour than against.', '{X} would not stand in the way, and might well take part.', 'It is a reasonable basis to work from.'],
    formal: ['The direction is right. We would want to see the details in writing.'], strategic: ['We can discuss this in a spirit of mutual benefit.'], confident: ["We could get there. Let's see the fine print."], assertive: ['Possible. It depends on what we are offered in return.'], authoritarian: ['It can be considered.'],
  },
  open: {
    any: ['We have not made up our minds.', '{X} would rather hear the others first.', 'There are good arguments on both sides.', 'We do not want to commit ourselves today.', 'We follow this closely, but we will not rush.'],
    strategic: ['The matter is complex. Haste would help nobody.'], royal: ['We prefer to consult quietly before we speak.'], sovereign: ['We keep to our own judgement, and it is not final.'], assertive: ['We will decide when we see who is serious.'], democratic: ['There is no agreement on this in our own cabinet yet.'],
  },
  doubt: {
    any: ['We have serious doubts about this.', '{X} is not convinced.', 'As it stands, we could not agree.', 'This goes further than we can go.', 'We see the intention, but not how it would work.'],
    formal: ['We regard this as premature.'], confident: ["We don't think this gets us where we need to go."], diplomatic: ['{X} fears that this would close doors which should stay open.'], strategic: ['The conditions for this are not ripe.'], revolutionary: ['This looks like a plan made in someone else\'s interest.'],
  },
  no: {
    any: ['{X} is against this.', 'We cannot support it.', 'We will not take part in this.', 'That would be a mistake, and we say so openly.', 'Our answer is no.'],
    formal: ['{X} cannot give its consent to this.'], confident: ["That's a non-starter for us."], diplomatic: ['{X} will not associate itself with this.'], strategic: ['{X} firmly opposes such a step.'], assertive: ['This is unacceptable to {X}.', 'Do not expect {X} to help with this.'], sovereign: ['This cannot be reconciled with our principles.'],
    authoritarian: ['The leadership rejects this.'], revolutionary: ['We reject this, and we suspect many here do so in silence.'], royal: ['With all respect, we cannot agree.'],
  },
  peace: { any: ['{X} wants this war to end, whoever began it.', 'Let us be clear: the fighting must stop.', 'We are for an end to the fighting, and we do not hide it.', 'Every road out of this war has our support.', 'On one thing {X} has made up its mind: this must end at a table.', 'We side with whoever stops shooting first.'], strategic: ['{X} has always stood for a settlement by dialogue.'], confident: ["It's time to wrap this war up."] },
  same: { any: ['We share the view of {Y}.', '{Y} has put it well.', 'Like {Y}, we see it this way.', 'We join {Y} on this.', 'What {Y} said is also our position.'], strategic: ['The position of {Y} deserves consideration.'], assertive: ['{Y} is right on this point.'] },
  differ: {
    any: ['We see this differently from {Y}.', 'With respect to {Y}, we come to another conclusion.', 'We cannot follow {Y} here.', '{Y} leaves out half of the picture.'],
    assertive: ['{Y} speaks as if its own interests were everybody\'s.'], strategic: ['We advise {Y} to look at the matter more calmly.'], confident: ["We hear {Y}, but we don't buy it."], revolutionary: ['{Y} should not presume to speak for us.'],
  },
  friendDiffer: { any: ['{Y} is a friend, but on this we differ.', 'We value {Y}, and precisely for that reason we say openly that we disagree.', 'Among friends one may disagree: we do not see it as {Y} does.'] },
  foe: { any: ['It takes some nerve for {Y} to lecture others here.', 'We take note of what {Y} says. We also take note of what {Y} does.', '{Y} is hardly the one to speak about this.'], royal: ['We heard {Y}. Its deeds speak louder.'], formal: ['The words of {Y} would carry more weight if its conduct matched them.'] },
  answer: { any: ['We will not leave the words of {Y} unanswered.', 'To {Y} we say this: {Z}', '{Y} knows very well why we speak as we do.', 'If {Y} has a better proposal, we are waiting for it.'], assertive: ['{Y} would do well to choose its words.'], strategic: ['We urge {Y} to respect the facts.'], democratic: ['We are ready to talk with {Y} about this, but not on those terms.'] },
  hello: { any: ['{X} greets {P} and all who are here.', 'Good to have this channel. What does {P} want to discuss?', '{X} is listening.'], confident: ['Hello. What\'s on the table?'], royal: ['We greet {P} with respect.'], assertive: ['We are here. Let us get to the point.'], formal: ['Greetings from {X}. We look forward to a substantive exchange.'] },
  thanks: { any: ['We appreciate the open exchange.', 'Our thanks to {P} for keeping this channel open.'], assertive: ['Noted.'], authoritarian: ['The leadership takes note of it.'] },
  what: { any: ['We are not sure what {P} is asking of us. If there is a proposal, {X} would like to hear it in plain words.', '{X} would ask {P} to say more precisely what it has in mind.'], confident: ["We'd like to help, but help us out: what exactly are you asking for?"] },
  hurt: { any: ['That is not how governments speak to each other. {X} rejects the accusation.', 'We reject this. {X} answers to its own people, not to {P}.'], assertive: ['Accusations of this kind lead nowhere. We advise {P} to stop.'], strategic: ['{X} rejects these groundless accusations.'] },
  accept: { any: ['We accept.', 'You have our agreement.', '{X} will be part of it.', 'Agreed.', 'Our answer is yes.', 'We are glad to say yes.', 'You can count us in.'], formal: ['{X} gives its consent.'], confident: ['You have our yes.'], diplomatic: ['{X} accepts.'], strategic: ['We are ready to proceed.'], assertive: ['Agreed. We expect everybody to keep to it.'], royal: ['We are pleased to give our agreement.'], authoritarian: ['The leadership has approved it.'], revolutionary: ['We accept.'] },
  refuse: { any: ['We cannot agree to this.', 'We must decline.', '{X} will not take part.', 'Our answer is no.', 'This is not for us.'], formal: ['After due consideration, {X} is not in a position to agree.'], confident: ['This one is not for us.'], diplomatic: ['{X} cannot subscribe to this.'], strategic: ['The conditions for this are not ripe.'], assertive: ['This is not acceptable to {X}.'], sovereign: ['We cannot reconcile this with our independence.'], royal: ['With regret, we must decline.'], authoritarian: ['The leadership has decided against it.'], revolutionary: ['We reject it.'] },
  leave: { any: ['We see no purpose in continuing this conversation. {X} is leaving it.', '{X} will not sit through this. We are leaving.'], strategic: ['The conditions for a dialogue are not given. {X} withdraws from this conversation.'] },
}
/** A phrase nobody has used lately in this conversation. */
export function phrase(state: WorldState, chat: Chat, id: string, pool: string, y?: string, z = ''): string {
  const p = POOLS[pool]
  const own = p[styleOf(state, id)] ?? []
  const l = [...own, ...p.any]
  const start = Math.floor(hash01(`${id}|${pool}|${chat.nextId}|${chat.id}`) * l.length)
  const order = l.map((_, i) => l[(start + i) % l.length]).sort((a, b) => chat.said.lastIndexOf(a) - chat.said.lastIndexOf(b))
  const pick = order.find((x) => !x.includes('{Z}') || z) ?? order[0]
  usedUp(chat, pick)
  return pick.replace(/\{X\}/g, nameOf(state, id)).replace(/\{P\}/g, nameOf(state, state.playerEntityId)).replace(/\{Y\}/g, y ? nameOf(state, y) : '').replace(/\{Z\}/g, z)
}
export function usedUp(chat: Chat, key: string): void {
  chat.said.push(key)
  if (chat.said.length > 160) chat.said.splice(0, chat.said.length - 160)
}
export const lastUsed = (chat: Chat, key: string): number => chat.said.lastIndexOf(key)
