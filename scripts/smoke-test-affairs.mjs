// Browser check of public affairs: the UN vote report, the five pages, the
// look back, fleets on the map, a new flag, and a phone-sized window.
//   node scripts/smoke-test-affairs.mjs [baseUrl] [screenshotDir]
import { chromium } from 'playwright'
const BASE = process.argv[2] ?? 'http://localhost:5173'
const SHOTS = process.argv[3]
let failures = 0
const check = (ok, msg) => { console.log(`${ok ? '[ok]' : '[FAIL]'} ${msg}`); if (!ok) failures++ }
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))
page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|Local AI model/.test(m.text())) errors.push(m.text().slice(0, 200)) })
const shot = (n) => (SHOTS ? page.screenshot({ path: `${SHOTS}/${n}.png` }) : null)
const world = (fn) => page.evaluate((f) => new Function('w', `return (${f})(w)`)(window.__gameStore.getState().worldState), fn.toString())
const idle = () => page.waitForFunction(() => !window.__gameStore.getState().busy, null, { timeout: 60000 })
const hub = (tab, id = null) => page.evaluate(([t, i]) => window.__gameStore.getState().openHub(t, i), [tab, id])
const wide = () => page.evaluate(() => { const m = document.querySelector('.hub-main').getBoundingClientRect().right + 2; const inside = (e) => e.closest('.hub-table-wrap, svg'); const l = [...document.querySelectorAll('.hub-sys *')].filter((e) => !inside(e) && e.getBoundingClientRect().right > m); return l.length ? l.slice(-1)[0].outerHTML.slice(0, 160) : '' })

await page.goto(`${BASE}/play`)
await page.waitForSelector('text=HISTORY AWAITS', { timeout: 60000 })
await page.fill('.country-search', 'France')
await page.dblclick('.entity-picker-row:has-text("France")')
await page.waitForSelector('.top-bar', { timeout: 60000 })
await page.evaluate(() => { const s = window.__gameStore.getState(); s.setAutoAdvanceDays(0); s.setTurnLengthDays(90) })

// A UN vote: the report comes up by itself.
let report = false
for (let i = 0; i < 8 && !report; i++) {
  await page.evaluate(() => window.__gameStore.getState().endTurn())
  await idle()
  report = (await page.locator('.un-report').count()) > 0
}
check(report, 'the UN report appears after a vote')
if (report) {
  await shot('un-report')
  const t = await page.locator('.un-report .vote-key').first().innerText()
  check(/\d+ for\s+\d+ against\s+\d+ abstained/.test(t), `it counts the votes: ${t.replace(/\s+/g, ' ')}`)
  await page.locator('.un-report .hub-btn').click()
  await page.waitForSelector('[data-card="votes"] details')
  await page.locator('[data-card="votes"] summary').first().click()
  check((await page.locator('[data-card="votes"] details[open] .hub-chip').count()) >= 9, 'the UN page names who voted how')
  await shot('un-page')
  await page.keyboard.press('Escape')
  await page.waitForTimeout(200)
  check((await page.locator('.un-report').count()) === 0, 'the report is gone once read')
}

const PAGES = { affairs: ['trust', 'policy', 'record', 'rows', 'recognition'], watch: ['fleets', 'budgets', 'renewals', 'exports'], cabinet: ['ministers', 'promises', 'polls', 'succession'], money: ['debt', 'fdi', 'risk', 'forecast', 'industry', 'currency'], atlas: ['profile', 'flag', 'capitals', 'universities', 'loans'] }
for (const [tab, cards] of Object.entries(PAGES)) {
  for (const id of [null, 'EGY', 'CHN']) {
    await hub(tab, id)
    await page.waitForSelector('.hub-sys')
    const text = await page.locator('.hub-main').innerText()
    check(!/undefined|NaN|\[object|Infinity/.test(text), `${tab} ${id ?? 'own'}: no broken text`)
    if (!id) { for (const c of cards) check((await page.locator(`[data-card="${c}"]`).count()) === 1, `${tab} shows ${c}`); await shot(`page-${tab}`) }
  }
}
await hub('money')
const clock = () => page.locator('.debt-clock').innerText()
const c0 = await clock(); await page.waitForTimeout(700)
check(c0 !== (await clock()), `the debt clock runs (${c0})`)

// Looking back.
await page.evaluate(() => window.__gameStore.setState({ hubTab: null }))
while ((await world((w) => w.turn)) < 130) { await page.evaluate(() => window.__gameStore.getState().endTurn()); await idle() }
await hub('timeline')
await page.click('button:text-is("Look back")')
await page.waitForSelector('[data-card="year-events"]')
await page.click('[aria-label="Year before"]')
check((await page.locator('[data-card="year-by-year"] .look-line').count()) >= 2, 'every year has its page')
await shot('look-back')

// Orders from the pages.
await hub('watch')
await page.locator('[data-card="fleets"] button:text-is("Send")').click(); await idle()
check((await world((w) => w.sim.affairs.fleets.some((f) => f.ownerId === 'FRA' && f.seaId === 'red'))), 'ships sail to the Red Sea')
await hub('atlas')
await page.locator('button:text-is("Raise this flag")').click(); await idle()
check((await world((w) => w.entities.FRA.flagCode)) === 'xfra', 'the country has a new flag')
check(await page.evaluate(() => getComputedStyle(document.querySelector('.topbar-identity .fi')).backgroundImage.startsWith('url("data:image/svg')), 'and the page shows it')
await page.evaluate(() => window.__gameStore.setState({ hubTab: null }))
await page.locator('button:text-is("Continue")').click({ timeout: 3000 }).catch(() => {})
await page.locator('.un-report .advisor-close').click({ timeout: 2000 }).catch(() => {})
await page.waitForTimeout(600)
await shot('map-fleets')

// A phone.
await page.setViewportSize({ width: 390, height: 844 })
for (const tab of [...Object.keys(PAGES), 'un']) { await hub(tab); await page.waitForSelector('.hub-sys'); const w = await wide(); check(!w, `${tab} fits a phone ${w || ''}`); if (tab === 'cabinet') await shot('phone-cabinet') }
check(errors.length === 0, `no errors on the page ${errors.slice(0, 3).join(' | ')}`)
await browser.close()
console.log(failures ? `${failures} failed` : 'All good')
process.exit(failures ? 1 : 0)
