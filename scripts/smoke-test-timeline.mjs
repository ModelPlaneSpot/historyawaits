// Browser check of the timeline: year strip, defining moments and filters.
//   node scripts/smoke-test-timeline.mjs [baseUrl] [screenshotDir]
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
await page.fill('.country-search', 'Poland')
await page.dblclick('.entity-picker-row:has-text("Poland")')
await page.waitForSelector('.top-bar', { timeout: 60000 })
await page.evaluate(() => window.__gameStore.getState().setAutoAdvanceDays(0))

// Three years of history (on screen only).
await page.evaluate(() => {
  const s = window.__gameStore.getState()
  const w = structuredClone(s.worldState)
  const mk = (i, turn, importance, title, ids) => ({ id: `H-T${i}`, turn, category: importance === 'critical' ? 'war' : 'diplomacy', importance, entityIds: ids, regionId: null, title, description: `What happened: ${title}.`, causes: [], consequences: [], relatedIds: [], newsId: null, threadId: null })
  const l = []
  for (let i = 0; i < 60; i++) l.push(mk(i, 5 + i * 6, i % 3 ? 'medium' : 'major', `Event number ${i}`, i % 2 ? ['POL'] : ['FRA']))
  l.push(mk(100, 150, 'critical', 'Russia Invades the Baltic States', ['RUS', 'EST', 'POL']))
  l.push(mk(101, 300, 'critical', 'Poland Joins the Eurozone', ['POL']))
  w.sim.history = [...w.sim.history, ...l].sort((a, b) => a.turn - b.turn)
  w.turn = 360
  window.__gameStore.setState({ worldState: w })
  s.openHub('timeline')
})
await page.waitForSelector('.tl-strip')
check((await page.locator('.tl-year').count()) === 3, `a bar for each year (${await page.locator('.tl-year').count()})`)
check((await page.locator('.tl-moment:has-text("Baltic"), .tl-moment:has-text("Eurozone")').count()) === 2, 'the defining moments')
await shot('timeline')
await page.locator('.tl-year').nth(1).click()
const t = await page.locator('.hub-scroll').innerText()
check(!/Event number 0\b/.test(t) && /Event number 3\d/.test(t), 'clicking a year shows only that year')
await page.click('.tl-all')
check(/Event number 0\b/.test(await page.locator('.hub-scroll').innerText()) || (await page.locator('.hub-record').count()) > 20, 'All years')
await page.click('.tl-moment:has-text("Baltic")')
check(await page.locator('.hub-record.open:has-text("Russia Invades the Baltic States")').isVisible(), 'a defining moment opens its record')
await shot('timeline-moment')
check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join(' | ')}` : ''}`)
await browser.close()
if (failures) process.exit(1)
