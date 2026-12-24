// Rolling 100-year calendar in the browser, with a controlled clock:
// the menu window, the December 1 rollover while the game is open, new
// campaigns starting in the window, persistence, catch-up after time
// offline, and existing campaigns keeping their own dates.
//   node scripts/smoke-test-rolling-calendar.mjs [baseUrl]
import { chromium } from 'playwright'

const baseUrl = process.argv[2] ?? 'http://localhost:5173'
const browser = await chromium.launch()
let failed = false
const check = (ok, msg) => {
  if (!ok) failed = true
  console.log(`[${ok ? 'ok' : 'FAIL'}] ${msg}`)
}
const errors = []
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const page = await context.newPage()
page.on('pageerror', (e) => errors.push(String(e)))
const windowText = () => page.textContent('.campaign-window').then((t) => t.trim())
const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem('ha.rollingCalendar') ?? 'null'))

// 1. One minute before the 2028 rollover.
await page.clock.install({ time: new Date('2028-11-30T23:59:00Z') })
await page.goto(`${baseUrl}/play`)
await page.waitForSelector('text=HISTORY AWAITS', { timeout: 20000 })
check((await windowText()) === 'Campaign 2027–2127', `Nov 30, 2028: menu shows ${await windowText()}`)
let s = await stored()
check(s?.startYear === 2027 && s?.endYear === 2127 && s?.lastProcessedDecember1 === '2027-12-01' && s?.version === 1, `persisted: ${JSON.stringify(s)}`)

// Start a campaign in the 2027 window and save it.
await page.dblclick('.entity-picker-row:has-text("Israel")')
await page.waitForSelector('.top-bar', { timeout: 20000 })
check((await page.textContent('.top-bar')).includes('January 1, 2027'), 'new campaign starts January 1, 2027')
await page.evaluate(() => window.__gameStore.getState().saveNow('2027 campaign'))

// 2. The clock passes December 1 while the game is running.
await page.clock.fastForward('02:00')
await page.waitForFunction(() => window.__gameStore.getState().calendar.startYear === 2028, null, { timeout: 10000 })
check(true, 'window advances to 2028 while the game is open (no reload)')
check((await page.textContent('.top-bar')).includes('January 1, 2027'), 'the running 2027 campaign keeps its date')
s = await stored()
check(s?.startYear === 2028 && s?.endYear === 2128 && s?.lastProcessedDecember1 === '2028-12-01', `persisted after rollover: ${JSON.stringify(s)}`)

await page.evaluate(() => window.__gameStore.getState().returnToMenu())
await page.waitForSelector('.campaign-window')
check((await windowText()) === 'Campaign 2028–2128', `menu now shows ${await windowText()}`)
await page.click('.entity-picker-row:has-text("Japan")')
check(/January 1, 2028 – January 1, 2128/.test(await page.textContent('.country-preview')), 'preview shows the new campaign dates')
await page.click('.country-preview-start')
await page.waitForSelector('.top-bar', { timeout: 20000 })
check((await page.textContent('.top-bar')).includes('January 1, 2028'), 'a new campaign now starts January 1, 2028')
await page.evaluate(() => window.__gameStore.getState().returnToMenu())

// 3. Saved games keep their own calendars.
await page.waitForSelector('.save-card:has-text("2027 campaign")')
check((await page.textContent('.save-card:has-text("2027 campaign")')).includes('January 1, 2027'), 'the 2027 save still shows January 1, 2027 in the menu')
await page.click('.save-card:has-text("2027 campaign") button:has-text("Load game")')
await page.waitForSelector('.top-bar', { timeout: 20000 })
check((await page.textContent('.top-bar')).includes('January 1, 2027'), 'loading it restores its own January 1, 2027 date')
await page.click('button:has-text("End Turn")')
await page.waitForSelector('.top-bar:has-text("January 31, 2027")', { timeout: 30000 })
check(true, 'playing on continues the 2027 calendar (January 31, 2027)')
await page.close()

// 4. Closed for years, reopened: one direct jump, no multi-step drift.
{
  const p = await context.newPage()
  p.on('pageerror', (e) => errors.push(String(e)))
  await p.clock.install({ time: new Date('2033-03-10T08:00:00Z') })
  await p.goto(`${baseUrl}/play`)
  await p.waitForSelector('.campaign-window', { timeout: 20000 })
  const w = (await p.textContent('.campaign-window')).trim()
  const st = await p.evaluate(() => JSON.parse(localStorage.getItem('ha.rollingCalendar')))
  check(w === 'Campaign 2032–2132' && st.startYear === 2032 && st.lastProcessedDecember1 === '2032-12-01', `reopened March 2033 after being closed: ${w}`)
  await p.reload()
  await p.waitForSelector('.campaign-window')
  check((await p.textContent('.campaign-window')).trim() === 'Campaign 2032–2132', 'a refresh keeps the same window')
  await p.close()
}
check(errors.length === 0, `page errors: ${errors.length ? errors.join(' | ') : 'none'}`)
await browser.close()
process.exit(failed ? 1 : 0)
