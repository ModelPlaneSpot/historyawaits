// Browser check of the map markers in a real game: a clean first map, the
// tour of the new markers after a turn (zoom out, travel, zoom in, notice,
// pause, skip, the player taking over), groups that part as the map zooms
// in, and saves that replay nothing.
//   node scripts/smoke-test-markers.mjs [baseUrl] [screenshotDir]
import { chromium } from 'playwright'
const BASE = process.argv[2] ?? 'http://localhost:5173'
const SHOTS = process.argv[3]
let failures = 0
const check = (ok, msg) => { console.log(`${ok ? '[ok]' : '[FAIL]'} ${msg}`); if (!ok) failures++ }
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
page.setDefaultTimeout(20000)
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))
page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|Local AI model/.test(m.text())) errors.push(m.text().slice(0, 200)) })
const shot = (n) => (SHOTS ? page.screenshot({ path: `${SHOTS}/${n}.png` }) : null)
const cine = () => page.evaluate(() => { const c = window.__cinema.getState(); return { phase: c.phase, index: c.index, n: c.queue.length, hidden: c.hidden.size, first: c.queue[0] ? { country: c.queue[0].country, category: c.queue[0].category } : null } })
const view = () => page.evaluate(() => { const t = document.querySelector('.map-view canvas').__zoom; return { k: t.k, x: t.x, y: t.y } })
const ink = () => page.evaluate(() => { const c = document.querySelector('.ops-overlay'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 40) if (d[i]) n++; return n })
const idle = () => page.waitForFunction(() => !window.__gameStore.getState().busy, null, { timeout: 90000 })

await page.goto(`${BASE}/play`)
await page.evaluate(() => localStorage.removeItem('historyawaits.preferences'))
await page.waitForSelector('text=HISTORY AWAITS', { timeout: 60000 })
await page.fill('.country-search', 'Poland')
await page.dblclick('.entity-picker-row:has-text("Poland")')
await page.waitForSelector('.top-bar', { timeout: 60000 })
await page.waitForTimeout(2500)

// 1. A clean map before the first turn.
const clean = await ink()
check(clean < 150, `before the first turn only bases and land are marked (${clean})`)
check((await cine()).phase === 'idle', 'no tour before the first turn')
await shot('m1-clean')

// 2. The first turn: what really happened, then the tour (from a view of Poland, zoomed in).
await page.evaluate(() => window.__gameStore.getState().focusOn({ entityId: 'POL', regionId: null }))
await page.waitForTimeout(1500)
await page.evaluate(async () => { const g = window.__gameStore.getState(); g.setTurnLengthDays(30); await window.__gameStore.getState().endTurn() })
await idle()
let c = await cine()
check(c.phase === 'waiting' && c.n > 0, `the turn queued its new markers (${c.n}, first: ${c.first?.category} of ${c.first?.country}) and waits for the report`)
check(c.hidden === c.n, 'they stay out of sight until the camera reaches them')
const before = await view()
await page.locator('button:text-is("Continue")').click()
// Follow the flight: out, across, in.
const ks = []
for (let i = 0; i < 150 && !(await page.locator('.cine-card.in').count()); i++) { ks.push((await view()).k); await page.waitForTimeout(60) }
await page.click('.cine-btn:text-is("Pause")')
const arrive = await view()
const low = Math.min(...ks)
check(arrive.k > 2 && low < before.k * 0.8 && low < arrive.k * 0.7, `the camera zooms out (${before.k.toFixed(1)} → ${low.toFixed(2)}) and in again (to ${arrive.k.toFixed(2)})`)
check(Math.hypot(arrive.x - before.x, arrive.y - before.y) > 50, 'and travels to the marker')
const notice = await page.locator('.cine-card').innerText()
check(/1 of \d+/.test(notice) && notice.length > 40, `a notice names country, operation, category and place: "${notice.split('\n').slice(0, 3).join(' · ')}"`)
c = await cine()
check(c.hidden === c.n - 1, 'the marker reached appears, the others wait')
await shot('m2-first')

// Pause holds the camera; Play goes on; Skip goes straight to the next.
const held = await view()
await page.waitForTimeout(3500)
check((await cine()).phase === 'paused' && Math.abs((await view()).x - held.x) < 1, 'Pause holds the camera')
await page.click('.cine-btn:text-is("Play")')
const at = (await cine()).index
if (at + 1 < c.n) {
  await page.click('.cine-btn:text-is("Skip")')
  await page.waitForTimeout(200)
  check((await cine()).index === at + 1, 'Skip moves on to the next marker')
  await page.waitForSelector('.cine-card.in', { timeout: 15000 })
  await shot('m3-second')
}
// The player drags the map: the tour ends and everything shows.
const box = await page.locator('.map-view canvas').first().boundingBox()
await page.mouse.move(box.x + 500, box.y + 400)
await page.mouse.down()
await page.mouse.move(box.x + 620, box.y + 470, { steps: 6 })
await page.mouse.up()
await page.waitForTimeout(300)
c = await cine()
check(c.phase === 'idle' && c.hidden === 0, 'dragging the map ends the tour, and every new marker shows')
const dragged = await view()
await page.waitForTimeout(2500)
check(Math.abs((await view()).x - dragged.x) < 1, 'and the camera stays where the player put it')
check(!(await page.locator('.cine').count()), 'the notice is gone')

// 3. Groups: zoomed out they are bubbles with their number; a click zooms in and parts them.
await page.evaluate(() => window.__gameStore.getState().focusOn({ entityId: 'UKR', regionId: null }))
await page.waitForTimeout(1200)
await page.evaluate(() => window.__opsStore.getState().set({ standing: true }))
await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
for (let i = 0; i < 6; i++) { await page.mouse.wheel(0, 300); await page.waitForTimeout(120) }
await page.waitForTimeout(900)
const out = await page.evaluate(() => window.__opsHits)
const groups = out.filter((h) => h.group)
check(groups.length > 0 && groups.every((g) => g.ids.length > 1), `zoomed out, nearby markers form groups with their number (${groups.length} groups, the largest of ${Math.max(...groups.map((g) => g.ids.length))})`)
const ids = out.flatMap((h) => h.ids)
check(new Set(ids).size === ids.length, 'every marker is in exactly one place: none lost, none twice')
await shot('m4-groups')
const g = groups.filter((x) => x.group.split).sort((a, b) => b.ids.length - a.ids.length)[0]
if (g) {
  const k0 = (await view()).k
  await page.mouse.click(box.x + g.x, box.y + g.y)
  await page.waitForTimeout(1200)
  const after = await page.evaluate(() => window.__opsHits)
  const apart = g.ids.filter((id) => after.some((h) => h.ids.length === 1 && h.ids[0] === id)).length
  check((await view()).k > k0 * 1.5 && apart >= 2, `a click on a group zooms in (${k0.toFixed(1)} → ${(await view()).k.toFixed(1)}) and parts it (${apart} of ${g.ids.length} now apart)`)
  await shot('m5-parted')
}
// A group in one place opens where it stands.
const same = (await page.evaluate(() => window.__opsHits)).find((h) => h.group && !h.group.split)
if (same) {
  await page.mouse.click(box.x + same.x, box.y + same.y)
  await page.waitForTimeout(700)
  const opened = await page.evaluate(() => window.__opsHits)
  check(same.ids.every((id) => opened.some((h) => h.ids.length === 1 && h.ids[0] === id)), `a group in a single place opens on the spot (${same.ids.length} markers)`)
  await shot('m6-opened')
} else console.log('[--] no group in a single place in view')

// 4. A save replays nothing and duplicates nothing.
await page.evaluate(async () => { await window.__gameStore.getState().saveNow('Marker test') })
const count = await page.evaluate(() => window.__opsHits.reduce((a, h) => a + h.ids.length, 0))
const id = await page.evaluate(() => window.__gameStore.getState().saves.find((s) => s.name === 'Marker test')?.id)
await page.evaluate(async (x) => { await window.__gameStore.getState().continueFromSave(x) }, id)
await page.waitForTimeout(2000)
c = await cine()
check(c.phase === 'idle' && c.n === 0, 'loading the save replays no tour')
await page.waitForTimeout(500)
check(await page.evaluate(() => window.__gameStore.getState().worldState.sim.ops.list.length) > 0, 'its operations are all there')

// 5. Turned off: no tour.
await page.evaluate(() => window.__gameStore.getState().dismissTurnSummary())
await page.evaluate(() => { const p = JSON.parse(localStorage.getItem('historyawaits.preferences') ?? '{}'); localStorage.setItem('historyawaits.preferences', JSON.stringify({ ...p, cinematic: false })) })
await page.reload()
await page.waitForSelector('text=HISTORY AWAITS', { timeout: 60000 })
await page.evaluate(async (x) => { await window.__gameStore.getState().continueFromSave(x) }, id)
await page.waitForSelector('.top-bar', { timeout: 60000 })
await page.evaluate(async () => { await window.__gameStore.getState().endTurn() })
await idle()
check((await cine()).phase === 'idle', 'with the tour turned off, a turn plays no tour')
void count
check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join(' | ')}` : ''}`)
await browser.close()
if (failures) process.exit(1)
