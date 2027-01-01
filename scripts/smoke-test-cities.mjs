// Browser check of the population and cities update: cities on the map
// (click opens the city page), the Population & Cities page, a district
// ordered from the city page, and a high-speed line between two cities.
//   node scripts/smoke-test-cities.mjs [baseUrl] [screenshotDir]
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
await page.fill('.country-search', 'Spain')
await page.dblclick('.entity-picker-row:has-text("Spain")')
await page.waitForSelector('.top-bar')
await page.waitForFunction(() => !!window.__gameStore)
const confirm = async () => {
  await page.waitForFunction(() => window.__gameStore.getState().pendingCommand || !window.__gameStore.getState().busy, null, { timeout: 60000 })
  await page.waitForTimeout(1500)
  await page.evaluate(() => window.__gameStore.getState().pendingCommand && window.__gameStore.getState().confirmPendingCommand())
  await page.waitForFunction(() => !window.__gameStore.getState().busy, null, { timeout: 60000 })
}
// A month passes, so the cities are set up.
await page.evaluate(async () => { const g = window.__gameStore.getState(); for (let i = 0; i < 11; i++) { await g.endTurn(); window.__gameStore.getState().dismissTurnSummary?.() } })
await page.waitForFunction(() => !!window.__gameStore.getState().worldState.sim?.cities?.['ESP-madrid'], null, { timeout: 120000 })
await page.waitForTimeout(1200)
await page.screenshot({ path: `${SHOTS}/cities-map.png` })

// Click Madrid on the map: the overlay's hit list says where it is drawn.
// The camera may be touring the turn's events: come back to Spain first.
await page.evaluate(() => { const g = window.__gameStore.getState(); g.dismissTurnSummary?.(); g.focusOn({ entityId: 'ESP', regionId: null }) })
await page.waitForFunction(() => (window.__cityHits ?? []).some((h) => h.id === 'ESP-madrid'), null, { timeout: 15000 }).catch(() => {})
await page.waitForTimeout(800)
const spot = await page.evaluate(() => {
  const c = document.querySelector('.map-view canvas')
  const r = c.getBoundingClientRect()
  return { x: r.left, y: r.top }
})
const hit = await page.evaluate(() => window.__cityHits?.find((h) => h.id === 'ESP-madrid') ?? null)
if (hit) await page.mouse.click(spot.x + hit.x, spot.y + hit.y)
else await page.evaluate(() => window.__gameStore.getState().openCity('ESP-madrid'))
check(!!hit, 'Madrid is drawn on the map')
await page.waitForSelector('.city-panel', { timeout: 5000 }).catch(() => {})
const panel = await page.locator('.city-panel').innerText().catch(() => '')
for (const w of ['Madrid', 'People', 'Economy', 'Short of homes', 'Infrastructure', 'Education', 'Transport', 'Invest in Madrid', 'Technology park', 'High-speed rail to']) check(panel.toLowerCase().includes(w.toLowerCase()), `city page shows "${w}"`)
await page.screenshot({ path: `${SHOTS}/cities-panel.png` })

// A technology park from the city page.
await page.click('.city-invest button:has-text("Technology park")')
await confirm()
const park = await page.evaluate(() => (window.__gameStore.getState().worldState.entities.ESP.projects ?? []).find((p) => p.type === 'tech_park'))
check(park?.cityId === 'ESP-madrid', `technology park ordered in Madrid (${park ? park.note : 'none'})`)

// A line between two cities, in words.
await page.evaluate(() => { void window.__gameStore.getState().submitCommand('build a high-speed rail line from Madrid to Barcelona') })
await confirm()
const line = await page.evaluate(() => (window.__gameStore.getState().worldState.entities.ESP.projects ?? []).find((p) => p.type === 'high_speed_rail'))
check(line?.cityId === 'ESP-madrid' && line?.toCityId === 'ESP-barcelona', `high-speed line Madrid–Barcelona ordered (${line ? `${line.quantity} km` : 'none'})`)
const reply = await page.evaluate(() => window.__gameStore.getState().commandLog?.at?.(-1)?.message ?? '')
console.log('  reply:', String(reply).slice(0, 200))

// The Population & Cities page.
await page.evaluate(() => window.__gameStore.getState().openHub('people'))
await page.waitForSelector('.hub-sys.econ-dash')
const text = await page.locator('.hub-sys.econ-dash').innerText()
for (const w of ['Median age', 'Life expectancy', 'In towns and cities', 'Density', 'Could be called up', 'Working age', 'Skilled workers', 'Homes', 'Schools and hospitals', 'Largest cities', 'Regions', 'Madrid']) check(text.includes(w), `people page shows "${w}"`)
await page.screenshot({ path: `${SHOTS}/cities-people.png` })
await page.locator('.hub-card-title:has-text("Largest cities")').scrollIntoViewIfNeeded()
await page.screenshot({ path: `${SHOTS}/cities-people-2.png` })
// A city in the table opens its page.
await page.click('.hub-table .hub-link:has-text("Barcelona")')
await page.waitForSelector('.city-panel:has-text("Barcelona")', { timeout: 5000 }).catch(() => {})
check(await page.locator('.city-panel:has-text("Barcelona")').count() > 0, 'a city in the table opens its page')
await page.evaluate(() => window.__gameStore.getState().openCity(null))

// The density and migration layers.
await page.selectOption('#map-layer', 'density')
await page.waitForTimeout(700)
await page.screenshot({ path: `${SHOTS}/cities-density.png` })
await page.selectOption('#map-layer', 'migration')
await page.waitForTimeout(700)
await page.screenshot({ path: `${SHOTS}/cities-migration.png` })

check(errors.length === 0, `no page errors${errors.length ? `: ${errors.slice(0, 3).join(' | ')}` : ''}`)
await browser.close()
console.log(failures ? `${failures} check(s) failed` : 'all checks passed')
process.exit(failures ? 1 : 0)
