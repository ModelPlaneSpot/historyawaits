// Replays the reported chat session: war on Austria, an offensive with half
// the army, a stray "yes", then a month of fighting -- the front must move a
// few regions at a time, never the whole country at once.
//   node scripts/smoke-test-war-stages.mjs [baseUrl]
import { chromium } from 'playwright'

const baseUrl = process.argv[2] ?? 'http://localhost:5173'
const browser = await chromium.launch()
let failed = false
const check = (ok, msg) => {
  if (!ok) failed = true
  console.log(`[${ok ? 'ok' : 'FAIL'}] ${msg}`)
}
const errors = []
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
page.on('pageerror', (e) => errors.push(String(e)))
const ws = () => page.evaluate(() => window.__gameStore.getState().worldState)
const lastLog = () => page.evaluate(() => window.__gameStore.getState().log.slice(-3).map((l) => l.text).join(' | '))

await page.goto(`${baseUrl}/play`)
await page.waitForSelector('text=HISTORY AWAITS', { timeout: 20000 })
await page.dblclick('.entity-picker-row:has-text("United States")')
await page.waitForSelector('.top-bar', { timeout: 20000 })
await page.evaluate(() => window.__gameStore.getState().setAutoAdvanceDays(0))
const chat = page.locator('.command-input-row input')
async function say(text) {
  await page.waitForFunction(() => !window.__gameStore.getState().busy)
  const n = await page.evaluate(() => window.__gameStore.getState().log.length)
  await chat.fill(text)
  await chat.press('Enter')
  await page.waitForFunction((k) => window.__gameStore.getState().log.length >= k + 2 && !window.__gameStore.getState().busy, n, { timeout: 15000 })
  const confirm = page.locator('.pending-command-row button:has-text("Confirm")')
  if (await confirm.count()) {
    await confirm.click()
    await page.waitForFunction(() => !window.__gameStore.getState().pendingCommand && !window.__gameStore.getState().busy, null, { timeout: 15000 })
  }
  return lastLog()
}

let out = await say('annex austroa')
check(/Austria/.test(out) && !/Malta/.test(out), `"annex austroa" is about Austria: ${out.slice(0, 140)}`)
out = await say('declare war on austria')
check(/War declared on Austria/.test(out), 'war declared on Austria')
out = await say('send 50% of our troops to attack austria')
check(/Offensive launched against Austria: 50% of the armed forces/.test(out), `offensive with half the army: ${out.slice(0, 160)}`)
out = await say('yes')
check(/nothing waiting for confirmation/.test(out), '"yes" with nothing pending is not turned into an order')
out = await say('invade austria')
check(/offensive against Austria presses on/.test(out), '"invade austria" during the war reinforces the offensive')

// A month of war.
const s0 = await ws()
const war0 = Object.values(s0.wars).find((w) => w.active && w.defenderIds.includes('AUT'))
await page.selectOption('.top-bar select', '30')
await page.click('button:has-text("End Turn")')
await page.waitForFunction((t) => window.__gameStore.getState().worldState.turn > t, s0.turn, { timeout: 60000 })
const s1 = await ws()
const war1 = s1.wars[war0.id]
const held = Object.values(s1.regions).filter((r) => r.countryId === 'AUT' && r.controllerId === 'USA').length
const assaults = Object.values(war1.front?.progress ?? {}).filter((p) => p.by === 'USA').length
const captureDays = new Set(s1.news.filter((n) => /United States Captures/.test(n.headline)).map((n) => n.turn))
// A front that moves region by region, with losses on both sides -- not a collapse.
check(held + assaults >= 1 && held <= 4 && captureDays.size >= held, `after 30 days the US holds ${held} Austrian regions with assaults on ${assaults} more, each taken on its own day`)
check((war1.front?.losses.USA?.personnel ?? 0) > 0 && (war1.front?.losses.AUT?.personnel ?? 0) > 0, `both sides take casualties (US ${war1.front?.losses.USA?.personnel}, Austria ${war1.front?.losses.AUT?.personnel})`)

check(errors.length === 0, `page errors: ${errors.length ? errors.join(' | ') : 'none'}`)
await browser.close()
process.exit(failed ? 1 : 0)
