// Browser check of the economy 2.0 update: the Economic Dashboard page
// shows the accounts, charts, industries, resources and megaprojects, and
// a megaproject ordered from it is really built.
//   node scripts/smoke-test-econ-dashboard.mjs [baseUrl] [screenshotDir]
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
await page.fill('.country-search', 'Saudi Arabia')
await page.dblclick('.entity-picker-row:has-text("Saudi Arabia")')
await page.waitForSelector('.top-bar')
await page.waitForFunction(() => !!window.__gameStore)
await page.evaluate(() => window.__gameStore.getState().openHub('econdash'))
await page.waitForSelector('.econ-dash')
const text = await page.locator('.econ-dash').innerText()
for (const w of ['National accounts', 'Foreign reserves', 'Government revenue', 'Industries', 'Strategic resources', 'Gold', 'Fresh water', 'Megaprojects under way', 'Start a megaproject', 'Foreign investment', 'Resource exporter']) check(text.includes(w), `shows ${w}`)
check(/Energy\s*\n?\s*\$[\d.]+[BT]/.test(text), 'energy is among Saudi industries')
await page.screenshot({ path: `${SHOTS}/econ-dash.png`, fullPage: false })
await page.locator('.econ-dash .hub-card-title:has-text("Industries")').scrollIntoViewIfNeeded()
await page.waitForTimeout(300)
await page.screenshot({ path: `${SHOTS}/econ-dash-2.png` })
// Order an artificial island from the page.
await page.click('.econ-mega:has-text("Artificial island") button')
await page.waitForFunction(() => window.__gameStore.getState().pendingCommand || !window.__gameStore.getState().busy, null, { timeout: 60000 })
await page.waitForTimeout(1500)
await page.evaluate(() => window.__gameStore.getState().pendingCommand && window.__gameStore.getState().confirmPendingCommand())
await page.waitForFunction(() => (window.__gameStore.getState().worldState.entities.SAU.projects ?? []).some((p) => p.type === 'artificial_island'), null, { timeout: 60000 }).catch(() => {})
const island = await page.evaluate(() => (window.__gameStore.getState().worldState.entities.SAU.projects ?? []).find((p) => p.type === 'artificial_island'))
check(!!island, `artificial island ordered (${island ? `ready turn ${island.completeTurn}` : 'no'})`)
// The order works in words too.
await page.evaluate(() => { const g = window.__gameStore.getState(); g.closeHub(); void g.submitCommand('build 20 km of metro line') })
await page.waitForTimeout(2500)
await page.evaluate(() => window.__gameStore.getState().pendingCommand && window.__gameStore.getState().confirmPendingCommand())
await page.waitForFunction(() => (window.__gameStore.getState().worldState.entities.SAU.projects ?? []).some((p) => p.type === 'metro'), null, { timeout: 60000 }).catch(() => {})
check(await page.evaluate(() => (window.__gameStore.getState().worldState.entities.SAU.projects ?? []).some((p) => p.type === 'metro' && p.quantity === 20)), 'metro ordered in words')
// A few months on, the charts have history.
for (let i = 0; i < 4; i++) {
  await page.evaluate(() => { const g = window.__gameStore.getState(); g.closeHub(); g.dismissTurnSummary?.(); void g.endTurn() })
  await page.waitForFunction(() => !window.__gameStore.getState().busy, null, { timeout: 120000 })
}
await page.evaluate(() => { const g = window.__gameStore.getState(); g.dismissTurnSummary?.(); g.openHub('econdash') })
await page.waitForSelector('.econ-project')
check((await page.locator('.econ-dash svg').count()) >= 4, 'four charts with history')
await page.locator('.econ-dash .hub-card-title:has-text("Megaprojects under way")').scrollIntoViewIfNeeded()
await page.waitForTimeout(300)
await page.screenshot({ path: `${SHOTS}/econ-dash-projects.png` })
await page.locator('.econ-dash .hub-card-title:has-text("Strategic resources")').scrollIntoViewIfNeeded()
await page.waitForTimeout(300)
await page.screenshot({ path: `${SHOTS}/econ-dash-resources.png` })
await page.screenshot({ path: `${SHOTS}/econ-dash-later.png` })
check((await page.locator('.econ-project').count()) >= 2, 'megaprojects listed with progress')
await page.setViewportSize({ width: 390, height: 844 })
await page.waitForTimeout(400)
check(!(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2)), 'no sideways scrolling on a phone')
await page.screenshot({ path: `${SHOTS}/econ-dash-phone.png` })
check(errors.length === 0, `no page errors${errors.length ? `: ${errors[0]}` : ''}`)
await browser.close()
process.exit(failures ? 1 : 0)
