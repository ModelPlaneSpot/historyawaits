// Browser check of the Politics & People tab and political orders.
//   node scripts/smoke-test-politics.mjs [baseUrl]
import { chromium } from 'playwright'
const BASE = process.argv[2] ?? 'http://localhost:5173'
let failures = 0
const check = (ok, msg) => { console.log(`${ok ? '[ok]' : '[FAIL]'} ${msg}`); if (!ok) failures++ }
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))
await page.goto(`${BASE}/play`)
await page.waitForSelector('text=HISTORY AWAITS')
await page.dblclick('.entity-picker-row:has-text("United Kingdom")')
await page.waitForSelector('.top-bar')
const chat = page.locator('.command-input-row input')
const send = async (text) => {
  await page.waitForFunction(() => !window.__gameStore.getState().busy)
  const n = await page.locator('.dispatch').count()
  await chat.fill(text)
  await chat.press('Enter')
  const confirm = page.locator('.pending-command-row button:has-text("Confirm")')
  await Promise.race([page.waitForFunction((k) => document.querySelectorAll('.dispatch').length > k, n, { timeout: 15000 }), confirm.waitFor({ timeout: 15000 }).then(() => confirm.click())]).catch(() => {})
  await page.waitForFunction((k) => document.querySelectorAll('.dispatch').length > k, n, { timeout: 15000 })
  await page.waitForFunction(() => !window.__gameStore.getState().busy, null, { timeout: 30000 })
}
await send('appoint Jane Porter as finance minister')
const fin = await page.evaluate(() => { const s = window.__gameStore.getState().worldState.sim; return s.people[s.nations.GBR.cabinet.finance] })
check(fin.name === 'Jane Porter' && fin.title === 'Chancellor of the Exchequer', `new Chancellor: ${fin.name}, ${fin.title}`)
await send('fire the home secretary')
const home = await page.evaluate(() => { const s = window.__gameStore.getState().worldState.sim; return s.people[s.nations.GBR.cabinet.interior] })
check(home.career.length >= 1 && home.title === 'Home Secretary', `new Home Secretary: ${home.name}`)
await page.evaluate(() => window.__gameStore.getState().openHub('politics'))
await page.waitForSelector('.hub-person-card')
const cards = await page.locator('.hub-person-card').allTextContents()
check(cards.some((c) => /Charles III/.test(c)) && cards.some((c) => /Andy Burnham/.test(c) && /holds power/.test(c)), `leaders: ${cards.map((c) => c.slice(0, 50)).join(' | ')}`)
check(cards.some((c) => /William, Prince of Wales/.test(c)), 'heir shown')
const rows = await page.locator('.hub-sys .hub-table tbody tr').count()
check(rows >= 10, `cabinet listed (${rows} rows)`)
check((await page.locator('.hub-seats > div').count()) >= 2, 'parliament seat bar drawn')
check((await page.locator('.hub-factor').count()) === 8, 'eight approval factors')
check((await page.locator('.hub-objective').count()) >= 2 && /National priorities/.test(await page.locator('.hub-strategy').innerText()), `national priorities shown: ${(await page.locator('.hub-objective strong').allInnerTexts()).join(', ')}`)
await page.locator('.hub-sys .hub-table tbody tr:has-text("Jane Porter")').click()
check(await page.locator('.hub-career').count() >= 1, 'a minister opens to show their career')
await page.screenshot({ path: '.smoke-screens/politics.png' })
check(errors.length === 0, `no page errors ${errors.join(' | ').slice(0, 200)}`)
await browser.close()
process.exit(failures ? 1 : 0)
