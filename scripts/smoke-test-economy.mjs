// Browser check of the Economy & Finance, Society and Companies tabs, their orders and map layers.
//   node scripts/smoke-test-economy.mjs [baseUrl]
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
await page.dblclick('.entity-picker-row:has-text("India")')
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
// India is a democracy: big changes become bills. Decree them to see their effect.
const enact = async (text) => {
  await send(text)
  if ((await nation()).bills?.at(-1)?.status === 'pending') await send('pass the bill by decree')
}
const nation = () => page.evaluate(() => window.__gameStore.getState().worldState.sim.nations.IND)
const before = await nation()
await send('raise education spending by 1% of GDP')
check(Math.abs((await nation()).finance.adj[2] - before.finance.adj[2] - 1) < 0.02, 'education budget raised by 1% of GDP')
await enact('raise the retirement age to 63')
check((await nation()).society.retirementAge === 63, 'retirement age set')
await send('subsidize the semiconductor industry with 0.3% of GDP')
check((await nation()).subsidies.semiconductors === 0.3, 'semiconductor subsidies in force')
const mix = (n) => n.finance.taxMix
await enact('cut corporate tax to 15%')
check(mix(await nation())[2] < mix(before)[2], 'corporate tax cut lowers its share of all taxes')
const vat0 = mix(await nation())[3]
await page.evaluate(() => window.__gameStore.getState().openHub('economy'))
await page.click('button[aria-label="Raise VAT and sales taxes"]')
await page.waitForFunction(() => window.__gameStore.getState().worldState.sim.nations.IND.bills?.at(-1)?.status === 'pending', null, { timeout: 15000 }).catch(() => {})
await page.waitForFunction(() => !window.__gameStore.getState().busy, null, { timeout: 30000 })
if ((await nation()).bills?.at(-1)?.status === 'pending') await send('pass the bill by decree')
await page.waitForFunction((v) => window.__gameStore.getState().worldState.sim.nations.IND.finance.taxMix[3] > v + 0.01, vat0, { timeout: 15000 }).then(() => check(true, 'the VAT button raises VAT'), () => check(false, 'the VAT button raises VAT'))
await page.waitForFunction(() => !window.__gameStore.getState().busy, null, { timeout: 30000 })
const firm = await page.evaluate(() => Object.values(window.__gameStore.getState().worldState.sim.companies).find((c) => c.countryId === 'IND' && c.stateShare === 0).name)
await send(`nationalize ${firm}`)
// India is a democracy: this becomes a bill that parliament votes on.
const bill = (await nation()).bills?.at(-1)
check(bill && bill.title.includes(firm), `nationalizing ${firm} becomes a bill`)
await page.evaluate(() => window.__gameStore.getState().openHub('politics'))
await page.click('.hub-bill button:has-text("Pass by decree")')
await page.waitForFunction((x) => Object.values(window.__gameStore.getState().worldState.sim.companies).find((c) => c.name === x).stateShare === 1, firm, { timeout: 20000 }).then(() => check(true, `${firm} nationalized by decree`), () => check(false, `${firm} nationalized by decree`))
await page.waitForFunction(() => !window.__gameStore.getState().busy, null, { timeout: 30000 })

for (const [tab, wait, file] of [['economy', 'National accounts', 'economy'], ['society', 'Living conditions', 'society'], ['companies', 'Stock exchanges', 'companies']]) {
  await page.evaluate((t) => window.__gameStore.getState().openHub(t), tab)
  await page.waitForSelector(`.hub-card-title:has-text("${wait}")`)
  const text = await page.locator('.hub-sys').innerText()
  check(!/NaN|undefined|Infinity/.test(text), `${tab}: no broken numbers`)
  const over = await page.evaluate(() => { const m = document.querySelector('.hub-main'); return m.scrollWidth - m.clientWidth })
  check(over <= 1, `${tab}: nothing overflows sideways (${over}px)`)
  await page.screenshot({ path: `test-results/${file}-tab.png` })
}
await page.locator('.hub-table tbody tr button').first().click()
await page.waitForSelector('text=Chief executive')
await page.click('.hub-table th button:has-text("Employees")')
const staff = await page.locator('.hub-table').first().locator('tbody tr.hub-click td:nth-child(6)').allInnerTexts()
const num = (t) => Number(t.replace(/[^\d.]/g, '')) * (/M/.test(t) ? 1e6 : /k/.test(t) ? 1e3 : 1)
check(staff.length > 10 && staff.every((t, i) => i === 0 || num(staff[i - 1]) >= num(t)), 'sorting by employees orders the table')
await page.fill('.hub-search', firm)
check((await page.locator('.hub-table').first().locator('tbody tr').count()) >= 1, 'company search finds the firm')
await page.screenshot({ path: 'test-results/company-detail.png' })
check(errors.length === 0, `no page errors ${errors.join(' | ').slice(0, 200)}`)
await browser.close()
process.exit(failures ? 1 : 0)
