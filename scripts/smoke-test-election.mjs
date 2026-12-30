// Browser check of the election breakdown (sim/electorate.ts): after an
// election the Politics page shows turnout, the final poll, the change and
// who voted for whom.
//   node scripts/smoke-test-election.mjs [baseUrl] [screenshotDir]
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
// The election falls due now.
await page.evaluate(async () => { const s = structuredClone(window.__gameStore.getState().worldState); s.entities.DEU.government.electionDueTurn = s.turn + 1; await window.__loadWorld(s) })
await page.click('button:has-text("End Turn")')
await page.waitForFunction(() => !!window.__gameStore.getState().worldState.sim.nations.DEU.politics.lastElection, null, { timeout: 120000 }).catch(() => {})
const r = await page.evaluate(() => window.__gameStore.getState().worldState.sim.nations.DEU.politics.lastElection)
check(!!r, 'the election was held and recorded')
await page.evaluate(() => window.__gameStore.getState().openHub('politics'))
await page.waitForSelector('.hub-election', { timeout: 20000 }).catch(() => {})
const card = (await page.locator('.hub-election').textContent().catch(() => '')) ?? ''
check(/Turnout \d/.test(card) && /Final poll/.test(card), `turnout and the final poll: "${card.slice(0, 120)}"`)
check(/Under 35/.test(card) && /Cities/.test(card) && /Higher incomes/.test(card), 'who voted for whom by age, place and income')
check(/approval/.test(card), 'and why it came out as it did')
await page.locator('.hub-election').scrollIntoViewIfNeeded().catch(() => {})
await page.screenshot({ path: `${SHOTS}/election.png` })
await page.setViewportSize({ width: 390, height: 844 })
await page.waitForTimeout(400)
const over = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2)
check(!over, 'no sideways scrolling on a phone')
check(errors.length === 0, `no page errors${errors.length ? `: ${errors[0]}` : ''}`)
await browser.close()
process.exit(failures ? 1 : 0)
