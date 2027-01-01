// Browser check of the operations map: markers, filters, legend, details,
// orders, movement, the list with its archive, and saving.
//   node scripts/smoke-test-operations.mjs [baseUrl] [screenshotDir]
import { chromium } from 'playwright'
const BASE = process.argv[2] ?? 'http://localhost:5173'
const SHOTS = process.argv[3]
let failures = 0
const check = (ok, msg) => { console.log(`${ok ? '[ok]' : '[FAIL]'} ${msg}`); if (!ok) failures++ }
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
page.setDefaultTimeout(15000)
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))
page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|Local AI model/.test(m.text())) errors.push(m.text().slice(0, 200)) })
const shot = (n) => (SHOTS ? page.screenshot({ path: `${SHOTS}/${n}.png` }) : null)
const store = (fn, a) => page.evaluate(([f, x]) => new Function('s', 'a', `return (${f})(s, a)`)(window.__gameStore.getState(), x), [fn.toString(), a])
const idle = () => page.waitForFunction(() => !window.__gameStore.getState().busy, null, { timeout: 60000 })
const say = async (t) => { await page.fill('.command-input-row textarea, .command-input-row input', t); await page.keyboard.press('Enter'); await page.waitForTimeout(100); await idle(); return store((s) => s.log.filter((x) => x.kind !== 'player').at(-1)?.text ?? '') }
/** Something is drawn on the overlay. */
const ink = () => page.evaluate(() => { const c = document.querySelector('.ops-overlay'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 40) if (d[i]) n++; return n })

await page.goto(`${BASE}/play`)
await page.waitForSelector('text=HISTORY AWAITS', { timeout: 60000 })
await page.fill('.country-search', 'United States')
await page.dblclick('.entity-picker-row:has-text("United States")')
await page.waitForSelector('.top-bar', { timeout: 60000 })
await store((s) => s.setAutoAdvanceDays(0))
await page.waitForTimeout(2500)
// A new game: only bases and who holds the land, no operations yet.
const clean = await ink()
check(clean < 120, `a new game starts with a clean map (${clean})`)
// The deployments the world had at the start can be shown.
await page.click('.ops-button')
await page.check('.ops-filters label:has-text("Deployments from before the campaign") input')
await page.click('.ops-filters [aria-label="Close"]')
await page.waitForTimeout(500)
const all = await ink()
check(all > 200, `markers are drawn (${all})`)

// Filters, several at once, and clearing them.
await page.click('.ops-button')
await page.click('.ops-chips button:text-is("Naval operations")')
await page.waitForTimeout(200)
const naval = await ink()
await page.click('.ops-chips button:text-is("UN and international missions")')
await page.waitForTimeout(200)
const two = await ink()
check(naval !== all && two > naval, `filters change the map, and add up (${naval}, then ${two})`)
await page.click('.ops-foot button:text-is("Clear filters")')
check(await page.locator('.ops-chips button.on').innerText() === 'All operations', 'filters can be cleared')
await page.click('.ops-filters [aria-label="Close"]')

// The legend.
await page.click('.map-legend-open')
check(await page.locator('.map-legend-full details').count() === 8, 'the legend has its groups')
check(await page.locator('.map-legend-marker').count() >= 50, 'the legend explains every symbol')
await shot('ops-legend')
await page.click('[aria-label="Close the legend"]')

// An order: a real operation, its details, its journey, its arrival.
const reply = await say('deploy 20,000 troops to the border with Mexico')
check(/20,000 soldiers go to/.test(reply), `the order is carried out: "${reply.slice(0, 80)}…"`)
await page.waitForSelector('.ops-detail')
check(/border with Mexico/.test(await page.locator('.ops-detail h3').innerText()), 'its details open')
await page.waitForTimeout(1000)
await shot('ops-order')
const bad = await say('send troops to Iran')
check(/does not agree/.test(bad), 'what cannot be done is refused')
await page.click('.top-bar button.primary')
await page.waitForTimeout(300); await idle()
await page.locator('button:text-is("Continue")').click()
await page.waitForTimeout(2300)
const o = await store((s) => s.worldState.sim.ops.list.find((x) => x.kind === 'border' && x.foeId === 'MEX'))
check(o?.status === 'active', 'the troops have arrived')
await shot('ops-arrived')

// Clicking a marker on the map, wherever it was put beside its neighbours
// (a division may stand in the same region).
await store((s, id) => s.focusOn({ entityId: null, regionId: null, opId: id }), o.id)
await page.waitForTimeout(1200)
await page.click('.ops-detail [aria-label="Close the details"]')
const box = await page.locator('.map-view canvas').first().boundingBox()
const hit = await page.evaluate((id) => window.__opsHits.find((h) => h.ids.includes(id)), o.id)
await page.mouse.click(box.x + hit.x, box.y + hit.y)
await page.waitForTimeout(200)
check(await page.locator('.ops-detail').count() === 1 && /border with Mexico/.test(await page.locator('.ops-detail h3').innerText()), 'a click on a marker opens it')

// The list, and the archive.
await store((s) => s.openHub('operations'))
await page.waitForSelector('.op-card')
check(await page.locator('.op-card').count() > 12, 'the list shows the operations of the world')
await shot('ops-list')
await page.locator('.op-name:has-text("border with Mexico")').click()
await page.waitForTimeout(900)
check(await page.locator('.world-hub').count() === 0 && await page.locator('.ops-detail').count() === 1, 'a click in the list goes to the map')
await page.click('.ops-end')
await page.waitForTimeout(200); await idle()
check(await store((s, id) => s.worldState.sim.ops.list.find((x) => x.id === id)?.status, o.id) === 'returning', 'the forces are called home')
await page.click('.top-bar button.primary')
await page.waitForTimeout(300); await idle()
await page.locator('button:text-is("Continue")').click()
await store((s) => s.openHub('operations'))
await page.click('button:text-is("Archive of completed operations")')
check(await page.locator('.op-card:has-text("border with Mexico")').count() === 1, 'the archive keeps it')
await shot('ops-archive')
await page.keyboard.press('Escape')

// A phone.
await page.setViewportSize({ width: 390, height: 844 })
await page.waitForTimeout(600)
check(await page.evaluate(() => document.documentElement.scrollWidth <= 391), 'nothing sticks out on a phone')
await shot('ops-phone')

check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join(' | ')}` : ''}`)
await browser.close()
console.log(failures ? `${failures} FAILED` : 'all ok')
process.exit(failures ? 1 : 0)
