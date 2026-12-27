import { normal } from './text'
import { refuse, registerOrders } from '../civicOrders'
import { EVENT_BY_ID } from './catalog'
import { buildScene } from './context'
import { eventOptions, respond } from './engine'

export { advanceEvents, awaits, pairsOf, CATEGORY_LABEL, eventOptions, playerOf, respond, spawnEvent, type EventOption } from './engine'
export { buildScene, Ctx } from './context'
export { EVENT_BY_ID, EVENT_DEFS } from './catalog'

/** The player's answer to an event: a button, or the same words typed. */
registerOrders({
  kind: 'event_response', category: 'diplomacy',
  prompt: 'event_response|<event id> <answer id> (the player answers an open international event)',
  parse: (text, { world, me }) => {
    const m = text.match(/^\s*event response (\S+) (\w+)\s*$/i)
    if (m) return { detail: `${m[1]} ${m[2].toLowerCase()}` }
    const t = normal(text)
    if (t.length < 5) return null
    const open = (world.sim?.events ?? []).filter((e) => (e.status === 'active' || e.status === 'proposal') && e.waiting.some((w) => w.id === me.id)).reverse()
    if (!open.length) return null
    const scene = buildScene(world, world.turn)
    for (const ev of open) for (const o of eventOptions(scene, ev, me.id)) if (normal(o.label) === t) return { detail: `${ev.id} ${o.id}` }
    return null
  },
  label: (p, world) => {
    const [id, opt] = p.detail.split(' ')
    const ev = world.sim?.events?.find((e) => e.id === id)
    const o = ev && world.sim ? eventOptions(buildScene(world, world.turn), ev, world.playerEntityId).find((x) => x.id === opt) : null
    return ev ? `${o?.label ?? opt} (${EVENT_BY_ID[ev.def]?.name ?? ev.title})` : 'Answer an international event'
  },
  apply: (d, id, p, turn) => {
    const [evId, opt] = p.detail.split(' ')
    const ev = d.sim?.events?.find((e) => e.id === evId)
    if (!ev) refuse('That event is no longer open.')
    const text = respond(buildScene(d, turn), ev, id, opt)
    if (!text) refuse('That answer is no longer possible.')
    return text
  },
})
