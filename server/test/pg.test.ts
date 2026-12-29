import { after, before, it } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { gzipSync } from 'node:zlib'
import { PGlite } from '@electric-sql/pglite'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'
import { createApp, DEFAULT_LIMITS } from '../src/app.js'
import { migrate, postgres, type Db } from '../src/db.js'

// The production database path: the real Postgres driver (pg), over the
// Postgres wire protocol, to a Postgres (PGlite) listening on a port.
let pgl: PGlite, sock: PGLiteSocketServer, db: Db
before(async () => {
  pgl = await PGlite.create()
  sock = new PGLiteSocketServer({ db: pgl, port: 54329, host: '127.0.0.1' })
  await sock.start()
  // PGlite takes one connection at a time (Postgres itself takes many).
  db = postgres('postgres://postgres@localhost:54329/postgres', 1)
})
after(async () => { await db.close(); await sock.stop(); await pgl.close() })

it('migrates, twice, and stores and returns a save through pg', async () => {
  await migrate(db)
  await migrate(db)
  const { rows } = await db.query<{ n: number }>('select n from schema_version')
  assert.equal(rows.length, 1)
  const uid = randomUUID()
  await db.query(`insert into users (id, google_sub, name) values ($1, 'g-1', 'Ada')`, [uid])
  await db.query(`insert into sessions (id, token_hash, user_id, device_id, device_label, expires_at) values ($1, $2, $3, 'dev-1', 'Test', now() + interval '1 day')`, [randomUUID(), 'aa'.repeat(32), uid])
  const app = createApp(db, null, { appOrigins: ['http://app'], secureCookies: false, limits: DEFAULT_LIMITS })
  const server = createServer((q, r) => void app.handle(q, r))
  await new Promise<void>((r) => server.listen(0, r))
  const port = (server.address() as { port: number }).port
  try {
    // A session token, stored hashed as the server keeps it.
    const { createHash, randomBytes } = await import('node:crypto')
    const token = randomBytes(32).toString('base64url')
    await db.query('update sessions set token_hash = $1', [createHash('sha256').update(token).digest('hex')])
    const body = gzipSync(JSON.stringify({ format: 1, name: 'Reich', savedAt: Date.now(), gameDate: 'May 1, 2027', state: { turn: 40, turnsPlayed: 4, playerEntityId: 'DEU', entities: { DEU: { name: 'Germany' } } } }))
    const id = randomUUID()
    const up = await fetch(`http://localhost:${port}/api/campaigns/${id}?base=0`, { method: 'PUT', headers: { authorization: `Bearer ${token}` }, body })
    assert.equal(up.status, 200, await up.clone().text())
    const stale = await fetch(`http://localhost:${port}/api/campaigns/${id}?base=0`, { method: 'PUT', headers: { authorization: `Bearer ${token}` }, body })
    assert.equal(stale.status, 409)
    const down = await fetch(`http://localhost:${port}/api/campaigns/${id}/data`, { headers: { authorization: `Bearer ${token}` } })
    assert.deepEqual(Buffer.from(await down.arrayBuffer()), body)
    const v = (await (await fetch(`http://localhost:${port}/api/campaigns/${id}/versions`, { headers: { authorization: `Bearer ${token}` } })).json()) as { versions: { id: string; kind: string }[] }
    assert.deepEqual(v.versions.map((x) => x.kind).sort(), ['conflict', 'save'])
    assert.equal(typeof v.versions[0].id, 'string')
    const me = (await (await fetch(`http://localhost:${port}/api/me`, { headers: { authorization: `Bearer ${token}` } })).json()) as { storage: { bytes: number } }
    assert.equal(me.storage.bytes, body.length * 2)
  } finally {
    server.close()
  }
})
