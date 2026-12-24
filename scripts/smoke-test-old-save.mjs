// A save from before real leaders existed must show the real leaders once
// loaded (src/simulation/migrateSave.ts).
//   node scripts/smoke-test-old-save.mjs [baseUrl]
import { chromium } from 'playwright'

const baseUrl = process.argv[2] ?? 'http://localhost:5173'
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } })
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))

await page.goto(`${baseUrl}/play`)
await page.waitForSelector('text=HISTORY AWAITS', { timeout: 20000 })
await page.dblclick('.entity-picker-row:has-text("United States")')
await page.waitForSelector('.top-bar', { timeout: 20000 })

// Rewrite the world into the old format (generated names, no titles) and save it.
await page.evaluate(async () => {
  const store = window.__gameStore
  const ws = structuredClone(store.getState().worldState)
  for (const e of Object.values(ws.entities)) {
    e.government.headOfState = 'Farid Rahman'
    delete e.government.headOfStateTitle
    delete e.government.headOfGovernment
    delete e.government.headOfGovernmentTitle
  }
  store.setState({ worldState: ws })
  await store.getState().saveNow('Old-format save')
})
await page.reload()
await page.waitForSelector('text=Old-format save', { timeout: 20000 })
await page.click('.save-card:has-text("Old-format save") button:has-text("Load game")')
await page.waitForSelector('.top-bar', { timeout: 20000 })
await page.evaluate(() => window.__gameStore.getState().selectEntity('DEU'))
await page.waitForTimeout(1500)
const text = (await page.textContent('.side-panel')) ?? ''
const ok = text.includes('Frank-Walter Steinmeier') && text.includes('Friedrich Merz') && !text.includes('Farid Rahman')
console.log(`[${ok ? 'ok' : 'FAIL'}] Old save loaded with real leaders: Steinmeier=${text.includes('Frank-Walter Steinmeier')} Merz=${text.includes('Friedrich Merz')} fake name gone=${!text.includes('Farid Rahman')}`)
console.log('PAGE ERRORS:', errors.length === 0 ? 'none' : JSON.stringify(errors))
await browser.close()
process.exit(ok && errors.length === 0 ? 0 : 1)
