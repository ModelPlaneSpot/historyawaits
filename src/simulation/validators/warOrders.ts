import { produce } from 'immer'
import type { War, WorldState } from '@/domain/schemas'
import type { ValidationResult } from './actionValidator'
import { strikeOp } from '../sim/ops/month'
import { applyLaunchOffensive, reportCapture } from '../modules/war'
import { assault, axesFor, chooseTargets, defenceOf, ensureFront, enemySideOf, frontTargets, heldPopShare, logFront, neighbours, oddsText, sideOf, type AssaultResult } from '../modules/front'
import { formatGameDate } from '../gameDate'

/**
 * Orders in a war (front.ts does the fighting):
 *  - an offensive ("attack / advance into / push deeper into X", "keep
 *    advancing", "take Vienna"): commits a share of the armed forces for
 *    60 days and goes in at once with a concentrated push -- one a day --
 *    so every order shows what it achieved: how far each assault got, what
 *    fell, the losses on both sides, and why an attack stalls;
 *  - an air campaign ("bomb X"): strikes the enemy's forces and the
 *    sector, softening it for the ground assault.
 */

export function warBetween(state: WorldState, a: string, b: string): War | undefined {
  return Object.values(state.wars).find((w) => w.active && ((w.attackerIds.includes(a) && w.defenderIds.includes(b)) || (w.attackerIds.includes(b) && w.defenderIds.includes(a))))
}

const n = (x: number) => Math.round(x).toLocaleString()
const count = (x: number, one: string, many: string) => `${n(x)} ${Math.round(x) === 1 ? one : many}`
const nameOf = (s: WorldState, id: string) => s.entities[id]?.name ?? s.regions[id]?.name ?? id

function pushLine(s: WorldState, r: AssaultResult): string {
  const region = nameOf(s, r.regionId)
  if (r.captured) return `${region} has fallen to your forces`
  const why = r.why.length ? ` (${r.why.join(', ')})` : ''
  if (r.after <= r.before) return `the assault on ${region} stalled${why}`
  return `${region} ${Math.round(r.before)}% → ${Math.round(r.after)}%${why}`
}

function frontSummary(s: WorldState, war: War, actorId: string, enemyId: string): string {
  const mine = sideOf(war, actorId)
  const enemyRegions = s.entities[enemyId]?.territoryRegionIds.length ?? 0
  const heldIds = Object.values(s.regions).filter((r) => r.countryId === enemyId && mine.includes(r.controllerId))
  const share = Math.round(heldPopShare(s, [enemyId], mine) * 100)
  const lost = Object.values(s.regions).filter((r) => r.countryId === actorId && !mine.includes(r.controllerId)).length
  return `Front: you hold ${heldIds.length} of ${nameOf(s, enemyId)}'s ${heldIds.length + enemyRegions} regions (${share}% of its people)${lost ? `, and the enemy holds ${lost} of yours` : ''}.`
}

/** "Attack X" while at war: an offensive with an immediate push. */
export function validateOffensive(state: WorldState, actorId: string, targetId: string | null, percent: number | null, turn: number, objectiveRegionId: string | null = null): ValidationResult {
  if (!targetId || !state.entities[targetId]) return { ok: false, message: 'Launch an offensive against whom?' }
  const war = warBetween(state, actorId, targetId)
  if (!war) return { ok: false, message: `You are not at war with ${state.entities[targetId].name} -- declare war first.` }
  if (percent != null && (percent < 10 || percent > 100)) return { ok: false, message: 'Commit between 10% and 100% of your forces to an offensive.' }
  const actor = state.entities[actorId]
  const target = state.entities[targetId]
  const mySide = sideOf(war, actorId)
  const targets = frontTargets(state, war, mySide)
  if (!targets.length) {
    const enemyHolds = enemySideOf(war, actorId).some((id) => (state.entities[id]?.territoryRegionIds.length ?? 0) > 0)
    return {
      ok: false,
      message: enemyHolds
        ? `${actor.name} has no land border with ${target.name}'s territory, and too small a navy and air force (needs 15+ ships or 200+ aircraft) to fight there. Build up the navy or air force, or ask a neighbour of ${target.name} for help.`
        : `There is no ground left to take from ${target.name}.`,
    }
  }
  const continuing = !!war.offensive && war.offensive.byId === actorId && war.offensive.untilTurn >= turn
  const pct = Math.round(percent ?? (continuing ? war.offensive!.commitmentPct : 50))
  const troops = Math.round((actor.military.personnelActive * pct) / 100)
  let pushes: AssaultResult[] = []
  let already = false
  const next = produce(state, (draft) => {
    const w = draft.wars[war.id]
    const f = ensureFront(draft, w)
    const keep = continuing ? w.offensive!.objectiveRegionIds : []
    const since = continuing ? w.offensive!.sinceTurn : turn
    applyLaunchOffensive(draft, w, actorId, pct, objectiveRegionId ? [objectiveRegionId, ...keep.filter((x) => x !== objectiveRegionId)] : keep, turn)
    w.offensive!.sinceTurn = since
    if (f.lastOrderTurn === turn) {
      already = true
      return
    }
    f.lastOrderTurn = turn
    // The ordered push: the committed forces go in at once, harder than a
    // routine day of fighting.
    const chosen = chooseTargets(draft, w, actorId, axesFor(pct), turn)
    const width = frontTargets(draft, w, enemySideOf(w, actorId)).length || chosen.length
    for (const t of chosen) {
      const r = assault(draft, w, actorId, t, pct / 100 / Math.max(1, chosen.length), 1.6, turn, width)
      pushes.push(r)
      if (r.captured) {
        reportCapture(draft, w, t.regionId, actorId, turn)
        w.offensive!.objectiveRegionIds = w.offensive!.objectiveRegionIds.filter((x) => x !== t.regionId)
      }
    }
    logFront(w, turn, `${actor.name} pushed: ${pushes.map((p) => pushLine(draft, p)).join('; ')}.`)
  })
  pushes = pushes.map((p) => ({ ...p }))
  const head = continuing
    ? `The offensive against ${target.name} presses on with ${pct}% of the armed forces (about ${n(troops)} troops), extended for 60 days.`
    : `Offensive launched against ${target.name}: ${pct}% of the armed forces (about ${n(troops)} troops) committed for 60 days.`
  const objective = objectiveRegionId ? objectiveLine(next, next.wars[war.id], actorId, objectiveRegionId) : ''
  if (already) {
    return { ok: true, state: next, message: `${head}${objective} Your forces have already made today's push; the fighting goes on every day, and the next concentrated push can be ordered tomorrow. ${frontSummary(next, next.wars[war.id], actorId, targetId)}` }
  }
  const lostUs = pushes.reduce((s, p) => s + p.attackerLost, 0)
  const lostThem = pushes.reduce((s, p) => s + p.defenderLost, 0)
  const main = pushes[0]
  const fell = pushes.filter((p) => p.captured).map((p) => nameOf(next, p.regionId))
  const stalled = pushes.every((p) => !p.captured && p.after <= p.before)
  let outlook = ''
  if (main && !main.captured && main.after > main.before) {
    const perDay = (main.after - main.before) / 1.6 / 3
    outlook = ` At this pace ${nameOf(next, main.regionId)} could fall in about ${Math.max(1, Math.round((100 - main.after) / Math.max(0.1, perDay)))} days.`
  }
  const advice = stalled ? ` To break through: commit more of the army ("attack ${target.name} with 80% of our troops"), mobilize reserves, or bomb the sector first.` : ''
  return {
    ok: true,
    state: next,
    message: `${head}${objective} Today's push: ${pushes.map((p) => pushLine(next, p)).join('; ')}.${fell.length ? ` ${fell.join(' and ')} ${fell.length > 1 ? 'are' : 'is'} now under your control.` : ''} On the main sector ${oddsText(main?.ratio ?? 0)}. Losses: about ${n(lostUs)} of your troops; ${target.name} lost about ${n(lostThem)}.${outlook}${advice} ${frontSummary(next, next.wars[war.id], actorId, targetId)}`,
  }
}

function objectiveLine(s: WorldState, war: War, actorId: string, regionId: string): string {
  const region = s.regions[regionId]
  if (!region) return ''
  if (sideOf(war, actorId).includes(region.controllerId)) return ` ${region.name} is already in your hands.`
  const onFront = frontTargets(s, war, sideOf(war, actorId)).some((t) => t.regionId === regionId)
  if (onFront) return ` Objective: ${region.name}.`
  const via = neighbours(regionId).map((id) => s.regions[id]).filter((r) => r && !sideOf(war, actorId).includes(r.controllerId) && r.countryId === region.countryId).map((r) => r.name)
  return ` Objective: ${region.name}. It is not on the front line yet; the offensive fights its way toward it${via.length ? ` (through ${via.slice(0, 2).join(' or ')})` : ''}.`
}

/** "Take / capture / besiege <region>" during a war. */
export function validateTakeRegion(state: WorldState, actorId: string, enemyId: string, regionId: string, turn: number, percent: number | null = null): ValidationResult {
  const region = state.regions[regionId]
  if (!region) return { ok: false, message: 'That region does not exist.' }
  return validateOffensive(state, actorId, enemyId, percent, turn, regionId)
}

/** "Bomb X": an air campaign against the enemy's forces and front sector. */
export function validateAirStrike(state: WorldState, actorId: string, targetId: string | null, regionId: string | null, turn: number): ValidationResult {
  const target = targetId ? state.entities[targetId] : null
  if (!target) return { ok: false, message: 'Bomb whom?' }
  const war = warBetween(state, actorId, target.id)
  if (!war) return { ok: false, message: `Bombing ${target.name} would be an act of war. Declare war first, or order "invade ${target.name}".` }
  const actor = state.entities[actorId]
  const planes = actor.military.equipment.aircraft
  if (planes < 10) return { ok: false, message: `${actor.name} has too few combat aircraft (${planes}) for an air campaign. Build aircraft first.` }
  const f0 = war.front
  if (f0?.lastAirTurn === turn) return { ok: false, message: 'The air force has already flown today\'s strikes; order the next campaign tomorrow.' }
  const sector = regionId && state.regions[regionId] && enemySideOf(war, actorId).includes(state.regions[regionId].controllerId)
    ? regionId
    : (chooseTargets(state, war, actorId, 1, turn)[0]?.regionId ?? null)
  const theirPlanes = enemySideOf(war, actorId).reduce((s, id) => s + (state.entities[id]?.military.equipment.aircraft ?? 0), 0)
  const superiority = planes / Math.max(1, planes + theirPlanes) // 0..1
  let lostPlanes = 0
  let hit = { tanks: 0, artillery: 0, personnel: 0 }
  let gained = 0
  const next = produce(state, (draft) => {
    const w = draft.wars[war.id]
    const f = ensureFront(draft, w)
    f.lastAirTurn = turn
    const strength = Math.min(1, planes / 400) * (0.3 + superiority)
    for (const id of enemySideOf(w, actorId)) {
      const e = draft.entities[id]
      if (!e) continue
      const q = e.military.equipment
      const t = Math.round(q.tanks * 0.012 * strength)
      const a = Math.round(q.artillery * 0.015 * strength)
      const p = Math.round(e.military.personnelActive * 0.0015 * strength)
      q.tanks -= t
      q.artillery -= a
      e.military.personnelActive -= p
      const l = (f.losses[id] ??= { personnel: 0, tanks: 0, artillery: 0, aircraft: 0 })
      l.tanks += t
      l.artillery += a
      l.personnel += p
      hit = { tanks: hit.tanks + t, artillery: hit.artillery + a, personnel: hit.personnel + p }
    }
    lostPlanes = Math.round(planes * 0.006 * (1 - superiority) * 2)
    draft.entities[actorId].military.equipment.aircraft -= lostPlanes
    const mine = (f.losses[actorId] ??= { personnel: 0, tanks: 0, artillery: 0, aircraft: 0 })
    mine.aircraft += lostPlanes
    if (sector) {
      const r = draft.regions[sector]
      r.infrastructureLevel = Math.max(0, r.infrastructureLevel - 6 * strength)
      // Softened ground: the next assault starts further along.
      const p = f.progress[sector]
      const before = p && sideOf(w, actorId).includes(p.by) ? p.pct : 0
      gained = Math.round(Math.min(99 - before, 12 * strength) * 10) / 10
      f.progress[sector] = { by: actorId, pct: before + gained }
    }
    strikeOp(draft, actorId, sector ? draft.regions[sector].controllerId : target.id, sector, turn, war.id)
    logFront(w, turn, `${actor.name}'s air force struck ${sector ? draft.regions[sector].name : target.name}.`)
  })
  const sky = superiority >= 0.7 ? 'Your air force controls the skies' : superiority >= 0.45 ? 'The skies are contested' : 'The enemy air force is stronger, and the strikes are costly'
  const def = sector ? defenceOf(next, next.wars[war.id], sector, turn) : null
  return {
    ok: true,
    state: next,
    message: `Air strikes on ${sector ? `${next.regions[sector].name}, ${target.name}` : target.name}: ${hit.tanks + hit.artillery + hit.personnel === 0 ? `little of ${target.name}'s forces was hit` : `about ${count(hit.tanks, 'tank', 'tanks')}, ${count(hit.artillery, 'artillery piece', 'artillery pieces')} and ${count(hit.personnel, 'soldier', 'troops')} of ${target.name} were hit`}.${sector ? ` The sector is softened for the ground assault (+${gained}%${def?.why.length ? `; still defended by ${def.why.join(', ')}` : ''}).` : ''} ${sky}; ${lostPlanes ? `${lostPlanes} of your aircraft were lost.` : 'none of your aircraft were lost.'} Planes can fly again tomorrow (${formatGameDate(turn + 1)}).`,
  }
}
