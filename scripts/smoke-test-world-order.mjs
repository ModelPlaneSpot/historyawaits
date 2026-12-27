// Browser check of the world order pages: blocs, armed forces, straits, the
// UN, calendar, intelligence desk, coalition talks and the bloc map.
//   node scripts/smoke-test-world-order.mjs [baseUrl] [screenshotDir]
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
const tab = async (label) => { if (!(await page.locator('.world-hub').count())) await page.click('.top-bar button:text-is("World")'); await page.click(`.hub-nav button:text-is("${label}")`); await page.waitForTimeout(150) }
const card = (id) => page.locator(`[data-card="${id}"]`)

await page.goto(`${BASE}/play`)
await page.waitForSelector('text=HISTORY AWAITS', { timeout: 60000 })
await page.fill('.country-search', 'Germany')
await page.dblclick('.entity-picker-row:has-text("Germany")')
await page.waitForSelector('.top-bar', { timeout: 60000 })

await tab('World Order')
const blocs = await card('blocs').innerText()
check(['Western bloc', 'Chinese-led bloc', 'Russian-led bloc', 'Non-aligned'].every((b) => blocs.includes(b)), 'the four camps are listed')
for (const id of ['leader', 'ambition', 'course', 'reputation', 'ties', 'rivals']) check((await card(id).count()) === 1, `World Order shows ${id}`)
await shot('order')
await tab('Armed Forces')
check(/Readiness: (Excellent|Good|Patchy|Poor|Critical)/.test(await card('readiness').innerText()), 'readiness has a verdict')
check((await card('nuclear').innerText()).includes('warheads'), 'the nuclear balance lists pairs')
await shot('forces')
await tab('Supply & Straits')
check((await card('straits').locator('tbody tr').count()) === 9, 'nine straits and canals')
check((await card('chains').locator('tbody tr').count()) === 6, 'six supply chains')
await shot('supply')
await tab('United Nations')
check((await card('council').locator('.hub-chip').count()) === 15, 'the Security Council has 15 members')
await shot('un')
await tab('Calendar')
check((await page.locator('.wo-date').count()) > 5, 'the calendar has entries')
await shot('calendar')
await tab('Intelligence')
check((await card('desk').count()) === 1, 'the intelligence desk is there')
await shot('desk')

// An order from a button reaches the game.
await tab('Armed Forces')
await page.click('button:text-is("Start a readiness programme")')
await page.waitForTimeout(2500)
check(!(await page.locator('.world-hub').count()), 'the window closes to show the result')
await shot('ordered')

// The bloc map with its legend.
await page.keyboard.press('Escape')
await page.selectOption('#map-layer', 'alignment')
await page.waitForTimeout(600)
check((await page.locator('.map-legend-layer').innerText()).includes('Western bloc'), 'the map legend names the blocs')
await shot('map')

// Decisions that wait for the player (needs the development build).
if (await page.evaluate(() => !!window.__gameStore)) {
  await page.evaluate(async () => {
    const st = window.__gameStore
    const w = structuredClone(st.getState().worldState)
    const me = w.entities[w.playerEntityId]
    const [a, b, c, d] = me.parties
    w.sim.order.ultimatums.push({ id: 'ULTX', fromId: 'RUS', toId: me.id, demand: 'lift_sanctions', aboutId: null, usd: null, turn: w.turn, dueTurn: w.turn + 30, status: 'open', outcome: null })
    w.sim.order.un.resolutions.push({ id: 'UNRX1', no: 0, kind: 'condemn', council: false, proposerId: 'FRA', subjectIds: ['RUS'], title: 'Condemning the actions of Russia', why: 'A test', turn: w.turn, voteTurn: w.turn + 20, pledges: {}, votes: {}, passed: null, vetoedBy: [], effect: null })
    w.sim.order.coalition = { leadId: a.id, turn: w.turn, dueTurn: w.turn + 20, chosen: null, options: [{ id: 'C1', partners: [b.id], seats: 55, demands: [{ partyId: b.id, ministry: 'finance', policy: 'tax_cut' }] }, { id: 'C2', partners: [c.id, d.id], seats: 52, demands: [{ partyId: c.id, ministry: 'energy', policy: 'climate' }, { partyId: d.id, ministry: 'health', policy: 'welfare' }] }, { id: 'M', partners: [], seats: 38, demands: [] }] }
    await window.__loadWorld(w)
  })
  await page.click('.top-bar button:has-text("Decisions")')
  check((await card('ultimatum').innerText()).includes('Russia'), 'the ultimatum waits for an answer')
  await shot('ultimatum')
  await tab('United Nations')
  await card('draft').locator('button:text-is("Yes")').click()
  await page.waitForTimeout(2500)
  check((await page.evaluate(() => window.__gameStore.getState().worldState.sim.order.un.resolutions.find((x) => x.id === 'UNRX1').pledges.DEU)) === 'yes', 'our UN vote is recorded')
  await tab('United Nations')
  await shot('un-draft')
  await tab('Politics & People')
  await shot('coalition')
  await card('coalition').locator('button:text-is("Choose")').nth(1).click()
  await page.waitForTimeout(2500)
  check((await page.evaluate(() => window.__gameStore.getState().worldState.sim.order.coalition.chosen)) === 'C2', 'the chosen coalition governs')
  await shot('coalition-done')
}
await page.setViewportSize({ width: 390, height: 800 })
if (await page.locator('.world-hub').count()) await page.keyboard.press('Escape')
check(errors.length === 0, `page errors: ${errors.length ? errors.join(' | ') : 'none'}`)
await browser.close()
process.exit(failures ? 1 : 0)
