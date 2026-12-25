/// <reference lib="webworker" />
import { projectRun, type RunRequest, type RunResult } from '../projection'

export type ProjectionReply = { type: 'progress'; done: number } | { type: 'done'; result: RunResult } | { type: 'error'; message: string }
const post = (r: ProjectionReply) => (self as unknown as Worker).postMessage(r)
self.onmessage = (event: MessageEvent<RunRequest>) => {
  try {
    post({ type: 'done', result: projectRun(event.data, (done) => post({ type: 'progress', done })) })
  } catch (err) {
    post({ type: 'error', message: err instanceof Error ? err.message : String(err) })
  }
}
