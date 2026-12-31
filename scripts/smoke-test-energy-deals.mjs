// Browser check of energy supply agreements (sim/energyDeals.ts): the
// Supply page lists suppliers that would sign, the order signs one, and the
// agreement is listed.
//   node scripts/smoke-test-energy-deals.mjs [baseUrl] [screenshotDir]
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
await page.fill('.country-search', 'Germany')
await page.dblclick('.entity-picker-row:has-text("Germany")')
await page.waitForSelector('.top-bar')
await page.evaluate(() => window.__gameStore.getState().openHub('supply'))
await page.waitForSelector('.hub-card:has-text("Energy supply agreements")', { timeout: 20000 })
const card = page.locator('.hub-card:has-text("Energy supply agreements")')
const buttons = await card.locator('button').allTextContents()
check(buttons.some((b) => /^Gas from /.test(b)), `suppliers that would sign: ${buttons.join(', ')}`)
await card.locator('button:has-text("Gas from")').first().click()
await page.waitForFunction(() => !!window.__gameStore.getState().pendingCommand, null, { timeout: 60000 }).catch(() => {})
await page.evaluate(() => window.__gameStore.getState().confirmPendingCommand())
await page.waitForFunction(() => (window.__gameStore.getState().worldState.sim.energyDeals ?? []).some((d) => d.buyerId === 'DEU' && d.active), null, { timeout: 60000 }).catch(() => {})
const deal = await page.evaluate(() => (window.__gameStore.getState().worldState.sim.energyDeals ?? []).find((d) => d.buyerId === 'DEU' && d.active))
check(!!deal && deal.good === 'gas', `a gas agreement was signed${deal ? ` with ${deal.supplierId} for ${Math.round(deal.share * 100)}%` : ''}`)
await page.evaluate(() => window.__gameStore.getState().openHub('supply'))
const text = await page.locator('.hub-card:has-text("Energy supply agreements")').textContent()
check(/Gas: .+ → Germany/.test(text), 'it is listed')
await page.locator('.hub-card:has-text("Energy supply agreements")').scrollIntoViewIfNeeded()
await page.screenshot({ path: `${SHOTS}/energy-deals.png` })
check(errors.length === 0, `no page errors${errors.length ? `: ${errors[0]}` : ''}`)
await browser.close()
process.exit(failures ? 1 : 0)
