import type { Db } from '../src/db.js'

/** TESTS ONLY: the server's database as PGlite, an in-memory Postgres. */
export async function pglite(dir?: string): Promise<Db> {
  const { PGlite } = await import('@electric-sql/pglite')
  const db = new PGlite(dir)
  await db.waitReady
  // PGlite runs one statement at a time; transactions queue behind each other.
  let chain: Promise<unknown> = Promise.resolve()
  const query: Db['query'] = async (text, params) => ({ rows: (await db.query(text, params as unknown[])).rows as never[] })
  return {
    query,
    tx: (fn) => {
      const run = chain.then(() => db.transaction(async (t) => fn(async (text, params) => ({ rows: (await t.query(text, params as unknown[])).rows as never[] }))))
      chain = run.catch(() => undefined)
      return run
    },
    close: () => db.close(),
  }
}
