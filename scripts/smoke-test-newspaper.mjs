// Browser check of the per-turn newspaper, the map data layers and markers.
//   node scripts/smoke-test-newspaper.mjs [baseUrl]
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
await page.dblclick('.entity-picker-row:has-text("Japan")')
await page.waitForSelector('.top-bar')
await page.waitForSelector('.map-layer-picker select')

// No edition before the first turn.
await page.evaluate(() => window.__gameStore.getState().openHub('newspaper'))
await page.waitForSelector('text=No edition yet')
check(true, 'newspaper tab says no edition before the first turn')
await page.evaluate(() => window.__gameStore.getState().closeHub())

for (let i = 0; i < 3; i++) {
  await page.waitForFunction(() => !window.__gameStore.getState().busy)
  await page.locator('button.primary:has-text("End Turn")').click()
  await page.waitForFunction(() => !window.__gameStore.getState().busy, null, { timeout: 60000 })
  await page.evaluate(() => window.__gameStore.setState({ showTurnSummary: false }))
}
const eds = await page.evaluate(() => window.__gameStore.getState().worldState.sim.editions)
check(eds.length === 3, `one edition per turn (${eds.length})`)
const ed = eds.at(-1)
const hist = await page.evaluate(() => window.__gameStore.getState().worldState.sim.history.map((h) => [h.id, h.turn]))
const turnOf = Object.fromEntries(hist)
check(ed.articles.length > 0 && ed.articles.every((a) => turnOf[a.historyId] > ed.fromTurn && turnOf[a.historyId] <= ed.turn), `the edition's ${ed.articles.length} articles all come from that turn's history`)

await page.evaluate(() => window.__gameStore.getState().openHub('newspaper'))
await page.waitForSelector('.np-lead h2')
check((await page.locator('.np-lead h2').innerText()) === ed.articles[0].headline, 'lead story is the edition\'s first article')
const lead = await page.locator('.np-lead').innerText()
check(/What happened\./.test(lead) && /Reactions\./.test(lead) && /Outlook\./.test(lead), 'lead article has what, reactions and outlook')
const older = page.locator('button:has-text("Older")')
await older.click()
check((await page.locator('.np-date').innerText()).includes('Edition of'), 'older editions can be read')
await page.screenshot({ path: 'test-results/newspaper-tab.png' })
const chip = page.locator('.np-lead .hub-chip').first()
if (await chip.count()) {
  const name = (await chip.innerText()).trim()
  await chip.click()
  await page.waitForTimeout(400)
  const sel = await page.evaluate(() => window.__gameStore.getState().selectedEntityId)
  const selName = await page.evaluate((id) => window.__gameStore.getState().worldState.entities[id]?.name, sel)
  check(selName === name && (await page.evaluate(() => window.__gameStore.getState().hubTab)) == null, `country link selects ${name} on the map`)
} else check(true, 'lead story has no country to link')
await page.evaluate(() => window.__gameStore.getState().closeHub?.())

// Map layers.
const pixel = () => page.evaluate(() => {
  const c = document.querySelector('.map-view canvas')
  const ctx = c.getContext('2d')
  const d = ctx.getImageData(0, 0, c.width, c.height).data
  let h = 0
  for (let i = 0; i < d.length; i += 4 * 997) h = (h * 31 + d[i] + d[i + 1] * 7 + d[i + 2] * 13) >>> 0
  return h
})
await page.waitForTimeout(2500)
const before = await pixel()
for (const layer of ['economy', 'relations', 'crises', 'population']) {
  await page.selectOption('.map-layer-picker select', layer)
  await page.waitForTimeout(250)
  check((await pixel()) !== before && (await page.locator('.map-legend-layer').count()) === 1, `${layer} layer repaints the map and shows its legend`)
}
await page.selectOption('.map-layer-picker select', 'economy')
await page.waitForTimeout(250)
await page.screenshot({ path: 'test-results/map-economy-layer.png' })
await page.selectOption('.map-layer-picker select', 'political')
await page.waitForTimeout(250)
check((await pixel()) === before && (await page.locator('.map-legend-layer').count()) === 0, 'political layer restores the normal map')

check(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`)
await browser.close()
console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed')
process.exit(failures ? 1 : 0)
