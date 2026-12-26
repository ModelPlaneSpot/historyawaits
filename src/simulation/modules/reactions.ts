import { civicOf } from '../sim/civicOrders'
import { companyLabel } from '../sim/companies'
import { BUDGET_LABEL } from '../sim/finance'
import { TAX_LABEL } from '../sim/taxes'
import type { ExecutedAction, NewsCategory, NewsImportance, Reaction, TaxType, WorldEntity, WorldState } from '@/domain/schemas'
import { TECH_BY_ID } from '../sim/techTree'
import { MISSION_BY_ID } from '../sim/space'
import { adjustOpinion, applySanction, isSanctioning } from './diplomacy'
import { pushNews, withArticles } from './news'
import { PROJECTS, projectLabel } from './projects'
import { POLICIES } from './policies'
import { titleCase } from './dispatch'
import { defenceBudgetUsd } from './military'
import { remember } from '../sim/relations'
import { reactWorld, type ActKind, type WorldAct } from '../sim/worldReaction'

/** How the world answers the player's actions, and the news those actions
 *  make. Reactions are decided by the simulation (relations, relative power,
 *  existing ties), applied to the world state, and returned so the player's
 *  report can say exactly who did what. Nothing here is random: the same
 *  situation always draws the same response. */

const name = (s: WorldState, id: string | null) => (id ? (s.entities[id]?.name ?? id) : '')
const opinionOf = (s: WorldState, of: string, about: string) => s.entities[of]?.relations.find((r) => r.otherEntityId === about)?.opinion ?? 0
const isAllied = (s: WorldState, a: string, b: string) =>
  !!s.entities[a]?.allianceIds.some((t) => s.treaties[t]?.active && s.treaties[t].memberIds.includes(b))

/** Countries in an active alliance with `id`, largest economy first. */
function alliesOf(s: WorldState, id: string): WorldEntity[] {
  const e = s.entities[id]
  if (!e) return []
  const ids = new Set<string>()
  for (const t of e.allianceIds) for (const m of s.treaties[t]?.active ? s.treaties[t].memberIds : []) if (m !== id) ids.add(m)
  return [...ids].map((x) => s.entities[x]).filter((x): x is WorldEntity => !!x && x.territoryRegionIds.length > 0).sort((a, b) => b.economy.gdpUsd - a.economy.gdpUsd)
}

/** Countries hostile to `id` (or at war with it), largest first. */
function rivalsOf(s: WorldState, id: string): WorldEntity[] {
  const e = s.entities[id]
  if (!e) return []
  return e.relations
    .filter((r) => r.status === 'hostile' || r.status === 'war' || r.opinion <= -50)
    .map((r) => s.entities[r.otherEntityId])
    .filter((x): x is WorldEntity => !!x && x.territoryRegionIds.length > 0)
    .sort((a, b) => b.economy.gdpUsd - a.economy.gdpUsd)
}

function statement(s: WorldState, turn: number, out: Reaction[], from: string, about: string, headline: string, body: string, category: NewsCategory = 'diplomacy', importance: NewsImportance = 'medium') {
  const text = withArticles(body)
  pushNews(s, turn, headline, text, [from, about], { category, importance, locationEntityId: from })
  out.push({ entityId: from, text })
}

/** Applies the responses to one executed player action. */
export function reactToAction(s: WorldState, a: ExecutedAction, turn: number): Reaction[] {
  const out = answers(s, a, turn)
  if (a.status === 'executed') out.push(...worldAnswers(s, a, turn))
  return out
}

/** Major acts are weighed by every government (sim/worldReaction.ts). */
function worldAnswers(s: WorldState, a: ExecutedAction, turn: number): Reaction[] {
  const actorId = a.actorId
  const targetId = a.targetId && s.entities[a.targetId] ? a.targetId : null
  const act = (kind: ActKind, extra: Partial<WorldAct> = {}) => reactWorld(s, { kind, actorId, targetId, ...extra }, turn)
  const e = s.entities[actorId]
  const owned = () => {
    // One round of reactions per country that lost land today.
    const mine = (s.sim?.ownership ?? []).filter((o) => o.turn === turn && o.toId === actorId && o.kind === 'annexation' && !o.recognizedBy.length && !o.rejectedBy.length)
    return mine.flatMap((o) => reactWorld(s, { kind: 'annexation', actorId, targetId: o.fromId, regionIds: o.regionIds, record: o }, turn))
  }
  const help = (text: string, w: number) => { if (targetId) remember(s, targetId, actorId, 'aid', w, text, turn) }
  switch (a.action) {
    case 'annex': return owned()
    case 'set_military_spending': {
      const usual = s.sim?.nations[actorId]?.conduct?.usualSpendUsd ?? 0
      const size = usual > 0 ? defenceBudgetUsd(e) / usual : 1
      return size >= 1.35 ? act('military_spending', { size, targetId: null }) : []
    }
    case 'declare_war': {
      const war = Object.values(s.wars).find((w) => w.active && w.startTurn === turn && w.attackerIds[0] === actorId && w.defenderIds.includes(targetId ?? ''))
      const again = (s.sim?.memories ?? []).some((m) => m.kind === 'invasion' && m.aboutId === actorId && m.holderId === targetId && m.turn === turn)
      return war && !again ? act('invasion') : []
    }
    case 'start_project': return a.params.note === 'aircraft_carrier' ? act('aircraft_carrier', { targetId: null }) : []
    case 'sanction': return act('sanctions')
    case 'impose_embargo': return act('tariffs', { what: 'the trade embargo' })
    case 'set_tariff': return targetId && (a.params.percent ?? 0) >= 10 ? act('tariffs') : []
    case 'form_alliance': return act('alliance')
    case 'sign_treaty': return a.params.treatyType === 'defense_pact' ? act('alliance') : a.params.treatyType === 'trade_agreement' ? act('trade') : []
    case 'mobilize': return (a.params.quantity ?? 0) >= e.military.personnelActive * 0.05 ? act('mobilization', { targetId: null }) : []
    case 'military_exercise': return act('exercise', { targetId: null })
    case 'send_aid': help('Sent us economic aid', 9); return []
    case 'provide_loan': help('Lent us money', 6); return []
    case 'invest_abroad': help('Invested in our economy', 6); return []
    case 'transfer_equipment': help('Sent us weapons', 9); return []
    case 'civic_order': {
      const c = civicOf({ ...a.params, target: a.targetId })
      if (c?.order.kind === 'annex_held') return owned()
      if (c?.order.kind === 'nuclear' && c.p.detail === 'start') return act('nuclear_weapons', { targetId: null })
      if (c?.order.kind === 'back_opposition') return act('support_opposition')
      if (c?.order.kind === 'sphere') return act('sphere_of_influence')
      return []
    }
  }
  return []
}

function answers(s: WorldState, a: ExecutedAction, turn: number): Reaction[] {
  const out: Reaction[] = []
  const actor = a.actorId
  const target = a.targetId && s.entities[a.targetId] ? a.targetId : null
  const A = name(s, actor)
  const T = name(s, target)

  if (a.status === 'refused' && target) {
    statement(s, turn, out, target, actor, `${T} Turns Down ${A}`, `${T} declined ${A}'s proposal, saying the conditions were not right.`, 'diplomacy', 'minor')
    return out
  }
  if (a.status !== 'executed') return out

  switch (a.action) {
    case 'sanction': {
      if (!target) break
      const t = s.entities[target]
      const share = t.economy.gdpUsd / Math.max(1, s.entities[actor].economy.gdpUsd)
      // Retaliation needs either real economic weight or real anger.
      const retaliate = !isSanctioning(s, target, actor) && (share >= 0.02 || opinionOf(s, target, actor) <= -40)
      if (retaliate) {
        applySanction(s, target, actor)
        statement(s, turn, out, target, actor, `${T} Retaliates With Sanctions on ${A}`, `${T} condemned the sanctions as economic aggression and imposed retaliatory sanctions on ${A}.`, 'diplomacy', 'major')
      } else {
        statement(s, turn, out, target, actor, `${T} Condemns ${A}'s Sanctions`, `${T} called the sanctions unjustified and said it would seek to have them lifted through negotiation; it lacks the economic weight to retaliate.`)
      }
      for (const ally of alliesOf(s, target).filter((x) => x.id !== actor).slice(0, 2)) {
        adjustOpinion(s, ally.id, actor, -5)
        statement(s, turn, out, ally.id, actor, `${ally.name} Criticises Sanctions on Its Ally ${T}`, `${ally.name}, an ally of ${T}, criticised the sanctions; its opinion of ${A} has worsened.`, 'diplomacy', 'minor')
      }
      break
    }
    case 'lift_sanction':
      if (target) {
        adjustOpinion(s, target, actor, 5)
        statement(s, turn, out, target, actor, `${T} Welcomes End of Sanctions`, `${T} welcomed ${A}'s decision to lift sanctions and said it hoped relations would now improve.`, 'diplomacy', 'minor')
      }
      break
    case 'downgrade_relations':
      if (target) {
        const expel = (a.params.percent ?? 15) >= 25
        adjustOpinion(s, target, actor, expel ? -10 : -5)
        statement(
          s,
          turn,
          out,
          target,
          actor,
          expel ? `${T} Expels ${A}'s Diplomats in Response` : `${T} Recalls Its Ambassador From ${A}`,
          expel ? `${T} answered in kind, ordering ${A}'s diplomats to leave the country.` : `${T} responded by recalling its own ambassador from ${A}.`,
        )
      }
      break
    case 'declare_war':
      if (target) {
        statement(s, turn, out, target, actor, `${T} Vows to Defend Itself Against ${A}`, `The government of ${T} denounced ${A}'s declaration of war and ordered its armed forces to defend the country.`, 'war', 'critical')
        for (const ally of alliesOf(s, target).filter((x) => x.id !== actor).slice(0, 3)) {
          adjustOpinion(s, ally.id, actor, -15)
          statement(s, turn, out, ally.id, actor, `${ally.name} Condemns ${A}'s Attack on ${T}`, `${ally.name}, bound to ${T} by alliance, condemned the attack; its opinion of ${A} has fallen sharply.`, 'war', 'major')
        }
      }
      break
    case 'form_alliance':
    case 'sign_treaty':
      if (target) {
        const what = a.action === 'form_alliance' ? 'alliance' : (a.params.treatyType ?? 'agreement').replace(/_/g, ' ').replace('defense pact', 'defence pact')
        statement(s, turn, out, target, actor, `${T} and ${A} Agree a ${what[0].toUpperCase()}${what.slice(1)}`, `${T} welcomed the new ${what} with ${A}, calling it a step toward closer cooperation.`, 'diplomacy', a.action === 'form_alliance' ? 'major' : 'medium')
        if (a.action === 'form_alliance' || a.params.treatyType === 'defense_pact') {
          const rival = rivalsOf(s, target).find((r) => r.id !== actor && !isAllied(s, r.id, actor))
          if (rival) {
            adjustOpinion(s, rival.id, actor, -8)
            statement(s, turn, out, rival.id, actor, `${rival.name} Warns Against New ${A}-${T} Pact`, `${rival.name}, a rival of ${T}, called the new military ties with ${A} a threat; its opinion of ${A} has worsened.`, 'diplomacy', 'minor')
          }
        }
      }
      break
    case 'propose_peace':
      if (target) statement(s, turn, out, target, actor, `${T} Accepts Peace With ${A}`, `${T} accepted ${A}'s peace proposal; the fighting has ended.`, 'war', 'major')
      break
    case 'invest_abroad':
    case 'send_aid':
    case 'provide_loan':
    case 'transfer_equipment':
      if (target) statement(s, turn, out, target, actor, `${T} Thanks ${A} for Its Support`, `The government of ${T} thanked ${A} publicly for its ${a.action === 'transfer_equipment' ? 'military aid' : a.action === 'provide_loan' ? 'loan' : a.action === 'send_aid' ? 'aid' : 'investment'}.`, 'diplomacy', 'minor')
      break
    case 'request_assistance':
      if (target) statement(s, turn, out, target, actor, `${T} Sends Military Help to ${A}`, `${T} agreed to ${A}'s request and is shipping equipment from its own stocks.`, 'military', 'medium')
      break
    case 'military_exercise':
    case 'mobilize': {
      const rival = rivalsOf(s, actor)[0]
      if (rival && (a.action === 'military_exercise' || (a.params.quantity ?? 0) >= s.entities[actor].military.personnelActive * 0.05)) {
        adjustOpinion(s, rival.id, actor, -3)
        statement(s, turn, out, rival.id, actor, `${rival.name} Calls ${A}'s Military Moves a Provocation`, `${rival.name} described ${A}'s ${a.action === 'military_exercise' ? 'military exercise' : 'mobilization'} as a provocation and said it was watching closely.`, 'military', 'minor')
      }
      break
    }
    case 'martial_law': {
      const critic = Object.values(s.entities)
        .filter((e) => e.government.type === 'democracy' && e.id !== actor && e.territoryRegionIds.length > 0)
        .sort((x, y) => y.economy.gdpUsd - x.economy.gdpUsd)[0]
      if (critic) statement(s, turn, out, critic.id, actor, `${critic.name} Voices Concern Over Martial Law in ${A}`, `${critic.name} urged ${A} to restore civilian rule and respect civil liberties.`, 'politics', 'minor')
      break
    }
  }
  return out
}

/** Headline, category and importance of the world-news item for an executed
 *  player action (the "action event"), or null when the action makes no news
 *  of its own -- or already has it (wars, annexations and peace are reported
 *  by the war and territory modules). */
export function headlineForAction(s: WorldState, a: ExecutedAction): { headline: string; category: NewsCategory; importance: NewsImportance } | null {
  if (a.status !== 'executed') return null
  const A = name(s, a.actorId)
  const T = name(s, a.targetId)
  const n = (x: number | null) => (x ?? 0).toLocaleString()
  const b = (x: number | null) => `$${((x ?? 0) / 1e9).toFixed(1)} billion`
  let headline: string | null = null
  let category: NewsCategory = 'politics'
  let importance: NewsImportance = 'medium'
  switch (a.action) {
    case 'launch_offensive': headline = `${A} Launches New Offensive Against ${T}`; category = 'war'; importance = 'major'; break
    case 'sanction': headline = `${A} Announces Economic Sanctions Against ${T}`; category = 'diplomacy'; importance = 'major'; break
    case 'lift_sanction': headline = `${A} Lifts Sanctions on ${T}`; category = 'diplomacy'; break
    case 'form_alliance': headline = `${A} Forms a Military Alliance With ${T}`; category = 'diplomacy'; importance = 'major'; break
    case 'sign_treaty': headline = `${A} Signs ${(a.params.treatyType ?? 'treaty').replace(/_/g, ' ')} With ${T}`; category = 'diplomacy'; break
    case 'downgrade_relations': headline = (a.params.percent ?? 15) >= 25 ? `${A} Expels ${T}'s Diplomats` : `${A} Recalls Its Ambassador From ${T}`; category = 'diplomacy'; break
    case 'mobilize': headline = `${A} Mobilizes ${n(a.params.quantity)} Troops`; category = 'military'; break
    case 'set_military_spending': headline = `${A} Sets Defence Spending at ${a.params.percent}% of GDP`; category = 'military'; break
    case 'set_readiness': headline = `${A} Raises Military Readiness to ${a.params.percent}%`; category = 'military'; importance = 'minor'; break
    case 'military_exercise': headline = `${A} Holds National Military Exercise`; category = 'military'; importance = 'minor'; break
    case 'build_units': headline = `${A} Expands Its Armed Forces With ${n(a.params.quantity)} New ${a.params.unit ?? 'units'}`; category = 'military'; importance = 'minor'; break
    case 'transfer_equipment': headline = `${A} Sends ${n(a.params.quantity)} ${a.params.unit} to ${T}`; category = 'military'; break
    case 'invest_abroad': headline = `${A} Invests ${b(a.params.quantity)} in ${T}`; category = 'economy'; break
    case 'send_aid': headline = `${A} Sends Aid to ${T}`; category = 'international'; importance = 'minor'; break
    case 'provide_loan': headline = `${A} Lends ${b(a.params.quantity)} to ${T}`; category = 'economy'; break
    case 'request_loan': headline = `${A} Secures ${b(a.params.quantity)} International Loan`; category = 'economy'; break
    case 'reform_program': headline = `${A} Launches ${a.params.note ?? 'a Reform Program'} Worth ${b(a.params.quantity)}`; category = 'economy'; break
    case 'start_project': {
      const def = a.params.note ? PROJECTS[a.params.note as keyof typeof PROJECTS] : undefined
      if (def) headline = `${A} Begins Construction of ${projectLabel(def, a.params.quantity ?? 1)}`
      category = def?.category === 'military' ? 'military' : 'economy'
      break
    }
    case 'enact_policy': headline = `${A} Introduces ${POLICIES[a.params.note as keyof typeof POLICIES]?.name ?? 'New Policy'}`; break
    case 'repeal_policy': headline = `${A} Repeals ${POLICIES[a.params.note as keyof typeof POLICIES]?.name ?? 'Policy'}`; break
    case 'declare_emergency': headline = `${A} Declares a National Emergency`; importance = 'major'; break
    case 'martial_law': headline = `${A} Imposes Martial Law`; importance = 'major'; break
    case 'revoke_emergency': headline = `${A} Lifts Emergency Rule`; break
    case 'reshuffle_cabinet': headline = `${A} Reshuffles Its Government`; importance = 'minor'; break
    case 'call_election': headline = `${A} Holds Snap Election`; importance = 'major'; break
    case 'set_tax_rate': headline = `${A} Sets Tax Rate at ${a.params.percent}%`; category = 'economy'; importance = 'minor'; break
    case 'nationalize': headline = `${A} Nationalizes Strategic Industries`; category = 'economy'; importance = 'major'; break
    case 'privatize': headline = `${A} Privatizes State-Owned Industries`; category = 'economy'; break
    case 'appoint_minister': headline = `${A} Appoints New ${titleCase((a.params.note ?? '').split('|')[0])} Minister`; importance = 'minor'; break
    case 'dismiss_minister': headline = `${A} Fires Its ${titleCase(a.params.note ?? '')} Minister`; break
    case 'start_research': headline = `${A} Launches Research Drive Into ${TECH_BY_ID[a.params.note ?? '']?.name ?? 'New Technology'}`; break
    case 'set_research_budget': headline = a.params.percent != null ? `${A} Sets Research Spending at ${a.params.percent}% of GDP` : `${A} Changes Research Spending`; break
    case 'found_intel_agency': headline = `${A} Founds National Intelligence Agency`; importance = 'minor'; break
    case 'set_intel_budget': headline = `${A} Changes Intelligence Budget`; importance = 'minor'; break
    case 'found_space_agency': headline = `${A} Founds National Space Agency`; importance = 'medium'; break
    case 'set_space_budget': headline = `${A} Changes Space Budget`; break
    case 'launch_space_mission': headline = `${A} Begins ${MISSION_BY_ID[a.params.note ?? '']?.name ?? 'Space'} Mission`; importance = (MISSION_BY_ID[a.params.note ?? '']?.prestige ?? 0) >= 10 ? 'major' : 'medium'; break
    case 'constitutional_reform': headline = /restore/.test(a.params.note ?? '') ? `${A} Restores Term Limits` : `${A} Abolishes Presidential Term Limits`; importance = 'major'; break
    case 'set_tariff': headline = a.targetId ? (a.params.percent ? `${A} Imposes ${a.params.percent}% Tariffs on ${T}` : `${A} Scraps Tariffs on ${T}`) : `${A} Sets Import Tariffs at ${a.params.percent}%`; category = 'economy'; importance = a.targetId && (a.params.percent ?? 0) >= 20 ? 'major' : 'medium'; break
    case 'impose_embargo': headline = `${A} Imposes Trade Embargo on ${T}`; category = 'economy'; importance = 'major'; break
    case 'lift_embargo': headline = `${A} Lifts Trade Embargo on ${T}`; category = 'economy'; break
    case 'release_reserves': headline = `${A} Releases Strategic ${titleCase(a.params.note ?? 'oil')} Reserves`; category = 'economy'; break
    case 'stockpile_reserves': headline = `${A} Builds Up Strategic ${titleCase(a.params.note ?? 'oil')} Reserves`; category = 'economy'; importance = 'minor'; break
    case 'set_budget_line': headline = `${A} Sets ${titleCase(BUDGET_LABEL[a.params.note as keyof typeof BUDGET_LABEL] ?? 'Public')} Spending at ${a.params.percent}% of GDP`; category = 'economy'; importance = 'minor'; break
    case 'set_interest_rate': headline = `${A}'s Government Sets Interest Rate at ${a.params.percent}%`; category = 'economy'; break
    case 'set_bank_independence': headline = a.params.note === 'restore' ? `${A} Makes Its Central Bank Independent` : `${A}'s Government Takes Control of the Central Bank`; category = 'economy'; importance = 'major'; break
    case 'set_immigration_policy': headline = `${A} Changes Its Immigration Rules`; break
    case 'set_tax_type': headline = `${A} Sets ${TAX_LABEL[a.params.note as TaxType] ?? 'Tax'} at ${a.params.percent}%`; category = 'economy'; break
    case 'set_retirement_age': headline = `${A} Sets Retirement Age at ${a.params.quantity}`; break
    case 'nationalize_company': headline = `${A} Nationalizes ${companyLabel(s, a.params.note)}`; category = 'economy'; importance = 'major'; break
    case 'privatize_company': headline = `${A} Privatizes ${companyLabel(s, a.params.note)}`; category = 'economy'; break
    case 'bail_out_company': headline = `${A} Bails Out ${companyLabel(s, a.params.note)}`; category = 'economy'; break
    case 'subsidize_industry': headline = a.params.percent === 0 ? `${A} Ends Subsidies for ${companyLabel(s, a.params.note)}` : `${A} Subsidizes ${companyLabel(s, a.params.note)}`; category = 'economy'; break
    case 'civic_order': {
      const c = civicOf({ ...a.params, target: a.targetId })
      if (!c) break
      headline = c.order.headline?.(c.p, s, A) ?? null
      category = c.order.category === 'economy' ? 'economy' : c.order.category === 'diplomacy' ? 'diplomacy' : 'politics'
      importance = c.order.importance ?? 'medium'
      break
    }
    case 'research_tech': headline = `${A} Funds Military Research`; category = 'technology'; importance = 'minor'; break
    case 'recognize': headline = `${A} Establishes Diplomatic Relations With ${T}`; category = 'diplomacy'; importance = 'minor'; break
    case 'improve_relations': headline = `${A} Reaches Out to ${T}`; category = 'diplomacy'; importance = 'minor'; break
  }
  return headline ? { headline, category, importance } : null
}
