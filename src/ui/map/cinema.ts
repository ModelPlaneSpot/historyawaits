import { useEffect, useRef, type RefObject } from 'react'
import type { GeoProjection } from 'd3-geo'
import { select } from 'd3-selection'
import 'd3-transition'
import { zoomIdentity, type ZoomBehavior, type ZoomTransform } from 'd3-zoom'
import { useCinema } from '@/state/cinemaStore'
import { useGameStore } from '@/state/gameStore'
import { usePreferences, type CinemaSpeed } from '@/state/preferences'

/**
 * The camera tour of a turn's new markers. For each marker in turn it
 * flies the way a documentary would: out to see more of the world, across,
 * and in again (d3's smooth zoom path, its length set by the distance),
 * then the marker makes its entrance and its notice is read; after the
 * last one the camera returns to where the player was. It only moves the
 * camera and shows markers already in the game's state; a drag or zoom by
 * the player ends it at once (MapView).
 */
const SPEED: Record<CinemaSpeed, { fly: number; hold: number }> = {
  slow: { fly: 1.45, hold: 4200 },
  normal: { fly: 1, hold: 2900 },
  fast: { fly: 0.6, hold: 1700 },
}
/** The height of the current flight's path (see fly). */
let rhoNow = 1.6
const ours = (x: ZoomView, y: ZoomView) => zoomPath(x, y, rhoNow)
/** The map's own zoom path, put back after a flight. */
type ZoomView = [number, number, number]
type Interp = (a: ZoomView, b: ZoomView) => (t: number) => ZoomView
const ORIGINAL = new WeakMap<object, Interp>()
/** How close the camera comes: battles closer, missions a little wider. */
const ZOOM_FOR = [0, 6, 6, 5, 5, 5, 4.5]

interface Args {
  canvasRef: RefObject<HTMLCanvasElement | null>
  zoomRef: RefObject<ZoomBehavior<HTMLCanvasElement, unknown> | null>
  transform: ZoomTransform
  size: { width: number; height: number }
  projection: GeoProjection
  /** Space taken by panels on the right, kept clear of the marker. */
  cover: number
  /** When another camera tour (an order's countries) ends. */
  tourUntil: RefObject<number>
}

export function useCinemaCamera({ canvasRef, zoomRef, transform, size, projection, cover, tourUntil }: Args): void {
  const view = useRef(transform)
  useEffect(() => { view.current = transform }, [transform])
  const home = useRef<ZoomTransform | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const phase = useCinema((c) => c.phase)
  const nonce = useCinema((c) => c.nonce)
  const covered = useGameStore((s) => s.showTurnSummary)

  const clear = () => { if (timer.current) clearTimeout(timer.current); timer.current = null }

  /** Flies there along the zoom path; `done` when it arrives. */
  const fly = (to: ZoomTransform, speed: number, done?: () => void) => {
    const canvas = canvasRef.current
    const zoom = zoomRef.current
    if (!canvas || !zoom) return
    const { width: W, height: H } = size
    const from = view.current
    const a: [number, number, number] = [(W / 2 - from.x) / from.k, (H / 2 - from.y) / from.k, W / from.k]
    const b: [number, number, number] = [(W / 2 - to.x) / to.k, (H / 2 - to.y) / to.k, W / to.k]
    // A little more height on the way than d3's default, for the sense of travel.
    // Out, across and in: a hop worth the name rises clearly above both
    // ends (the plain path barely climbs between nearby places).
    const far = Math.hypot(a[0] - b[0], a[1] - b[1]) > Math.min(a[2], b[2]) * 0.3
    let path = zoomPath(a, b, 1.6)
    rhoNow = 1.6
    if (far) for (const r of [1.6, 2.4, 3.4, 5]) {
      path = zoomPath(a, b, r)
      rhoNow = r
      let top = 0
      for (let i = 1; i < 20; i++) top = Math.max(top, path(i / 20)[2])
      if (top >= Math.max(a[2], b[2]) * 1.5) break
    }
    const ms = Math.round(Math.min(4600, Math.max(1100, path.duration * 0.9)) * speed)
    // d3-zoom runs the flight, so the map hears of every step; it follows
    // our path for this one flight (calling zoom.transform from a tween
    // would cut the transition short).
    const now = zoom.interpolate()
    const plain: Interp = ORIGINAL.get(zoom) ?? now
    ORIGINAL.set(zoom, plain)
    zoom.interpolate(ours)
    const back = () => { zoom.interpolate(plain) }
    select(canvas)
      .interrupt()
      .transition()
      .duration(ms)
      .call(zoom.transform, to)
      .on('end', () => { back(); done?.() })
      .on('interrupt', back)
  }

  /** Where the camera stops for a marker. */
  const target = (at: [number, number], from: [number, number] | undefined, priority: number): ZoomTransform => {
    const p = projection(at)
    if (!p) return view.current
    const q = from ? projection(from) : null
    let k = ZOOM_FOR[priority] ?? 5
    let cx = p[0]
    let cy = p[1]
    // An arrow: both its ends in sight.
    if (q) {
      const span = Math.max(Math.abs(p[0] - q[0]) / (size.width * 0.55), Math.abs(p[1] - q[1]) / (size.height * 0.55))
      if (span > 0) k = Math.min(k, 1 / span)
      cx = (p[0] + q[0]) / 2
      cy = (p[1] + q[1]) / 2
    }
    k = Math.max(1.5, Math.min(14, k))
    // The notice stands at the bottom: keep the marker above it (higher on a short map).
    return zoomIdentity.translate(size.width / 2 - cover - cx * k, size.height * (size.height < 560 ? 0.24 : 0.4) - cy * k).scale(k)
  }
  // The summary of the turn closes: the tour begins.
  useEffect(() => {
    if (phase !== 'waiting' || covered) return
    const begin = () => { if (useCinema.getState().phase !== 'waiting') return; home.current = view.current; useCinema.getState().next() }
    const wait = Math.max(0, (tourUntil.current ?? 0) - performance.now())
    if (!wait) { begin(); return }
    const t = setTimeout(begin, wait + 300)
    return () => clearTimeout(t)
  }, [phase, covered, tourUntil])

  // Each move of the tour.
  useEffect(() => {
    clear()
    const c = useCinema.getState()
    const speed = SPEED[usePreferences.getState().cinemaSpeed]
    if (c.phase === 'idle') {
      // Done: back to the player's own view, if the tour got under way.
      if (home.current && c.index >= c.queue.length && c.queue.length) fly(home.current, speed.fly)
      home.current = null
      return
    }
    if (c.phase === 'waiting' || c.index < 0) return
    const item = c.queue[c.index]
    if (!item) return
    const id = item.marker.id
    const arrived = c.spotlight?.id === id && !c.hidden.has(id)
    if (c.phase === 'paused') {
      if (!arrived) fly(target(item.marker.at, item.marker.from, item.priority), speed.fly, () => useCinema.getState().reveal(id))
      return
    }
    const hold = () => { timer.current = setTimeout(() => { if (useCinema.getState().phase === 'playing') useCinema.getState().next() }, speed.hold) }
    if (arrived) { hold(); return }
    fly(target(item.marker.at, item.marker.from, item.priority), speed.fly, () => {
      if (useCinema.getState().queue[useCinema.getState().index]?.marker.id !== id) return
      useCinema.getState().reveal(id)
      if (useCinema.getState().phase === 'playing') hold()
    })
    return clear
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nonce])

  useEffect(() => clear, [])


}

/**
 * The smooth zoom path of van Wijk and Nuij ("Smooth and efficient zooming
 * and panning", 2003), as in d3-interpolate: views are [centre x, centre y,
 * width]; rho sets how high the camera rises on the way. `duration` is
 * the time, in ms, that keeps the speed of travel even.
 */
export function zoomPath(a: [number, number, number], b: [number, number, number], rho = Math.SQRT2): ((t: number) => [number, number, number]) & { duration: number } {
  const [ux0, uy0, w0] = a
  const [ux1, uy1, w1] = b
  const rho2 = rho * rho
  const dx = ux1 - ux0
  const dy = uy1 - uy0
  const d2 = dx * dx + dy * dy
  let S: number
  let f: (t: number) => [number, number, number]
  if (d2 < 1e-12) {
    S = Math.log(w1 / w0) / rho
    f = (t) => [ux0 + t * dx, uy0 + t * dy, w0 * Math.exp(rho * t * S)]
  } else {
    const d1 = Math.sqrt(d2)
    const b0 = (w1 * w1 - w0 * w0 + rho2 * rho2 * d2) / (2 * w0 * rho2 * d1)
    const b1 = (w1 * w1 - w0 * w0 - rho2 * rho2 * d2) / (2 * w1 * rho2 * d1)
    const r0 = Math.log(Math.sqrt(b0 * b0 + 1) - b0)
    const r1 = Math.log(Math.sqrt(b1 * b1 + 1) - b1)
    S = (r1 - r0) / rho
    const cosh = (x: number) => ((x = Math.exp(x)) + 1 / x) / 2
    const sinh = (x: number) => ((x = Math.exp(x)) - 1 / x) / 2
    const tanh = (x: number) => ((x = Math.exp(2 * x)) - 1) / (x + 1)
    f = (t) => {
      const s = t * S
      const coshr0 = cosh(r0)
      const u = (w0 / (rho2 * d1)) * (coshr0 * tanh(rho * s + r0) - sinh(r0))
      return [ux0 + u * dx, uy0 + u * dy, (w0 * coshr0) / cosh(rho * s + r0)]
    }
  }
  return Object.assign(f, { duration: (Math.abs(S) * 1000 * rho) / Math.SQRT2 })
}
