// Every order answers with a news-style dispatch (headline, dateline,
// paragraphs from the simulation's record), the figures are one click away,
// and the same article appears in the World News feed.
//   node scripts/smoke-test-dispatch.mjs [baseUrl]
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
await page.goto(`${baseUrl}/play`)
await page.waitForSelector('text=HISTORY AWAITS', { timeout: 20000 })
await page.dblclick('.entity-picker-row:has-text("Israel")')
await page.waitForSelector('.top-bar', { timeout: 20000 })
const chat = page.locator('.command-input-row input')
async function say(text) {
  await page.waitForFunction(() => !window.__gameStore.getState().busy)
  const n = await page.locator('.dispatch').count()
  await chat.fill(text)
  await chat.press('Enter')
  const confirm = page.locator('.pending-command-row button:has-text("Confirm")')
  await Promise.race([page.waitForFunction((k) => document.querySelectorAll('.dispatch').length > k, n, { timeout: 15000 }), confirm.waitFor({ timeout: 15000 }).then(() => confirm.click())]).catch(() => {})
  await page.waitForFunction((k) => document.querySelectorAll('.dispatch').length > k, n, { timeout: 15000 })
  await page.waitForFunction(() => !window.__gameStore.getState().busy, null, { timeout: 30000 })
  return page.locator('.dispatch').last()
}

let card = await say('Mobilize 50,000 troops')
let text = await card.textContent()
check(/Israel Mobilizes 50,000 Troops/.test(text) && /JERUSALEM, January 1, 2027/.test(text) && /Prime Minister Gadi Eisenkot/.test(text), `mobilization dispatch: ${text.slice(0, 150)}`)
await card.locator('.dispatch-toggle').click()
check(/Active personnel/.test(await card.textContent()), 'the exact figures are one click away')

card = await say('declare war on Lebanon')
text = await card.textContent()
check(/Israel Declares War on Lebanon/.test(text) && /In Beirut, the government of Lebanon/.test(text), 'war dispatch quotes the reaction from Beirut')

card = await say('Construct 10 new factories')
text = await card.textContent()
check(/Begins Construction of 10 Factories/.test(text) && /due to be completed by/.test(text), 'construction dispatch gives cost and completion date')

card = await say('Impose sanctions on Israel')
check(/Order Cannot Go Ahead/.test(await card.textContent()), 'an impossible order still gets a news-style answer')

await page.click('.console-expand')
await page.waitForTimeout(400)
await page.locator('.command-console').screenshot({ path: '.smoke-screens/dispatch-chat.png' })
await page.click('.console-expand')

await page.click('.top-bar button:has-text("News")')
await page.waitForTimeout(400)
const feed = await page.textContent('.news-feed-list')
check(/Israel Mobilizes 50,000 Troops/.test(feed) && /JERUSALEM, January 1, 2027 —/.test(feed), 'the World News feed carries the same article')
await page.screenshot({ path: '.smoke-screens/dispatch-news.png' })
check(errors.length === 0, `page errors: ${errors.length ? errors.join(' | ') : 'none'}`)
await browser.close()
process.exit(failed ? 1 : 0)
