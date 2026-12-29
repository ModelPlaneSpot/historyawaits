import type { Fleet, FleetMission, WorldState } from '@/domain/schemas'
import { adjustOpinion } from '../../modules/diplomacy'
import { refuse, registerOrders, usdText, type ParseHelp } from '../civicOrders'
import { changeConduct, remember } from '../relations'
import { atWarWith, ensurePlayerFleet, fleetsOf, sail, straitsClosedTo } from './fleets'
import { coastsOf, routeBetween, SEA, seaIn, shoresOf } from './seas'

/** The player's orders for fleets. */
const FLEET_WORD = /\b(?:fleets?|navy|navies|naval\s+(?:task\s+)?(?:force|group)s?|task\s+(?:force|group)s?|carriers?(?:\s+strike)?(?:\s+groups?)?|warships|destroyers|frigates|flotillas?|squadrons?|gunboats)\b/i
const MISSION_WORD: [RegExp, FleetMission][] = [
  [/\bblockad\w*/i, 'blockade'],
  [/\b(?:escort\w*|protect\w* (?:the )?shipping|protect\w* (?:merchant|commercial|oil) ships|keep (?:the )?(?:strait|canal|sea lanes?) open|freedom of navigation)\b/i, 'escort'],
  [/\b(?:deter\w*|show (?:of )?force|warn\w*|press(?:ure)?\w*|intimidat\w*|threaten\w*|send a (?:message|signal))\b/i, 'deterrence'],
  [/\b(?:exercises?|drills?|manoeuvres|maneuvers|war games)\b/i, 'exercise'],
]
const MISSION_TEXT: Record<FleetMission, string> = { home: 'home waters', patrol: 'on patrol', deterrence: 'to deter', escort: 'to escort merchant ships', blockade: 'to blockade', exercise: 'for exercises' }
const COST = 1e8

/** The fleet of ours a text names ("the Sixth Fleet", "the Black Sea Fleet"). */
function namedFleet(w: WorldState, me: string, t: string): Fleet | null {
  const l = fleetsOf(w, me)
  const low = t.toLowerCase()
  return l.find((f) => low.includes(f.name.toLowerCase())) ?? l.find((f) => { const core = f.name.toLowerCase().replace(/^(?:us|uk|french|royal navy|korean|turkish|egyptian|saudi|canadian)\s+/, ''); return core.length > 6 && low.includes(core) }) ?? null
}
/** Our fleet best placed for a voyage: free, and nearest. */
function bestFleet(w: WorldState, me: string, sea: string): Fleet | null {
  const l = fleetsOf(w, me).map((f) => ({ f, r: routeBetween(f.route.length ? f.route[0].seaId : f.seaId, sea) })).filter((x) => x.r)
  l.sort((a, b) => Number(a.f.mission === 'blockade') - Number(b.f.mission === 'blockade') || Number(a.f.based) - Number(b.f.based) || a.r!.km - b.r!.km || b.f.ships - a.f.ships)
  return l[0]?.f ?? null
}
const nm = (w: WorldState, id: string | null) => (id ? (w.entities[id]?.name ?? id) : '')

/** The country after "deter", "blockade", "against" or "off the coast of". */
function targetIn(t: string, h: ParseHelp, mission: FleetMission): string | null {
  const m = t.match(/\b(?:blockad\w*|deter\w*|against|warn\w*|press\w*|intimidat\w*|threaten\w*|off(?:\s+the)?\s+coasts?\s+of|off|near|around|outside)\s+(?:of\s+|on\s+)?(.+?)(?:\s+(?:with|using|and|to|from|in|by)\b.*)?$/i)
  const id = m ? h.country(m[1]) : null
  if (id && id !== h.me.id) return id
  if (mission === 'blockade' || mission === 'deterrence') { const c = h.country(t.replace(SEA_NAMES, ' ')); return c && c !== h.me.id ? c : null }
  return null
}
const SEA_NAMES = /\b(?:the\s+)?(?:(?:north|south|east|west|central|eastern|western|south[- ]east)\s+)?(?:atlantic|pacific|indian ocean|mediterranean|baltic|black sea|red sea|north sea|caribbean|south china sea|east china sea|yellow sea|sea of japan|persian gulf|gulf of \w+|strait of \w+|\w+ strait|\w+ canal)\b/gi

registerOrders(
  {
    kind: 'fleet_deploy', category: 'military', importance: 'major',
    prompt: 'fleet_deploy|<sea id> <patrol|deterrence|escort|blockade|exercise> <target country id or -> <fleet id or ->: send one of our fleets to a sea, or off a country\'s coast',
    parse: (t, h) => {
      const fleetWord = FLEET_WORD.test(t) || /\bnaval blockade\b/i.test(t) || (/^(?:send|deploy|move|sail|station|dispatch)\b.*\bships?\b/i.test(t) && !!seaIn(t))
      if (!fleetWord || (/^send\s+[\d.,]+/i.test(t) && !seaIn(t)) || /\b(?:build|buy|order|purchase|produce|recruit)\s+(?:\d+\s+)?(?:new\s+)?(?:warships|destroyers|frigates|carriers?)\b/i.test(t)) return null
      if (!/\b(?:send|deploy|move|dispatch|station|sail|position|redeploy|order|impose|begin|start|launch|blockade|patrol|escort|show)\b/i.test(t) || /\b(?:home|back|recall|withdraw|return)\b/i.test(t)) return null
      // A fleet's own name can hold a sea ("the Black Sea Fleet"): read past it.
      const fleet = namedFleet(h.world, h.me.id, t)
      const at = fleet ? t.toLowerCase().indexOf(fleet.name.toLowerCase()) : -1
      const rest = fleet && at >= 0 ? `${t.slice(0, at)} ${t.slice(at + fleet.name.length)}` : t
      const mission = MISSION_WORD.find(([re]) => re.test(rest))?.[1] ?? 'patrol'
      const target = targetIn(rest, h, mission)
      const named = seaIn(rest)
      const sea = named?.id ?? (target ? coastsOf(h.world, target)[0] : null) ?? (() => { const c = h.country(rest); return c && c !== h.me.id ? coastsOf(h.world, c)[0] : null })()
      if (!sea) return null
      return { detail: `${sea} ${mission} ${target ?? '-'} ${fleet?.id ?? '-'}`, target }
    },
    label: (p, w) => { const [sea, mission, target] = p.detail.split(' '); return `Send a fleet to ${SEA[sea]?.name ?? 'sea'} ${MISSION_TEXT[mission as FleetMission] ?? ''}${target && target !== '-' ? ` ${nm(w, target)}` : ''}`.trim() },
    headline: (p, w, A) => { const [sea, mission, target] = p.detail.split(' '); return mission === 'blockade' ? `${A} Imposes a Naval Blockade on ${nm(w, target)}` : `${A} Sends Warships to ${(SEA[sea]?.name ?? 'Sea').replace(/^the /, 'the ')}` },
    apply: (d, id, p, turn) => {
      const [sea, mission, rawTarget, rawFleet] = p.detail.split(' ') as [string, FleetMission, string, string]
      const target = rawTarget && rawTarget !== '-' ? rawTarget : null
      const S = SEA[sea] ?? refuse('Which sea should the fleet go to?')
      ensurePlayerFleet(d, id)
      if (!fleetsOf(d, id).length) refuse(d.entities[id].military.equipment.ships < 5 ? 'Our navy is too small to send a fleet anywhere: it guards the coast.' : 'Our country has no coast, so it has no fleet to send.')
      if (target && !d.entities[target]) refuse('Which country?')
      if (mission === 'blockade') {
        if (!target) refuse('Which country should the fleet blockade?')
        if (!coastsOf(d, target).length) refuse(`${nm(d, target)} has no coast to blockade.`)
        if (!atWarWith(d, id, target)) refuse(`A naval blockade is an act of war. We are not at war with ${nm(d, target)}: declare war first, or send the fleet to deter it.`)
        if (!coastsOf(d, target).includes(sea)) refuse(`${cap(S.name)} is not off the coast of ${nm(d, target)}. Its coasts are on ${coastsOf(d, target).map((s) => SEA[s].name).join(', ')}.`)
      }
      if (mission === 'escort' && !S.straitId) refuse(`There is no strait in ${S.name} to keep open. Escorts go to the straits: Hormuz, the Red Sea and Bab el-Mandeb, Malacca, the Turkish Straits, Gibraltar, Taiwan, Panama or the Danish Straits.`)
      // The Montreux Convention: in wartime Turkey closes its straits to the
      // warships of countries that do not border the Black Sea.
      if (fleetsOf(d, id).every((x) => straitsClosedTo(d, id, sea, x.route.length ? x.route[0].seaId : x.seaId, x.homeSeaId))) {
        refuse('Turkey keeps the Turkish Straits closed to foreign warships while there is a war on the Black Sea, as the Montreux Convention allows. Our fleet cannot enter.')
      }
      const f = (rawFleet && rawFleet !== '-' ? fleetsOf(d, id).find((x) => x.id === rawFleet) : null) ?? bestFleet(d, id, sea) ?? refuse(`None of our fleets can reach ${S.name} by sea.`)
      if (f.seaId === sea && !f.route.length && f.mission === mission && f.targetId === target) refuse(`The ${f.name} is already in ${S.name}.`)
      const e = d.entities[id]
      if (e.economy.treasuryUsd < COST) refuse(`A deployment costs ${usdText(COST)} in fuel and pay, more than the treasury holds.`)
      const days = sail(d, f, sea, mission, target, turn) ?? refuse(`The ${f.name} cannot reach ${S.name} by sea.`)
      e.economy.treasuryUsd -= COST
      const shores = shoresOf(d, sea).filter((x) => x !== id)
      if (mission === 'blockade' && target) { changeConduct(d, id, { aggression: 6 }); remember(d, target, id, 'threat', -15, 'A naval blockade', turn) }
      if (mission === 'deterrence' && target) { adjustOpinion(d, target, id, -6); remember(d, target, id, 'threat', -8, `Warships sent to ${S.name}`, turn); changeConduct(d, id, { aggression: 2, credibility: 2 }) }
      const via = f.route.length > 1 ? `, by way of ${f.route.slice(0, -1).map((x) => SEA[x.seaId].name).slice(0, 3).join(', ')}` : ''
      const arrive = days <= 0 ? 'It is already in those waters' : `It will be there in about ${days} day${days === 1 ? '' : 's'}${via}`
      const what = mission === 'blockade' ? ` to blockade ${nm(d, target)}. Its ports will be cut off and its economy will suffer; ${nm(d, target)}'s navy may come out to fight` : mission === 'deterrence' ? (target ? ` to deter ${nm(d, target)}, which takes it as a threat` : ' as a show of force') : mission === 'escort' ? ` to escort merchant ships through ${S.name}` : mission === 'exercise' ? ' for exercises' : ' on patrol'
      return `The ${f.name} (about ${f.ships} warships) sails for ${S.name}${what}. ${arrive}.${shores.length ? ` It will be off the coasts of ${shores.slice(0, 4).map((x) => nm(d, x)).join(', ')}.` : ''} The deployment costs ${usdText(COST)}.`
    },
  },
  {
    kind: 'fleet_recall', category: 'military', importance: 'medium',
    prompt: 'fleet_recall|<fleet id or all>: bring a fleet, or all of them, back to home waters',
    parse: (t, h) => {
      if (!(FLEET_WORD.test(t) || /\bships\b/i.test(t)) || !/\b(?:bring|call|recall|withdraw|pull|order|send|return)\b/i.test(t) || !/\b(?:home|back|recall|withdraw\w*|return\w*)\b/i.test(t)) return null
      const f = namedFleet(h.world, h.me.id, t)
      const from = seaIn(t)
      const away = fleetsOf(h.world, h.me.id).filter((x) => x.seaId !== x.homeSeaId || x.route.length)
      const pick = f ?? (from ? away.find((x) => x.seaId === from.id || x.route.some((r) => r.seaId === from.id)) : null)
      return { detail: pick?.id ?? (/\ball\b|\bfleets\b|\bnavy\b/i.test(t) || away.length !== 1 ? 'all' : away[0].id) }
    },
    label: (p, w) => (p.detail === 'all' ? 'Bring our fleets home' : `Bring the ${(w.sim?.navy?.fleets ?? []).find((f) => f.id === p.detail)?.name ?? 'fleet'} home`),
    apply: (d, id, p, turn) => {
      const l = (p.detail === 'all' ? fleetsOf(d, id) : fleetsOf(d, id).filter((f) => f.id === p.detail)).filter((f) => f.seaId !== f.homeSeaId || f.route.length)
      if (!l.length) refuse(p.detail === 'all' ? 'All our fleets are in home waters.' : 'That fleet is already in home waters.')
      const out = l.map((f) => { const days = sail(d, f, f.homeSeaId, 'home', null, turn) ?? 0; return `the ${f.name} (${days} days to ${SEA[f.homeSeaId].name})` })
      return `${cap(out.join(', '))} ${l.length > 1 ? 'are' : 'is'} sailing home.`
    },
  },
)
const cap = (s: string) => s[0].toUpperCase() + s.slice(1)
