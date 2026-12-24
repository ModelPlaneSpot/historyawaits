import { chromium } from 'playwright'

const baseUrl = process.argv[2] ?? 'http://localhost:4173'
const errors = []
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } })
page.on('console', (msg) => { if (msg.type() === 'error' && !msg.text().includes('compatible GPU')) errors.push(msg.text()) })
page.on('pageerror', (err) => errors.push('pageerror: ' + err.message))

await page.goto(`${baseUrl}/play`, { waitUntil: 'networkidle' })
await page.waitForSelector('text=HISTORY AWAITS', { timeout: 20000 })
await page.dblclick('.entity-picker-row:has-text("United States")')
await page.waitForSelector('.top-bar', { timeout: 20000 })
async function dismissTurnSummary() {
  const close = page.locator('.turn-summary-modal .advisor-close')
  if ((await close.count()) > 0) await close.click()
}
/** End the turn and wait until the simulation has advanced. */
async function endTurn() {
  const before = await page.evaluate(() => window.__gameStore.getState().worldState.turn)
  await page.click('button:has-text("End Turn")')
  await page.waitForFunction((t) => window.__gameStore.getState().worldState.turn > t, before, { timeout: 30000 })
}

await endTurn()
await page.waitForSelector('.turn-summary-modal', { timeout: 20000 })
await dismissTurnSummary()
await endTurn()
await page.waitForSelector('.turn-summary-modal', { timeout: 20000 })
await dismissTurnSummary()
const dateBefore = (await page.textContent('.turn-label')).split('·')[0].trim()
console.log(`[ok] Played two turns before refresh (now ${dateBefore})`)

await page.reload({ waitUntil: 'networkidle' })
await page.waitForSelector('text=HISTORY AWAITS', { timeout: 20000 })
console.log('[ok] Browser refresh did not crash -- back at main menu')
await page.waitForSelector('text=Autosave', { timeout: 20000 })
await page.click('.save-card:has-text("Autosave") button:has-text("Load game")')
await page.waitForSelector('.top-bar', { timeout: 20000 })
const dateAfter = (await page.textContent('.turn-label')).split('·')[0].trim()
if (dateAfter !== dateBefore) {
  console.log(`[FAIL] Autosave restored ${dateAfter}, expected ${dateBefore}`)
  process.exit(1)
}
console.log(`[ok] Loading the autosave after refresh restored the game at ${dateAfter}`)

console.log('CONSOLE ERRORS:', errors.length === 0 ? 'none' : JSON.stringify(errors, null, 2))
await browser.close()
process.exit(errors.length > 0 ? 1 : 0)
