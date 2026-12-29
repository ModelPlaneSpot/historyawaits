// Browser check of minister performance on the politics page.
//   node scripts/smoke-test-ministers.mjs [baseUrl] [screenshotDir]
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
const shot = (n) => (SHOTS ? page.screenshot({ path: `${SHOTS}/${n}.png`, fullPage: false }) : null)

await page.goto(`${BASE}/play`)
await page.waitForSelector('text=HISTORY AWAITS', { timeout: 60000 })
await page.fill('.country-search', 'Germany')
await page.dblclick('.entity-picker-row:has-text("Germany")')
await page.waitForSelector('.top-bar', { timeout: 60000 })
await page.evaluate(() => window.__gameStore.getState().setAutoAdvanceDays(0))

await page.evaluate(() => window.__gameStore.getState().openHub('politics'))
await page.waitForSelector('.hub-card-title:has-text("Cabinet")')
check(/first review after a month/.test(await page.locator('.hub-card:has(.hub-card-title:has-text("Cabinet"))').innerText()), 'before the first month the page says when ministers are reviewed')

// Two months on.
const before = await page.evaluate(() => window.__gameStore.getState().worldState.turn)
await page.evaluate(async () => { const g = window.__gameStore.getState(); g.setTurnLengthDays?.(60); await window.__gameStore.getState().endTurn() })
await page.waitForFunction((t) => window.__gameStore.getState().worldState.turn >= t + 20, before, { timeout: 60000 })
await page.keyboard.press('Escape').catch(() => {})
await page.evaluate(() => window.__gameStore.getState().openHub('politics'))
const card = page.locator('.hub-card:has(.hub-card-title:has-text("Cabinet"))')
const t = await card.innerText()
check((await card.locator('.mp-perf').count()) >= 8, `each minister has a rating (${await card.locator('.mp-perf').count()})`)
check(/performance \d+ \((excellent|good|mixed|poor|failing)\)/.test(t), 'the cabinet has an average score')
await card.locator('tr.hub-click').first().click()
check(/Judged on: /.test(await card.innerText()), 'a minister opens to show what the post is judged on')
await shot('ministers')
check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join(' | ')}` : ''}`)
await browser.close()
if (failures) process.exit(1)
