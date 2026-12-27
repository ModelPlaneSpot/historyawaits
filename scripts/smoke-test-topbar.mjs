// Every top-bar control must be fully on screen at common window widths.
//   node scripts/smoke-test-topbar.mjs [baseUrl]
import { chromium } from 'playwright'
import fs from 'node:fs'

const baseUrl = process.argv[2] ?? 'http://localhost:5173'
const WIDTHS = [1920, 1440, 1366, 1280, 1024, 768, 390]
const browser = await chromium.launch()
fs.mkdirSync('.smoke-screens', { recursive: true })
let failed = false
for (const width of WIDTHS) {
  const page = await browser.newPage({ viewport: { width, height: 900 } })
  await page.goto(`${baseUrl}/play`)
  await page.waitForSelector('text=HISTORY AWAITS', { timeout: 20000 })
  await page.dblclick('.entity-picker-row:has-text("United States")')
  await page.waitForSelector('.top-bar', { timeout: 20000 })
  await page.waitForTimeout(500)
  const controls = await page.$$eval('.top-bar button, .top-bar select', (els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect()
      const visible = getComputedStyle(el).display !== 'none' && r.width > 0
      return { label: (el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 24), left: r.left, right: r.right, visible }
    }),
  )
  const clipped = controls.filter((c) => c.visible && (c.right > width + 0.5 || c.left < -0.5))
  const hiddenNames = controls.filter((c) => !c.visible).map((c) => c.label)
  const barHeight = await page.$eval('.top-bar', (el) => el.getBoundingClientRect().height)
  // One row wherever there is room for it, also with decisions waiting.
  const ok = clipped.length === 0 && (width < 1024 || barHeight < 80)
  if (!ok) failed = true
  console.log(`[${ok ? 'ok' : 'FAIL'}] ${width}px: bar ${Math.round(barHeight)}px tall; clipped: ${clipped.map((c) => c.label).join(', ') || 'none'}${hiddenNames.length ? `; in menu: ${hiddenNames.join(', ')}` : ''}`)
  await page.screenshot({ path: `.smoke-screens/topbar-${width}.png`, clip: { x: 0, y: 0, width, height: Math.min(200, barHeight + 40) } })
  await page.close()
}
// The More menu must open and its items must work.
{
  const page = await browser.newPage({ viewport: { width: 1024, height: 900 } })
  await page.goto(`${baseUrl}/play`)
  await page.waitForSelector('text=HISTORY AWAITS', { timeout: 20000 })
  await page.dblclick('.entity-picker-row:has-text("United States")')
  await page.waitForSelector('.top-bar', { timeout: 20000 })
  await page.click('.topbar-more > button')
  await page.waitForSelector('.topbar-menu', { timeout: 5000 })
  await page.screenshot({ path: '.smoke-screens/topbar-menu-1024.png', clip: { x: 500, y: 0, width: 524, height: 360 } })
  await page.click('.topbar-menu button:has-text("Standings")')
  const ok = await page.waitForSelector('text=Largest Country', { timeout: 5000 }).then(() => true, () => false)
  const closed = (await page.$('.topbar-menu')) === null
  if (!ok || !closed) failed = true
  console.log(`[${ok && closed ? 'ok' : 'FAIL'}] More menu opens, Standings works from it, and the menu closes after`)
  await page.close()
}
await browser.close()
process.exit(failed ? 1 : 0)
