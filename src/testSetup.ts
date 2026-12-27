import { afterEach } from 'vitest'

// Several long simulations in a row never let the worker answer its parent
// ("Timeout calling onTaskUpdate"); a breath between tests is enough.
afterEach(() => new Promise<void>((done) => { setTimeout(done, 5) }))
