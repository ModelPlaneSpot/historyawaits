import type { PowerRole, WorldEntity } from '@/domain/schemas'

export const GOVERNMENT_LABELS: Record<WorldEntity['government']['type'], string> = {
  democracy: 'Democracy',
  authoritarian: 'Authoritarian',
  monarchy: 'Monarchy',
  theocracy: 'Theocracy',
  military_junta: 'Military junta',
  communist_state: 'Communist state',
  failed_state: 'Failed state',
}

export const ROLE_LABELS: Record<PowerRole, string> = {
  power: 'Holds power',
  shared: 'Shares power',
  mostly_ceremonial: 'Mostly ceremonial',
  ceremonial: 'Ceremonial',
}

export function fmtUsd(n: number): string {
  const sign = n < 0 ? '-' : ''
  const a = Math.abs(n)
  if (a >= 1e12) return `${sign}$${(a / 1e12).toFixed(2)}T`
  if (a >= 1e9) return `${sign}$${(a / 1e9).toFixed(1)}B`
  if (a >= 1e6) return `${sign}$${(a / 1e6).toFixed(1)}M`
  return `${sign}$${Math.round(a).toLocaleString()}`
}

export function fmtCompact(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`
  if (n >= 1e6) return `${(n / 1e6).toFixed(2)}M`
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`
  return String(Math.round(n))
}
