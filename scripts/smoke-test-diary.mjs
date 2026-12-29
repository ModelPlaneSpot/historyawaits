// Browser check of the World Diary: entries, filters, orders by button.
//   node scripts/smoke-test-diary.mjs [baseUrl] [screenshotDir]   (dev server)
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
const open = async () => { if (!(await page.locator('.world-hub').count())) await page.click('.top-bar button:text-is("World")'); await page.click('.hub-nav button:text-is("World Diary")'); await page.waitForTimeout(250) }
const card = (id) => page.locator(`[data-card="${id}"]`)
const diary = () => page.evaluate(() => window.__gameStore.getState().worldState.sim.diary)

await page.goto(`${BASE}/play`)
await page.waitForSelector('text=HISTORY AWAITS', { timeout: 60000 })
await page.fill('.country-search', 'Germany')
await page.dblclick('.entity-picker-row:has-text("Germany")')
await page.waitForSelector('.top-bar', { timeout: 60000 })
await open()
check(/fills up as time passes/.test(await card('diary-list').innerText()), 'a new game explains the empty diary')

const press = async (label, done, what) => {
  await open()
  await card('diary-act').locator(`button:text-is("${label}")`).click()
  await page.waitForFunction(done, null, { timeout: 15000 })
  check(true, what)
}
await press('Hold a press conference', () => window.__gameStore.getState().worldState.sim.diary.entries.some((e) => e.kind === 'press' && e.ids[0] === 'DEU'), 'a press conference is held with one click')
await press('Hold a census', () => window.__gameStore.getState().worldState.sim.diary.counting != null, 'a census starts with one click')
await press('Found a university', () => window.__gameStore.getState().worldState.sim.diary.sites.some((e) => e.countryId === 'DEU'), 'a university is founded with one click')
// Two months pass.
await page.evaluate(async () => {
  const { advanceTurns } = await import('/src/simulation/engine/turnEngine.ts')
  await window.__loadWorld(advanceTurns(window.__gameStore.getState().worldState, 30, Math.random))
})
await page.waitForTimeout(800)
await open()
const d = await diary()
check(new Set(d.entries.map((e) => e.kind)).size >= 14, `the diary is varied: ${new Set(d.entries.map((e) => e.kind)).size} kinds in ${d.entries.length} entries`)
check(/New University/.test(await card('diary-way').innerText()) && /results by/.test(await card('diary-way').innerText()), 'what is under way is listed')
await shot('diary')
const fields = card('diary-list').locator('select')
await fields.nth(0).selectOption('military')
const labels = await card('diary-list').locator('.diary-kind').allInnerTexts()
check(labels.length > 0 && labels.every((x) => ['Equipment delivery', 'Base inspection', 'Defence spending', 'Equipment retired', 'Joint patrol', 'Recruitment', 'Defence minister', 'Technology test', 'Military alerts', 'Renewed equipment', 'Military doctrine', 'Arms exports', 'People in uniform', 'Fleets abroad', 'Late equipment'].includes(x)), 'the field filter works')
await fields.nth(0).selectOption('all')
await card('diary-list').locator('input[type=checkbox]').check()
const own = (await diary()).entries.filter((e) => e.ids.includes('DEU')).length
check((await card('diary-list').locator('.life-item').count()) === Math.min(25, own), `only our own entries: ${own}`)
await page.setViewportSize({ width: 390, height: 844 })
await page.waitForTimeout(400)
await shot('diary-phone')
check(!(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)), 'the page fits a phone')
check(errors.length === 0, `no page errors${errors.length ? `: ${errors[0]}` : ''}`)
await browser.close()
console.log(failures ? `${failures} FAILED` : 'ALL PASSED')
process.exit(failures ? 1 : 0)
