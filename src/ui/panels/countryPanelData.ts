import type { PoliticalParty } from '@/domain/schemas'

/** Party support ("approval", starting from seat shares) shown as shares
 *  that total 100%: what's left over is smaller parties and independents;
 *  if support overshoots 100% it's scaled down. Order (and so who wins
 *  elections) is unchanged. */
export function partySupport(parties: PoliticalParty[]): { name: string; ruling: boolean; pct: number }[] {
  const total = parties.reduce((sum, p) => sum + p.approval, 0)
  const scale = total > 100 ? 100 / total : 1
  // Parties under half a percent (would show as 0%) count toward "other".
  const rows = parties.map((p) => ({ name: p.name, ruling: p.ruling, raw: p.approval * scale })).filter((r) => r.raw >= 0.5 || r.ruling)
  const other = Math.max(0, 100 - rows.reduce((s, r) => s + r.raw, 0))
  if (other > 0.5) rows.push({ name: 'Other parties & independents', ruling: false, raw: other })
  // Largest-remainder rounding so the whole numbers shown sum to exactly 100.
  const floored = rows.map((r) => ({ ...r, pct: Math.floor(r.raw) }))
  let left = 100 - floored.reduce((s, r) => s + r.pct, 0)
  for (const r of [...floored].sort((a, b) => b.raw - Math.floor(b.raw) - (a.raw - Math.floor(a.raw)))) {
    if (left <= 0) break
    r.pct += 1
    left -= 1
  }
  return floored.map(({ name, ruling, pct }) => ({ name, ruling, pct }))
}

/** "Federal Armed Forces (Bundeswehr): German Army (...), German Navy (...)
 *  (2025)" -> ["German Army (...)", "German Navy (...)"]; null if the text
 *  doesn't follow that shape (then it's shown as written). */
export function parseBranches(text: string): string[] | null {
  const military = text.replace(/\s*\(\d{4}\)\s*$/, '').split(';')[0]
  const body = military.includes(':') ? military.slice(military.indexOf(':') + 1) : military
  const parts: string[] = []
  let depth = 0
  let cur = ''
  for (const ch of body) {
    if (ch === '(') depth++
    if (ch === ')') depth--
    if (ch === ',' && depth === 0) {
      parts.push(cur.trim())
      cur = ''
    } else cur += ch
  }
  parts.push(cur.trim())
  const items = parts.map((p) => p.replace(/^and\s+/, '')).filter(Boolean)
  return items.length >= 2 ? items : null
}
