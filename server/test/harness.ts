import { createServer, type Server } from 'node:http'
import { createApp, DEFAULT_LIMITS, type Limits } from '../src/app.js'
import { migrate, type Db } from '../src/db.js'
import { pglite } from './pglite.js'
import type { GoogleAuth } from '../src/google.js'

/**
 * TESTS ONLY. The account server on an in-memory Postgres (PGlite), with a
 * stand-in for Google's sign-in page: /fake-google?as=<name> signs in as a
 * made-up account. Production (src/index.ts) always uses real Google; this
 * file is not part of the build.
 *
 *   npx tsx test/harness.ts [port] [appOrigin]   (for the browser tests)
 */
export async function harness(opts: { port?: number; appOrigins?: string[]; limits?: Partial<Limits> } = {}) {
  const db: Db = await pglite()
  await migrate(db)
  let base = ''
  const fakeGoogle: GoogleAuth = {
    authUrl: (state, nonce) => `${base}/fake-google?state=${encodeURIComponent(state)}&nonce=${encodeURIComponent(nonce)}`,
    exchange: async (code, nonce) => {
      const [as, n] = Buffer.from(code, 'base64url').toString('utf8').split('|')
      if (n !== nonce) throw new Error('nonce mismatch')
      return { sub: `test-${as}`, email: `${as}@example.test`, emailVerified: true, name: as.replace(/^./, (c) => c.toUpperCase()) + ' Tester', picture: null }
    },
  }
  const app = createApp(db, fakeGoogle, { appOrigins: opts.appOrigins ?? ['http://localhost:5194'], secureCookies: false, limits: { ...DEFAULT_LIMITS, signIns: 10_000, ...opts.limits } })
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x')
    if (url.pathname === '/fake-google') {
      // The "consent screen": straight back, as the account named in ?as= (default "ada").
      const as = url.searchParams.get('as') ?? 'ada'
      if (url.searchParams.get('deny')) { res.writeHead(302, { location: `${base}/api/auth/google/callback?state=${url.searchParams.get('state')}&error=access_denied` }).end(); return }
      const code = Buffer.from(`${as}|${url.searchParams.get('nonce')}`).toString('base64url')
      res.writeHead(302, { location: `${base}/api/auth/google/callback?state=${encodeURIComponent(url.searchParams.get('state') ?? '')}&code=${code}` }).end()
      return
    }
    void app.handle(req, res)
  })
  await new Promise<void>((r) => server.listen(opts.port ?? 0, r))
  const addr = server.address()
  base = `http://localhost:${typeof addr === 'object' && addr ? addr.port : opts.port}`
  return { base, db, app, close: () => new Promise<void>((r) => server.close(() => void db.close().then(() => r()))) }
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('test/harness.ts')) {
  const port = Number(process.argv[2] ?? 8787)
  const origins = (process.argv[3] ?? 'http://localhost:5194').split(',')
  const h = await harness({ port, appOrigins: origins })
  console.log(`TEST account server on ${h.base} (fake Google sign-in) for ${origins.join(', ')}`)
}
