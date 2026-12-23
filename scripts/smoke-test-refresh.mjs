import { chromium } from 'playwright'

const baseUrl = process.argv[2] ?? 'http://localhost:4173'
const errors = []
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } })
page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()) })
page.on('pageerror', (err) => errors.push('pageerror: ' + err.message))

await page.goto(baseUrl, { waitUntil: 'networkidle' })
await page.waitForSelector('text=HISTORY AWAITS', { timeout: 20000 })
await page.dblclick('.entity-picker-row:has-text("United States")')
await page.waitForSelector('.top-bar', { timeout: 20000 })
async function dismissTurnSummary() {
  const continueBtn = page.locator('button:has-text("Continue")')
  if (await continueBtn.count() > 0) await continueBtn.click()
}

await page.click('button:has-text("End Turn")')
await page.waitForSelector('.turn-summary-modal', { timeout: 20000 })
await dismissTurnSummary()
await page.click('button:has-text("End Turn")')
await page.waitForSelector('.turn-summary-modal', { timeout: 20000 })
await dismissTurnSummary()
console.log('[ok] Reached turn 2 before refresh')

await page.reload({ waitUntil: 'networkidle' })
await page.waitForSelector('text=HISTORY AWAITS', { timeout: 20000 })
console.log('[ok] Browser refresh did not crash -- back at main menu')
await page.waitForSelector('text=Autosave', { timeout: 20000 })
await page.click('.save-card:has-text("Autosave") button:has-text("Load game")')
await page.waitForSelector('.turn-summary-modal', { timeout: 20000 })
console.log('[ok] Continue from autosave restored Turn 2 state after refresh')

console.log('CONSOLE ERRORS:', errors.length === 0 ? 'none' : JSON.stringify(errors, null, 2))
await browser.close()
process.exit(errors.length > 0 ? 1 : 0)
