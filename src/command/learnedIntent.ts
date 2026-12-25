import weights from './intentWeights.json'

export const INTENTS = ['improve_relations', 'sign_trade', 'sanction', 'lift_sanction', 'form_alliance', 'send_aid'] as const
export interface IntentModel {
  vocabulary: string[]
  weights: number[][]
  bias: number[]
}
export function tokens(text: string): string[] {
  return text.toLowerCase().replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(Boolean)
}
export function textFeatures(text: string, vocabulary: string[]): number[] {
  const words = tokens(text)
  const terms = new Set([...words, ...words.slice(1).map((w, i) => words[i] + '_' + w)])
  return vocabulary.map((t) => Number(terms.has(t)))
}
export function intentProbabilities(model: IntentModel, text: string): number[] {
  const x = textFeatures(text, model.vocabulary)
  const z = model.weights.map((row, k) => row.reduce((s, w, j) => s + w * x[j], model.bias[k]))
  const max = Math.max(...z)
  const ex = z.map((v) => Math.exp(v - max))
  const sum = ex.reduce((a, b) => a + b, 0)
  return ex.map((v) => v / sum)
}
/** Advisory hint for the language model only. Never executes a command. */
export function intentHint(text: string): string | null {
  if (/\b(?:not|never|don't|dont|stop|if|should|could|would|cancel)\b|[?;]/i.test(text)) return null
  const model = weights as IntentModel
  if (model.weights.length !== INTENTS.length) return null
  const p = intentProbabilities(model, text)
  const sorted = p.map((v, i) => ({ v, i })).sort((a, b) => b.v - a.v)
  if (sorted[0].v < 0.8 || sorted[0].v - sorted[1].v < 0.35) return null
  return INTENTS[sorted[0].i]
}
