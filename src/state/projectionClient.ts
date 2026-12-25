import type { StructuredPlan, WorldState } from '@/domain/schemas'
import type { RunResult } from '@/simulation/projection'
import type { ProjectionReply } from '@/simulation/worker/projection.worker'

/** Runs projections beside the game, one worker per run, so the game itself
 *  keeps working. Returns a promise and a way to stop. */
export function runProjection(state: WorldState, plan: StructuredPlan | null, years: number, runs: number, onProgress: (done: number) => void): { result: Promise<RunResult[]>; cancel: () => void } {
  const workers: Worker[] = []
  const done = Array<number>(runs).fill(0)
  const cancel = () => workers.forEach((w) => w.terminate())
  const result = Promise.all(
    done.map(
      (_, i) =>
        new Promise<RunResult>((resolve, reject) => {
          const w = new Worker(new URL('../simulation/worker/projection.worker.ts', import.meta.url), { type: 'module' })
          workers.push(w)
          w.onmessage = (ev: MessageEvent<ProjectionReply>) => {
            const m = ev.data
            if (m.type === 'progress') {
              done[i] = m.done
              onProgress(done.reduce((a, b) => a + b, 0) / runs)
              return
            }
            w.terminate()
            if (m.type === 'done') resolve(m.result)
            else reject(new Error(m.message))
          }
          w.onerror = (ev) => reject(new Error(ev.message || 'The projection stopped unexpectedly.'))
          w.postMessage({ state, plan, years, seed: 1009 * (i + 1) + state.turn })
        }),
    ),
  )
  result.catch(cancel)
  return { result, cancel }
}
