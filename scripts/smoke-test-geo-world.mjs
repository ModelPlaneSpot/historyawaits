// Browser check of the world side of Geopolitical Intelligence (ui/hub/GeoWorld.tsx):
// the dashboard, the file on two countries, governments' decisions, and the
// map overlays, all following the live game state.
//   node scripts/smoke-test-geo-world.mjs [baseUrl] [screenshotDir]
import { chromium } from 'playwright'
const BASE = process.argv[2] ?? 'http://localhost:5173'
const SHOTS = process.argv[3] ?? '.smoke-screens'
let failures = 0
const check = (ok, msg) => { console.log(`${ok ? '[ok]' : '[FAIL]'} ${msg}`); if (!ok) failures++ }
const browser = await chromium.launch()
const errors = []
const start = async (opts) => {
  const page = await browser.newPage(opts)
  page.on('pageerror', (e) => errors.push(String(e)))
  await page.goto(`${BASE}/play`)
  await page.waitForSelector('text=HISTORY AWAITS')
  await page.fill('.country-search', 'India')
  await page.dblclick('.entity-picker-row:has-text("India")')
  await page.waitForSelector('.top-bar')
  return page
}
const page = await start({ viewport: { width: 1440, height: 900 } })
const tab = (p, t) => p.click(`.hub-subtabs button:has-text("${t}")`)
await page.evaluate(() => window.__gameStore.getState().openHub('geo'))
await page.waitForSelector('.geo-grid')
await tab(page, 'The world')
await page.waitForSelector('.geo-world-grid')
const cards = await page.locator('.geo-world .hub-card-title').allTextContents()
check(cards.length === 9, `nine parts of the world picture (${cards.join(', ')})`)
const hostile = await page.locator('.geo-world-hostile').textContent()
check(/Russia|Ukraine/.test(hostile), 'Russia and Ukraine are among the most hostile pairs')
check(/NATO|North Atlantic/.test(await page.locator('.geo-world-alliances').textContent()), 'NATO is among the strongest alliances')
await page.screenshot({ path: `${SHOTS}/geo-world.png` })
// The dashboard follows the state.
await page.evaluate(() => { const g = window.__gameStore.getState(); const s = structuredClone(g.worldState); for (const [a, b] of [['BRA', 'ARG'], ['ARG', 'BRA']]) { const r = s.entities[a].relations.find((x) => x.otherEntityId === b); if (r) r.opinion = -100; else s.entities[a].relations.push({ otherEntityId: b, opinion: -100, status: 'hostile', treatyIds: [] }) } window.__gameStore.setState({ worldState: s }) })
check(await page.locator('.geo-world-hostile .geo-line:has-text("Brazil"):has-text("Argentina")').count() === 1, 'a new enmity shows up at once')
await page.locator('.geo-world-hostile .geo-line:has-text("Brazil"):has-text("Argentina")').click()
check(/-100/.test(await page.locator('.geo-pair-tiles').textContent()), 'clicking it opens the file on the two')
await page.click('.geo-two .hub-picker-btn >> nth=0'); await page.fill('.hub-picker-pop input', 'Pakistan'); await page.click('.hub-picker-list button:has-text("Pakistan")')
await page.click('.geo-two .hub-picker-btn >> nth=1'); await page.fill('.hub-picker-pop input', 'India'); await page.click('.hub-picker-list button:has-text("India (you)")')
const file = await page.locator('.geo-dossier').textContent()
check(/Kashmir/.test(file) && /1971/.test(file), 'India and Pakistan: the dispute and past wars are on file')
await page.screenshot({ path: `${SHOTS}/geo-pair.png` })
// Let governments act, then read what they decided.
await page.evaluate(() => window.__gameStore.getState().closeHub())
const turn = await page.evaluate(() => window.__gameStore.getState().worldState.turn)
await page.evaluate(() => window.__gameStore.getState().endTurn())
await page.waitForFunction((t) => !window.__gameStore.getState().busy && window.__gameStore.getState().worldState.turn > t, turn, { timeout: 60000 }).catch(() => {})
await page.evaluate(() => window.__gameStore.getState().openHub('geo'))
await tab(page, 'Governments and decisions')
const n = await page.locator('.geo-decisions .geo-lines > li').count()
const why = await page.locator('.geo-decisions .geo-lines > li:has(.geo-why li)').count()
check(n > 0 && n === why, `every one of ${n} decisions gives its reasons`)
await page.locator('.hub-sys .hub-picker-btn').first().click(); await page.fill('.hub-picker-pop input', 'Ukraine'); await page.click('.hub-picker-list button:has-text("Ukraine")')
check(await page.locator('.geo-factor-grid > div').count() === 8 && /At war/.test(await page.locator('.geo-posture').textContent()), 'Ukraine reads its position in eight points, and is at war')
await page.screenshot({ path: `${SHOTS}/geo-decisions.png` })
// Overlays.
await page.evaluate(() => window.__gameStore.getState().closeHub())
for (const id of ['hostile', 'friendly', 'alliances', 'partners', 'disputes', 'influence', 'tensions']) {
  await page.selectOption('#map-layer', id)
  await page.waitForTimeout(250)
  const focus = await page.locator('.map-legend-focus').count()
  check(await page.locator('.map-legend-layer').isVisible() && (focus === 1) === !['disputes', 'tensions'].includes(id), `overlay "${id}" with its legend`)
  await page.screenshot({ path: `${SHOTS}/geo-map-${id}.png` })
}
const phone = await start({ viewport: { width: 390, height: 844 }, isMobile: true })
await phone.evaluate(() => window.__gameStore.getState().openHub('geo'))
for (const [t, sel, shot] of [['The world', '.geo-world-grid', 'world'], ['Two countries', '.geo-two', 'pair'], ['Governments and decisions', '.geo-decisions', 'decisions']]) {
  await tab(phone, t)
  await phone.waitForSelector(sel)
  const over = await phone.evaluate(() => Math.max(0, ...[...document.querySelectorAll('.hub-sys .hub-card, .hub-sys .geo-line, .hub-sys .geo-bar, .hub-subtabs')].map((e) => e.getBoundingClientRect().right - window.innerWidth)))
  check(over <= 1, `phone: nothing sticks out in "${t}" (${Math.round(over)}px)`)
  await phone.screenshot({ path: `${SHOTS}/geo-phone-${shot}.png` })
}
check(errors.length === 0, `no page errors ${errors.join(' | ').slice(0, 300)}`)
await browser.close()
process.exit(failures ? 1 : 0)
