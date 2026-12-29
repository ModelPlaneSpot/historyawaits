// Browser check of the world investment tracker.
//   node scripts/smoke-test-fdi.mjs [baseUrl] [screenshotDir]
import { chromium } from 'playwright'
const BASE = process.argv[2] ?? 'http://localhost:5173'
const SHOTS = process.argv[3]
let failures = 0
const check = (ok, msg) => { console.log(`${ok ? '[ok]' : '[FAIL]'} ${msg}`); if (!ok) failures++ }
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))
page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|Local AI model/.test(m.text())) errors.push(m.text().slice(0, 200)) })
const shot = (n) => (SHOTS ? page.screenshot({ path: `${SHOTS}/${n}.png` }) : null)

await page.goto(`${BASE}/play`)
await page.waitForSelector('text=HISTORY AWAITS', { timeout: 60000 })
await page.fill('.country-search', 'Nigeria')
await page.dblclick('.entity-picker-row:has-text("Nigeria")')
await page.waitForSelector('.top-bar', { timeout: 60000 })
await page.evaluate(() => window.__gameStore.getState().setAutoAdvanceDays(0))

await page.evaluate(() => window.__gameStore.getState().openHub('fdi'))
check(/record begins at the end of the first month/.test(await page.locator('.hub-content, .hub-empty').first().innerText()), 'before the first month the page says when the record begins')
await page.evaluate(async () => { const g = window.__gameStore.getState(); g.setTurnLengthDays?.(60); await window.__gameStore.getState().endTurn() })
await page.waitForFunction(() => !!window.__gameStore.getState().worldState.sim.fdi, null, { timeout: 60000 })
await page.keyboard.press('Escape').catch(() => {})
await page.evaluate(() => window.__gameStore.getState().openHub('fdi'))
await page.waitForSelector('.fdi')
const t = await page.locator('.fdi').innerText()
check(/Largest investor\s*United States/.test(t), 'the United States is the largest investor')
check((await page.locator('[data-card="investors"] tbody tr').count()) >= 10, 'the investors table')
check((await page.locator('[data-card="flows"] tbody tr').count()) >= 10, 'the largest flows')
check(/Who owns Nigeria's foreign investment/i.test(t), 'the player’s country is looked up first')
check((await page.locator('[data-card="country"] .wo-meter').count()) >= 6, 'owners and holdings bars')
await shot('fdi-top')
await page.locator('[data-card="investors"] .fdi-pick:has-text("China")').click()
check(/Who owns China's foreign investment/i.test(await page.locator('.fdi').innerText()), 'clicking an investor looks it up')
await page.locator('[data-card="country"]').scrollIntoViewIfNeeded()
await shot('fdi-country')
await page.click('[data-card="country"] button:text-is("Back to us")')
check(/Who owns Nigeria's/i.test(await page.locator('.fdi').innerText()), 'Back to us')
check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join(' | ')}` : ''}`)
await browser.close()
if (failures) process.exit(1)
