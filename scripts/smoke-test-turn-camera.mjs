// Phases 3-6 in the browser: an executed order produces a detailed report,
// a world event and other countries' reactions, advances the world one
// event round, and sends the camera to the countries involved; a refused or
// invalid order does none of that. Everything persists through save/load.
//   node scripts/smoke-test-turn-camera.mjs [baseUrl]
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
const store = (fn) => page.evaluate(fn)
const ws = () => store(() => window.__gameStore.getState().worldState)

await page.goto(`${baseUrl}/play`)
await page.waitForSelector('text=HISTORY AWAITS', { timeout: 20000 })
await page.dblclick('.entity-picker-row:has-text("United States")')
await page.waitForSelector('.top-bar', { timeout: 20000 })
await page.waitForTimeout(1500) // map geometry
const chat = page.locator('.command-input-row input')
check((await page.textContent('.top-bar')).includes('Turn 1'), 'header shows date, year and Turn 1')

// 1. Executed order: report, event, reaction, camera tour, one event round.
const s0 = await ws()
await chat.fill('Impose sanctions on Germany')
await chat.press('Enter')
const lockedDuring = await page.waitForFunction(() => document.querySelector('.command-input-row input').disabled, null, { timeout: 3000 }).then(() => true, () => false)
check(lockedDuring, 'input is locked while the order is processed (no double submission)')
await page.waitForFunction(() => window.__gameStore.getState().cameraTour?.ids.includes('DEU'), null, { timeout: 10000 })
const tour = await store(() => window.__gameStore.getState().cameraTour)
check(tour.ids[0] === 'USA' && tour.ids.includes('DEU') && tour.roles.DEU === 'hostile' && tour.roles.USA === 'player', `camera tour: ${tour.ids.join(' -> ')} (Germany marked hostile)`)
await page.waitForTimeout(900)
await page.screenshot({ path: '.smoke-screens/camera-usa.png' })
await page.waitForTimeout(1400)
await page.screenshot({ path: '.smoke-screens/camera-germany.png' })
await page.waitForFunction(() => document.querySelector('.command-log-entry.turn'), null, { timeout: 30000 })
await page.waitForFunction(() => !window.__gameStore.getState().busy, null, { timeout: 30000 })
const s1 = await ws()
check(s1.turn === s0.turn + 1 && s1.turnsPlayed === 1, `world advanced one event round (tick ${s0.turn} -> ${s1.turn})`)
check((await page.textContent('.top-bar')).includes('Turn 2') && (await page.textContent('.top-bar')).includes('January 4, 2027'), 'header shows the new date and Turn 2')
check(s1.news.some((n) => n.headline === 'United States Announces Economic Sanctions Against Germany'), 'the action became a world event')
check(!!s1.sanctions['SANC-DEU-USA'] && s1.news.some((n) => /Germany Retaliates/.test(n.headline)), 'Germany reacted (retaliatory sanctions, in the news)')
await page.locator('.dispatch-toggle').last().click()
const sections = await page.$$eval('.command-log .ar-section-title', (els) => els.map((e) => e.textContent.trim()))
check(sections.some((t) => /Implementation/.test(t)) && sections.some((t) => /International consequences/.test(t)), `detailed report sections: ${sections.join(', ')}`)
const turnLine = await page.textContent('.command-log-entry.turn')
check(/Turn 1 · 3 days passed/.test(turnLine) && /new world event/.test(turnLine), `turn line: ${turnLine.slice(0, 90)}`)
await page.waitForTimeout(3500)
await page.screenshot({ path: '.smoke-screens/camera-both.png' })
await page.click('.console-expand')
await page.waitForTimeout(400)
await page.locator('.command-console').screenshot({ path: '.smoke-screens/report-sanctions.png' })
await page.click('.console-expand')

// 2. A refused/invalid order does not advance the world.
const before = await ws()
await chat.fill('Impose sanctions on the United States')
await chat.press('Enter')
await page.waitForFunction((n) => (window.__gameStore.getState().worldState.actionHistory?.length ?? 0) > n, before.actionHistory.length, { timeout: 10000 })
await page.waitForTimeout(600)
const after = await ws()
check(after.turn === before.turn && after.turnsPlayed === before.turnsPlayed, 'an invalid order costs no turn')

// 3. The player's own drag cancels an automatic camera tour.
await chat.fill('Sign a trade agreement with Japan')
await chat.press('Enter')
await page.waitForFunction(() => !!window.__gameStore.getState().cameraTour?.ids.includes('JPN'), null, { timeout: 10000 }).catch(() => {})
const box = await page.locator('.map-view canvas').first().boundingBox()
await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
await page.mouse.down()
await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2 + 40, { steps: 6 })
await page.mouse.up()
check((await store(() => window.__gameStore.getState().cameraTour)) === null, 'dragging the map cancels the automatic camera tour')
await page.waitForFunction(() => !window.__gameStore.getState().busy, null, { timeout: 30000 })

// 4. Persistence.
const s2 = await ws()
await store(() => window.__gameStore.getState().saveNow('Turns test'))
await store(() => window.__gameStore.getState().returnToMenu())
await page.click('.save-card:has-text("Turns test") button:has-text("Load game")')
await page.waitForSelector('.top-bar', { timeout: 20000 })
const s3 = await ws()
check(s3.turn === s2.turn && s3.turnsPlayed === s2.turnsPlayed && s3.news.length === s2.news.length && !!s3.sanctions['SANC-DEU-USA'], 'date, turn, events and reactions survive save/load')

check(errors.length === 0, `page errors: ${errors.length ? errors.join(' | ') : 'none'}`)
await browser.close()
process.exit(failed ? 1 : 0)
