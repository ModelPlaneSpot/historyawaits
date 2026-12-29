import { createServer } from 'node:http'
import { DEFAULT_LIMITS, createApp } from './app.js'
import { migrate, postgres } from './db.js'
import { google } from './google.js'

/**
 * The History Awaits account server. Settings come from the environment:
 *   DATABASE_URL          Postgres connection string (Neon, with sslmode=require)
 *   GOOGLE_CLIENT_ID      OAuth client of type "Web application"
 *   GOOGLE_CLIENT_SECRET
 *   APP_ORIGINS           comma-separated origins of the game, e.g. https://historyawaits.onrender.com
 *   PUBLIC_URL            this server's address (Render sets RENDER_EXTERNAL_URL itself)
 *   PORT                  (Render sets it)
 */
const env = (k: string) => process.env[k]?.trim() || undefined
const need = (k: string) => {
  const v = env(k)
  if (!v) { console.error(`Missing ${k}`); process.exit(1) }
  return v
}

const publicUrl = (env('PUBLIC_URL') ?? env('RENDER_EXTERNAL_URL') ?? `http://localhost:${env('PORT') ?? 8787}`).replace(/\/$/, '')
const db = postgres(need('DATABASE_URL'))
await migrate(db)
const id = env('GOOGLE_CLIENT_ID')
const secret = env('GOOGLE_CLIENT_SECRET')
if (!id || !secret) console.warn('GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET not set: sign-in is off')
const num = (k: string, d: number) => (env(k) ? Number(env(k)) : d)
const app = createApp(db, id && secret ? google(id, secret, `${publicUrl}/api/auth/google/callback`) : null, {
  appOrigins: need('APP_ORIGINS').split(',').map((s) => s.trim().replace(/\/$/, '')).filter(Boolean),
  secureCookies: publicUrl.startsWith('https://'),
  limits: { ...DEFAULT_LIMITS, totalBytes: num('TOTAL_BYTES', DEFAULT_LIMITS.totalBytes), userBytes: num('USER_BYTES', DEFAULT_LIMITS.userBytes) },
})
const server = createServer((req, res) => void app.handle(req, res))
server.requestTimeout = 120_000
server.listen(Number(env('PORT') ?? 8787), () => console.log(`History Awaits accounts on ${publicUrl}`))
setInterval(() => void app.cleanup().catch((e) => console.error('cleanup failed', e)), 3_600_000).unref()
const stop = () => server.close(() => void db.close().then(() => process.exit(0)))
process.on('SIGTERM', stop)
process.on('SIGINT', stop)
