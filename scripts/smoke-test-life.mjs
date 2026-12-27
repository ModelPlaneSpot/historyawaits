// Browser check of public life: visits, embassies, protests, aid, visas,
// leader approval, credit ratings, national days and mourning.
//   node scripts/smoke-test-life.mjs [baseUrl] [screenshotDir]   (dev server)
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
const tab = async (label) => { if (!(await page.locator('.world-hub').count())) await page.click('.top-bar button:text-is("World")'); await page.click(`.hub-nav button:text-is("${label}")`); await page.waitForTimeout(250) }
const card = (id) => page.locator(`[data-card="${id}"]`)
const life = () => page.evaluate(() => window.__gameStore.getState().worldState.sim.life)

await page.goto(`${BASE}/play`)
await page.waitForSelector('text=HISTORY AWAITS', { timeout: 60000 })
await page.fill('.country-search', 'Germany')
await page.dblclick('.entity-picker-row:has-text("Germany")')
await page.waitForSelector('.top-bar', { timeout: 60000 })

// Something to decide, and a little past.
await page.evaluate(async () => {
  const s = structuredClone(window.__gameStore.getState().worldState)
  const l = s.sim.life
  l.visits.push({ id: 'V1', guestId: 'FRA', hostId: 'DEU', turn: s.turn + 20, status: 'asked', guest: 'The President of France', topic: 'trade', result: null })
  l.aid.push({ id: 'A1', fromId: 'KEN', toId: 'DEU', kind: 'humanitarian', usd: 5e7, why: 'food for the poorest families', turn: s.turn, dueTurn: s.turn + 20, status: 'open', givenUsd: 0 })
  l.notes.push({ id: 'N1', kind: 'protest', fromIds: ['POL'], toId: 'DEU', why: 'it closed the border', turn: s.turn, answer: null, dueTurn: s.turn + 20 })
  l.tragedies.push({ countryId: 'DEU', turn: s.turn, deaths: 400, why: 'the death of 400 people', mourned: false })
  await window.__loadWorld(s)
})
await page.waitForTimeout(800)
await page.click('button:has-text("Decisions (")')
await page.waitForSelector('.world-hub')
check(/Visits, aid and protests \(3\)/.test(await page.locator('.hub-main').innerText()), 'every page with a decision is one click away')
await tab('Diplomatic Life')
for (const id of ['visit-asked', 'aid-asked', 'protest-asked', 'visits', 'statements', 'notes', 'aid', 'embassies', 'visas', 'scholarships']) check((await card(id).count()) === 1, `Diplomatic Life shows ${id}`)
await shot('life-diplomatic')
await card('embassies').locator('summary').first().click()
check((await card('embassies').locator('.hub-chip').count()) > 100, 'the embassy directory lists countries')
await shot('life-embassies')
await card('visit-asked').locator('button:text-is("Accept")').click()
await page.waitForFunction(() => window.__gameStore.getState().worldState.sim.life.visits.some((v) => v.guestId === 'FRA' && v.status !== 'asked'), null, { timeout: 12000 })
check(true, 'the visit is accepted with one click')
await tab('Diplomatic Life')
await card('aid-asked').locator('button:text-is("Send the money")').click()
await page.waitForFunction(() => window.__gameStore.getState().worldState.sim.life.aid.some((a) => a.fromId === 'KEN' && a.status === 'granted'), null, { timeout: 12000 })
check(true, 'the aid request is granted with one click')
await tab('Leaders & Nations')
for (const id of ['tragedy', 'leader', 'credit', 'day', 'leaders', 'days', 'works', 'reshuffles', 'parades']) check((await card(id).count()) === 1, `Leaders & Nations shows ${id}`)
check((await card('leaders').locator('tbody tr').count()) === 20, 'the table of leaders starts with 20 countries')
await card('leaders').locator('th button:has-text("Credit rating")').click()
check(/AAA/.test(await card('leaders').locator('tbody tr').first().innerText()), 'sorting by credit rating puts the best first')
await shot('life-national')
await card('tragedy').locator('button').first().click()
await page.waitForFunction(() => window.__gameStore.getState().worldState.sim.life.mourning.some((m) => m.countryId === 'DEU'), null, { timeout: 12000 })
check((await life()).tragedies.every((t) => t.countryId !== 'DEU' || t.mourned), 'mourning is declared with one click')
await tab('Leaders & Nations')
await page.setViewportSize({ width: 390, height: 844 })
await page.waitForTimeout(400)
await shot('life-phone')
check(errors.length === 0, `no page errors${errors.length ? `: ${errors[0]}` : ''}`)
await browser.close()
console.log(failures ? `${failures} FAILED` : 'ALL PASSED')
process.exit(failures ? 1 : 0)
