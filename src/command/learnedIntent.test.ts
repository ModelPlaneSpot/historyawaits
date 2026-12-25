import { describe, expect, it } from 'vitest'
import { intentHint } from './learnedIntent'

describe('trained intent hints', () => {
  it('does not hint for questions or negated commands', () => {
    expect(intentHint('Should we sign a trade agreement with France?')).toBeNull()
    expect(intentHint('Do not impose sanctions on France')).toBeNull()
  })
  it('recognizes a clear trade request', () => {
    expect(intentHint('sign a trade agreement with France')).toBe('sign_trade')
  })
})
