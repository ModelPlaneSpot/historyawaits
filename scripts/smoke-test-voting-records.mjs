// Browser check of the voting records page (UN window and World page).
//   node scripts/smoke-test-voting-records.mjs [baseUrl] [screenshotDir]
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

await page.goto(`${BASE}/play`)
await page.waitForSelector('text=HISTORY AWAITS', { timeout: 60000 })
await page.fill('.country-search', 'Brazil')
await page.dblclick('.entity-picker-row:has-text("Brazil")')
await page.waitForSelector('.top-bar', { timeout: 60000 })
await page.evaluate(() => window.__gameStore.getState().setAutoAdvanceDays(0))

await page.click('.topbar-un')
await page.click('.un-page:has-text("Voting records")')
check(/No votes yet/.test(await page.locator('.un-body').innerText()), 'before any vote the page explains itself')

// Votes as the simulation records them (on screen only).
await page.evaluate(() => {
  const s = window.__gameStore.getState()
  const w = structuredClone(s.worldState)
  const ids = w.sim.orgs.UN.memberIds
  const bloc = (id) => w.sim.nations[id]?.power?.bloc ?? null
  const mk = (n, title, subject, f) => ({ id: `UNR-V${n}`, no: n, kind: 'condemn', council: false, proposerId: 'USA', subjectIds: [subject], title, why: 'test', turn: w.turn - 40 * n, voteTurn: w.turn - 30 * n, pledges: {}, votes: Object.fromEntries(ids.map((id) => [id, f(id)])), passed: n % 2 === 0, vetoedBy: [], effect: 'test' })
  w.sim.order.un.resolutions.push(
    mk(1, 'Condemning the actions of Russia', 'RUS', (id) => (bloc(id) === 'RUS' || id === 'RUS' ? 'no' : bloc(id) === 'USA' || id === 'USA' ? 'yes' : 'abstain')),
    mk(2, 'Emergency aid for Yemen', 'YEM', () => 'yes'),
    mk(3, 'Condemning the actions of North Korea', 'PRK', (id) => (bloc(id) === 'CHN' || id === 'PRK' || id === 'CHN' ? 'no' : 'yes')),
  )
  window.__gameStore.setState({ worldState: w })
})
await page.click('.un-page:has-text("Security Council")')
await page.click('.un-page:has-text("Voting records")')
const text = await page.locator('.un-body').innerText()
check(/How Brazil voted/.test(text) && /Votes cast\s*3/.test(text), 'the player’s record is shown first')
check((await page.locator('.vr-agree').count()) >= 8, 'who votes most and least alike')
check((await page.locator('.vr-bloc').count()) >= 2, `voting blocs (${await page.locator('.vr-bloc').count()})`)
await page.locator('.vr-row').first().click()
check(/Yes \(\d+\)/.test(await page.locator('.vr-roll').innerText()), 'a vote opens its roll call')
await shot('vr-brazil')
await page.locator('.vr-agree').first().click()
check(!/How Brazil voted/.test(await page.locator('.un-body').innerText()), 'clicking a country shows its record')
await page.click('.vr-pick button:text-is("Back to us")')
check(/How Brazil voted/.test(await page.locator('.un-body').innerText()), 'Back to us')
await page.keyboard.press('Escape')

// The World page has it too.
await page.evaluate(() => window.__gameStore.getState().openHub('un'))
check(await page.locator('text=How Brazil voted').first().isVisible(), 'the World page shows the voting records')

check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join(' | ')}` : ''}`)
await browser.close()
console.log(failures ? `${failures} FAILED` : 'all ok')
process.exit(failures ? 1 : 0)
