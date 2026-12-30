// Browser check of the defence plants (sim/defenceIndustry.ts): the Armed
// Forces page offers them, the order starts a project, and a finished
// plant shows its monthly output.
//   node scripts/smoke-test-defence-industry.mjs [baseUrl] [screenshotDir]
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
await page.fill('.country-search', 'Poland')
await page.dblclick('.entity-picker-row:has-text("Poland")')
await page.waitForSelector('.top-bar')
await page.evaluate(() => window.__gameStore.getState().openHub('forces'))
await page.waitForSelector('.hub-card:has-text("Defence plants")')
const card = page.locator('.hub-card:has-text("Defence plants")')
check(/Armour works\s*none/.test(await card.textContent()), 'no plants at the start')
await card.locator('button:has-text("Build armour works")').click()
await page.waitForFunction(() => !!window.__gameStore.getState().pendingCommand, null, { timeout: 60000 }).catch(() => {})
check(/tank factory|armour works/i.test(await page.evaluate(() => JSON.stringify(window.__gameStore.getState().log.slice(-2)))), 'the order is put to the player')
await page.evaluate(() => window.__gameStore.getState().confirmPendingCommand())
await page.waitForFunction(() => (window.__gameStore.getState().worldState.entities.POL.projects ?? []).some((p) => p.type === 'armour_factory'), null, { timeout: 60000 }).catch(() => {})
const proj = await page.evaluate(() => (window.__gameStore.getState().worldState.entities.POL.projects ?? []).find((p) => p.type === 'armour_factory'))
check(!!proj && proj.status === 'in_progress', `the plant is being built (done ${proj ? proj.completeTurn : '-'})`)
// Finish it now and let a month pass.
await page.evaluate(async () => { const s = structuredClone(window.__gameStore.getState().worldState); for (const p of s.entities.POL.projects) if (p.type === 'armour_factory') p.completeTurn = s.turn + 1; await window.__loadWorld(s) })
const tanks0 = await page.evaluate(() => window.__gameStore.getState().worldState.entities.POL.military.equipment.tanks)
for (let i = 0; i < 2; i++) { await page.evaluate(() => window.__gameStore.getState().endTurn()); await page.waitForFunction(() => !window.__gameStore.getState().busy, null, { timeout: 120000 }); await page.evaluate(() => window.__gameStore.getState().dismissTurnSummary?.()) }
const st = await page.evaluate(() => { const s = window.__gameStore.getState().worldState; return { built: s.entities.POL.built?.armour_factory ?? 0, tanks: s.entities.POL.military.equipment.tanks, month: s.sim.nations.POL.industryMonth } })
check(st.built === 1, 'the plant is finished')
check(st.tanks > tanks0 && (st.month?.[0]?.made ?? 0) >= 5, `it makes tanks: ${tanks0} -> ${st.tanks}`)
await page.evaluate(() => window.__gameStore.getState().openHub('forces'))
const text = await page.locator('.hub-card:has-text("Defence plants")').textContent()
check(/Armour works\s*1 · 5 tanks a month/.test(text), `the card shows it: "${text.slice(0, 120)}"`)
await page.locator('.hub-card:has-text("Defence plants")').scrollIntoViewIfNeeded()
await page.screenshot({ path: `${SHOTS}/defence-plants.png` })
check(errors.length === 0, `no page errors${errors.length ? `: ${errors[0]}` : ''}`)
await browser.close()
process.exit(failures ? 1 : 0)
