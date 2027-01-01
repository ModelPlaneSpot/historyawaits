// Browser check of the Intelligence and Crises tabs, the fog-of-war panel and their orders.
//   node scripts/smoke-test-intel.mjs [baseUrl]
import { chromium } from 'playwright'
const BASE = process.argv[2] ?? 'http://localhost:5173'
let failures = 0
const check = (ok, msg) => { console.log(`${ok ? '[ok]' : '[FAIL]'} ${msg}`); if (!ok) failures++ }
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))
await page.goto(`${BASE}/play`)
await page.waitForSelector('text=HISTORY AWAITS')
await page.dblclick('.entity-picker-row:has-text("United Kingdom")')
await page.waitForSelector('.top-bar')
const chat = page.locator('.command-input-row input')
const send = async (text) => {
  await page.waitForFunction(() => !window.__gameStore.getState().busy)
  const n = await page.locator('.dispatch').count()
  await chat.fill(text)
  await chat.press('Enter')
  const confirm = page.locator('.pending-command-row button:has-text("Confirm")')
  await Promise.race([page.waitForFunction((k) => document.querySelectorAll('.dispatch').length > k, n, { timeout: 15000 }), confirm.waitFor({ timeout: 15000 }).then(() => confirm.click())]).catch(() => {})
  await page.waitForFunction((k) => document.querySelectorAll('.dispatch').length > k, n, { timeout: 15000 })
  await page.waitForFunction(() => !window.__gameStore.getState().busy, null, { timeout: 30000 })
}
const intel = () => page.evaluate(() => window.__gameStore.getState().worldState.sim.nations.GBR.intel)
const news0 = await page.evaluate(() => window.__gameStore.getState().worldState.news.length)
await send('spy on Russia')
const i1 = await intel()
check(i1.ops.some((o) => o.kind === 'gather' && o.targetId === 'RUS'), 'spy order starts a gathering operation')
check(await page.evaluate((k) => !window.__gameStore.getState().worldState.news.slice(k).some((n) => /Covert|spy/i.test(n.headline)), news0), 'the covert operation is not announced in the news')
await send('raise the intelligence budget to 0.1% of GDP')
const i2 = await intel()
check(i2.budgetUsd > i1.budgetUsd, `intelligence budget raised (${Math.round(i1.budgetUsd / 1e6)}M -> ${Math.round(i2.budgetUsd / 1e6)}M)`)

// A crisis to respond to.
await page.evaluate(async () => {
  const s = structuredClone(window.__gameStore.getState().worldState)
  s.sim.crises.CRTEST = { id: 'CRTEST', kind: 'border_dispute', title: 'India–Pakistan Border Dispute', startTurn: s.turn, endTurn: null, partyIds: ['IND', 'PAK'], participantIds: ['IND', 'PAK'], regionId: null, background: 'Troops of India and Pakistan have clashed along their border.', causes: ['Hostile neighbours'], escalation: 45, peakEscalation: 45, stances: { USA: 'mediates' }, log: [], status: 'active', outcome: null, playerResponses: [] }
  await window.__loadWorld(s)
})
await page.evaluate(() => window.__gameStore.getState().openHub('crises'))
await page.waitForSelector('.hub-crisis')
check((await page.locator('.hub-crisis:has-text("India–Pakistan Border Dispute") .hub-ladder span.on').innerText()) === 'Confrontation', 'escalation ladder shows the stage')
await page.locator('.hub-crisis:has-text("India–Pakistan Border Dispute") button:has-text("Offer to mediate")').click()
await page.waitForFunction(() => window.__gameStore.getState().worldState.sim.crises.CRTEST?.playerResponses.includes('mediate'), null, { timeout: 20000 })
const c = await page.evaluate(() => window.__gameStore.getState().worldState.sim.crises.CRTEST)
check(c.escalation < 45 && c.stances.GBR === 'mediates', `mediation lowered escalation to ${Math.round(c.escalation)}`)
await page.waitForFunction(() => !window.__gameStore.getState().busy)

await page.evaluate(() => window.__gameStore.getState().openHub('intelligence', 'RUS'))
await page.waitForSelector('text=What we know')
const it = await page.locator('.hub-sys').innerText()
check(/MI6/.test(it) && /Troops under arms/.test(it), 'Intelligence tab shows the agency and an assessment')
check((await page.locator('.hub-sys .hub-table tbody tr').count()) >= 5, 'operations table offered for the target')
await page.screenshot({ path: 'test-results/intel-tab.png' })
await page.evaluate(() => window.__gameStore.getState().closeHub())
await page.evaluate(() => window.__gameStore.getState().selectEntity?.('CHN'))
await page.waitForTimeout(300)
await page.waitForSelector('.cp-section:has-text("Intelligence assessment")', { timeout: 5000 }).catch(() => {})
const panel = await page.evaluate(() => [...document.querySelectorAll('.cp-section')].map((x) => x.textContent).find((t) => /Intelligence assessment/i.test(t)) ?? [...document.querySelectorAll('.cp-section h3')].map((x) => x.textContent).join(','))
console.log('panel:', panel.slice(0, 200))
check(/Intelligence assessment/.test(panel) && /(Confirmed|Credible|Unverified|Speculation)/.test(panel), 'country panel shows the intelligence assessment with a confidence')
check(errors.length === 0, `no page errors ${errors.join(' | ').slice(0, 200)}`)
await browser.close()
process.exit(failures ? 1 : 0)
