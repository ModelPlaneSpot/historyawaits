import type { BudgetLine, StructuredAction, TaxType, WorldState } from '@/domain/schemas'
import { parseCivic } from '@/simulation/sim/civicOrders'
import { taxRateOf } from '@/simulation/sim/taxes'
import { budgetLinePct } from '@/simulation/sim/finance'
import { findCompany, findSector } from '@/simulation/sim/companies'

/** Plain-language orders on budgets, money, migration and companies. Called
 *  by fallbackParser.ts before its other rules; null = not one of these.
 *  "%" has already been normalized to "percent", "% of GDP" to "percent". */
const LINES: [RegExp, BudgetLine][] = [
  [/\b(?:education|schools?|teachers)\b/i, 'education'],
  [/\b(?:health\s*care|health|hospitals?)\b/i, 'healthcare'],
  [/\b(?:pensions?)\b/i, 'pensions'],
  [/\b(?:welfare|social|unemployment\s+benefits?)\b/i, 'welfare'],
  [/\b(?:infrastructure|public\s+works|transport)\b/i, 'infrastructure'],
  [/\b(?:police|policing|justice|courts?|administration|public\s+order)\b/i, 'administration'],
  [/\b(?:housing|homes)\b/i, 'housing'],
  [/\b(?:famil(?:y|ies)|child\s*care|child\s+benefits?|parental)\b/i, 'family'],
  [/\b(?:foreign\s+aid|development\s+aid)\b/i, 'aid'],
]
const TAXES: [RegExp, TaxType][] = [
  [/\b(?:corporat(?:e|ion)|compan(?:y|ies)|business(?:es)?|profits?)\b/i, 'corporate'],
  [/\b(?:payroll|social(?:\s+security)?\s+contributions?|social\s+security)\b/i, 'payroll'],
  [/\b(?:vat|gst|sales|consumption|value[- ]added)\b/i, 'consumption'],
  [/\b(?:property|wealth|land|inheritance|real\s+estate|the\s+(?:rich|wealthy))\b/i, 'property'],
  [/\bincomes?\b/i, 'income'],
]
const UP = /^(?:please\s+)?(?:rais|increas|boost|expand|grow|add|put\s+more|spend\s+more|invest\s+more|hike|double)/i
const DOWN = /^(?:please\s+)?(?:cut|reduc|lower|decreas|slash|trim|halve|spend\s+less)/i
const GENERIC = /^(?:(?:the|our|all|key|strategic|major|some|state[- ]owned|state)\s+)*(?:industries|industry|companies|company|enterprises|sectors?|firms|businesses|assets|holdings)?$/i

export function economyOrder(raw: string, world: WorldState, playerId: string, country: (text: string) => string | null = () => null): Partial<StructuredAction> | null {
  const t = raw.trim().replace(/[.!]+$/, '')
  const me = world.entities[playerId]
  if (me && !t.endsWith('?')) {
    const civic = parseCivic(t, { world, me, country })
    if (civic) return civic
  }
  const n = world.sim?.nations[playerId]
  let m: RegExpMatchArray | null

  // Central bank.
  if (/\binterest\s+rates?\b|\bpolicy\s+rate\b/i.test(t) && !/\bloan|\?$/i.test(t)) {
    const cur = n?.finance?.policyRatePct
    const v = t.match(/\b(by|to|at)\s+([\d.]+)/i)
    if (v) return { action: 'set_interest_rate', percent: v[1].toLowerCase() === 'by' && cur != null ? Math.max(0, cur + (DOWN.test(t) ? -1 : 1) * Number(v[2])) : Number(v[2]) }
    if (cur != null && UP.test(t)) return { action: 'set_interest_rate', percent: cur + 1 }
    if (cur != null && DOWN.test(t)) return { action: 'set_interest_rate', percent: Math.max(0, cur - 1) }
    return null
  }
  if (/\bcentral\s+bank\b/i.test(t)) {
    if (/\b(?:grant|restore|give|guarantee|respect)\b.*\bindependen|make\b.*\bindependen/i.test(t)) return { action: 'set_bank_independence', note: 'restore' }
    if (/\b(?:take|seize|assume)\s+(?:\w+\s+)?control\b|\b(?:end|abolish|remove|revoke)\b.*\bindependen/i.test(t)) return { action: 'set_bank_independence', note: 'end' }
    // Never let a bank be mistaken for a place to invade.
    return { action: 'unsupported', note: 'With the central bank you can "take control of the central bank", "make the central bank independent" or, once the government controls it, "set the interest rate to 3%".' }
  }

  // One tax: "cut corporate tax to 15 percent", "raise VAT by 2".
  if (/\btax(?:es)?\b|\bvat\b|\bgst\b|\bcontributions\b/i.test(t) && !/\b(?:carbon|import|export|tariffs?)\b/i.test(t) && !/\?$/.test(t)) {
    const type = TAXES.find(([re]) => re.test(t))?.[1]
    const rich = /^(?:please\s+)?tax\s+the\b/i.test(t)
    const down = DOWN.test(t) || /^(?:please\s+)?(?:abolish|scrap|end|remove|eliminate)\b/i.test(t)
    if (type && n?.finance?.taxMix && me && (rich || down || UP.test(t) || /^(?:please\s+)?(?:set|introduce|put)\b/i.test(t))) {
      const cur = taxRateOf(me, n, type)
      const v = t.match(/\b(by|to|at|of)?\s*([\d.]+)(?:\s*percent)?/i)
      const step = type === 'property' ? 0.2 : 2
      const rate = /^(?:please\s+)?(?:abolish|scrap|end|remove|eliminate)\b/i.test(t) ? 0
        : v ? (v[1]?.toLowerCase() === 'by' ? cur + (down ? -1 : 1) * Number(v[2]) : Number(v[2]))
        : /^(?:please\s+)?double/i.test(t) ? cur * 2 : /^(?:please\s+)?halve/i.test(t) ? cur / 2 : /^(?:please\s+)?set/i.test(t) ? null : cur + (down ? -step : step)
      return { action: 'set_tax_type', note: type, percent: rate == null ? null : Math.round(Math.max(0, rate) * 100) / 100 }
    }
  }

  // Retirement age.
  if ((m = t.match(/\b(?:retirement|pension)\s+age\b(?:.*?\b(to|by|at)\s+(\d+))?/i))) {
    const cur = n?.society?.retirementAge ?? 65
    const v = m[2] ? Number(m[2]) : null
    if (v == null && !UP.test(t) && !DOWN.test(t)) return null
    return { action: 'set_retirement_age', quantity: v != null && (m[1].toLowerCase() !== 'by' || v > 20) ? v : cur + (DOWN.test(t) ? -1 : 1) * (v ?? 1) }
  }

  // Immigration.
  if (/\b(?:im)?migra(?:tion|nts?)\b/i.test(t) && !/\brefugee/i.test(t)) {
    const cur = n?.society?.immigrationPolicy ?? 50
    const v = t.match(/\bto\s+(\d+)\b/)
    if (v && /policy|openness/i.test(t)) return { action: 'set_immigration_policy', percent: Number(v[1]) }
    if (/\b(?:ban|stop|halt|end|close)\b/i.test(t)) return { action: 'set_immigration_policy', percent: 5 }
    if (/\b(?:restrict|limit|tighten|reduce|cut|lower|curb|less|fewer|decrease)\b/i.test(t)) return { action: 'set_immigration_policy', percent: Math.max(5, cur - 20) }
    if (/\b(?:open|welcome|encourage|increase|raise|attract|allow|expand|loosen|relax|more|ease)\b/i.test(t)) return { action: 'set_immigration_policy', percent: Math.min(95, cur + 20) }
    return null
  }

  // Companies.
  if ((m = t.match(/^(?:bail\s*out|rescue|save)\s+(?:the\s+company\s+)?(.+)$/i))) {
    const c = findCompany(world, m[1], playerId)
    return c ? { action: 'bail_out_company', note: c.id } : null
  }
  if ((m = t.match(/^(nationali[sz]e|privati[sz]e|sell\s+(?:off\s+)?(?:our|the\s+state'?s?)\s+(?:stake|shares?)\s+in)\s+(.+)$/i))) {
    // "... industries, starting with energy" is the economy-wide order.
    const what = m[2].split(',')[0].trim()
    if (GENERIC.test(what)) return null
    const action = /^n/i.test(m[1]) ? 'nationalize_company' : 'privatize_company'
    const c = findCompany(world, what, playerId)
    if (c) return { action, note: c.id }
    const sector = findSector(what.replace(/\b(?:the|our|industry|industries|sector|companies)\b/gi, ' '))
    return sector && !/strategic/i.test(what) ? { action, note: sector } : null
  }
  if (/\bsubsid(?:i[sz]e|ies|y)\b/i.test(t)) {
    const sector = findSector(t.replace(/\b(?:subsid\w+|industry|industries|sector|percent|billion)\b/gi, ' '))
    if (!sector) return null
    if (/^(?:stop|end|cut\s+off|cancel|abolish|scrap|remove)\b/i.test(t)) return { action: 'subsidize_industry', note: sector, percent: 0 }
    const pct = t.match(/([\d.]+)\s*percent/i)
    const money = t.match(/\$\s*([\d.,]+)\s*(trillion|billion|bn|b|million|m)?/i)
    const mult = !money ? 0 : /^t/i.test(money[2] ?? '') ? 1e12 : /^b/i.test(money[2] ?? '') ? 1e9 : /^m/i.test(money[2] ?? '') ? 1e6 : 1
    const percent = pct ? Number(pct[1]) : money ? Math.round(((Number(money[1].replace(/,/g, '')) * mult) / Math.max(1, me.economy.gdpUsd)) * 1e4) / 100 : 0.2
    return { action: 'subsidize_industry', note: sector, percent }
  }

  // Budget lines: "raise education spending to 6 percent", "cut welfare".
  if (/\b(?:spending|budget|funding|expenditure)\b|\b(?:spend(?:ing)?|invest(?:ing)?)\s+(?:(?:more|less)\s+)?(?:money\s+)?(?:on|in)\b/i.test(t) && !/\b(?:military|defen[cs]e|research|space|intelligence)\b/i.test(t) && (UP.test(t) || DOWN.test(t) || /^(?:set|spend(?:ing)?|invest(?:ing)?)\b/i.test(t))) {
    const line = LINES.find(([re]) => re.test(t))?.[1]
    if (!line || !n?.finance || !me) return null
    const cur = budgetLinePct(me, n, line)
    const v = t.match(/\b(by|to|at)?\s*([\d.]+)\s*percent/i)
    const down = DOWN.test(t)
    const pct = v
      ? v[1]?.toLowerCase() === 'by' ? cur + (down ? -1 : 1) * Number(v[2]) : Number(v[2])
      : /^double/i.test(t) ? cur * 2 : /^halve/i.test(t) ? cur / 2 : cur + (down ? -1 : 1) * Math.max(0.3, cur * 0.15)
    return { action: 'set_budget_line', note: line, percent: Math.round(Math.max(0, pct) * 100) / 100 }
  }
  return null
}
