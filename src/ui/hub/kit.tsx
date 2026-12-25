import type { WorldState } from '@/domain/schemas'
import { useGameStore } from '@/state/gameStore'

/** Small pieces shared by the tabs of the World window. */
export interface TabProps {
  state: WorldState
  entityId: string | null
  setEntityId: (id: string | null) => void
}
/** Sends an order in plain language and closes the window to show the result. */
export function useOrder() {
  const submit = useGameStore((s) => s.submitCommand)
  const close = useGameStore((s) => s.closeHub)
  return (text: string) => {
    close()
    void submit(text)
  }
}
export const tile = (label: string, value: string, sub?: string) => (
  <div className="hub-tile" key={label}>
    <div className="hub-tile-label">{label}</div>
    <div className="hub-tile-value">{value}</div>
    {sub && <div className="hub-tile-sub">{sub}</div>}
  </div>
)
export const pair = (label: string, value: string, hint?: string) => (
  <div className="hub-pair" key={label} title={hint}>
    <span>{label}</span>
    <span>{value}</span>
  </div>
)
export const pct = (v: number, d = 1) => `${v.toFixed(d)}%`
export const signed = (v: number, d = 1) => `${v > 0 ? '+' : ''}${v.toFixed(d)}%`
export const tone = (v: number) => (v > 0 ? 'num up' : v < 0 ? 'num down' : 'num')
/** Monthly series ending now. */
export const monthly = (turn: number, h: number[]) => h.map((y, i) => ({ x: Math.max(0, turn - (h.length - 1 - i) * 10), y }))
export const NO_DATA = <div className="hub-empty">No data yet for this country. It appears after the first month.</div>

