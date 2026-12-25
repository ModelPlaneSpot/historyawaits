import { readFileSync, writeFileSync } from 'node:fs'
import { DIPLOMATIC_MOVES, features, probabilities, type DiplomaticContext, type LinearModel } from '../src/igpt/diplomaticModel'

// Synthetic, explicitly labeled diplomatic scenarios. These labels encode
// plausible preferences for this game, and are not real-world ground truth.
function random(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
}
type Example = { x: number[]; label: number }
function examples(seed: number, perClass: number): Example[] {
  const rng = random(seed)
  const range = (a: number, b: number) => a + rng() * (b - a)
  const coin = () => rng() > 0.5
  const out: Example[] = []
  for (let label = 0; label < DIPLOMATIC_MOVES.length; label++) {
    for (let i = 0; i < perClass; i++) {
      const c: DiplomaticContext = {
        opinion: range(-10, 25), allied: false, trading: coin(),
        sanctioned: false, neighbor: coin(), targetNeedsAid: false,
        protectedTarget: false, treasuryShare: range(0.005, 0.12),
        targetEconomyShare: range(0.001, 0.12),
      }
      switch (DIPLOMATIC_MOVES[label]) {
        case 'improve_relations':
          c.opinion = range(-44, 10); c.neighbor = true; break
        case 'sign_trade':
          c.opinion = range(25, 85); c.trading = false; break
        case 'sanction':
          c.opinion = range(-100, -55); c.trading = false; break
        case 'lift_sanction':
          c.opinion = range(0, 65); c.sanctioned = true; break
        case 'form_alliance':
          c.opinion = range(55, 100); c.protectedTarget = true; c.neighbor = coin(); break
        case 'send_aid':
          c.opinion = range(30, 95); c.allied = true; c.targetNeedsAid = true
          c.treasuryShare = range(0.025, 0.15); break
      }
      out.push({ x: features(c), label })
    }
  }
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}
function train(data: Example[], seed: number): LinearModel {
  const rng = random(seed)
  const model: LinearModel = {
    version: 1,
    weights: DIPLOMATIC_MOVES.map(() => Array(9).fill(0) as number[]),
    bias: DIPLOMATIC_MOVES.map(() => 0),
  }
  for (let epoch = 0; epoch < 35; epoch++) {
    const rate = 0.035 / (1 + epoch * 0.05)
    for (let i = data.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1))
      ;[data[i], data[j]] = [data[j], data[i]]
    }
    for (const { x, label } of data) {
      const p = probabilities(model, x)
      for (let k = 0; k < p.length; k++) {
        const error = p[k] - Number(k === label)
        model.bias[k] -= rate * error
        for (let j = 0; j < x.length; j++) {
          model.weights[k][j] -= rate * (error * x[j] + 0.0005 * model.weights[k][j])
        }
      }
    }
  }
  return model
}
function evaluate(model: LinearModel, data: Example[]) {
  let loss = 0
  const correct = DIPLOMATIC_MOVES.map(() => 0)
  const total = DIPLOMATIC_MOVES.map(() => 0)
  for (const { x, label } of data) {
    const p = probabilities(model, x)
    loss -= Math.log(Math.max(1e-12, p[label]))
    total[label]++
    if (p.indexOf(Math.max(...p)) === label) correct[label]++
  }
  return { loss: loss / data.length, accuracy: correct.reduce((a, b) => a + b, 0) / data.length,
    perClass: correct.map((n, i) => n / total[i]) }
}
const path = 'src/igpt/diplomaticWeights.json'
const champion = JSON.parse(readFileSync(path, 'utf8')) as LinearModel
const week = Number(process.env.TRAINING_SEED ?? Math.floor(Date.now() / 604800000))
if (!Number.isSafeInteger(week) || week < 0) throw new Error('Invalid training seed')
const candidate = train(examples(week, 250), week + 1)
// Fixed, separate validation seed makes weekly comparisons comparable.
const validation = examples(918273, 100)
const before = evaluate(champion, validation)
const after = evaluate(candidate, validation)
console.log(JSON.stringify({ seed: week, baseline: before, candidate: after }, null, 2))
const improved = after.loss < before.loss - 0.001 &&
  after.perClass.every((v, i) => v >= before.perClass[i])
if (process.argv.includes('--promote') && improved) {
  writeFileSync(path, JSON.stringify(candidate) + '\n')
  console.log('Promoted candidate weights locally.')
} else {
  console.log('No weights promoted.')
}
