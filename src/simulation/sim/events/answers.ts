import type { WorldEntity, WorldEvent } from '@/domain/schemas'
import { doctrineFor } from '@/igpt/doctrines'
import type { Ctx } from './context'

/**
 * How a government can answer an event. The same list serves the player (as
 * buttons) and the AI countries (which pick by their doctrine and interests).
 * `run` makes the changes and returns what the government did, in the past
 * tense; run dry it only writes the consequences, which is what the button
 * shows.
 */
export interface Turn {
  c: Ctx
  ev: WorldEvent
  me: WorldEntity
  /** The other main country, or the same one when there is none. */
  you: WorldEntity
}
export interface Answer {
  label: (t: Turn) => string
  run: (t: Turn) => string
  /** How much an AI government likes it, about 0-1. */
  ai: (t: Turn) => number
  when?: (t: Turn) => boolean
}
const two = (t: Turn) => t.me.id !== t.you.id
const doc = (t: Turn) => doctrineFor(t.me)
const op = (t: Turn) => t.c.opinion(t.me, t.you)
const poor = (t: Turn) => t.me.economy.gdpPerCapitaUsd < 9000
const weaker = (t: Turn) => t.c.fear(t.me, t.you) >= 45
/** Chance that the other side gives way in talks. */
const goodwill = (t: Turn) => 0.45 + op(t) / 160 + (doctrineFor(t.you).diplomacy - 0.5) * 0.3

export const ANSWERS: Record<string, Answer> = {
  protest: {
    label: (t) => (two(t) ? `Protest to ${t.you.name}` : 'Protest'), when: two,
    run: (t) => { t.c.rel(-2, t.me, t.you); t.c.mood(t.me, 0.8); return `${t.me.name} protested formally to ${t.you.name}` },
    ai: (t) => 0.45 - op(t) / 300,
  },
  talks: {
    label: (t) => `Negotiate with ${t.you.name}`, when: two,
    run: (t) => {
      const { c, me, you } = t
      c.try(goodwill(t), () => { c.rel(9, me, you); c.settle('The two governments settle the matter.') }, () => { c.rel(-2, me, you); c.note('The talks lead nowhere.') })
      return `${me.name} opened talks with ${you.name}`
    },
    ai: (t) => 0.2 + doc(t).diplomacy * 0.6 + op(t) / 250,
  },
  broker: {
    label: () => 'Ask for international mediation', when: two,
    run: (t) => {
      const { c, me, you } = t
      const club = c.clubs(me, you).filter((o) => o.kind !== 'trade').sort((a, b) => a.memberIds.length - b.memberIds.length)[0]
      c.try(goodwill(t) + (club ? 0.18 : 0.08), () => { c.rel(6, me, you); c.settle(`With the help of ${club ? club.name : 'neutral diplomats'}, the matter is settled.`) }, () => { c.fame(you, -1); c.note(`${you.name} rejects outside help.`) })
      return `${me.name} asked ${club ? `the ${club.name.replace(/^the /i, '')}` : 'neutral countries'} to mediate`
    },
    ai: (t) => 0.1 + doc(t).diplomacy * 0.45 + (weaker(t) ? 0.2 : 0),
  },
  expel: {
    label: (t) => `Expel diplomats of ${t.you.name}`, when: two,
    run: (t) => { t.c.rel(-6, t.me, t.you); t.c.mood(t.me, 1.5); return `${t.me.name} expelled diplomats of ${t.you.name}` },
    ai: (t) => 0.1 + doc(t).aggression * 0.5 - op(t) / 200 - (weaker(t) ? 0.15 : 0),
  },
  sanction: {
    label: (t) => `Impose sanctions on ${t.you.name}`, when: (t) => two(t) && !t.c.sanctions(t.me, t.you) && !t.c.allied(t.me, t.you),
    run: (t) => { t.c.sanction(t.me, t.you); t.c.mood(t.me, 0.5); return `${t.me.name} imposed sanctions on ${t.you.name}` },
    ai: (t) => doc(t).sanctionsUse * 0.4 - op(t) / 180 - 0.45,
  },
  tariffs: {
    label: (t) => `Hit back with duties on goods from ${t.you.name}`, when: two,
    run: (t) => { t.c.tariff(t.me, t.you, 10); t.c.mood(t.me, 0.5); return `${t.me.name} raised duties on goods from ${t.you.name}` },
    ai: (t) => 0.15 + doc(t).sanctionsUse * 0.35 - op(t) / 260,
  },
  pressure: {
    label: () => 'Rally your allies', when: two,
    run: (t) => {
      const { c, me, you } = t
      const friends = me.relations.filter((r) => r.opinion >= 35 && r.otherEntityId !== you.id && c.s.entities[r.otherEntityId] && c.opinion(c.s.entities[r.otherEntityId], you) < 40).slice(0, 4).map((r) => c.s.entities[r.otherEntityId])
      for (const f of friends) c.rel(-4, f, you)
      c.try(0.15 + friends.length * 0.1, () => { c.settle(`${you.name} gives in to the pressure.`) }, () => { c.rel(-5, me, you) })
      return `${me.name} turned to its friends for support against ${you.name}`
    },
    ai: (t) => 0.15 + doc(t).diplomacy * 0.3 - op(t) / 300,
  },
  deploy: {
    label: () => 'Reinforce your forces', when: two,
    run: (t) => { t.c.alert(t.me, 8); t.c.cash(t.me, -0.02); t.c.rel(-6, t.me, t.you); t.c.heat(6, t.me, t.you); t.c.mood(t.me, 1); return `${t.me.name} sent reinforcements` },
    ai: (t) => 0.1 + doc(t).militaryFocus * 0.4 + doc(t).aggression * 0.3 - op(t) / 300,
  },
  calm: {
    label: () => 'De-escalate', when: two,
    run: (t) => { t.c.rel(6, t.me, t.you); t.c.heat(-10, t.me, t.you); t.c.mood(t.me, -1); return `${t.me.name} chose to calm the situation` },
    ai: (t) => 0.55 - doc(t).aggression * 0.6 + op(t) / 300 + (weaker(t) ? 0.15 : 0),
  },
  accept: {
    label: () => 'Accept it', when: two,
    run: (t) => { t.c.rel(3, t.me, t.you); t.c.mood(t.me, -1); return `${t.me.name} accepted the decision` },
    ai: (t) => 0.25 + op(t) / 200 + (weaker(t) ? 0.15 : 0),
  },
  thank: {
    label: () => 'Welcome it publicly', when: two,
    run: (t) => { t.c.rel(4, t.me, t.you); t.c.mood(t.me, 0.5); return `${t.me.name} welcomed the step` },
    ai: (t) => 0.5 + op(t) / 200,
  },
  deepen: {
    label: (t) => `Offer ${t.you.name} more cooperation`, when: two,
    run: (t) => { t.c.rel(8, t.me, t.you); t.c.cash(t.me, -0.01, 'on joint projects'); return `${t.me.name} offered closer cooperation` },
    ai: (t) => 0.2 + doc(t).diplomacy * 0.4 + op(t) / 200,
  },
  apologize: {
    label: (t) => `Apologize to ${t.you.name}`, when: two,
    run: (t) => { t.c.rel(10, t.me, t.you); t.c.heat(-8, t.me, t.you); t.c.mood(t.me, -1.5); return `${t.me.name} apologized to ${t.you.name}` },
    ai: (t) => 0.15 + doc(t).diplomacy * 0.35 + op(t) / 200 - doc(t).aggression * 0.3,
  },
  compensate: {
    label: (t) => `Pay ${t.you.name} compensation`, when: two,
    run: (t) => { t.c.pay(t.me, t.you, Math.min(t.me.economy.gdpUsd * 0.0004, t.you.economy.gdpUsd * 0.002), 'in compensation'); t.c.rel(12, t.me, t.you); t.c.settle('The matter is closed.'); return `${t.me.name} offered compensation` },
    ai: (t) => 0.1 + doc(t).diplomacy * 0.25 + op(t) / 160 - (poor(t) ? 0.15 : 0),
  },
  inquiry: {
    label: () => 'Order an independent inquiry',
    run: (t) => { t.c.cash(t.me, -0.002); t.c.stab(t.me, 0.6); if (two(t)) t.c.rel(3, t.me, t.you); return `${t.me.name} opened an independent inquiry` },
    ai: (t) => 0.35 + (t.c.dem(t.me) ? 0.2 : -0.1),
  },
  court: {
    label: () => 'Take it to an international court', when: two,
    run: (t) => { const { c, me, you } = t; c.cash(me, -0.002, 'on the case'); c.try(0.45, () => { c.fame(you, -2); c.settle(`The judges side with ${me.name}.`) }, () => { c.rel(-4, me, you); c.note('The case will take years.') }); return `${me.name} went to an international court` },
    ai: (t) => 0.1 + (t.c.dem(t.me) ? 0.25 : 0) + doc(t).diplomacy * 0.2,
  },
  alternative: {
    label: () => 'Find other suppliers',
    run: (t) => { t.c.cash(t.me, -0.05, 'on other supplies'); t.c.ease(t.ev, t.me, 0.45); return `${t.me.name} turned to other suppliers` },
    ai: (t) => 0.3 + doc(t).economicFocus * 0.35,
  },
  invest: {
    label: () => 'Invest in your own capacity',
    run: (t) => { t.c.cash(t.me, -0.12, 'on its own capacity'); t.c.ease(t.ev, t.me, 0.6); t.c.growth(t.me, 0.06); return `${t.me.name} decided to build up its own capacity` },
    ai: (t) => 0.15 + doc(t).economicFocus * 0.35 - (poor(t) ? 0.2 : 0),
  },
  ration: {
    label: () => 'Save and ration at home',
    run: (t) => { t.c.ease(t.ev, t.me, 0.65); t.c.mood(t.me, -2); return `${t.me.name} told households and industry to save` },
    ai: () => 0.25,
  },
  relief: {
    label: () => 'Launch an emergency relief programme',
    run: (t) => { t.c.cash(t.me, -0.08, 'on relief'); t.c.unrest(t.me, -2); t.c.mood(t.me, 2); t.c.ease(t.ev, t.me, 0.6); return `${t.me.name} launched an emergency programme` },
    ai: (t) => 0.55 - (poor(t) ? 0.1 : 0),
  },
  appeal: {
    label: () => 'Ask the world for help',
    run: (t) => {
      const { c, me } = t
      const donors = me.relations.filter((r) => r.opinion > 5).map((r) => c.s.entities[r.otherEntityId]).filter((e) => e && e.economy.gdpUsd > Math.max(3e11, me.economy.gdpUsd) && e.economy.gdpPerCapitaUsd > 20000).sort((x, y) => c.opinion(y, me) - c.opinion(x, me)).slice(0, 2)
      if (!donors.length) c.note('No rich country is close enough to help much.')
      for (const d of donors) { c.pay(d, me, Math.min(d.economy.gdpUsd * 0.0001, me.economy.gdpUsd * 0.004), 'in aid'); c.rel(4, d, me) }
      return `${me.name} asked for international help`
    },
    ai: (t) => (poor(t) ? 0.75 : 0.05),
  },
  aid: {
    label: (t) => `Send help to ${t.you.name}`, when: two,
    run: (t) => { t.c.pay(t.me, t.you, Math.min(t.me.economy.gdpUsd * 0.0003, t.you.economy.gdpUsd * 0.01), 'in aid'); t.c.rel(9, t.me, t.you); t.c.fame(t.me, 1); return `${t.me.name} sent help to ${t.you.name}` },
    ai: (t) => 0.15 + doc(t).diplomacy * 0.35 + op(t) / 150 - (poor(t) ? 0.4 : 0),
  },
  reform: {
    label: () => 'Announce reforms',
    run: (t) => { t.c.cash(t.me, -0.05); t.c.mood(t.me, 2); t.c.stab(t.me, 1.5); return `${t.me.name} announced reforms` },
    ai: (t) => 0.4 + (t.c.dem(t.me) ? 0.2 : -0.1),
  },
  dialogue: {
    label: () => 'Invite the opposition to talks',
    run: (t) => { t.c.try(0.6, () => { t.c.stab(t.me, 4); t.c.unrest(t.me, -3) }, () => { t.c.mood(t.me, -1); t.c.note('The talks break down.') }); return `${t.me.name} invited the opposition to talks` },
    ai: (t) => 0.2 + doc(t).diplomacy * 0.4 + (t.c.dem(t.me) ? 0.15 : 0),
  },
  crackdown: {
    label: () => 'Order a crackdown',
    run: (t) => { t.c.unrest(t.me, -6); t.c.stab(t.me, 2); t.c.mood(t.me, -3); t.c.fame(t.me, -2); return `${t.me.name} ordered a crackdown` },
    ai: (t) => (t.c.dem(t.me) ? 0 : 0.35) + doc(t).aggression * 0.4,
  },
  shelter: {
    label: () => 'Take the refugees in',
    run: (t) => { t.c.cash(t.me, -0.03, 'on shelter'); t.c.fame(t.me, 2); t.c.mood(t.me, -0.8); if (two(t)) t.c.rel(3, t.me, t.you); return `${t.me.name} opened reception centres` },
    ai: (t) => 0.25 + doc(t).diplomacy * 0.4,
  },
  close: {
    label: () => 'Close the border',
    run: (t) => { t.c.ease(t.ev, t.me, 0.4); t.c.fame(t.me, -2); t.c.mood(t.me, 0.8); if (two(t)) t.c.rel(-4, t.me, t.you); return `${t.me.name} closed its border` },
    ai: (t) => 0.4 - doc(t).diplomacy * 0.3 + doc(t).aggression * 0.3,
  },
  austerity: {
    label: () => 'Cut spending to calm investors',
    run: (t) => { t.c.ease(t.ev, t.me, 0.6); t.c.debt(t.me, -0.4); t.c.mood(t.me, -3); return `${t.me.name} announced spending cuts` },
    ai: (t) => 0.3 + doc(t).economicFocus * 0.2,
  },
  bailout: {
    label: () => 'Rescue the banks with public money',
    run: (t) => { t.c.debt(t.me, 0.8); t.c.banks(t.me, -1.5); t.c.ease(t.ev, t.me, 0.4); t.c.mood(t.me, -1); return `${t.me.name} rescued its banks` },
    ai: () => 0.45,
  },
  stimulus: {
    label: () => 'Support the economy with new spending',
    run: (t) => { t.c.debt(t.me, 0.5); t.c.growth(t.me, 0.25); t.c.mood(t.me, 1.5); return `${t.me.name} launched a stimulus package` },
    ai: (t) => (t.me.economy.debtToGdpPct < 70 ? 0.4 : 0.1),
  },
  evacuate: {
    label: () => 'Bring your citizens home',
    run: (t) => { t.c.cash(t.me, -0.002); t.c.mood(t.me, 1.5); return `${t.me.name} brought its citizens home` },
    ai: () => 0.4,
  },
  raid: {
    label: () => 'Send special forces',
    run: (t) => {
      const { c, me, you } = t
      c.try(0.4 + me.military.techLevel / 250, () => { c.mood(me, 5); c.fame(me, 2); c.settle('The rescue succeeds.') }, () => { c.dead(me, 20, true); c.mood(me, -4); c.rel(-8, me, you); c.note('The operation fails.') })
      return `${me.name} sent special forces`
    },
    ai: (t) => doc(t).aggression * 0.7 + t.me.military.techLevel / 400 - 0.15,
  },
  guard: {
    label: () => 'Strengthen cyber defences',
    run: (t) => { t.c.cash(t.me, -0.03, 'on cyber defence'); t.c.ease(t.ev, t.me, 0.5); t.c.tech(t.me, 0.3); return `${t.me.name} strengthened its cyber defences` },
    ai: (t) => 0.4 + doc(t).militaryFocus * 0.2,
  },
  block: {
    label: () => 'Forbid it on security grounds', when: two,
    run: (t) => { t.c.rel(-6, t.me, t.you); t.c.mood(t.me, 1); t.c.settle('The deal is off.'); return `${t.me.name} forbade it` },
    ai: (t) => 0.2 - op(t) / 130 + doc(t).militaryFocus * 0.15,
  },
  escort: {
    label: () => 'Send warships to protect shipping', when: (t) => t.me.military.equipment.ships >= 10,
    run: (t) => { t.c.cash(t.me, -0.01, 'on patrols'); t.c.ease(t.ev, t.me, 0.4); t.c.fame(t.me, 1.5); return `${t.me.name} sent warships` },
    ai: (t) => 0.15 + doc(t).militaryFocus * 0.45,
  },
  swap: {
    label: () => 'Offer an exchange', when: two,
    run: (t) => { t.c.try(0.55 + op(t) / 300, () => { t.c.rel(7, t.me, t.you); t.c.mood(t.me, 1); t.c.settle('Both sides release the people they hold.') }, () => { t.c.note(`${t.you.name} is not interested.`) }); return `${t.me.name} offered an exchange` },
    ai: (t) => 0.2 + doc(t).diplomacy * 0.4,
  },
  // --- for the player, about events elsewhere
  mediate: {
    label: () => 'Offer to mediate', when: two,
    run: (t) => {
      const { c, me } = t
      c.try(0.35 + (c.opinion(me, c.a) + c.opinion(me, c.b)) / 400, () => { c.rel(8); c.heat(-10); c.rel(5, me, c.a); c.rel(5, me, c.b); c.fame(me, 3); c.settle(`${me.name} brings the two sides together.`) }, () => { c.fame(me, -0.5); c.note('Neither side is ready to listen.') })
      return `${me.name} offered to mediate`
    },
    ai: () => 0,
  },
  side_a: {
    label: (t) => `Side with ${t.c.A}`, when: two,
    run: (t) => { t.c.rel(7, t.me, t.c.a); t.c.rel(-7, t.me, t.c.b); return `${t.me.name} sided with ${t.c.A}` },
    ai: () => 0,
  },
  side_b: {
    label: (t) => `Side with ${t.c.B}`, when: two,
    run: (t) => { t.c.rel(7, t.me, t.c.b); t.c.rel(-7, t.me, t.c.a); return `${t.me.name} sided with ${t.c.B}` },
    ai: () => 0,
  },
  // --- always there
  ignore: {
    label: () => 'Take no action',
    run: (t) => {
      const hurt = t.ev.lasting.some((l) => l.id === t.me.id && (l.key === 'growth' ? l.v < 0 : l.key === 'mood' ? l.v < 0 : l.v > 0))
      if (hurt || t.ev.severity === 'major' || t.ev.severity === 'critical') t.c.mood(t.me, -1)
      else t.c.note('Nothing further changes.')
      return `${t.me.name} did nothing`
    },
    ai: (t) => (t.ev.severity === 'minor' ? 0.5 : t.ev.severity === 'moderate' ? 0.25 : 0.05),
  },
}
