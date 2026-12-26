// Browser check of talks, annexation, build-ups and saving.
//   node scripts/smoke-test-statecraft.mjs [baseUrl] [screenshotDir]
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
const world = (fn, arg) => page.evaluate(([f, a]) => new Function('w', 'a', `return (${f})(w, a)`)(window.__gameStore.getState().worldState, a), [fn.toString(), arg])
const idle = () => page.waitForFunction(() => !window.__gameStore.getState().busy, null, { timeout: 60000 })
const order = async (text) => { await idle(); await page.evaluate((t) => window.__gameStore.getState().submitCommand(t), text); await idle(); await page.evaluate(() => window.__gameStore.getState().pendingCommand && window.__gameStore.getState().confirmPendingCommand()); await idle() }

await page.goto(`${BASE}/play`)
await page.waitForSelector('text=HISTORY AWAITS')
await page.dblclick('.entity-picker-row:has-text("Germany")')
await page.waitForSelector('.top-bar')
await page.evaluate(() => window.__gameStore.getState().setAutoAdvanceDays(0))

// Talking to Austria.
await page.evaluate(() => window.__gameStore.getState().selectEntity('AUT'))
await page.click('.cp-talk')
await page.waitForSelector('.talk-panel')
const head = await page.locator('.talk-panel').innerText()
check(/Austria/.test(head) && /democracy/.test(head) && /Relationship/i.test(head) && /threat/i.test(head), 'the window names the country, its leader and government, relationship and threat')
check((await page.locator('.talk-panel .fi-at').count()) === 1, 'it shows the flag')
await page.click('.talk-topics button:has-text("mutual defence agreement")')
const say = async (text) => { if (text) await page.fill('.talk-panel input', text); const n = await page.locator('.talk-panel .advisor-message.assistant').count(); await page.click('.talk-panel button[type=submit]'); await page.waitForFunction((k) => document.querySelectorAll('.talk-panel .advisor-message.assistant').length > k, n); await idle(); return page.locator('.talk-panel .advisor-message.assistant').last().innerText() }
const pact = () => world((w) => Object.values(w.treaties).some((t) => t.active && t.type === 'defense_pact' && t.memberIds.length === 2 && t.memberIds.includes('DEU') && t.memberIds.includes('AUT')))
const first = await say()
check(/sovereignty/.test(first) && !(await pact()), `Austria names conditions: "${first.slice(0, 120)}"`)
await say('We accept parliamentary oversight but request permanent joint military planning.')
await shot('talk')
await page.click('.talk-open button:has-text("Accept")')
await page.waitForSelector('.talk-record')
await idle()
check(await pact(), 'accepting creates the treaty in the game data')
const no = await (async () => { await page.evaluate(() => window.__gameStore.getState().openTalk('RUS')); return say('We propose a mutual defense agreement.') })()
check(!/signed/.test(no), `Russia refuses: "${no.slice(0, 120)}"`)
await page.keyboard.press('Escape')
check((await page.locator('.talk-panel').count()) === 0, 'Escape closes the window')

// A build-up.
await order('set military spending to 6 percent of GDP')
const news = await world((w) => w.news.filter((n) => /Defence|Rearmament|Readiness|Military Expansion/.test(n.headline)).map((n) => n.headline))
check(news.length >= 4, `other countries answer the build-up: ${news.slice(0, 3).join('; ')}`)

// War, occupation, annexation.
await order('declare war on Switzerland')
for (let i = 0; i < 6; i++) {
  if (await world((w) => Object.values(w.regions).some((r) => r.countryId === 'CHE' && r.controllerId === 'DEU'))) break
  await order('attack Switzerland')
  await page.evaluate(() => window.__gameStore.getState().setTurnLengthDays(30))
  await page.evaluate(() => window.__gameStore.getState().endTurn())
  await idle()
  await page.evaluate(() => window.__gameStore.getState().dismissTurnSummary())
}
const land = await world((w) => Object.values(w.regions).filter((r) => r.countryId === 'CHE' && r.controllerId === 'DEU').map((r) => r.id))
check(land.length > 0, `${land.length} Swiss regions are occupied`)
await page.evaluate((id) => window.__gameStore.getState().selectRegionAndEntity(id, 'DEU'), land[0])
check(/Occupied/.test(await page.locator('.region-panel').innerText()), 'the region panel says occupied, not annexed')
await shot('occupied')
await page.click('.region-actions button.primary')
await page.waitForFunction(() => !window.__gameStore.getState().busy)
await page.evaluate(() => window.__gameStore.getState().pendingCommand && window.__gameStore.getState().confirmPendingCommand())
await page.waitForFunction((id) => window.__gameStore.getState().worldState.regions[id].countryId === 'DEU', land[0], { timeout: 20000 })
await idle()
const r = await world((w, id) => w.regions[id], land[0])
check(r.controllerId === 'DEU' && !r.disputed && r.contestedByIds.length === 0, 'annexed: German by law, no contested marker left')
check(/Annexed/.test(await page.locator('.region-panel').innerText()) && /Ownership history/i.test(await page.locator('.region-panel').innerText()), 'the panel shows the new status and the ownership history')
await shot('annexed')
await page.evaluate(() => window.__gameStore.getState().openHub('diplomacy'))
await page.waitForSelector('text=Relations and threats')
const hub = await page.locator('.hub-card').allInnerTexts()
for (const t of ['Standing in the world', 'Treaties in force', 'Negotiation record', 'Ownership history']) check(hub.some((x) => x.toLowerCase().includes(t.toLowerCase())), `the Diplomacy page shows "${t}"`)
check(!hub.some((x) => /NaN|undefined/.test(x)), 'no broken values on the page')
await shot('hub')
await page.evaluate(() => window.__gameStore.getState().closeHub())

// Save, reload the page, load.
await idle()
await page.evaluate(() => window.__gameStore.getState().saveNow())
const key = (w) => JSON.stringify([Object.keys(w.treaties), Object.values(w.regions).filter((x) => x.countryId !== x.controllerId || x.acquired).map((x) => [x.id, x.countryId]), w.sim.talks, w.sim.ownership, Object.values(w.wars).map((x) => [x.id, x.active, x.warScore])])
const before = await world(key)
await page.reload()
await page.waitForSelector('text=HISTORY AWAITS')
await page.evaluate(async () => { const g = window.__gameStore.getState(); await g.refreshSaves(); await g.continueFromSave(window.__gameStore.getState().saves[0].id) })
await page.waitForSelector('.top-bar')
check((await world(key)) === before, 'after reloading, treaties, land, wars and talks are the same')
check(errors.length === 0, `no page errors ${errors.slice(0, 2).join(' | ')}`)
await browser.close()
console.log(failures ? `${failures} failed` : 'all passed')
process.exit(failures ? 1 : 0)
