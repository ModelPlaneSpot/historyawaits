import { createWriteStream } from 'node:fs'
import { createGzip } from 'node:zlib'
import { postgres } from './db.js'

/**
 * A full copy of the database in one file: npm run backup [file].
 * Needs DATABASE_URL. Keep the file private: it holds every player's
 * account and saves. Restore is table by table from the JSON lines.
 */
const url = process.env.DATABASE_URL
if (!url) { console.error('Set DATABASE_URL'); process.exit(1) }
const file = process.argv[2] ?? `historyawaits-backup-${new Date().toISOString().slice(0, 10)}.jsonl.gz`
const db = postgres(url)
const out = createGzip()
const file$ = createWriteStream(file)
out.pipe(file$)
for (const table of ['users', 'settings', 'campaigns', 'revisions']) {
  // In pages, so a large table never has to fit in memory: by number for
  // revisions, by text for the others (their keys are uuids).
  const numeric = table === 'revisions'
  const key = table === 'settings' ? 'user_id' : 'id'
  let last: string = numeric ? '0' : ''
  for (;;) {
    const { rows } = await db.query<Record<string, unknown>>(
      numeric ? `select * from revisions where id > $1::bigint order by id limit 50` : `select * from ${table} where ${key}::text > $1 order by ${key}::text limit 50`,
      [last],
    )
    if (!rows.length) break
    for (const r of rows) {
      for (const [k, v] of Object.entries(r)) if (v instanceof Uint8Array) r[k] = { base64: Buffer.from(v).toString('base64') }
      out.write(`${JSON.stringify({ table, row: r })}\n`)
    }
    last = String(rows.at(-1)![key])
  }
  console.log(`${table}: done`)
}
out.end()
await new Promise<void>((r) => file$.on('finish', () => r()))
await db.close()
console.log(`Written ${file}`)
