import type { GeoProjection } from 'd3-geo'
import type { Fleet, WorldState } from '@/domain/schemas'
import { positionOf, SEA } from '@/simulation/sim/navy'

/** Fleets on the map: a ship mark in the owner's colour, pointing where it
 *  sails, with the rest of its voyage dashed for the player's own. */
export interface FleetHit { id: string; x: number; y: number; r: number }

const MISSION: Record<Fleet['mission'], string> = { home: 'in home waters', patrol: 'on patrol', deterrence: 'deterring', escort: 'escorting merchant ships', blockade: 'blockading', exercise: 'on exercises' }

export function fleetText(state: WorldState, f: Fleet): string {
  const owner = state.entities[f.ownerId]?.name ?? f.ownerId
  const target = f.targetId ? ` ${state.entities[f.targetId]?.name ?? ''}` : ''
  const where = f.route.length ? `sailing for ${SEA[f.route[f.route.length - 1].seaId].name}` : `${MISSION[f.mission]}${f.mission === 'deterrence' || f.mission === 'blockade' ? target : ''} in ${SEA[f.seaId].name}`
  return `${f.name} (${owner}) · ${f.ships} warships · ${where}`
}

export function drawFleets(ctx: CanvasRenderingContext2D, state: WorldState, projection: GeoProjection, k: number): FleetHit[] {
  const fleets = state.sim?.navy?.fleets ?? []
  const me = state.playerEntityId
  const hits: FleetHit[] = []
  // Fleets standing in the same sea are spread around it.
  const crowd = new Map<string, number>()
  const placed = fleets.map((f) => {
    const p = positionOf(f, state.turn)
    const key = f.route.length ? `${f.id}` : f.seaId
    const n = crowd.get(key) ?? 0
    crowd.set(key, n + 1)
    return { f, p, n }
  })
  for (const { f, p, n } of placed) {
    const xy = projection([p.lon, p.lat])
    if (!xy) continue
    const total = f.route.length ? 1 : crowd.get(f.seaId)!
    const ring = total > 1 ? 7 / k : 0
    const a = (n / Math.max(1, total)) * Math.PI * 2
    const x = xy[0] + Math.cos(a) * ring
    const y = xy[1] + Math.sin(a) * ring
    const mine = f.ownerId === me
    const s = (3.2 + Math.log10(f.ships + 1) * 1.5) / k
    // The voyage still ahead, for the player's fleets.
    if (mine && f.route.length) {
      ctx.save()
      ctx.setLineDash([3 / k, 3 / k])
      ctx.lineWidth = 1.2 / k
      ctx.strokeStyle = 'rgba(232, 185, 90, 0.85)'
      ctx.beginPath()
      ctx.moveTo(x, y)
      let last = p.lon
      for (const step of f.route) {
        const sea = SEA[step.seaId]
        const q = projection([sea.lon, sea.lat])
        if (!q) continue
        if (Math.abs(sea.lon - last) > 180) ctx.moveTo(q[0], q[1])
        else ctx.lineTo(q[0], q[1])
        last = sea.lon
      }
      ctx.stroke()
      ctx.restore()
    }
    const heading = p.heading ?? (f.ownerId.charCodeAt(0) % 2 ? 0 : Math.PI)
    ctx.save()
    ctx.translate(x, y)
    ctx.rotate(heading)
    ctx.beginPath()
    // A hull seen from above: pointed bow, square stern.
    ctx.moveTo(s * 1.5, 0)
    ctx.lineTo(s * 0.3, -s * 0.62)
    ctx.lineTo(-s * 1.1, -s * 0.62)
    ctx.lineTo(-s * 1.1, s * 0.62)
    ctx.lineTo(s * 0.3, s * 0.62)
    ctx.closePath()
    ctx.fillStyle = state.entities[f.ownerId]?.mapColor ?? '#8a9aa6'
    ctx.fill()
    ctx.lineWidth = (mine ? 1.8 : 1) / k
    ctx.strokeStyle = mine ? '#e2b23c' : f.mission === 'blockade' ? '#e5534b' : '#0c1418'
    ctx.stroke()
    ctx.restore()
    if (k >= 4) {
      ctx.font = `${10 / k}px system-ui, sans-serif`
      ctx.fillStyle = 'rgba(230, 237, 243, 0.9)'
      ctx.fillText(f.name, x + s * 1.8, y + 3 / k)
    }
    hits.push({ id: f.id, x, y, r: Math.max(s * 1.6, 6 / k) })
  }
  return hits
}

export function fleetAt(hits: FleetHit[], x: number, y: number): string | null {
  let best: { id: string; d: number } | null = null
  for (const h of hits) {
    const d = Math.hypot(h.x - x, h.y - y)
    if (d <= h.r && (!best || d < best.d)) best = { id: h.id, d }
  }
  return best?.id ?? null
}
