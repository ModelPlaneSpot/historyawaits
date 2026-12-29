import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { harness } from './harness.js'
import { identityOf } from '../src/google.js'

const APP = 'http://localhost:5194'
let h: Awaited<ReturnType<typeof harness>>

async function signIn(as = 'ada', device = 'device-one-123'): Promise<{ token: string; user: { id: string; name: string }; isNew: boolean }> {
  const start = await fetch(`${h.base}/api/auth/google/start?return=${encodeURIComponent(`${APP}/play`)}`, { redirect: 'manual' })
  assert.equal(start.status, 302)
  const cookie = start.headers.get('set-cookie')!.split(';')[0]
  const google = await fetch(start.headers.get('location')!.replace('/fake-google?', `/fake-google?as=${as}&`), { redirect: 'manual' })
  const back = await fetch(google.headers.get('location')!, { redirect: 'manual', headers: { cookie } })
  const to = back.headers.get('location')!
  assert.ok(to.startsWith(`${APP}/play#ha_login=`), to)
  const code = decodeURIComponent(to.split('#ha_login=')[1])
  const r = await call('POST', '/api/auth/exchange', null, { code, deviceId: device, deviceLabel: 'Chrome on Windows' })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  return r.body as never
}

async function call(method: string, path: string, token: string | null, body?: unknown, extra: Record<string, string> = {}) {
  const res = await fetch(`${h.base}${path}`, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined && !(body instanceof Uint8Array) ? { 'content-type': 'application/json' } : {}), origin: APP, ...extra },
    body: body === undefined ? undefined : body instanceof Uint8Array ? body : JSON.stringify(body),
  })
  const type = res.headers.get('content-type') ?? ''
  return { status: res.status, headers: res.headers, body: type.includes('json') ? ((await res.json()) as Record<string, unknown>) : new Uint8Array(await res.arrayBuffer()) }
}

function save(turn: number, extra: Record<string, unknown> = {}) {
  return gzipSync(JSON.stringify({
    format: 1, name: 'German Empire', savedAt: Date.now(), gameDate: `March ${turn}, 2027`, startDate: 'January 1, 2027',
    thumbnail: 'data:image/jpeg;base64,AAAA',
    state: { turn: turn * 10, turnsPlayed: turn, playerEntityId: 'DEU', calendarStartYear: 2027, entities: { DEU: { name: 'Germany', flagCode: 'de' } }, wars: { a: 1 } },
    advisor: { messages: [] },
    ...extra,
  }))
}

before(async () => { h = await harness({ appOrigins: [APP], limits: { keep: 2, conflicts: 3 } }) })
after(async () => { await h.close() })

describe('accounts', () => {
  it('signs in with Google, and finds the same account again', async () => {
    const a = await signIn('ada')
    assert.equal(a.user.name, 'Ada Tester')
    assert.equal(a.isNew, true)
    const again = await signIn('ada', 'device-two-456')
    assert.equal(again.user.id, a.user.id, 'one account per Google account')
    const me = await call('GET', '/api/me', again.token)
    assert.equal((me.body.devices as unknown[]).length, 2)
    const other = await signIn('grace')
    assert.notEqual(other.user.id, a.user.id)
  })
  it('refuses a sign-in that did not start in this browser, or was cancelled', async () => {
    const start = await fetch(`${h.base}/api/auth/google/start?return=${encodeURIComponent(`${APP}/play`)}`, { redirect: 'manual' })
    const google = await fetch(start.headers.get('location')!, { redirect: 'manual' })
    const back = await fetch(google.headers.get('location')!, { redirect: 'manual', headers: { cookie: 'ha_oauth=someone-else' } })
    assert.match(back.headers.get('location')!, /#ha_login_error=/)
    const s2 = await fetch(`${h.base}/api/auth/google/start?return=${encodeURIComponent(`${APP}/play`)}`, { redirect: 'manual' })
    const cookie = s2.headers.get('set-cookie')!.split(';')[0]
    const g2 = await fetch(s2.headers.get('location')! + '&deny=1', { redirect: 'manual' })
    const b2 = await fetch(g2.headers.get('location')!, { redirect: 'manual', headers: { cookie } })
    assert.match(decodeURIComponent(b2.headers.get('location')!), /cancelled/)
    // A sign-in link can't send the player to another site.
    const evil = await fetch(`${h.base}/api/auth/google/start?return=${encodeURIComponent('https://evil.example/steal')}`, { redirect: 'manual' })
    assert.equal(evil.status, 400)
  })
  it('a login code works once', async () => {
    const start = await fetch(`${h.base}/api/auth/google/start?return=${encodeURIComponent(`${APP}/play`)}`, { redirect: 'manual' })
    const cookie = start.headers.get('set-cookie')!.split(';')[0]
    const google = await fetch(start.headers.get('location')!, { redirect: 'manual' })
    const back = await fetch(google.headers.get('location')!, { redirect: 'manual', headers: { cookie } })
    const code = decodeURIComponent(back.headers.get('location')!.split('#ha_login=')[1])
    const one = await call('POST', '/api/auth/exchange', null, { code, deviceId: 'device-x-1234', deviceLabel: 'Safari on iPhone' })
    const two = await call('POST', '/api/auth/exchange', null, { code, deviceId: 'device-x-1234', deviceLabel: 'Safari on iPhone' })
    assert.equal(one.status, 200)
    assert.equal(two.status, 400)
  })
  it('needs a valid session, and signs out', async () => {
    assert.equal((await call('GET', '/api/me', null)).status, 401)
    assert.equal((await call('GET', '/api/me', 'x'.repeat(43))).status, 401)
    const a = await signIn('linus')
    assert.equal((await call('POST', '/api/auth/logout', a.token)).status, 200)
    assert.equal((await call('GET', '/api/me', a.token)).status, 401)
  })
  it('only the game may call it from a page', async () => {
    const a = await signIn('ada')
    assert.equal((await call('GET', '/api/me', a.token, undefined, { origin: 'https://evil.example' })).status, 403)
  })
  it('checks Google identities strictly', () => {
    const tok = (c: object) => `x.${Buffer.from(JSON.stringify(c)).toString('base64url')}.y`
    const good = { iss: 'https://accounts.google.com', aud: 'cid', exp: Date.now() / 1000 + 600, nonce: 'n', sub: '42', name: 'Ada', email: 'a@b.c', email_verified: true }
    assert.equal(identityOf(tok(good), 'cid', 'n').sub, '42')
    assert.throws(() => identityOf(tok({ ...good, aud: 'other' }), 'cid', 'n'))
    assert.throws(() => identityOf(tok({ ...good, iss: 'https://evil.example' }), 'cid', 'n'))
    assert.throws(() => identityOf(tok({ ...good, exp: 1 }), 'cid', 'n'))
    assert.throws(() => identityOf(tok({ ...good, nonce: 'other' }), 'cid', 'n'))
  })
})

describe('campaigns', () => {
  it('saves, lists and loads a campaign exactly', async () => {
    const a = await signIn('ada')
    const id = randomUUID()
    const body = save(25)
    const up = await call('PUT', `/api/campaigns/${id}?base=0`, a.token, body)
    assert.equal(up.status, 200, JSON.stringify(up.body))
    assert.equal(up.body.version, 1)
    // From another device of the same account.
    const laptop = await signIn('ada', 'laptop-device-789')
    const list = await call('GET', '/api/campaigns', laptop.token)
    const c = (list.body.campaigns as Record<string, unknown>[]).find((x) => x.id === id)!
    assert.equal(c.countryName, 'Germany')
    assert.equal(c.turn, 26)
    assert.equal(c.gameDate, 'March 25, 2027')
    assert.equal(c.thumbnail, 'data:image/jpeg;base64,AAAA')
    const data = await call('GET', `/api/campaigns/${id}/data`, laptop.token)
    assert.deepEqual(Buffer.from(data.body as Uint8Array), body, 'the very same bytes')
    assert.equal(data.headers.get('x-version'), '1')
  })
  it('never overwrites newer progress: both versions are kept', async () => {
    const a = await signIn('ada')
    const id = randomUUID()
    await call('PUT', `/api/campaigns/${id}?base=0`, a.token, save(1))
    assert.equal((await call('PUT', `/api/campaigns/${id}?base=1`, a.token, save(2))).body.version, 2)
    // A device that still had version 1 saves: refused, but kept.
    const stale = await call('PUT', `/api/campaigns/${id}?base=1`, a.token, save(9))
    assert.equal(stale.status, 409)
    assert.equal(stale.body.preserved, true)
    const v = await call('GET', `/api/campaigns/${id}/versions`, a.token)
    const versions = v.body.versions as { id: string; kind: string; turn: number; current: boolean }[]
    assert.equal(versions.find((x) => x.current)!.turn, 3)
    const conflict = versions.find((x) => x.kind === 'conflict')!
    assert.equal(conflict.turn, 10)
    assert.equal(((v.body.campaign as Record<string, unknown>).conflicts), 1)
    // The player chooses the other device's version: it becomes current, the old one stays.
    const r = await call('POST', `/api/campaigns/${id}/restore`, a.token, { revisionId: conflict.id })
    assert.equal(r.body.version, 3)
    const after = (await call('GET', `/api/campaigns/${id}/versions`, a.token)).body.versions as { kind: string; turn: number; current: boolean }[]
    assert.equal(after.find((x) => x.current)!.turn, 10)
    assert.ok(after.some((x) => x.kind === 'save' && x.turn === 3), 'the replaced version is still there')
    assert.equal(after.filter((x) => x.kind === 'conflict').length, 0)
  })
  it('keeps a few earlier versions and never deletes the current one', async () => {
    const a = await signIn('ada')
    const id = randomUUID()
    for (let i = 0; i < 6; i++) assert.equal((await call('PUT', `/api/campaigns/${id}?base=${i}`, a.token, save(i))).status, 200)
    const v = (await call('GET', `/api/campaigns/${id}/versions`, a.token)).body.versions as { id: string; version: number; current: boolean }[]
    assert.deepEqual(v.map((x) => x.version), [6, 5, 4])
    const cur = v.find((x) => x.current)!
    await call('DELETE', `/api/campaigns/${id}/versions/${cur.id}`, a.token)
    assert.equal(((await call('GET', `/api/campaigns/${id}/versions`, a.token)).body.versions as unknown[]).length, 3)
  })
  it('renames, duplicates and deletes', async () => {
    const a = await signIn('ada')
    const id = randomUUID()
    await call('PUT', `/api/campaigns/${id}?base=0`, a.token, save(3))
    await call('PATCH', `/api/campaigns/${id}`, a.token, { name: 'Weltpolitik' })
    const copy = randomUUID()
    assert.equal((await call('POST', `/api/campaigns/${id}/duplicate`, a.token, { name: 'Weltpolitik (copy)', newId: copy })).status, 200)
    const list = (await call('GET', '/api/campaigns', a.token)).body.campaigns as { id: string; name: string; turn: number }[]
    assert.equal(list.find((c) => c.id === id)!.name, 'Weltpolitik')
    assert.equal(list.find((c) => c.id === copy)!.turn, 4)
    assert.deepEqual(Buffer.from((await call('GET', `/api/campaigns/${copy}/data`, a.token)).body as Uint8Array), Buffer.from((await call('GET', `/api/campaigns/${id}/data`, a.token)).body as Uint8Array))
    await call('DELETE', `/api/campaigns/${id}`, a.token)
    assert.equal((await call('GET', `/api/campaigns/${id}/data`, a.token)).status, 404)
    assert.equal((await call('GET', `/api/campaigns/${copy}/data`, a.token)).status, 200, 'the copy stands alone')
  })
  it('keeps every player to their own campaigns', async () => {
    const ada = await signIn('ada')
    const eve = await signIn('eve')
    const id = randomUUID()
    await call('PUT', `/api/campaigns/${id}?base=0`, ada.token, save(1))
    for (const [m, p, b] of [['GET', `/api/campaigns/${id}/data`], ['GET', `/api/campaigns/${id}/versions`], ['PATCH', `/api/campaigns/${id}`, { name: 'mine' }], ['DELETE', `/api/campaigns/${id}`], ['POST', `/api/campaigns/${id}/duplicate`, { name: 'x', newId: randomUUID() }]] as [string, string, unknown?][])
      assert.equal((await call(m, p, eve.token, b)).status, 404, `${m} ${p}`)
    assert.equal((await call('PUT', `/api/campaigns/${id}?base=1`, eve.token, save(5))).status, 404, 'cannot overwrite it either')
    assert.equal(((await call('GET', '/api/campaigns', eve.token)).body.campaigns as unknown[]).length, 0)
    assert.equal((await call('GET', `/api/campaigns/${id}/data`, ada.token)).status, 200)
  })
  it('checks what is uploaded', async () => {
    const a = await signIn('ada')
    const bad = async (b: Uint8Array) => (await call('PUT', `/api/campaigns/${randomUUID()}?base=0`, a.token, b)).status
    assert.equal(await bad(new TextEncoder().encode('not gzip')), 400)
    assert.equal(await bad(gzipSync('{"format":1}')), 400)
    assert.equal(await bad(save(1, { state: { turn: 1, playerEntityId: 'XXX', entities: {} } })), 400)
    assert.equal(await bad(save(1, { thumbnail: 'javascript:alert(1)' })), 400)
    // A bomb: tiny compressed, enormous unpacked.
    assert.equal(await bad(gzipSync(Buffer.alloc(120_000_000, 32))), 400)
  })
  it('stops at the storage quota, and says so', async () => {
    const big = gzipSync(JSON.stringify({ format: 1, name: 'x', savedAt: 1, gameDate: 'd', state: { turn: 1, playerEntityId: 'DEU', entities: { DEU: { name: 'Germany', pad: [...Array(2000)].map((_, i) => (i * 7919) % 10007) } } } }))
    const small = await harness({ appOrigins: [APP], limits: { userBytes: Math.floor(big.length * 1.5), campaigns: 2 } })
    const prev = h
    h = small
    try {
      const a = await signIn('ada')
      assert.equal((await call('PUT', `/api/campaigns/${randomUUID()}?base=0`, a.token, big)).status, 200)
      const full = await call('PUT', `/api/campaigns/${randomUUID()}?base=0`, a.token, big)
      assert.equal(full.status, 507)
      assert.match(String(full.body.error), /storage is full/)
    } finally {
      h = prev
      await small.close()
    }
  })
})

describe('the rest of the account', () => {
  it('settings: the newer wins, from any device', async () => {
    const a = await signIn('ada')
    await call('PUT', '/api/settings', a.token, { data: { cinematic: false }, updatedAt: 2000 })
    const older = await call('PUT', '/api/settings', a.token, { data: { cinematic: true }, updatedAt: 1000 })
    assert.deepEqual(older.body.data, { cinematic: false })
    const b = await signIn('ada', 'phone-device-999')
    assert.deepEqual((await call('GET', '/api/settings', b.token)).body.data, { cinematic: false })
  })
  it('counts play time and sees the same campaign open elsewhere', async () => {
    const desk = await signIn('turing', 'desk-device-111')
    const phone = await signIn('turing', 'phone-device-222')
    const id = randomUUID()
    await call('POST', '/api/me/heartbeat', desk.token, { playtime: 60, campaignId: id })
    await call('POST', '/api/me/heartbeat', desk.token, { playtime: 99999, campaignId: id })
    const hb = await call('POST', '/api/me/heartbeat', phone.token, { playtime: 30, campaignId: id })
    assert.deepEqual((hb.body.others as { campaignId: string }[]).map((o) => o.campaignId), [id])
    const me = await call('GET', '/api/me', phone.token)
    assert.equal((me.body.user as { playtimeSeconds: number }).playtimeSeconds, 60 + 150 + 30, 'a single beat counts at most 150 s')
    // Signing the desk out from the phone.
    const desk$ = (me.body.devices as { id: string; current: boolean }[]).find((d) => !d.current)!
    await call('DELETE', `/api/me/sessions/${desk$.id}`, phone.token)
    assert.equal((await call('GET', '/api/me', desk.token)).status, 401)
  })
  it('deletes the account and everything in it', async () => {
    const a = await signIn('mallory')
    const id = randomUUID()
    await call('PUT', `/api/campaigns/${id}?base=0`, a.token, save(1))
    assert.equal((await call('DELETE', '/api/me', a.token, { confirm: 'yes' })).status, 400, 'only when confirmed')
    assert.equal((await call('DELETE', '/api/me', a.token, { confirm: 'DELETE' })).status, 200)
    assert.equal((await call('GET', '/api/me', a.token)).status, 401)
    const { rows } = await h.db.query<{ n: string }>('select count(*)::text as n from revisions where campaign_id = $1', [id])
    assert.equal(rows[0].n, '0')
    // Signing in again starts a new, empty account.
    const again = await signIn('mallory')
    assert.equal(((await call('GET', '/api/campaigns', again.token)).body.campaigns as unknown[]).length, 0)
  })
})
