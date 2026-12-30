// Browser check of the Geopolitical Intelligence page (ui/hub/GeoTab.tsx):
// it shows threats and recommendations from the live world, each with its
// reasons; a country's relationship explains itself; "Do it" gives an order.
//   node scripts/smoke-test-geo.mjs [baseUrl] [screenshotDir]
import { chromium } from 'playwright'
const BASE = process.argv[2] ?? 'http://localhost:5173'
const SHOTS = process.argv[3] ?? '.smoke-screens'
let failures = 0
const check = (ok, msg) => { console.log(`${ok ? '[ok]' : '[FAIL]'} ${msg}`); if (!ok) failures++ }
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))
await page.goto(`${BASE}/play`)
await page.waitForSelector('text=HISTORY AWAITS')
await page.fill('.country-search', 'Armenia')
await page.dblclick('.entity-picker-row:has-text("Armenia")')
await page.waitForSelector('.top-bar')
// A neighbour on a war footing.
await page.evaluate(() => { const g = window.__gameStore.getState(); const s = structuredClone(g.worldState); s.entities.AZE.military.mobilizationLevel = 70; window.__gameStore.setState({ worldState: s }) })
await page.click('.topbar-inline button:has-text("World")')
await page.waitForSelector('.world-hub')
await page.click('.hub-nav button:has-text("Geopolitical Intelligence")')
await page.waitForSelector('.geo-grid')
const titles = await page.locator('.geo-sec .hub-card-title').allTextContents()
check(['Recommended actions', 'Current threats', 'Changing relations', 'Military escalation warnings', 'Potential allies', 'Diplomatic opportunities', 'Regional instability', 'Economic risks'].every((t) => titles.includes(t)), `all eight sections are there (${titles.length})`)
const threats = await page.locator('.geo-sec-threats .geo-item').allTextContents()
check(threats.some((t) => /Azerbaijan/.test(t)), `Azerbaijan is among the threats: "${(threats[0] ?? '').slice(0, 90)}"`)
const items = await page.locator('.geo-item').count()
const withWhy = await page.locator('.geo-item:has(.geo-why li)').count()
check(items > 0 && withWhy === items, `every one of ${items} points says why`)
check(await page.locator('.geo-sec-escalation .geo-item:has-text("Azerbaijan")').count() === 1, 'the mobilisation next door is a warning')
// The relationship with a country, and what would make sense with it.
await page.click('.geo-rel, .hub-card:has-text("Relationship with") .hub-picker-btn').catch(() => {})
const rel = await page.locator('.geo-rel').textContent().catch(() => '')
check(/rests on/.test(rel) && /Nagorno-Karabakh|rival/i.test(rel), `the relationship explains itself: "${rel.slice(0, 140)}"`)
check(/Defence pact/.test(rel) && /No/.test(rel), 'and says which proposals make no sense now')
await page.screenshot({ path: `${SHOTS}/geo-desktop.png`, fullPage: false })
await page.locator('.geo-rel').scrollIntoViewIfNeeded()
await page.screenshot({ path: `${SHOTS}/geo-relationship.png` })
// "Do it" sends the order and closes the window.
const n = await page.locator('.geo-item .hub-btn:has-text("Do it")').count()
check(n > 0, `recommendations come with an order (${n})`)
if (n) {
  const before = await page.evaluate(() => (window.__gameStore.getState().worldState.actionHistory ?? []).length)
  await page.locator('.geo-item .hub-btn:has-text("Do it")').first().click()
  await page.waitForFunction((b) => !window.__gameStore.getState().busy && (window.__gameStore.getState().worldState.actionHistory ?? []).length > b, before, { timeout: 60000 }).catch(() => {})
  check(await page.locator('.world-hub').count() === 0, 'the window closes to show the result')
  // Like any order, it waits for the player's confirmation.
  const log = await page.evaluate(() => JSON.stringify(window.__gameStore.getState().log ?? []).slice(-600))
  check(/Confirm or cancel/.test(log) && !!(await page.evaluate(() => window.__gameStore.getState().pendingCommand)), 'the order is put to the player for confirmation')
  await page.evaluate(() => window.__gameStore.getState().confirmPendingCommand())
  await page.waitForFunction((b) => !window.__gameStore.getState().busy && (window.__gameStore.getState().worldState.actionHistory ?? []).length > b, before, { timeout: 60000 }).catch(() => {})
  const after = await page.evaluate(() => (window.__gameStore.getState().worldState.actionHistory ?? []).length)
  check(after > before, 'confirmed, it is carried out')
}
// A phone.
const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true })
phone.on('pageerror', (e) => errors.push(String(e)))
await phone.goto(`${BASE}/play`)
await phone.waitForSelector('text=HISTORY AWAITS')
await phone.fill('.country-search', 'Armenia')
await phone.dblclick('.entity-picker-row:has-text("Armenia")')
await phone.waitForSelector('.top-bar')
await phone.evaluate(() => window.__gameStore.getState().openHub('geo'))
await phone.waitForSelector('.geo-grid')
const over = await phone.evaluate(() => Math.max(0, ...[...document.querySelectorAll('.geo-item, .geo-sec')].map((e) => e.getBoundingClientRect().right - window.innerWidth)))
check(over <= 1, `nothing sticks out on a phone (${Math.round(over)}px)`)
await phone.screenshot({ path: `${SHOTS}/geo-phone.png` })
check(errors.length === 0, `no page errors ${errors.join(' | ').slice(0, 200)}`)
await browser.close()
process.exit(failures ? 1 : 0)
