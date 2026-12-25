// Browser check of the Diplomacy tab and its orders.
//   node scripts/smoke-test-diplomacy.mjs [baseUrl]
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
await page.dblclick('.entity-picker-row:has-text("Norway")')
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
const sim = () => page.evaluate(() => window.__gameStore.getState().worldState.sim)
check(Object.keys((await sim()).orgs).length >= 14, 'organizations exist in the game state')
await send('apply to join the EU')
const s1 = await sim()
const last = await page.locator('.dispatch').last().innerText()
check(/admitted|rejected/i.test(last) && /^(Norway Joins|EU Rejects|The EU Rejects)/m.test(last.split('\n').find((l) => l.trim()) ?? ''), `the application was voted on: "${last.slice(0, 140).replace(/\n/g, ' ')}"`)
check(s1.orgs.EU.memberIds.includes('NOR') === /admitted/i.test(last), 'membership matches the result')
await send('hold a climate summit with Sweden, Denmark, Finland and Iceland')
const conf = Object.values((await sim()).conferences).find((c) => c.hostId === 'NOR')
check(conf && conf.status === 'scheduled' && conf.invitedIds.length === 4, 'climate summit scheduled with the four invitees')
await send('leave NATO')
const s2 = await page.evaluate(() => window.__gameStore.getState().worldState)
check(!s2.sim.orgs.NATO.memberIds.includes('NOR') && !s2.treaties['TREATY-NATO'].memberIds.includes('NOR'), 'leaving NATO leaves the alliance treaty')
// A month later the summit meets.
for (let i = 0; i < 4; i++) {
  await page.waitForFunction(() => !window.__gameStore.getState().busy)
  await page.evaluate(() => window.__gameStore.getState().endTurn?.())
  await page.waitForFunction(() => !window.__gameStore.getState().busy, null, { timeout: 60000 })
}
const held = (await sim()).conferences[conf?.id]
check(held && held.status !== 'scheduled' && held.resolutions.length > 0, `the summit met and voted (${held?.status}, ${held?.resolutions.length} resolutions)`)

await page.evaluate(() => window.__gameStore.getState().openHub('diplomacy'))
await page.waitForSelector('text=International organizations')
check((await page.locator('.hub-orgs tbody tr').count()) >= 14, `organizations table (${await page.locator('.hub-orgs tbody tr').count()} rows)`)
await page.locator('.hub-orgs tbody tr:has-text("NATO")').first().click()
check((await page.locator('.hub-org-detail .hub-chip').count()) >= 30, 'NATO detail lists its members')
await page.locator('.hub-conf summary').first().click()
await page.waitForSelector('.hub-conf[open]')
const text = await page.locator('.hub-sys').innerText()
check(/RECENT|Recent/.test(text) && /Clean-energy pledge/i.test(text), `conference record with its resolution (${text.slice(text.indexOf('Conferences'), text.indexOf('Conferences') + 160).replace(/\n/g, ' ')})`)
check((await page.locator('.hub-orgs button:has-text("Apply")').count()) > 0, 'Apply buttons offered for eligible organizations')
await page.screenshot({ path: 'test-results/diplomacy-tab.png' })
check(errors.length === 0, `no page errors ${errors.join(' | ').slice(0, 200)}`)
await browser.close()
process.exit(failures ? 1 : 0)
