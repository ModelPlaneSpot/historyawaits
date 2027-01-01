// Browser check of fleets: on the map, the Navies page, and orders.
//   node scripts/smoke-test-navy.mjs [baseUrl] [screenshotDir]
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
const store = (fn, a) => page.evaluate(([f, x]) => new Function('s', 'a', `return (${f})(s, a)`)(window.__gameStore.getState(), x), [fn.toString(), a])
const idle = () => page.waitForFunction(() => !window.__gameStore.getState().busy, null, { timeout: 60000 })
const say = async (t) => { await page.fill('.command-input-row textarea, .command-input-row input', t); await page.keyboard.press('Enter'); await idle(); return store((s) => s.log.filter((x) => x.kind !== 'player').at(-1)?.text ?? '') }

await page.goto(`${BASE}/play`)
await page.waitForSelector('text=HISTORY AWAITS', { timeout: 60000 })
await page.fill('.country-search', 'United States')
await page.dblclick('.entity-picker-row:has-text("United States")')
await page.waitForSelector('.top-bar', { timeout: 60000 })
await page.evaluate(() => window.__gameStore.getState().setAutoAdvanceDays(0))
await page.waitForTimeout(1500)

const n = await store((s) => s.worldState.sim.navy?.fleets.length ?? 0)
check(n > 40, `the world has its fleets (${n})`)
check(await page.locator('.map-fleets-toggle:has-text("Fleets") input').isChecked(), 'fleets are shown on the map')
await shot('navy-map')

// Hovering and clicking the Sixth Fleet on the map.
const at = await page.evaluate(() => {
  const s = window.__gameStore.getState().worldState
  return s.sim.navy.fleets.find((f) => f.name === 'US Sixth Fleet').id
})
check(!!at, 'the Sixth Fleet exists')
await page.evaluate((id) => window.__gameStore.getState().openNavy(id), at)
await page.waitForSelector('.nv-fleet')
check(await page.locator('.nv-fleet.nv-open').first().isVisible(), 'the Navies page opens on the fleet')
check((await page.locator('.nv-fleet').count()) === 6, `six US fleets (${await page.locator('.nv-fleet').count()})`)
check(/Seventh Fleet/.test(await page.locator('.hub-sys').innerText()), 'the page lists the fleets by name')
await shot('navy-page')

// Sending a fleet from the page.
const card = page.locator('.nv-fleet', { hasText: 'US Second Fleet' })
await card.locator('select[aria-label="Sea"]').selectOption('emed')
await card.locator('button:text-is("Send · $100M")').click()
await idle()
const sent = await store((s) => s.worldState.sim.navy.fleets.find((f) => f.name === 'US Second Fleet'))
check(sent.route.at(-1)?.seaId === 'emed', 'the Second Fleet sails for the Eastern Mediterranean')
const reply = await store((s) => s.log.filter((x) => x.kind !== 'player').at(-1)?.text ?? '')
check(/Second Fleet.*Eastern Mediterranean/.test(reply), `the answer says so: "${reply.slice(0, 100)}…"`)

// Typed orders.
const r1 = await say('deploy the Seventh Fleet to the South China Sea to deter China')
check(/Seventh Fleet/.test(r1) && /deter China/.test(r1), `typed deployment: "${r1.slice(0, 90)}…"`)
const r2 = await say('impose a naval blockade on Cuba')
check(/act of war/.test(r2), 'a blockade without a war is refused')
const r3 = await say('bring the Second Fleet home')
check(/sailing home/.test(r3), 'a fleet can be called home')

// The map after a few turns: fleets have moved.
await page.keyboard.press('Escape')
await page.evaluate(() => window.__gameStore.getState().closeHub())
await page.click('button:text-is("End Turn")').catch(() => {})
await idle()
await page.waitForTimeout(800)
await shot('navy-map-after')
for (let i = 0; i < 3 && await page.locator('.modal-overlay').count(); i++) { await page.keyboard.press('Escape'); await page.waitForTimeout(200) }
if (await page.locator('.modal-overlay').count()) await page.locator('.modal-overlay button:has-text("Close"), .modal-overlay button:has-text("Continue"), .modal-overlay .modal-close').first().click().catch(() => {})
await page.click('.map-fleets-toggle:has-text("Fleets") input')
check(!(await page.locator('.map-fleets-toggle:has-text("Fleets") input').isChecked()), 'fleets can be hidden')

check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join(' | ')}` : ''}`)
await browser.close()
console.log(failures ? `${failures} FAILED` : 'all ok')
process.exit(failures ? 1 : 0)
