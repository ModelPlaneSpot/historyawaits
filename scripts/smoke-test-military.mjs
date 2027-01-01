// Browser check of Military Command and Military Intelligence
// (ui/hub/MilitaryTabs.tsx) and of divisions on the map.
//   node scripts/smoke-test-military.mjs [baseUrl] [screenshotDir]
import { chromium } from 'playwright'
import fs from 'node:fs'
const BASE = process.argv[2] ?? 'http://localhost:5173'
const SHOTS = process.argv[3] ?? '.smoke-screens'
fs.mkdirSync(SHOTS, { recursive: true })
let failures = 0
const check = (ok, msg) => { console.log(`${ok ? '[ok]' : '[FAIL]'} ${msg}`); if (!ok) failures++ }
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
page.setDefaultTimeout(30000)
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))
const world = (fn) => page.evaluate(`(${fn})(window.__gameStore.getState().worldState)`)
const hub = async (tab) => { await page.evaluate((t) => window.__gameStore.getState().openHub(t), tab); await page.waitForSelector('.mil') }
const shot = (n) => page.screenshot({ path: `${SHOTS}/mil-${n}.png` })
await page.goto(`${BASE}/play`)
await page.waitForSelector('text=HISTORY AWAITS')
await page.fill('.country-search', 'Poland')
await page.dblclick('.entity-picker-row:has-text("Poland")')
await page.waitForSelector('.top-bar')

await hub('command')
check(await page.locator('[data-card=mil-land] tbody tr').count() === 7 && await page.locator('[data-card=mil-air] tbody tr').count() === 7 && await page.locator('[data-card=mil-sea] tbody tr').count() === 7, 'all 21 branches are listed')
await shot('branches')
await page.click('.mil-views button:has-text("Divisions")')
const rows = await page.locator('.mil-name').count()
check(rows > 10, `${rows} formations with commanders`)
await shot('organization')
await page.click('.mil-name:has-text("Armoured")')
await page.fill('[data-card=mil-one] input[type=search]', 'Lublin')
await page.selectOption('[data-card=mil-one] select', { label: 'Lublin' })
await page.click('[data-card=mil-one] button:has-text("March")')
await page.waitForFunction(() => window.__gameStore.getState().worldState.sim.mil.formations.POL.some((f) => f.move))
check(true, 'a division sets out')
await page.waitForTimeout(1500)
await shot('marching')

await hub('command')
await page.click('.mil-views button:has-text("Arms programmes")')
await page.selectOption('.mil-form select >> nth=0', 'apc')
await page.fill('.mil-form input[type=number]', '40')
await shot('industry')
check(await page.locator('.mil-form button.primary').isEnabled(), 'a programme can be started')
await page.click('.mil-form button.primary')
await page.waitForFunction(() => window.__gameStore.getState().worldState.sim.mil.programmes.some((p) => p.ownerId === 'POL'))
await hub('command')
await page.click('.mil-views button:has-text("Supply")')
await shot('supply')
await page.click('.mil-level:has-text("Elevated") button')
await page.waitForFunction(() => window.__gameStore.getState().worldState.sim.affairs.alerts.POL?.level === 1)
check(true, 'the readiness level changes')

// Some turns on: the division has moved and its state survives a turn.
const start = await world('(s) => s.turn')
for (let i = 0; i < 3; i++) { const t = await world('(s) => s.turn'); await page.evaluate(() => { void window.__gameStore.getState().endTurn() }); await page.waitForFunction((x) => window.__gameStore.getState().worldState.turn > x, t, { timeout: 45000 }).catch(() => {}) }
check((await world('(s) => s.turn')) > start, 'turns pass')
check(await world('(s) => s.sim.mil.programmes.some((p) => p.ownerId === "POL" && p.status === "active") && s.sim.mil.formations.POL.some((f) => f.movedTurn !== null)'), 'programme and movement are kept')
await page.evaluate(() => window.__gameStore.getState().dismissTurnSummary())
await page.keyboard.press('Escape')
await page.evaluate(() => { const s = window.__gameStore.getState().worldState; const f = s.sim.mil.formations.POL.find((x) => x.movedTurn !== null); window.__gameStore.getState().focusOn({ entityId: null, regionId: f.regionId }); window.__opsStore?.getState().select(`form|${f.id}`) })
await page.waitForTimeout(1500)
await shot('map')
const detail = await page.locator('.ops-detail').textContent().catch(() => '')
check(/Commander/.test(detail) && /Equipment/.test(detail) && /Supply/.test(detail), `the map tells about the division: "${detail.slice(0, 110)}"`)

await hub('milintel')
check(await page.locator('.mil-conf').count() >= 10, 'estimates carry their confidence')
check(await page.locator('.mil-outlook').first().locator('tr').count() === 9, 'the nine questions of a war')
await shot('intel')
for (const t of ['command', 'milintel']) {
  await page.setViewportSize({ width: 390, height: 800 })
  await hub(t)
  const over = await page.evaluate(() => { const c = document.querySelector('.mil'); return c.scrollWidth - c.clientWidth })
  check(over <= 2, `${t} fits a phone (${over}px over)`)
  await shot(`${t}-phone`)
}
check(errors.length === 0, `no page errors ${errors.slice(0, 2).join(' | ')}`)
await browser.close()
process.exit(failures ? 1 : 0)
