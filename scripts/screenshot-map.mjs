// Screenshot of the game map after picking a country, with a few map colours:
//   node scripts/screenshot-map.mjs [url] [out.png] [country]
import { chromium } from 'playwright'
const url = process.argv[2] ?? 'http://localhost:5173/play'
const out = process.argv[3] ?? 'test-results/map.png'
const country = process.argv[4] ?? 'Germany'
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))
await page.goto(url)
await page.waitForSelector('text=HISTORY AWAITS')
await page.dblclick(`.entity-picker-row:has-text("${country}")`)
await page.waitForSelector('.top-bar')
await page.waitForTimeout(2500)
const colors = await page.evaluate(() => {
  const s = window.__gameStore.getState().worldState
  return ['DEU', 'FRA', 'USA', 'CHN', 'DZA'].map((id) => `${id} ${s.entities[id].mapColor}`).join(', ')
})
console.log(colors, '| page errors:', errors.length)
await page.screenshot({ path: out })
await browser.close()
