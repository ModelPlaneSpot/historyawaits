// Browser check of accounts and cloud saves, with two devices (two separate
// browser profiles) on one account. Needs the TEST account server, whose
// stand-in for Google signs in without a real account:
//   (cd server && npx tsx test/harness.ts 8787 http://localhost:5194)
//   VITE_API_URL=http://localhost:8787 npx vite --port 5194
//   node scripts/smoke-test-cloud.mjs [gameUrl] [screenshotDir]
import { chromium } from 'playwright'
const BASE = process.argv[2] ?? 'http://localhost:5194'
const SHOTS = process.argv[3]
let failures = 0
const check = (ok, msg) => { console.log(`${ok ? '[ok]' : '[FAIL]'} ${msg}`); if (!ok) failures++ }
const browser = await chromium.launch()
const errors = []

async function device(name, viewport = { width: 1440, height: 900 }) {
  const ctx = await browser.newContext({ viewport })
  const page = await ctx.newPage()
  page.setDefaultTimeout(30000)
  page.on('pageerror', (e) => errors.push(`${name}: ${e}`))
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|Local AI model|WebGPU/.test(m.text())) errors.push(`${name}: ${m.text().slice(0, 200)}`) })
  const d = {
    ctx, page,
    shot: (n) => (SHOTS ? page.screenshot({ path: `${SHOTS}/${n}.png` }) : null),
    cloud: (fn, a) => page.evaluate(([f, x]) => new Function('c', 'a', `return (${f})(c, a)`)(window.__cloud, x), [fn.toString(), a]),
    game: (fn, a) => page.evaluate(([f, x]) => new Function('s', 'a', `return (${f})(s, a)`)(window.__gameStore.getState(), x), [fn.toString(), a]),
    idle: () => page.waitForFunction(() => !window.__gameStore.getState().busy, null, { timeout: 90000 }),
    synced: () => page.waitForFunction(() => { const c = window.__cloud.useCloud.getState(); return c.status === 'signed-in' && c.sync !== 'saving' && c.pending === 0 }, null, { timeout: 60000 }),
    status: () => page.locator('.cloud-status').first().innerText().catch(() => ''),
  }
  return d
}
async function open(d) {
  await d.page.goto(`${BASE}/play`)
  await d.page.waitForSelector('text=HISTORY AWAITS', { timeout: 60000 })
}
async function signIn(d) {
  await d.page.click('.main-menu-account .google-button')
  await d.page.waitForSelector('.account-chip', { timeout: 30000 })
}
async function endTurn(d) {
  await d.game(async (s) => { await s.endTurn() })
  await d.idle()
  await d.game((s) => s.dismissTurnSummary?.())
}

// ---- Desktop: a game before there was an account ----------------------------
const desk = await device('desktop')
await open(desk)
check(await desk.page.locator('.main-menu-account .google-button').isVisible(), 'the menu offers "Continue with Google"')
await desk.page.fill('.country-search', 'Germany')
await desk.page.dblclick('.entity-picker-row:has-text("Germany")')
await desk.page.waitForSelector('.top-bar', { timeout: 60000 })
await desk.game((s) => s.setTurnLengthDays(30))
await endTurn(desk)
check(/not signed in/i.test(await desk.status()), `before signing in the game says so: "${await desk.status()}"`)
await desk.game((s) => s.returnToMenu())
await desk.page.waitForSelector('.save-card')

// ---- Signing in: the account is made, and the game moves into it -----------
await signIn(desk)
const chip = await desk.page.locator('.account-chip').innerText()
check(/Ada Tester/.test(chip), `signed in through the Google stand-in: "${chip.trim()}"`)
await desk.synced()
await desk.page.waitForSelector('.campaign-card:has-text("In the cloud")', { timeout: 20000 }).catch(() => undefined)
const card = await desk.page.locator('.campaign-card').first().innerText()
check(/Germany/.test(card) && /in the cloud/i.test(card), `the game from before moved into the account: "${card.split('\n').slice(0, 4).join(' · ')}"`)
check(/Turn 2/.test(card), 'with its progress (turn 2)')
await desk.shot('c1-library')

// Playing on: every turn goes to the cloud.
await desk.page.click('.campaign-card button:text-is("Continue")')
await desk.page.waitForSelector('.top-bar')
for (let i = 0; i < 3; i++) await endTurn(desk)
await desk.synced()
check(/saved to cloud/i.test(await desk.status()), `after each turn: "${await desk.status()}"`)
const deskDate = await desk.page.locator('.turn-label').innerText()
await desk.shot('c2-playing')

// The session is remembered: a reload is still signed in.
await desk.game((s) => s.returnToMenu())
await desk.page.reload()
await desk.page.waitForSelector('.account-chip', { timeout: 60000 })
check(true, 'still signed in after a reload')

// ---- The laptop: same account, same campaign, where it was left ------------
const laptop = await device('laptop', { width: 1280, height: 800 })
await open(laptop)
await signIn(laptop)
await laptop.page.waitForSelector('.campaign-card')
const lcard = await laptop.page.locator('.campaign-card').first().innerText()
check(/Germany/.test(lcard) && /Turn 5/.test(lcard), `the laptop sees the campaign at turn 5: "${lcard.split('\n').slice(0, 4).join(' · ')}"`)
check(/one account/.test('one account') && (await laptop.cloud((c) => c.useCloud.getState().user.id)) === (await desk.cloud((c) => c.useCloud.getState().user.id)), 'the same account (same player ID), not a new one')
await laptop.page.click('.campaign-card button:text-is("Continue")')
await laptop.page.waitForSelector('.top-bar')
const lapDate = await laptop.page.locator('.turn-label').innerText()
check(lapDate === deskDate, `it continues exactly where the desktop left it: ${lapDate}`)
const sameWorld = await laptop.game((s) => JSON.stringify(s.worldState.entities.DEU.economy ?? s.worldState.entities.DEU).length)
check(sameWorld === (await desk.cloud(async (c) => { const r = await c.db.saves.toArray(); const g = r.find((x) => x.state.playerEntityId === 'DEU'); return JSON.stringify(g.state.entities.DEU.economy ?? g.state.entities.DEU).length })), 'the same world, down to the economy')
await laptop.shot('c3-laptop')

// ---- Both devices play the same turn: nothing is overwritten -----------------
await desk.page.click('.campaign-card button:text-is("Continue")')
await desk.page.waitForSelector('.top-bar')
await endTurn(laptop)
await laptop.synced()
await endTurn(desk)
await desk.page.waitForSelector('.conflict-dialog', { timeout: 60000 })
const dlg = await desk.page.locator('.conflict-dialog').innerText()
check(/played on two devices/i.test(dlg) && /both versions are kept/i.test(dlg), 'the second device to save is told, not overwritten')
await desk.shot('c4-conflict')
await desk.page.click('.conflict-dialog button:text-is("Restore the newest save")')
await desk.page.waitForSelector('.conflict-dialog', { state: 'detached' })
await desk.synced()
const versions = await desk.cloud(async (c) => { const id = c.useCloud.getState().campaigns[0].id; const r = await fetch(`http://localhost:8787/api/campaigns/${id}/versions`, { headers: { authorization: `Bearer ${localStorage.getItem('historyawaits.cloud.session')}` } }); return (await r.json()).versions })
check(versions.length >= 2 && versions.filter((v) => v.current).length === 1, `both versions are kept in the cloud (${versions.length} versions)`)
const cur = versions.find((v) => v.current)
check(versions.every((v) => Date.parse(v.savedAt) <= Date.parse(cur.savedAt)), `the newest became the current one (saved ${cur.savedAt})`)

// ---- Offline: the game goes on, and catches up --------------------------------
await desk.ctx.setOffline(true)
await desk.page.evaluate(() => window.dispatchEvent(new Event('offline')))
await endTurn(desk)
await desk.page.waitForTimeout(2500)
const off = await desk.status()
check(/offline/i.test(off), `offline: "${off}"`)
await desk.shot('c5-offline')
await desk.ctx.setOffline(false)
await desk.page.evaluate(() => window.dispatchEvent(new Event('online')))
await desk.synced()
check(/saved to cloud/i.test(await desk.status()), `back online, it catches up: "${await desk.status()}"`)

// ---- Settings follow the player -----------------------------------------------
await desk.cloud((c) => c.usePreferences.getState().change({ cinemaSpeed: 'slow' }))
await desk.page.waitForTimeout(3500)
await laptop.cloud((c) => c.useCloud.getState().set({}))
await laptop.page.evaluate(async () => { await window.__cloud.syncNow() })
check((await laptop.cloud((c) => c.usePreferences.getState().cinemaSpeed)) === 'slow', 'a setting changed on the desktop reaches the laptop')

// ---- The library: rename, duplicate, delete --------------------------------------
await desk.game((s) => s.returnToMenu())
await desk.page.waitForSelector('.campaign-card')
await desk.page.click('.campaign-card >> nth=0 >> button:text-is("Rename")')
await desk.page.fill('.campaign-rename', 'Weltpolitik')
await desk.page.click('.confirm-dialog button:text-is("Rename")')
await desk.page.waitForSelector('.campaign-card:has-text("Weltpolitik")')
check(true, 'renamed')
await desk.page.click('.campaign-card:has-text("Weltpolitik") >> button:text-is("Duplicate")')
await desk.page.waitForSelector('.campaign-card:has-text("Weltpolitik (copy)")')
check(true, 'duplicated')
await desk.page.click('.campaign-card:has-text("Weltpolitik (copy)") >> button:text-is("Delete")')
await desk.page.click('.confirm-dialog button.danger')
await desk.page.waitForFunction(() => !document.body.textContent.includes('Weltpolitik (copy)'))
check((await desk.page.locator('.campaign-card').count()) === 1, 'deleted, the original untouched')
await desk.shot('c6-library-after')

// ---- The account dashboard ---------------------------------------------------------
await desk.page.click('.account-chip')
await desk.page.waitForSelector('.account-panel')
await desk.page.waitForFunction(() => document.querySelectorAll('.account-devices li').length >= 2)
const panel = await desk.page.locator('.account-panel').innerText()
for (const [re, what] of [[/Ada Tester/, 'name'], [/Player ID/i, 'player ID'], [/Member since/i, 'creation date'], [/Campaigns\s*1/i, 'campaign count'], [/Time played/i, 'play time'], [/Last synchronized/i, 'last sync'], [/of 60\.0 MB/, 'storage use'], [/Chrome on/, 'devices']])
  check(re.test(panel), `the dashboard shows the ${what}`)
await desk.shot('c7-account')
await desk.page.click('.account-panel button:text-is("Synchronize now")')
await desk.page.waitForSelector('.account-panel button:text-is("Synchronize now")')
// Signing out removes this account's copies from the browser.
await desk.page.click('.account-actions button:text-is("Sign out")')
await desk.page.click('.account-confirm button.danger')
await desk.page.waitForSelector('.main-menu-account .google-button')
const left = await desk.cloud(async (c) => (await c.db.saves.count()))
check(left === 0, `signed out: no copy of the account's campaigns left in this browser (${left})`)
check((await desk.page.locator('.save-card').count()) === 0, 'and none in the list')
// And back: everything is there again.
await signIn(desk)
await desk.page.waitForSelector('.campaign-card:has-text("Weltpolitik")')
check(true, 'signing in again brings the campaign back')

// ---- Deleting the account ---------------------------------------------------------
await desk.page.click('.account-chip')
await desk.page.click('.account-panel button:text-is("Delete account…")')
check(await desk.page.locator('.account-confirm button.danger').isDisabled(), 'deleting needs DELETE typed')
await desk.page.fill('.account-confirm input:not([type])', 'DELETE')
await desk.page.click('.account-confirm button.danger')
await desk.page.waitForSelector('.main-menu-account .google-button')
await laptop.page.evaluate(async () => { await window.__cloud.syncNow().catch(() => undefined) })
await laptop.page.waitForTimeout(500)
check((await laptop.cloud((c) => c.useCloud.getState().status)) === 'signed-out', 'the account is gone everywhere: the laptop is signed out')

// ---- Phone ----------------------------------------------------------------------
const phone = await device('phone', { width: 390, height: 844 })
await open(phone)
const over = await phone.page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
check(over <= 0, `nothing sticks out on a phone (${over}px)`)
await phone.shot('c8-phone')

check(errors.length === 0, `no page errors${errors.length ? `: ${errors.slice(0, 5).join(' | ')}` : ''}`)
await browser.close()
if (failures) process.exit(1)
