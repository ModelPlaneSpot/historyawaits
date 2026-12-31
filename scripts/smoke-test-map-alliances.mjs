// Browser check of the map's alliance layers (ui/map/mapLayers.ts): the
// Alliances & unions layer lights up an organization's members, and the
// Power blocs layer draws China and Russia as one camp while they are close.
//   node scripts/smoke-test-map-alliances.mjs [baseUrl] [screenshotDir]
import { chromium } from 'playwright'
const BASE = process.argv[2] ?? 'http://localhost:5173'
const SHOTS = process.argv[3] ?? '.smoke-screens'
let failures = 0
const check = (ok, msg) => { console.log(`${ok ? '[ok]' : '[FAIL]'} ${msg}`); if (!ok) failures++ }
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))
await page.goto(`${BASE}/play`)
await page.waitForSelector('text=HISTORY AWAITS')
await page.fill('.country-search', 'Germany')
await page.dblclick('.entity-picker-row:has-text("Germany")')
await page.waitForSelector('.top-bar')
await page.waitForFunction(() => !!window.__gameStore)
await page.selectOption('#map-layer', 'orgs')
await page.waitForSelector('#map-org')
const options = await page.locator('#map-org option').allTextContents()
check(['NATO', 'EU', 'BRICS', 'African Union', 'ASEAN'].every((x) => options.some((o) => o.includes(x))), `organizations to choose from: ${options.slice(0, 6).join(', ')}...`)
const legend = async () => (await page.locator('.map-legend-layer').textContent()) ?? ''
check(/Member of NATO/.test(await legend()) && /Your country, a member/.test(await legend()), 'NATO is shown, Germany marked as a member')
await page.waitForTimeout(800)
await page.screenshot({ path: `${SHOTS}/map-nato.png` })
await page.selectOption('#map-org', 'BRICS')
await page.waitForTimeout(300)
check(/Member of BRICS/.test(await legend()), 'switching to BRICS')
await page.waitForTimeout(800)
await page.screenshot({ path: `${SHOTS}/map-brics.png` })
await page.selectOption('#map-layer', 'alignment')
await page.waitForTimeout(500)
const blocs = await legend()
check(/China–Russia camp: leans to China/.test(blocs) && /China–Russia camp: leans to Russia/.test(blocs) && /Western bloc/.test(blocs), `power blocs: ${blocs.slice(0, 160)}`)
await page.waitForTimeout(800)
await page.screenshot({ path: `${SHOTS}/map-blocs.png` })
check(blocs.indexOf('leans to Russia') - blocs.indexOf('leans to China') < 40, 'the camp\'s two shades sit together in the legend')
await page.selectOption('#map-layer', 'orgs')
await page.setViewportSize({ width: 390, height: 844 })
await page.waitForTimeout(500)
const over = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2)
check(!over, 'no sideways scrolling on a phone')
await page.screenshot({ path: `${SHOTS}/map-orgs-phone.png` })
check(errors.length === 0, `no page errors${errors.length ? `: ${errors[0]}` : ''}`)
await browser.close()
process.exit(failures ? 1 : 0)
