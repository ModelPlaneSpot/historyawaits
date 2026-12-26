// Everyday wording in the command box and in talks, typed as a player would.
import { chromium } from 'playwright'

const baseUrl = process.argv[2] ?? 'http://localhost:4173'
const errors = []
let failed = 0
const check = (what, ok, seen = '') => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${what}${ok ? '' : ` -- ${seen}`}`); if (!ok) failed++ }
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } })
page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('compatible GPU')) errors.push(m.text()) })
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
await page.goto(`${baseUrl}/play`, { waitUntil: 'networkidle' })
await page.waitForSelector('text=HISTORY AWAITS', { timeout: 20000 })
await page.dblclick('.entity-picker-row:has-text("Germany")')
await page.waitForSelector('.top-bar', { timeout: 20000 })
await page.evaluate(() => window.__gameStore.getState().setAutoAdvanceDays(0))
const world = (f) => page.evaluate(`(${f})(window.__gameStore.getState().worldState)`)
const send = async (text) => {
  const before = (await page.textContent('.command-log')).length
  await page.fill('input[placeholder*="Talk to your government"]', text)
  await page.click('button:has-text("Send")')
  await page.waitForFunction((n) => document.querySelector('.command-log').textContent.length > n, before, { timeout: 10000 })
  await page.waitForTimeout(700)
  return (await page.textContent('.command-log')).slice(before)
}
let log = await send('increease the defence budget to 500b euros')
const mil = await world((w) => (w.entities.DEU.economy.militarySpendingPctOfGdp / 100) * w.entities.DEU.economy.gdpUsd / 1.1)
check('"increease the defence budget to 500b euros" sets 500 billion euros', Math.abs(mil - 500e9) < 2e9 && !/Didn't recognize/.test(log), `${mil} ${log.slice(-300)}`)
log = await send('get rid of sanctions on Russia')
check('sanctions are lifted, not imposed', await world((w) => !w.sanctions['SANC-DEU-RUS']), log.slice(-300))
log = await send('should i invade Austria')
check('a question starts no war', await world((w) => !Object.values(w.wars).some((x) => x.active && x.attackerIds.includes('DEU'))), log.slice(-300))
log = await send('apologize to Poland')
check('a gesture is carried out', /Poland's view of us/.test(log), log.slice(-300))
log = await send('nuke Iran')
check('the impossible is explained', /only deter/.test(log), log.slice(-300))
log = await send('make everyone wear hats')
check('an odd order is shown for confirmation', /hats/.test(log) && !/Didn't recognize/.test(log), log.slice(-300))
console.log('CONSOLE ERRORS:', errors.length === 0 ? 'none' : JSON.stringify(errors, null, 2))
await browser.close()
process.exit(errors.length > 0 || failed ? 1 : 0)
