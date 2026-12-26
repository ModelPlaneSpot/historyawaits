import type { ParseResult } from '@/domain/schemas'
import type { ParseContext } from './types'
import { aiParser } from './aiParser'
import { fallbackParser } from './fallbackParser'
import { isQuestion } from './intentClassifier'
import { describePlan } from './describePlan'
import { tidy } from './plainWords'

export interface OrchestratedResult extends ParseResult {
  source: 'ai' | 'fallback'
}

function withSummary(result: ParseResult, ctx: ParseContext): ParseResult {
  if (!result.ok || !result.plan) return result
  return { ...result, interpretedSummary: describePlan(result.plan, ctx.worldState) }
}

/** Resolution order: questions are filtered out before either parser runs
 *  (a question must never become a command, and it isn't worth an AI
 *  inference call to establish that). Otherwise, try the local AI first if
 *  it's loaded; fall back to the deterministic parser if the AI is
 *  unavailable, fails, or produces a low-confidence/ungrounded result. The
 *  fallback parser is always the guaranteed path -- the game is fully
 *  playable with the AI off entirely. */
const NON_ACTIONS = new Set(['unsupported', 'unknown'])

function fullyUnderstood(r: ParseResult): boolean {
  return r.ok && !!r.plan && r.plan.steps.length > 0 && r.plan.steps.every((s) => !NON_ACTIONS.has(s.action)) && r.confidence >= 0.6
}

/** The AI's plan may only act on countries the player actually named (or the
 *  one they were just talking about), and an "unsupported" step that merely
 *  repeats the player's words is not an answer. */
function grounded(r: ParseResult, input: string, ctx: ParseContext): boolean {
  if (!r.plan) return false
  const text = input.toLowerCase()
  for (const s of r.plan.steps) {
    if (NON_ACTIONS.has(s.action)) {
      const note = (s.note ?? '').toLowerCase().replace(/[^a-z0-9 ]/g, '')
      const said = text.replace(/[^a-z0-9 ]/g, '')
      if (!note || said.includes(note.slice(0, 40)) || note.includes(said.slice(0, 40))) return false
      continue
    }
    if (s.target && ctx.worldState.entities[s.target] && s.target !== ctx.lastEntityId) {
      const e = ctx.worldState.entities[s.target]
      const names = [e.name, e.officialName, e.id].map((n) => n.toLowerCase())
      const mentioned = names.some((n) => text.includes(n)) || names.some((n) => n.length >= 4 && text.split(/\W+/).some((w) => w.length >= 4 && levenshteinWithin(w, n.split(' ')[0], 2)))
      if (!mentioned) return false
    }
  }
  return true
}

function levenshteinWithin(a: string, b: string, max: number): boolean {
  if (Math.abs(a.length - b.length) > max) return false
  const dp = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0]
    dp[0] = i
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j]
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1))
      prev = tmp
    }
  }
  return dp[b.length] <= max
}

export async function interpretCommand(input: string, ctx: ParseContext): Promise<OrchestratedResult> {
  if (isQuestion(tidy(input))) {
    return {
      ok: false,
      plan: null,
      confidence: 0.9,
      raw: input,
      error: 'That reads as a question, not an instruction -- ask the AI Advisor (top bar) for analysis, or phrase it as a command (e.g. "attack Iran") to execute it.',
      clarificationQuestion: null,
      interpretedSummary: null,
      source: 'fallback',
    }
  }

  // The deterministic rules go first: when they fully understand an order
  // (every step a real action, every target resolved), that is what runs --
  // it is exact, instant and can't drift.
  const fallbackResult = await fallbackParser.parse(input, ctx)
  if (fullyUnderstood(fallbackResult)) return { ...withSummary(fallbackResult, ctx), source: 'fallback' }

  if (aiParser.isAvailable()) {
    const aiResult = await aiParser.parse(input, ctx)
    if (aiResult.ok && aiResult.plan && aiResult.confidence >= 0.5 && grounded(aiResult, input, ctx)) {
      return { ...withSummary(aiResult, ctx), source: 'ai' }
    }
  }
  return { ...withSummary(fallbackResult, ctx), source: 'fallback' }
}
