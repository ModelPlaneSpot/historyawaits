import type { MetricDef } from '@/simulation/sim/rankings'

export function fmtUsd(v: number): string {
  const a = Math.abs(v)
  const sign = v < 0 ? '-' : ''
  if (a >= 1e12) return `${sign}$${(a / 1e12).toFixed(2)}T`
  if (a >= 1e9) return `${sign}$${(a / 1e9).toFixed(a >= 1e11 ? 0 : 1)}B`
  if (a >= 1e6) return `${sign}$${(a / 1e6).toFixed(0)}M`
  if (a >= 1e3) return `${sign}$${Math.round(a).toLocaleString()}`
  return `${sign}$${a.toFixed(0)}`
}

export function fmtCount(v: number): string {
  const a = Math.abs(v)
  if (a >= 1e9) return `${(v / 1e9).toFixed(2)}B`
  if (a >= 1e6) return `${(v / 1e6).toFixed(a >= 1e8 ? 0 : 1)}M`
  if (a >= 1e4) return `${Math.round(v / 1e3).toLocaleString()}k`
  return Math.round(v).toLocaleString()
}

export function fmtMetric(unit: MetricDef['unit'], v: number): string {
  switch (unit) {
    case 'usd':
      return fmtUsd(v)
    case 'pct':
      return `${v.toFixed(Math.abs(v) < 10 ? 1 : 0)}%`
    case 'km':
      return `${Math.round(v).toLocaleString()} km`
    case 'twh':
      return `${Math.round(v).toLocaleString()} TWh`
    case 'years':
      return `${v.toFixed(1)} yrs`
    case 'per1000':
      return `${v.toFixed(1)}‰`
    case 'score':
      return Math.abs(v) >= 1000 ? Math.round(v).toLocaleString() : v.toFixed(Math.abs(v) < 10 && v % 1 ? 1 : 0)
    default:
      return fmtCount(v)
  }
}

/** Categorical series colors on the game's dark panel surface, validated
 *  (dataviz validate_palette, dark, surface #131e24): blue, orange, aqua,
 *  yellow, magenta, violet. Assigned in this fixed order, never cycled. */
export const SERIES_COLORS = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#9887ef']
