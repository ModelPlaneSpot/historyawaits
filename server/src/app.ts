import { createHash, randomBytes, randomUUID } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { gunzip } from 'node:zlib'
import { promisify } from 'node:util'
import { z } from 'zod'
import type { Db } from './db.js'
import type { GoogleAuth } from './google.js'

const unzip = promisify(gunzip)

export interface Limits {
  /** Campaigns per player. */
  campaigns: number
  /** Bytes of saves (all versions, compressed) per player. */
  userBytes: number
  /** The whole database: uploads stop short of the host's limit. */
  totalBytes: number
  /** One upload, compressed. */
  uploadBytes: number
  /** One upload, unpacked (a guard against zip bombs). */
  unpackedBytes: number
  /** Earlier versions kept of each campaign, besides the current one. */
  keep: number
  /** Conflicting versions kept per campaign until the player chooses. */
  conflicts: number
  /** Sign-in steps per minute from one address. */
  signIns: number
}
export const DEFAULT_LIMITS: Limits = { campaigns: 40, userBytes: 60_000_000, totalBytes: 460_000_000, uploadBytes: 16_000_000, unpackedBytes: 96_000_000, keep: 2, conflicts: 6, signIns: 30 }

export interface Config {
  /** Origins of the game allowed to call this server and receive sign-ins. */
  appOrigins: string[]
  /** Cookies only over HTTPS (off for http://localhost). */
  secureCookies: boolean
  limits: Limits
}

class HttpError extends Error {
  constructor(public status: number, message: string, public extra: Record<string, unknown> = {}) { super(message) }
}

const SESSION_DAYS = 180
const Uuid = z.string().uuid()
const DeviceLabel = z.string().trim().min(1).max(60).regex(/^[\p{L}\p{N} .,()/+_-]+$/u)

/** What a save carries. The world itself is checked for what the library
 *  needs; the game checks the rest when it loads it. */
const Payload = z.object({
  format: z.literal(1),
  name: z.string().trim().min(1).max(80),
  savedAt: z.number().int().positive(),
  gameDate: z.string().trim().min(1).max(40),
  startDate: z.string().trim().max(40).optional(),
  thumbnail: z.string().max(80_000).regex(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/).nullable().optional(),
  state: z
    .object({
      turn: z.number().int().min(0),
      turnsPlayed: z.number().int().min(0).optional(),
      playerEntityId: z.string().min(1).max(24),
      calendarStartYear: z.number().int().min(1).max(9999).optional(),
      entities: z.record(z.object({ name: z.string().max(200), flagCode: z.string().max(24).optional() }).passthrough()),
    })
    .passthrough(),
  advisor: z.unknown().optional(),
})

export function createApp(db: Db, auth: GoogleAuth | null, config: Config) {
  const L = config.limits
  const hits = new Map<string, { n: number; reset: number }>()
  let dbSize = { bytes: 0, at: 0 }

  function limit(key: string, perMinute: number) {
    const now = Date.now()
    const h = hits.get(key)
    if (!h || h.reset < now) { hits.set(key, { n: 1, reset: now + 60_000 }); return }
    if (++h.n > perMinute) throw new HttpError(429, 'Too many requests. Please wait a moment.')
  }

  async function databaseBytes(): Promise<number> {
    if (Date.now() - dbSize.at < 300_000) return dbSize.bytes
    try {
      const { rows } = await db.query<{ n: string }>('select pg_database_size(current_database())::text as n')
      dbSize = { bytes: Number(rows[0].n), at: Date.now() }
    } catch {
      dbSize = { bytes: 0, at: Date.now() }
    }
    return dbSize.bytes
  }

  interface Who { user: UserRow; session: { id: string; device_label: string } }
  interface UserRow { id: string; name: string; email: string | null; picture: string | null; created_at: Date; playtime_seconds: string | number }
  const userJson = (u: UserRow) => ({ id: u.id, name: u.name, email: u.email, picture: u.picture, createdAt: new Date(u.created_at).toISOString(), playtimeSeconds: Number(u.playtime_seconds) })

  async function who(req: IncomingMessage): Promise<Who> {
    const m = /^Bearer ([A-Za-z0-9_-]{20,100})$/.exec(req.headers.authorization ?? '')
    if (!m) throw new HttpError(401, 'Not signed in')
    const { rows } = await db.query<UserRow & { sid: string; device_label: string; last_seen: Date; expires_at: Date }>(
      `select u.*, s.id as sid, s.device_label, s.last_seen_at as last_seen, s.expires_at from sessions s join users u on u.id = s.user_id
       where s.token_hash = $1 and s.expires_at > now()`,
      [hash(m[1])],
    )
    const r = rows[0]
    if (!r) throw new HttpError(401, 'Your session has ended. Please sign in again.')
    // Seen now, and kept signed in while in use (sliding expiry).
    if (Date.now() - new Date(r.last_seen).getTime() > 60_000) {
      await db.query(`update sessions set last_seen_at = now(), expires_at = greatest(expires_at, now() + interval '${SESSION_DAYS} days') where id = $1`, [r.sid])
      await db.query('update users set last_seen_at = now() where id = $1', [r.id])
    }
    limit(`u:${r.id}`, 240)
    return { user: r, session: { id: r.sid, device_label: r.device_label } }
  }

  async function ownCampaign(q: Db['query'], userId: string, id: string, lock = false) {
    const { rows } = await q<CampaignRow>(`select * from campaigns where id = $1 and user_id = $2${lock ? ' for update' : ''}`, [id, userId])
    if (!rows[0]) throw new HttpError(404, 'No such campaign in your account')
    return rows[0]
  }

  async function storedBytes(q: Db['query'], userId: string): Promise<number> {
    const { rows } = await q<{ n: string | null }>('select coalesce(sum(size_bytes), 0)::text as n from revisions where user_id = $1', [userId])
    return Number(rows[0].n ?? 0)
  }

  // ---- Routes ---------------------------------------------------------------
  type Handler = (req: IncomingMessage, res: ServerResponse, p: string[], url: URL) => Promise<unknown>
  const routes: [string, RegExp, Handler][] = []
  const on = (method: string, path: string, h: Handler) => routes.push([method, new RegExp(`^${path.replace(/:id/g, '([0-9a-f-]{36})').replace(/:rev/g, '(\\d{1,18})')}$`), h])

  on('GET', '/api/health', async () => ({ ok: true, signIn: !!auth, time: new Date().toISOString() }))

  // Sign-in, step 1: off to Google, with a one-time state tied to this browser.
  on('GET', '/api/auth/google/start', async (req, res, _p, url) => {
    if (!auth) throw new HttpError(503, 'Sign-in is not configured on this server')
    limit(`ip:${ip(req)}`, L.signIns)
    const back = url.searchParams.get('return') ?? ''
    if (!allowedReturn(back)) throw new HttpError(400, 'Unknown return address')
    const state = token()
    await db.query('insert into oauth_states (state, return_to) values ($1, $2)', [state, back])
    res.setHeader('set-cookie', cookie('ha_oauth', state, 600))
    redirect(res, auth.authUrl(state, hash(state)))
    return SENT
  })

  // Step 2: Google sends the player back with a code.
  on('GET', '/api/auth/google/callback', async (req, res, _p, url) => {
    if (!auth) throw new HttpError(503, 'Sign-in is not configured on this server')
    limit(`ip:${ip(req)}`, L.signIns)
    const state = url.searchParams.get('state') ?? ''
    const { rows } = await db.query<{ return_to: string; created_at: Date }>('delete from oauth_states where state = $1 returning return_to, created_at', [state])
    const st = rows[0]
    if (!st) throw new HttpError(400, 'This sign-in link has expired. Please try again from the game.')
    res.setHeader('set-cookie', cookie('ha_oauth', '', 0))
    const back = (why: string, value: string) => { redirect(res, `${st.return_to.split('#')[0]}#${why}=${encodeURIComponent(value)}`); return SENT }
    if (cookies(req).ha_oauth !== state) return back('ha_login_error', 'The sign-in started in another browser. Please try again.')
    if (Date.now() - new Date(st.created_at).getTime() > 600_000) return back('ha_login_error', 'The sign-in took too long. Please try again.')
    if (url.searchParams.get('error')) return back('ha_login_error', url.searchParams.get('error') === 'access_denied' ? 'Sign-in was cancelled.' : 'Google could not sign you in.')
    const code = url.searchParams.get('code')
    if (!code) return back('ha_login_error', 'Google sent no sign-in code.')
    let id
    try {
      id = await auth.exchange(code, hash(state))
    } catch (e) {
      console.warn('sign-in failed:', (e as Error).message)
      return back('ha_login_error', 'Google could not confirm your sign-in. Please try again.')
    }
    // One account per Google account, for good: found again on every sign-in.
    const { rows: users } = await db.query<{ id: string }>(
      `insert into users (id, google_sub, email, name, picture) values ($1, $2, $3, $4, $5)
       on conflict (google_sub) do update set email = excluded.email, name = excluded.name, picture = excluded.picture, last_seen_at = now()
       returning id`,
      [randomUUID(), id.sub, id.email, id.name, id.picture],
    )
    const once = token()
    await db.query(`insert into login_codes (code_hash, user_id, expires_at) values ($1, $2, now() + interval '2 minutes')`, [hash(once), users[0].id])
    // In the part of the address after #, which browsers never send to a server.
    return back('ha_login', once)
  })

  // Step 3: the game trades the one-time code for its session.
  on('POST', '/api/auth/exchange', async (req) => {
    limit(`ip:${ip(req)}`, L.signIns)
    const b = z.object({ code: z.string().min(20).max(100), deviceId: z.string().min(8).max(64).regex(/^[A-Za-z0-9_-]+$/), deviceLabel: DeviceLabel }).parse(await json(req))
    const { rows } = await db.query<{ user_id: string }>('delete from login_codes where code_hash = $1 and expires_at > now() returning user_id', [hash(b.code)])
    if (!rows[0]) throw new HttpError(400, 'This sign-in has expired. Please sign in again.')
    const t = token()
    // A device signing in again replaces its old session.
    await db.query('delete from sessions where user_id = $1 and device_id = $2', [rows[0].user_id, b.deviceId])
    await db.query(`insert into sessions (id, token_hash, user_id, device_id, device_label, expires_at) values ($1, $2, $3, $4, $5, now() + interval '${SESSION_DAYS} days')`, [randomUUID(), hash(t), rows[0].user_id, b.deviceId, b.deviceLabel])
    const { rows: u } = await db.query<UserRow>('select * from users where id = $1', [rows[0].user_id])
    const isNew = Date.now() - new Date(u[0].created_at).getTime() < 600_000
    return { token: t, user: userJson(u[0]), isNew }
  })

  on('POST', '/api/auth/logout', async (req) => {
    const w = await who(req)
    await db.query('delete from sessions where id = $1', [w.session.id])
    return { ok: true }
  })

  on('GET', '/api/me', async (req) => {
    const w = await who(req)
    const [{ rows: c }, bytes, { rows: s }] = await Promise.all([
      db.query<{ n: string; last: Date | null }>('select count(*)::text as n, max(updated_at) as last from campaigns where user_id = $1', [w.user.id]),
      storedBytes(db.query, w.user.id),
      db.query<{ id: string; device_label: string; created_at: Date; last_seen_at: Date }>('select id, device_label, created_at, last_seen_at from sessions where user_id = $1 and expires_at > now() order by last_seen_at desc', [w.user.id]),
    ])
    return {
      user: userJson(w.user),
      campaigns: Number(c[0].n),
      lastSyncAt: c[0].last ? new Date(c[0].last).toISOString() : null,
      storage: { bytes, limit: L.userBytes },
      devices: s.map((d) => ({ id: d.id, label: d.device_label, createdAt: new Date(d.created_at).toISOString(), lastSeenAt: new Date(d.last_seen_at).toISOString(), current: d.id === w.session.id })),
    }
  })

  // Deletes the account and everything in it, for good.
  on('DELETE', '/api/me', async (req) => {
    const w = await who(req)
    z.object({ confirm: z.literal('DELETE') }).parse(await json(req))
    await db.query('delete from users where id = $1', [w.user.id])
    return { deleted: true }
  })

  on('DELETE', '/api/me/sessions/:id', async (req, _res, [id]) => {
    const w = await who(req)
    await db.query('delete from sessions where id = $1 and user_id = $2', [id, w.user.id])
    return { ok: true }
  })

  // Every minute of play: time played, and which campaign is open where.
  on('POST', '/api/me/heartbeat', async (req) => {
    const w = await who(req)
    const b = z.object({ playtime: z.number().int().min(0).max(100_000), campaignId: Uuid.nullable() }).parse(await json(req))
    await db.query('update users set playtime_seconds = playtime_seconds + $2 where id = $1', [w.user.id, Math.min(b.playtime, 150)])
    await db.query('update sessions set open_campaign = $2, last_seen_at = now() where id = $1', [w.session.id, b.campaignId])
    const { rows } = await db.query<{ device_label: string; open_campaign: string; last_seen_at: Date }>(
      `select device_label, open_campaign, last_seen_at from sessions where user_id = $1 and id <> $2 and open_campaign is not null and last_seen_at > now() - interval '150 seconds'`,
      [w.user.id, w.session.id],
    )
    return { others: rows.map((r) => ({ deviceLabel: r.device_label, campaignId: r.open_campaign, lastSeenAt: new Date(r.last_seen_at).toISOString() })) }
  })

  on('GET', '/api/settings', async (req) => {
    const w = await who(req)
    const { rows } = await db.query<{ data: unknown; updated_at: Date }>('select data, updated_at from settings where user_id = $1', [w.user.id])
    return rows[0] ? { data: rows[0].data, updatedAt: new Date(rows[0].updated_at).getTime() } : { data: null, updatedAt: 0 }
  })

  // The newer settings win, from whichever device.
  on('PUT', '/api/settings', async (req) => {
    const w = await who(req)
    const b = z.object({ data: z.record(z.unknown()), updatedAt: z.number().int().positive() }).parse(await json(req, 64_000))
    const at = new Date(Math.min(b.updatedAt, Date.now() + 60_000))
    const { rows } = await db.query<{ data: unknown; updated_at: Date }>(
      `insert into settings (user_id, data, updated_at) values ($1, $2, $3)
       on conflict (user_id) do update set data = case when excluded.updated_at > settings.updated_at then excluded.data else settings.data end,
         updated_at = greatest(excluded.updated_at, settings.updated_at)
       returning data, updated_at`,
      [w.user.id, JSON.stringify(b.data), at],
    )
    return { data: rows[0].data, updatedAt: new Date(rows[0].updated_at).getTime() }
  })

  on('GET', '/api/campaigns', async (req) => {
    const w = await who(req)
    const { rows } = await db.query<CampaignRow & { conflicts: string }>(
      `select c.*, (select count(*) from revisions r where r.campaign_id = c.id and r.kind = 'conflict')::text as conflicts
       from campaigns c where c.user_id = $1 order by c.played_at desc`,
      [w.user.id],
    )
    return { campaigns: rows.map(campaignJson) }
  })

  // A save: the whole campaign, compressed. `base` is the version this
  // device last had. If the cloud has moved on since, nothing is
  // overwritten: this upload is kept beside it as a conflict, and the
  // player chooses.
  on('PUT', '/api/campaigns/:id', async (req, _res, [id], url) => {
    const w = await who(req)
    limit(`up:${w.user.id}`, 30)
    const base = z.coerce.number().int().min(0).parse(url.searchParams.get('base') ?? '0')
    const body = await raw(req, L.uploadBytes)
    const p = await unpack(body)
    const player = p.state.entities[p.state.playerEntityId]
    if (!player) throw new HttpError(400, 'The save has no player country')
    if ((await databaseBytes()) > L.totalBytes) throw new HttpError(507, 'Cloud storage is full right now. Your game is safe on this device and will upload later.')
    const turn = (p.state.turnsPlayed ?? 0) + 1
    const out = await db.tx(async (q) => {
      const { rows } = await q<CampaignRow>('select * from campaigns where id = $1 for update', [id])
      const c = rows[0]
      if (c && c.user_id !== w.user.id) throw new HttpError(404, 'No such campaign in your account')
      const used = await storedBytes(q, w.user.id)
      if (used + body.length > L.userBytes) throw new HttpError(507, `Your cloud storage is full (${mb(used)} of ${mb(L.userBytes)}). Delete a campaign or old versions to make room.`)
      if (!c) {
        // New (or deleted on another device while this one played: kept, not lost).
        const { rows: n } = await q<{ n: string }>('select count(*)::text as n from campaigns where user_id = $1', [w.user.id])
        if (Number(n[0].n) >= L.campaigns) throw new HttpError(507, `You have ${L.campaigns} campaigns in the cloud, the most there can be. Delete one to make room.`)
        await q(
          `insert into campaigns (id, user_id, name, country_id, country_name, flag_code, start_year, start_date, game_date, turn, thumbnail, version, size_bytes, updated_by, played_at)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 1, $12, $13, to_timestamp($14 / 1000.0))`,
          [id, w.user.id, p.name, p.state.playerEntityId, player.name, player.flagCode ?? null, p.state.calendarStartYear ?? null, p.startDate ?? null, p.gameDate, turn, p.thumbnail ?? null, body.length, w.session.device_label, p.savedAt],
        )
        await addRevision(q, id, w.user.id, 1, 'save', body, w.session.device_label, p)
        return { version: 1, created: true, updatedAt: new Date().toISOString() }
      }
      if (c.version !== base) {
        const { rows: k } = await q<{ n: string }>(`select count(*)::text as n from revisions where campaign_id = $1 and kind = 'conflict'`, [id])
        if (Number(k[0].n) >= L.conflicts) throw new HttpError(409, 'This campaign has several unresolved versions. Choose which to keep first.', { conflict: true, preserved: false, cloud: campaignJson(c) })
        // Kept first (this transaction commits), refused after.
        const rev = await addRevision(q, id, w.user.id, base, 'conflict', body, w.session.device_label, p)
        return { conflict: { revisionId: rev, cloud: campaignJson(c) } }
      }
      const v = c.version + 1
      await addRevision(q, id, w.user.id, v, 'save', body, w.session.device_label, p)
      await q(
        `update campaigns set version = $2, name = $3, game_date = $4, turn = $5, thumbnail = coalesce($6, thumbnail), size_bytes = $7, updated_at = now(), played_at = to_timestamp($8 / 1000.0), updated_by = $9,
           start_date = coalesce($10, start_date), start_year = coalesce($11, start_year) where id = $1`,
        [id, v, p.name, p.gameDate, turn, p.thumbnail ?? null, body.length, p.savedAt, w.session.device_label, p.startDate ?? null, p.state.calendarStartYear ?? null],
      )
      // Older versions beyond the few kept make room (conflicts stay).
      await q(
        `delete from revisions where campaign_id = $1 and kind = 'save' and id not in (select id from revisions where campaign_id = $1 and kind = 'save' order by version desc limit $2)`,
        [id, L.keep + 1],
      )
      return { version: v, created: false, updatedAt: new Date().toISOString() }
    })
    if ('conflict' in out && out.conflict) throw new HttpError(409, 'This campaign was saved on another device since this one last had it.', { conflict: true, preserved: true, ...out.conflict })
    return out
  })

  on('GET', '/api/campaigns/:id/data', async (req, res, [id], url) => {
    const w = await who(req)
    const c = await ownCampaign(db.query, w.user.id, id)
    const rev = url.searchParams.get('rev')
    const { rows } = rev
      ? await db.query<{ data: Uint8Array; version: number; kind: string }>('select data, version, kind from revisions where campaign_id = $1 and id = $2', [id, rev])
      : await db.query<{ data: Uint8Array; version: number; kind: string }>(`select data, version, kind from revisions where campaign_id = $1 and kind = 'save' and version = $2`, [id, c.version])
    if (!rows[0]) throw new HttpError(404, 'That version is no longer kept')
    const data = Buffer.from(rows[0].data)
    res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': data.length, 'x-version': String(c.version), 'x-kind': rows[0].kind })
    res.end(data)
    return SENT
  })

  on('GET', '/api/campaigns/:id/versions', async (req, _res, [id]) => {
    const w = await who(req)
    const c = await ownCampaign(db.query, w.user.id, id)
    const { rows } = await db.query<{ id: string; version: number; kind: string; size_bytes: number; device_label: string | null; game_date: string | null; turn: number | null; saved_at: Date | null; created_at: Date }>(
      'select id::text as id, version, kind, size_bytes, device_label, game_date, turn, saved_at, created_at from revisions where campaign_id = $1 order by revisions.id desc',
      [id],
    )
    return {
      campaign: campaignJson({ ...c, conflicts: String(rows.filter((r) => r.kind === 'conflict').length) }),
      versions: rows.map((r) => ({ id: r.id, version: r.version, kind: r.kind, current: r.kind === 'save' && r.version === c.version, bytes: r.size_bytes, device: r.device_label, gameDate: r.game_date, turn: r.turn, savedAt: new Date(r.saved_at ?? r.created_at).toISOString(), uploadedAt: new Date(r.created_at).toISOString() })),
    }
  })

  // Any kept version becomes the current one; the one it replaces is kept.
  on('POST', '/api/campaigns/:id/restore', async (req, _res, [id]) => {
    const w = await who(req)
    const b = z.object({ revisionId: z.string().regex(/^\d{1,18}$/) }).parse(await json(req))
    return db.tx(async (q) => {
      const c = await ownCampaign(q, w.user.id, id, true)
      const { rows } = await q<{ data: Uint8Array; kind: string; game_date: string | null; turn: number | null; saved_at: Date | null; size_bytes: number }>('select data, kind, game_date, turn, saved_at, size_bytes from revisions where campaign_id = $1 and id = $2', [id, b.revisionId])
      const r = rows[0]
      if (!r) throw new HttpError(404, 'That version is no longer kept')
      const v = c.version + 1
      await q(
        `insert into revisions (campaign_id, user_id, version, kind, data, size_bytes, device_label, game_date, turn, saved_at) values ($1, $2, $3, 'save', $4, $5, $6, $7, $8, $9)`,
        [id, w.user.id, v, Buffer.from(r.data), r.size_bytes, w.session.device_label, r.game_date, r.turn, r.saved_at],
      )
      // A conflict, once chosen, is the current version: no longer a conflict.
      if (r.kind === 'conflict') await q('delete from revisions where id = $1', [b.revisionId])
      await q('update campaigns set version = $2, game_date = coalesce($3, game_date), turn = coalesce($4, turn), size_bytes = $5, updated_at = now(), played_at = now(), updated_by = $6 where id = $1', [id, v, r.game_date, r.turn, r.size_bytes, w.session.device_label])
      await q(`delete from revisions where campaign_id = $1 and kind = 'save' and id not in (select id from revisions where campaign_id = $1 and kind = 'save' order by version desc limit $2)`, [id, L.keep + 1])
      return { version: v }
    })
  })

  // Only an earlier or conflicting version can be deleted, never the current one.
  on('DELETE', '/api/campaigns/:id/versions/:rev', async (req, _res, [id, rev]) => {
    const w = await who(req)
    const c = await ownCampaign(db.query, w.user.id, id)
    await db.query(`delete from revisions where campaign_id = $1 and id = $2 and not (kind = 'save' and version = $3)`, [id, rev, c.version])
    return { ok: true }
  })

  on('PATCH', '/api/campaigns/:id', async (req, _res, [id]) => {
    const w = await who(req)
    const b = z.object({ name: z.string().trim().min(1).max(80) }).parse(await json(req))
    await ownCampaign(db.query, w.user.id, id)
    await db.query('update campaigns set name = $2 where id = $1', [id, b.name])
    return { ok: true }
  })

  on('POST', '/api/campaigns/:id/duplicate', async (req, _res, [id]) => {
    const w = await who(req)
    const b = z.object({ name: z.string().trim().min(1).max(80), newId: Uuid }).parse(await json(req))
    return db.tx(async (q) => {
      const c = await ownCampaign(q, w.user.id, id)
      const { rows: n } = await q<{ n: string }>('select count(*)::text as n from campaigns where user_id = $1', [w.user.id])
      if (Number(n[0].n) >= L.campaigns) throw new HttpError(507, `You have ${L.campaigns} campaigns in the cloud, the most there can be.`)
      if ((await storedBytes(q, w.user.id)) + c.size_bytes > L.userBytes) throw new HttpError(507, 'Your cloud storage is full. Delete a campaign or old versions to make room.')
      const { rows: taken } = await q('select 1 from campaigns where id = $1', [b.newId])
      if (taken.length) throw new HttpError(409, 'Try again')
      await q(
        `insert into campaigns (id, user_id, name, country_id, country_name, flag_code, start_year, start_date, game_date, turn, thumbnail, version, size_bytes, updated_by)
         select $2, user_id, $3, country_id, country_name, flag_code, start_year, start_date, game_date, turn, thumbnail, 1, size_bytes, $4 from campaigns where id = $1`,
        [id, b.newId, b.name, w.session.device_label],
      )
      await q(
        `insert into revisions (campaign_id, user_id, version, kind, data, size_bytes, device_label, game_date, turn, saved_at)
         select $2, user_id, 1, 'save', data, size_bytes, device_label, game_date, turn, saved_at from revisions where campaign_id = $1 and kind = 'save' and version = $3`,
        [id, b.newId, c.version],
      )
      return { id: b.newId, version: 1 }
    })
  })

  on('DELETE', '/api/campaigns/:id', async (req, _res, [id]) => {
    const w = await who(req)
    await ownCampaign(db.query, w.user.id, id)
    await db.query('delete from campaigns where id = $1 and user_id = $2', [id, w.user.id])
    return { deleted: true }
  })

  async function addRevision(q: Db['query'], campaignId: string, userId: string, version: number, kind: 'save' | 'conflict', data: Buffer, device: string, p: z.infer<typeof Payload>): Promise<string> {
    const { rows } = await q<{ id: string }>(
      `insert into revisions (campaign_id, user_id, version, kind, data, size_bytes, device_label, game_date, turn, saved_at) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, to_timestamp($10 / 1000.0)) returning id::text`,
      [campaignId, userId, version, kind, data, data.length, device, p.gameDate, (p.state.turnsPlayed ?? 0) + 1, p.savedAt],
    )
    return rows[0].id
  }

  async function unpack(body: Buffer): Promise<z.infer<typeof Payload>> {
    let text: string
    try {
      text = (await unzip(body, { maxOutputLength: L.unpackedBytes })).toString('utf8')
    } catch {
      throw new HttpError(400, 'The save could not be unpacked')
    }
    let data: unknown
    try {
      data = JSON.parse(text)
    } catch {
      throw new HttpError(400, 'The save is not valid')
    }
    const r = Payload.safeParse(data)
    if (!r.success) throw new HttpError(400, `The save is not valid: ${r.error.issues[0]?.path.join('.')} ${r.error.issues[0]?.message}`)
    return r.data
  }

  // ---- Plumbing -------------------------------------------------------------
  function allowedReturn(u: string): boolean {
    try {
      return config.appOrigins.includes(new URL(u).origin)
    } catch {
      return false
    }
  }
  function cookie(name: string, value: string, maxAge: number) {
    return `${name}=${value}; Path=/api/auth; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${config.secureCookies ? '; Secure' : ''}`
  }

  async function cleanup() {
    await db.query(`delete from sessions where expires_at < now()`)
    await db.query(`delete from oauth_states where created_at < now() - interval '15 minutes'`)
    await db.query(`delete from login_codes where expires_at < now()`)
    for (const [k, h] of hits) if (h.reset < Date.now()) hits.delete(k)
  }

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '/', 'http://x')
    const origin = req.headers.origin
    res.setHeader('cache-control', 'no-store')
    res.setHeader('x-content-type-options', 'nosniff')
    res.setHeader('referrer-policy', 'no-referrer')
    if (origin && config.appOrigins.includes(origin)) {
      res.setHeader('access-control-allow-origin', origin)
      res.setHeader('vary', 'Origin')
      res.setHeader('access-control-allow-headers', 'authorization, content-type')
      res.setHeader('access-control-allow-methods', 'GET, POST, PUT, PATCH, DELETE')
      res.setHeader('access-control-expose-headers', 'x-version, x-kind')
      res.setHeader('access-control-max-age', '600')
    }
    if (req.method === 'OPTIONS') { res.writeHead(204).end(); return }
    try {
      // The game, and only the game, may call the API from a page.
      if (origin && !config.appOrigins.includes(origin) && !url.pathname.startsWith('/api/auth/google/')) throw new HttpError(403, 'Not allowed from this site')
      for (const [method, re, h] of routes) {
        const m = re.exec(url.pathname)
        if (!m || method !== req.method) continue
        const out = await h(req, res, m.slice(1), url)
        if (out !== SENT) send(res, 200, out)
        return
      }
      throw new HttpError(404, 'Not found')
    } catch (e) {
      if (res.headersSent) { res.end(); return }
      if (e instanceof HttpError) return send(res, e.status, { error: e.message, ...e.extra })
      if (e instanceof z.ZodError) return send(res, 400, { error: `Invalid request: ${e.issues[0]?.path.join('.')} ${e.issues[0]?.message}` })
      console.error('request failed', req.method, url.pathname, e)
      send(res, 500, { error: 'Something went wrong on the server. Your game is safe on this device.' })
    }
  }
  return { handle, cleanup }
}

interface CampaignRow {
  id: string; user_id: string; name: string; country_id: string; country_name: string; flag_code: string | null; start_year: number | null; start_date: string | null; game_date: string | null
  turn: number; thumbnail: string | null; version: number; size_bytes: number; created_at: Date; updated_at: Date; played_at: Date; updated_by: string | null; conflicts?: string
}
const campaignJson = (c: CampaignRow) => ({
  id: c.id, name: c.name, countryId: c.country_id, countryName: c.country_name, flagCode: c.flag_code, startYear: c.start_year, startDate: c.start_date, gameDate: c.game_date, turn: c.turn,
  thumbnail: c.thumbnail, version: c.version, bytes: c.size_bytes, createdAt: new Date(c.created_at).toISOString(), updatedAt: new Date(c.updated_at).toISOString(), playedAt: new Date(c.played_at).toISOString(),
  updatedBy: c.updated_by, conflicts: Number(c.conflicts ?? 0),
})

const SENT = Symbol('sent')
const hash = (t: string) => createHash('sha256').update(t).digest('hex')
const token = () => randomBytes(32).toString('base64url')
const mb = (b: number) => `${(b / 1e6).toFixed(1)} MB`
const ip = (req: IncomingMessage) => String(req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? '').split(',')[0].trim()

function send(res: ServerResponse, status: number, body: unknown) {
  const s = JSON.stringify(body)
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(s) })
  res.end(s)
}
function redirect(res: ServerResponse, to: string) {
  res.writeHead(302, { location: to })
  res.end()
}
function cookies(req: IncomingMessage): Record<string, string> {
  return Object.fromEntries((req.headers.cookie ?? '').split(';').map((c) => c.trim().split('=')).filter((p) => p.length === 2) as [string, string][])
}
async function raw(req: IncomingMessage, max: number): Promise<Buffer> {
  const n = Number(req.headers['content-length'] ?? 0)
  if (n > max) throw new HttpError(413, 'This save is too large to upload')
  const parts: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += (chunk as Buffer).length
    if (size > max) throw new HttpError(413, 'This save is too large to upload')
    parts.push(chunk as Buffer)
  }
  return Buffer.concat(parts)
}
async function json(req: IncomingMessage, max = 16_000): Promise<unknown> {
  const b = await raw(req, max)
  if (!b.length) return {}
  try {
    return JSON.parse(b.toString('utf8'))
  } catch {
    throw new HttpError(400, 'Invalid request')
  }
}
