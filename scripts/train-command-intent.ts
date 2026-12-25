import { readFileSync, writeFileSync } from 'node:fs'
import { INTENTS, tokens, textFeatures, intentProbabilities, type IntentModel } from '../src/command/learnedIntent'

// Curated game-command examples. Separate phrasings are reserved for evaluation.
const training = [
  ['improve relations with country', 'improve diplomatic ties with country', 'make relations with country better', 'restore friendly relations with country', 'build closer diplomatic ties with country', 'reach out to country to improve relations', 'strengthen our relationship with country'],
  ['sign a trade agreement with country', 'establish free trade with country', 'make a trade deal with country', 'start trading with country', 'negotiate a trade treaty with country', 'agree to a commercial agreement with country', 'open trade relations with country'],
  ['impose sanctions on country', 'sanction country', 'put economic sanctions on country', 'introduce sanctions against country', 'start economic sanctions on country', 'restrict trade with country through sanctions', 'place sanctions against country'],
  ['lift sanctions on country', 'remove sanctions against country', 'end economic sanctions on country', 'roll back sanctions on country', 'cancel sanctions against country', 'take away sanctions on country', 'stop imposing sanctions on country'],
  ['form an alliance with country', 'create an alliance with country', 'sign an alliance with country', 'establish an alliance with country', 'make country our ally', 'seek a formal alliance with country', 'enter an alliance with country'],
  ['send financial aid to country', 'give economic aid to country', 'provide financial assistance to country', 'send money to country as aid', 'offer economic assistance to country', 'fund aid for country', 'provide aid to country'],
]
const validation = [
  ['work to improve diplomatic relations with country', 'make diplomatic ties with country closer'],
  ['sign a commercial trade agreement with country', 'establish a trade deal with country'],
  ['place economic sanctions on country', 'sanction country with economic measures'],
  ['remove economic sanctions on country', 'end sanctions against country'],
  ['seek an alliance with country', 'create a formal alliance with country'],
  ['offer financial aid to country', 'send economic assistance to country'],
]
const vocab = new Set<string>()
for (const group of training) for (const text of group) {
  const words = tokens(text)
  for (const word of words) vocab.add(word)
  words.slice(1).forEach((w, i) => vocab.add(words[i] + '_' + w))
}
const vocabulary = [...vocab].sort()
const model: IntentModel = {
  vocabulary,
  weights: INTENTS.map(() => Array(vocabulary.length).fill(0) as number[]),
  bias: INTENTS.map(() => 0),
}
const data = training.flatMap((group, label) => group.map((text) => ({ x: textFeatures(text, vocabulary), label })))
for (let epoch = 0; epoch < 90; epoch++) {
  const rate = 0.025 / (1 + epoch * 0.02)
  for (const { x, label } of data) {
    const z = model.weights.map((row, k) => row.reduce((s, w, j) => s + w * x[j], model.bias[k]))
    const max = Math.max(...z)
    const exp = z.map((v) => Math.exp(v - max))
    const sum = exp.reduce((a, b) => a + b, 0)
    model.weights.forEach((row, k) => {
      const error = exp[k] / sum - Number(k === label)
      model.bias[k] -= rate * error
      for (let j = 0; j < row.length; j++) row[j] -= rate * (error * x[j] + 0.001 * row[j])
    })
  }
}
function evaluate(m: IntentModel) {
  let loss = 0
  let correct = 0
  let total = 0
  validation.forEach((group, label) => group.forEach((text) => {
    const p = intentProbabilities(m, text)
    loss -= Math.log(Math.max(1e-12, p[label]))
    correct += Number(p.indexOf(Math.max(...p)) === label)
    total++
  }))
  return { loss: loss / total, accuracy: correct / total }
}
const path = 'src/command/intentWeights.json'
const prior = JSON.parse(readFileSync(path, 'utf8')) as IntentModel
const before = prior.weights.length === INTENTS.length ? evaluate(prior) : { loss: Infinity, accuracy: 0 }
const after = evaluate(model)
console.log('Intent validation', { before, after })
if (process.argv.includes('--promote') && after.accuracy >= before.accuracy && after.loss < before.loss - 0.001) {
  writeFileSync(path, JSON.stringify(model) + '\n')
  console.log('Promoted command intent weights locally.')
}
