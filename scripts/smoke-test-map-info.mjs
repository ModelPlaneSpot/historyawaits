// The map's top-left box keeps the selection and the hovered territory apart:
// select Israel, hover British Columbia -> "Selected Israel" + "Hovering
// British Columbia, Canada".
//   node scripts/smoke-test-map-info.mjs [baseUrl]
import { chromium } from 'playwright'
import fs from 'node:fs'

const baseUrl = process.argv[2] ?? 'http://localhost:5173'
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } })
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))
fs.mkdirSync('.smoke-screens', { recursive: true })
await page.goto(`${baseUrl}/play`)
await page.waitForSelector('text=HISTORY AWAITS', { timeout: 20000 })
await page.dblclick('.entity-picker-row:has-text("United States")')
await page.waitForSelector('.top-bar', { timeout: 20000 })
await page.waitForTimeout(2500) // map geometry

await page.evaluate(() => window.__gameStore.getState().selectEntity('ISR'))
await page.waitForTimeout(300)
const canvas = await page.$('.map-view canvas')
const box = await canvas.boundingBox()
// Scan western Canada for a point over British Columbia.
let hovered = null
outer: for (let fy = 0.05; fy <= 0.6; fy += 0.025) {
  for (let fx = 0.02; fx <= 0.5; fx += 0.015) {
    await page.mouse.move(box.x + box.width * fx, box.y + box.height * fy)
    await page.waitForTimeout(25)
    const t = await page.$eval('.map-info', (el) => el.textContent).catch(() => '')
    if (t.includes('British Columbia')) { hovered = t; break outer }
  }
}
const info = (await page.$eval('.map-info', (el) => el.textContent).catch(() => '')) ?? ''
const ok1 = /Selected\s*Israel/.test(info) && /Hovering\s*British Columbia, Canada/.test(info)
console.log(`[${ok1 ? 'ok' : 'FAIL'}] selected + hovered shown separately: "${info.trim()}"`)
await page.screenshot({ path: '.smoke-screens/map-info.png', clip: { x: box.x, y: box.y, width: 520, height: 140 } })

await page.mouse.move(box.x + box.width + 50, box.y + 20) // leave the map
await page.waitForTimeout(200)
const after = (await page.$eval('.map-info', (el) => el.textContent).catch(() => '')) ?? ''
const ok2 = after.includes('Israel') && !after.includes('Hovering')
console.log(`[${ok2 ? 'ok' : 'FAIL'}] after leaving the map only the selection stays: "${after.trim()}"`)
console.log('PAGE ERRORS:', errors.length ? errors : 'none')
await browser.close()
process.exit(ok1 && ok2 && !errors.length && hovered ? 0 : 1)
