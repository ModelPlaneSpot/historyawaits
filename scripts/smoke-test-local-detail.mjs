// The region panel's "Local detail" and the country panel's "Country
// profile" must show real data (no "Data unavailable").
//   node scripts/smoke-test-local-detail.mjs [baseUrl]
import { chromium } from 'playwright'
import fs from 'node:fs'

const baseUrl = process.argv[2] ?? 'http://localhost:5173'
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } })
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))
fs.mkdirSync('.smoke-screens', { recursive: true })

await page.goto(`${baseUrl}/play`)
await page.waitForSelector('text=HISTORY AWAITS', { timeout: 20000 })
await page.dblclick('.entity-picker-row:has-text("United States")')
await page.waitForSelector('.top-bar', { timeout: 20000 })

let failed = false
// [label, region name, owner, text that must appear]
const CASES = [
  ['Rheinland-Pfalz', 'Rheinland-Pfalz', 'DEU', 'Ramstein Air Base'],
  ['Okinawa', 'Okinawa', 'JPN', 'Kadena Air Base'],
  ['West Bank', 'West Bank', 'PSE', 'Ramallah'],
]
for (const [label, regionName, ownerId, mustContain] of CASES) {
  await page.evaluate(
    ([name, owner]) => {
      const store = window.__gameStore.getState()
      const region = Object.values(store.worldState.regions).find((r) => r.countryId === owner && r.name === name)
      store.selectRegionAndEntity(region.id, owner)
    },
    [regionName, ownerId],
  )
  await page.waitForSelector('.fact-row', { timeout: 15000 })
  await page.waitForTimeout(300)
  const side = (await page.textContent('.side-panel')) ?? ''
  const ok = !side.includes('Data unavailable') && side.includes(mustContain) && side.includes('National leadership')
  if (!ok) failed = true
  console.log(`[${ok ? 'ok' : 'FAIL'}] ${label}: shows "${mustContain}"=${side.includes(mustContain)}, profile=${side.includes('National leadership')}, "Data unavailable"=${side.includes('Data unavailable')}`)
  await page.screenshot({ path: `.smoke-screens/local-${label.replace(/\W+/g, '-')}.png`, fullPage: false })
  // Also capture the lower half of the side panel (country profile).
  await page.evaluate(() => document.querySelector('.side-panel').scrollTo({ top: 99999 }))
  await page.waitForTimeout(200)
  await page.screenshot({ path: `.smoke-screens/local-${label.replace(/\W+/g, '-')}-profile.png` })
}

console.log('PAGE ERRORS:', errors.length === 0 ? 'none' : JSON.stringify(errors, null, 2))
await browser.close()
process.exit(errors.length > 0 || failed ? 1 : 0)
