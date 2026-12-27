// Browser check of international events: decisions, consequences, answers, news links, saving.
//   node scripts/smoke-test-world-events.mjs [baseUrl] [screenshotDir]
import { chromium } from 'playwright'
const BASE = process.argv[2] ?? 'http://localhost:5173'
const SHOTS = process.argv[3]
let failures = 0
const check = (ok, msg) => { console.log(`${ok ? '[ok]' : '[FAIL]'} ${msg}`); if (!ok) failures++ }
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))
const shot = (n) => (SHOTS ? page.screenshot({ path: `${SHOTS}/${n}.png` }) : null)
const world = (fn, arg) => page.evaluate(([f, a]) => new Function('w', 'a', `return (${f})(w, a)`)(window.__gameStore.getState().worldState, a), [fn.toString(), arg])
const idle = () => page.waitForFunction(() => !window.__gameStore.getState().busy, null, { timeout: 60000 })

await page.goto(`${BASE}/play`)
await page.waitForSelector('text=HISTORY AWAITS')
await page.dblclick('.entity-picker-row:has-text("Germany")')
await page.waitForSelector('.top-bar')
await page.evaluate(() => window.__gameStore.getState().setAutoAdvanceDays(0))
await page.evaluate(() => window.__gameStore.getState().setTurnLengthDays(90))

const open = () => world((w) => (w.sim.events ?? []).filter((e) => ['proposal', 'active'].includes(e.status) && e.waiting.some((x) => x.id === w.playerEntityId)).length)
let turns = 0
do { await page.evaluate(() => window.__gameStore.getState().endTurn()); await idle(); turns++ } while (turns < 8 && !(await open()))
check((await open()) > 0, `after ${turns} turn(s) the player has a decision to make`)
const link = page.locator('.turn-summary-modal .read-full-story-link:has-text("Causes, consequences")')
if (await link.count()) {
  await link.first().click()
  await page.waitForSelector('.ev-card')
  check((await page.locator('.ev-card').first().innerText()).match(/Why it happened|Reasons/) !== null, 'a headline in the turn report opens its event')
  await page.keyboard.press('Escape')
} else if (await page.locator('.turn-summary-continue').count()) await page.click('.turn-summary-continue')
await page.click('button:has-text("Decisions (")')
await page.waitForSelector('.ev-options')
await shot('events')
const card = page.locator('.ev-card:has(.ev-options)').first()
const text = await card.innerText()
check(/Why it happened|Reasons/.test(text) && /effects|What it would do/i.test(text) && /% a month/.test(text), 'the card shows reasons, consequences and likelihood')
const id = await card.getAttribute('data-event')
const n = await open()
const label = await card.locator('.ev-option span').first().innerText()
await card.locator('.ev-option').first().click()
await page.waitForFunction((k) => { const w = window.__gameStore.getState().worldState; const e = w.sim.events.find((x) => x.id === k); return !e.waiting.some((x) => x.id === w.playerEntityId) }, id, { timeout: 30000 })
await idle()
check((await open()) === n - 1, `"${label}" was carried out`)
check((await page.locator('.world-hub').count()) === 1, 'the page stays open for the next decision')
const field = await world((w) => w.sim.events.filter((e) => !(e.waiting.some((x) => x.id === w.playerEntityId) && ['proposal', 'active'].includes(e.status)))[0].category)
await page.selectOption('.hub-filters select', field)
const want = await world((w, f) => w.sim.events.filter((e) => e.category === f && !(e.waiting.some((x) => x.id === w.playerEntityId) && ['proposal', 'active'].includes(e.status))).length, field)
check((await page.locator('.hub-filters .hub-muted').innerText()).startsWith(`${want} event`), `events can be filtered by field (${field}: ${want})`)
await page.selectOption('.hub-filters select', 'all')
await page.evaluate(() => document.querySelector('.hub-filters').scrollIntoView())
await shot('events-list')
const stats = await world((w) => { const l = w.sim.events; return { n: l.length, kinds: new Set(l.map((e) => e.def)).size, cats: new Set(l.map((e) => e.category)).size, deals: w.news.filter((x) => /trade agreement/i.test(x.headline)).length, news: w.news.length } })
check(stats.kinds > stats.n * 0.6, `variety: ${JSON.stringify(stats)}`)
await page.setViewportSize({ width: 390, height: 800 })
await shot('events-phone')
const wide = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)
check(!wide, 'the page fits a phone')
check(errors.length === 0, `no page errors ${errors.slice(0, 2).join(' | ')}`)
await browser.close()
process.exit(failures ? 1 : 0)
