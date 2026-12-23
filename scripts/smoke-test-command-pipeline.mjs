// Typed chat commands really change the simulation, the chat shows the
// measured result of each step, and the records survive save/load.
//   node scripts/smoke-test-command-pipeline.mjs [baseUrl]
import { chromium } from 'playwright'
import fs from 'node:fs'

const baseUrl = process.argv[2] ?? 'http://localhost:5173'
const browser = await chromium.launch()
fs.mkdirSync('.smoke-screens', { recursive: true })
let failed = false
const check = (ok, msg) => {
  if (!ok) failed = true
  console.log(`[${ok ? 'ok' : 'FAIL'}] ${msg}`)
}
const errors = []
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
page.on('pageerror', (e) => errors.push(String(e)))
const ws = () => page.evaluate(() => window.__gameStore.getState().worldState)

await page.goto(baseUrl)
await page.waitForSelector('text=HISTORY AWAITS', { timeout: 20000 })
await page.dblclick('.entity-picker-row:has-text("United States")')
await page.waitForSelector('.top-bar', { timeout: 20000 })
const chat = page.locator('.command-input-row input')

/** Sends a command (confirming if the game asks) and waits for its result. */
async function send(text) {
  const before = (await ws()).actionHistory?.length ?? 0
  await chat.fill(text)
  await chat.press('Enter')
  const confirm = page.locator('.pending-command-row button:has-text("Confirm")')
  await Promise.race([
    page.waitForFunction((n) => (window.__gameStore.getState().worldState.actionHistory?.length ?? 0) > n, before, { timeout: 15000 }),
    confirm.waitFor({ timeout: 15000 }).then(() => confirm.click()),
  ]).catch(() => {})
  await page.waitForFunction((n) => (window.__gameStore.getState().worldState.actionHistory?.length ?? 0) > n, before, { timeout: 15000 }).catch(() => {})
  return (await ws()).actionHistory?.at(-1)
}

const s0 = await ws()
let rec = await send('Increase defence spending to 8% of GDP')
check(rec?.steps?.[0]?.status === 'executed' && (await ws()).entities.USA.economy.militarySpendingPctOfGdp === 8, 'defence spending set to 8% of GDP')

rec = await send('Mobilize 50,000 military personnel')
check((await ws()).entities.USA.military.personnelActive === s0.entities.USA.military.personnelActive + 50000, 'mobilized 50,000 personnel')

rec = await send('Invest $25 billion in domestic infrastructure')
const s1 = await ws()
check(rec?.steps?.[0]?.action === 'reform_program' && s1.entities.DOM.economy.treasuryUsd === s0.entities.DOM.economy.treasuryUsd, 'domestic investment stays domestic (Dominican Republic untouched)')

rec = await send('Impose sanctions on Germany')
check(!!(await ws()).sanctions['SANC-USA-DEU'], 'sanctions on Germany in force')

rec = await send('Introduce universal healthcare')
check((await ws()).entities.USA.policies?.some((p) => p.id === 'universal_healthcare'), 'universal healthcare enacted')

rec = await send('Construct 10 new factories')
check(rec?.steps?.[0]?.status === 'unsupported', 'construction is declined honestly (not simulated yet)')

await chat.fill('Germany will invest $100 billion in its industry')
await chat.press('Enter')
await page.waitForFunction(() => /only give orders to your own government/.test(document.querySelector('.command-log').textContent), null, { timeout: 10000 }).then(
  () => check(true, 'orders for another country are explained, not executed'),
  () => check(false, 'orders for another country are explained, not executed'),
)

// The chat shows measured before/after values.
const tables = await page.locator('.ar-changes').count()
const logText = await page.textContent('.command-log')
check(tables >= 4 && /Defence spending/.test(logText) && /→/.test(logText), `chat shows measured changes (${tables} change tables)`)
await page.locator('.command-log').evaluate((el) => (el.scrollTop = 0))
await page.screenshot({ path: '.smoke-screens/pipeline-chat.png' })

// Persistence of records and effects.
const histLen = (await ws()).actionHistory.length
await page.evaluate(() => window.__gameStore.getState().saveNow('Pipeline test'))
await page.evaluate(() => window.__gameStore.getState().returnToMenu())
await page.click('.save-card:has-text("Pipeline test") button:has-text("Load game")')
await page.waitForSelector('.top-bar', { timeout: 20000 })
const s2 = await ws()
check(s2.actionHistory.length === histLen && s2.actionHistory.every((h) => Array.isArray(h.steps)), 'action records with per-step results survive save/load')
check(s2.entities.USA.economy.militarySpendingPctOfGdp === 8 && !!s2.sanctions['SANC-USA-DEU'] && s2.entities.USA.policies?.length === 1, 'effects survive save/load')

check(errors.length === 0, `page errors: ${errors.length ? errors.join(' | ') : 'none'}`)
await browser.close()
process.exit(failed ? 1 : 0)
