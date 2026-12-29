/** Where the desks of the General Assembly stand: curved rows around the
 *  rostrum, cut by a central aisle and two side aisles. Pure geometry. */
export const DESK = { w: 76, h: 56 }
/** Height of the front wall, stage and rostrum above the first row. */
export const STAGE = 440
const SQUASH = 0.74
const FIRST = 320
const STEP = 86
const RAD = Math.PI / 180
const SIDE = 37 * RAD
const EDGE = 74 * RAD
const AISLE = 24
export interface Spot { x: number; y: number; row: number }
export interface Layout { width: number; height: number; cx: number; cy: number; spots: Spot[]; rows: { rx: number; ry: number }[]; /** Angles of the aisles and edges, from the middle. */ side: number; edge: number }

const clash = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.abs(a.x - b.x) < DESK.w + 4 && Math.abs(a.y - b.y) < DESK.h + 3

/** `count` desks, front row first and from left to right in each row. */
export function hallLayout(count: number): Layout {
  const spots: Spot[] = []
  const rows: { rx: number; ry: number }[] = []
  for (let row = 0; spots.length < count && row < 30; row++) {
    const rx = FIRST + row * STEP
    const at = (t: number) => ({ x: rx * Math.sin(t), y: rx * SQUASH * Math.cos(t), row })
    const near = spots.filter((s) => s.row >= row - 2)
    const right: Spot[] = []
    // The right half from the centre outwards; the left half mirrors it.
    for (const [from, to] of [[0, SIDE], [SIDE, EDGE]]) {
      const pad = (AISLE + (from ? DESK.w * 0.42 : DESK.w / 2)) / rx
      for (let t = from + pad; t <= to - (to === SIDE ? pad * 0.8 : 0); t += 0.6 / rx) {
        const p = at(t)
        if (p.x >= DESK.w / 2 + AISLE - 1 && !right.some((s) => clash(s, p)) && !near.some((s) => clash(s, p))) right.push(p)
      }
    }
    let l = [...right.map((s) => ({ ...s, x: -s.x })).reverse(), ...right]
    const left = count - spots.length
    // The last row fills from the middle.
    if (l.length > left) l = l.slice(Math.floor((l.length - left) / 2)).slice(0, left)
    rows.push({ rx, ry: rx * SQUASH })
    spots.push(...l)
  }
  const last = rows[rows.length - 1]
  const cx = Math.round(Math.max(...spots.map((s) => s.x)) + DESK.w)
  const cy = Math.round(STAGE + DESK.h / 2 - Math.min(...spots.map((s) => s.y)))
  for (const s of spots) { s.x = Math.round(s.x + cx); s.y = Math.round(s.y + cy) }
  return { width: cx * 2, height: Math.round(cy + last.ry + DESK.h), cx, cy, spots, rows, side: SIDE, edge: EDGE }
}
