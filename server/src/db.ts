import pg from 'pg'

/** The little of a database the server needs: Postgres (pg) in production;
 *  PGlite, Postgres compiled to WebAssembly, in the tests (test/pglite.ts). */
export interface Db {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<{ rows: T[] }>
  /** Runs `fn` in one transaction: all of it happens, or none. */
  tx<T>(fn: (q: Db['query']) => Promise<T>): Promise<T>
  close(): Promise<void>
}

export function postgres(url: string, max = 5): Db {
  // Neon and Render both need TLS from outside their network.
  const local = /localhost|127\.0\.0\.1/.test(url)
  const pool = new pg.Pool({ connectionString: url, max, ssl: local ? undefined : { rejectUnauthorized: true }, idleTimeoutMillis: 30_000 })
  pool.on('error', (e) => console.error('database pool error', e.message))
  return {
    query: async (text, params) => ({ rows: (await pool.query(text, params as unknown[])).rows }),
    tx: async (fn) => {
      const c = await pool.connect()
      try {
        await c.query('begin')
        const out = await fn(async (text, params) => ({ rows: (await c.query(text, params as unknown[])).rows }))
        await c.query('commit')
        return out
      } catch (e) {
        await c.query('rollback').catch(() => undefined)
        throw e
      } finally {
        c.release()
      }
    },
    close: () => pool.end(),
  }
}

/** The schema, in order. Each step runs once; the number of steps done is
 *  kept in schema_version. Never edit a step that has shipped: add one. */
const STEPS = [
  `create table users (
    id uuid primary key,
    google_sub text not null unique,
    email text,
    name text not null,
    picture text,
    created_at timestamptz not null default now(),
    last_seen_at timestamptz not null default now(),
    playtime_seconds bigint not null default 0
  )`,
  `create table sessions (
    id uuid primary key,
    token_hash text not null unique,
    user_id uuid not null references users(id) on delete cascade,
    device_id text not null,
    device_label text not null,
    created_at timestamptz not null default now(),
    last_seen_at timestamptz not null default now(),
    expires_at timestamptz not null,
    open_campaign uuid
  )`,
  `create index sessions_user on sessions(user_id)`,
  `create table campaigns (
    id uuid primary key,
    user_id uuid not null references users(id) on delete cascade,
    name text not null,
    country_id text not null,
    country_name text not null,
    flag_code text,
    start_year int,
    start_date text,
    game_date text,
    turn int not null default 0,
    thumbnail text,
    version int not null default 0,
    size_bytes int not null default 0,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    played_at timestamptz not null default now(),
    updated_by text
  )`,
  `create index campaigns_user on campaigns(user_id)`,
  // Every upload is kept for a while; a conflicting one is kept until the
  // player chooses (see app.ts KEEP).
  `create table revisions (
    id bigserial primary key,
    campaign_id uuid not null references campaigns(id) on delete cascade,
    user_id uuid not null references users(id) on delete cascade,
    version int not null,
    kind text not null check (kind in ('save', 'conflict')),
    data bytea not null,
    size_bytes int not null,
    device_label text,
    game_date text,
    turn int,
    saved_at timestamptz,
    created_at timestamptz not null default now()
  )`,
  `create index revisions_campaign on revisions(campaign_id, id desc)`,
  `create table settings (
    user_id uuid primary key references users(id) on delete cascade,
    data jsonb not null,
    updated_at timestamptz not null
  )`,
  `create table oauth_states (
    state text primary key,
    return_to text not null,
    created_at timestamptz not null default now()
  )`,
  `create table login_codes (
    code_hash text primary key,
    user_id uuid not null references users(id) on delete cascade,
    expires_at timestamptz not null
  )`,
]

export async function migrate(db: Db): Promise<void> {
  await db.query('create table if not exists schema_version (n int not null)')
  await db.tx(async (q) => {
    // One server at a time (a lock no other migration can pass).
    await q('lock table schema_version in exclusive mode')
    const { rows } = await q<{ n: number }>('select n from schema_version')
    const done = rows[0]?.n ?? 0
    if (!rows.length) await q('insert into schema_version (n) values (0)')
    for (let i = done; i < STEPS.length; i++) await q(STEPS[i])
    if (done < STEPS.length) await q('update schema_version set n = $1', [STEPS.length])
  })
}
