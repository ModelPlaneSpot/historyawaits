// Browser check of the Talks list: any country, and Hamas for Gaza.
//   node scripts/smoke-test-talks.mjs [baseUrl] [screenshotDir]
import { chromium } from 'playwright'
const BASE = process.argv[2] ?? 'http://localhost:5173'
const SHOTS = process.argv[3]
let failures = 0
const check = (ok, msg) => { console.log(`${ok ? '[ok]' : '[FAIL]'} ${msg}`); if (!ok) failures++ }
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))
const shot = (n) => (SHOTS ? page.screenshot({ path: `${SHOTS}/${n}.png` }) : null)
const reply = async (text) => {
  const n = await page.locator('.talk-panel .advisor-message.assistant').count()
  await page.fill('.talk-panel input[aria-label="Your message"]', text)
  await page.click('.talk-panel button[type=submit]')
  await page.waitForFunction((k) => document.querySelectorAll('.talk-panel .advisor-message.assistant').length > k, n, { timeout: 30000 })
  return page.locator('.talk-panel .advisor-message.assistant').last().innerText()
}

await page.goto(`${BASE}/play`)
await page.waitForSelector('text=HISTORY AWAITS', { timeout: 60000 })
await page.fill('.country-search', 'Israel')
await page.dblclick('.entity-picker-row:has-text("Israel")')
await page.waitForSelector('.top-bar', { timeout: 60000 })

// The Talks button is always in the top bar and lists everyone.
await page.click('.top-bar button:text-is("Talks")')
await page.waitForSelector('.talk-directory')
const rows = await page.locator('.talk-directory .talk-row').count()
check(rows >= 190, `the Talks list has every other government (${rows})`)
const groups = await page.locator('.talk-directory h3:has-text("Groups governing") ~ .talk-row:has-text("Hamas")').count()
check(groups >= 1, 'Hamas is listed as a group governing a territory')
await shot('talks-list')

// Search and talk to a far-away country.
await page.fill('.talk-search input', 'japan')
await page.click('.talk-directory .talk-row:has-text("Japan")')
await page.waitForSelector('.talk-panel h2:text-is("Japan")')
const jp = await reply('We propose a trade agreement.')
check(jp.length > 10, `Japan answers: ${jp.slice(0, 100)}`)

// Back to the list, then Hamas.
await page.click('.talk-list-btn')
await page.fill('.talk-search input', 'hamas')
await page.click('.talk-directory .talk-row:has-text("Hamas")')
await page.waitForSelector('.talk-panel h2:text-is("Hamas")')
const note = await page.locator('.talk-group-note').innerText()
check(/Gaza Strip/.test(note), `the window says who Hamas is: ${note}`)
const ham = await reply('We propose a ceasefire.')
check(ham.length > 10, `Hamas answers: ${ham.slice(0, 100)}`)
await shot('talks-hamas')
await page.click('.talk-panel .advisor-close')

// Typed in the command bar.
await page.fill('.command-input-row input', 'talk to hamas')
await page.press('.command-input-row input', 'Enter')
await page.waitForSelector('.talk-panel h2:text-is("Hamas")', { timeout: 15000 })
check(true, '"talk to hamas" opens the talks with Hamas')
await page.click('.talk-panel .advisor-close')
await page.fill('.command-input-row input', 'open talks with brazil')
await page.press('.command-input-row input', 'Enter')
await page.waitForSelector('.talk-panel h2:text-is("Brazil")', { timeout: 15000 })
check(true, '"open talks with brazil" opens the talks with Brazil')

check(errors.length === 0, `page errors: ${errors.length ? errors.join(' | ') : 'none'}`)
await browser.close()
process.exit(failures ? 1 : 0)
