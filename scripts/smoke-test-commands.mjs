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
// Order-by-order tests: no automatic time passing (smoke-test-turn-camera covers that).
await page.evaluate(() => window.__gameStore.getState().setAutoAdvanceDays(0))

const commands = [
  'mobilize 100000 troops',
  'increase military spending to 5 percent',
  'sign a treaty with France',
  'form an alliance with Japan',
  'sanction Russia',
]
for (const cmd of commands) {
  await page.fill('input[placeholder*="Talk to your government"]', cmd)
  await page.click('button:has-text("Send")')
  await page.waitForTimeout(400)
  const log = await page.textContent('.command-log')
  const lastLine = log.trim().split('\n').pop()
  console.log(`"${cmd}" -> ${lastLine}`)
}

console.log('CONSOLE ERRORS:', errors.length === 0 ? 'none' : JSON.stringify(errors, null, 2))
await browser.close()
process.exit(errors.length > 0 ? 1 : 0)
