// Browser check of the General Assembly hall: desks, delegations, debates,
// votes, the voting map, the Security Council, and a reload.
//   node scripts/smoke-test-un-hall.mjs [baseUrl] [screenshotDir]
import { chromium } from 'playwright'
const BASE = process.argv[2] ?? 'http://localhost:5173'
const SHOTS = process.argv[3]
let failures = 0
const check = (ok, msg) => { console.log(`${ok ? '[ok]' : '[FAIL]'} ${msg}`); if (!ok) failures++ }
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
page.setDefaultTimeout(20000)
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))
page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|Local AI model/.test(m.text())) errors.push(m.text().slice(0, 200)) })
const shot = (n) => (SHOTS ? page.screenshot({ path: `${SHOTS}/${n}.png` }) : null)
const idle = async () => { await page.waitForTimeout(80); await page.waitForFunction(() => !window.__gameStore.getState().busy, null, { timeout: 60000 }) }
const un = (fn, arg) => page.evaluate(([f, a]) => new Function('w', 'a', `return (${f})(w, a)`)(window.__gameStore.getState().worldState, a), [fn.toString(), arg])
const press = async (name) => { await page.locator(`.un-main button:text-is("${name}")`).first().click(); await idle() }
const goPage = (name) => page.click(`.un-page:has-text("${name}")`)

await page.goto(`${BASE}/play`)
await page.waitForSelector('text=HISTORY AWAITS', { timeout: 60000 })
await page.fill('.country-search', 'France')
await page.dblclick('.entity-picker-row:has-text("France")')
await page.waitForSelector('.top-bar', { timeout: 60000 })
await page.evaluate(() => window.__gameStore.getState().setAutoAdvanceDays(0))

// The hall and its desks.
const opening = await page.evaluate(async () => {
  const t = performance.now()
  document.querySelector('.topbar-un').click()
  while (document.querySelectorAll('.desk').length < 100) await new Promise((r) => requestAnimationFrame(r))
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
  return performance.now() - t
})
check(opening < 1500, `the hall opens quickly (${Math.round(opening)} ms)`)
const desks = await page.evaluate(() => {
  const all = [...document.querySelectorAll('.desk')]
  const box = all.map((d) => d.getBoundingClientRect())
  let over = 0
  for (let i = 0; i < box.length; i++) for (let j = i + 1; j < box.length; j++) if (Math.min(box[i].right, box[j].right) - Math.max(box[i].left, box[j].left) > 1 && Math.min(box[i].bottom, box[j].bottom) - Math.max(box[i].top, box[j].top) > 1) over++
  const w = window.__gameStore.getState().worldState
  const ids = new Set(all.map((d) => d.dataset.id))
  return { n: all.length, ids: ids.size, missing: Object.keys(w.entities).filter((id) => !ids.has(id)), over, unnamed: all.filter((d) => d.querySelector('.desk-name').textContent !== w.entities[d.dataset.id].name).length, noFlag: all.filter((d) => getComputedStyle(d.querySelector('.fi')).backgroundImage === 'none').map((d) => d.dataset.id) }
})
check(desks.n === desks.ids && !desks.missing.length, `every country has one desk (${desks.n}, missing ${desks.missing.length})`)
check(!desks.over, `no two desks overlap (${desks.over})`)
check(!desks.unnamed && !desks.noFlag.length, `every desk has its name and flag (${desks.noFlag.join(', ') || 'all'})`)
const off = await page.evaluate(() => { const v = document.querySelector('.hall-view').getBoundingClientRect(); const r = document.querySelector('.rostrum').getBoundingClientRect(); return Math.abs((v.left + v.right) / 2 - (r.left + r.right) / 2) })
check(off < 25, `the podium is in the middle of the first view (${Math.round(off)} px off)`)
await shot('hall-open')

// A delegation.
await page.fill('.hall-tools input', 'Germany')
await page.waitForSelector('.dg h3')
await page.waitForTimeout(700)
const card = await page.locator('.dg').innerText()
check(['Germany', 'Ambassador', 'Head of state', 'Head of government', 'Foreign minister', 'Government', 'Relations with us', 'Alliances', 'NATO', 'Full country profile', 'Recent statements'].every((x) => card.includes(x)), 'a delegation shows its people, government, relations, alliances and statements')
await page.click('.dg-head .chat-x')
await page.click('button:text-is("Podium")')
await page.waitForTimeout(700)
await page.locator('.desk[data-id="LTU"]').click()
check(/Lithuania/.test(await page.locator('.dg h3').innerText()), 'clicking a desk opens its delegation')
await page.click('.dg-head .chat-x')

// Our own meeting.
await goPage('Meetings')
await page.click('.kinds button:has-text("Climate change")')
await press('Open the meeting')
await page.waitForSelector('.hall')
check(/climate/i.test(await page.locator('.screen-title').innerText()), 'our climate conference opens in the hall')
await press('Next speaker')
await press('Next speaker')
const spoke = await un((w) => w.sim.order.un.sessions.at(-1).speeches.map((x) => ({ id: x.countryId, text: x.text, speaker: x.speaker })))
check(spoke.length === 2 && spoke[0].text !== spoke[1].text, `two countries speak, in different words (${spoke.map((x) => x.id).join(', ')})`)
const screen = await page.locator('.screen').innerText()
check(screen.includes(spoke[1].speaker) && screen.includes(spoke[1].text.slice(0, 40)), 'the speaker and the speech are on the big screen')
check((await page.locator('.desk.t-speaking').getAttribute('data-id')) === spoke[1].id, "the speaker's desk is lit")
await page.fill('.hall-tools input', 'Brazil')
await press('Ask to speak')
check((await un((w) => w.sim.order.un.sessions.at(-1).speeches.at(-1).countryId)) === 'BRA', 'a country we ask takes the podium')
await page.locator('.dg-head .chat-x').click()
await press('Give a speech')
await page.fill('.pr-write textarea', 'France will cut its emissions, and we ask every country here to do the same.')
await press('Speak')
check(/France will cut its emissions/.test(await page.locator('.screen').innerText()), 'our own words are on the big screen')
await shot('hall-debate')

// A resolution, from the draft to the result.
await goPage('Propose a resolution')
await press('Climate action')
const draft = await un((w) => w.sim.order.un.resolutions.find((x) => x.kind === 'climate' && x.passed === null)?.id)
check(!!draft, 'a climate resolution is before the Assembly')
await page.locator('.un-draft').first().click()
await page.locator('.un-body .hub-row:has-text("Change the text") button').first().click()
await idle()
check((await un((w, id) => w.sim.order.un.resolutions.find((x) => x.id === id).amendments?.length, draft)) === 1, 'we can propose a change to the text')
await press('Follow it in the hall')
check((await page.locator('.desk.m-expected').count()) > 150, 'desks show how countries would vote')
await shot('hall-draft')
await press('Call the vote now')
await page.waitForTimeout(700)
check(/Voting/.test(await page.locator('.board-verdict').innerText()), 'the votes come in one after another')
await page.waitForTimeout(3600)
const r = await un((w, id) => { const x = w.sim.order.un.resolutions.find((y) => y.id === id); const n = (v) => Object.values(x.votes).filter((y) => y === v).length; return { yes: n('yes'), no: n('no'), abstain: n('abstain'), absent: x.absent.length, passed: x.passed } }, draft)
const nums = (await page.locator('.board-nums strong').allInnerTexts()).map(Number)
check(JSON.stringify(nums) === JSON.stringify([r.yes, r.no, r.abstain, r.absent]) && nums.reduce((a, b) => a + b) === 193, `the board matches the record: ${nums.join(' / ')} of 193`)
check(new RegExp(r.passed ? '^Adopted' : '^Not adopted').test(await page.locator('.board-verdict').innerText()), `the result is on the board (${r.passed ? 'adopted' : 'not adopted'})`)
await shot('hall-voted')

// The map and the list.
await goPage('World voting map')
await page.waitForSelector('.vm path[data-id="BRA"]')
await page.locator('.vm path[data-id="BRA"]').first().click({ position: { x: 60, y: 60 }, force: true })
check(await page.locator('.dg').isVisible(), 'the voting map opens a delegation')
const drawn = await page.evaluate(() => { const w = window.__gameStore.getState().worldState; const on = new Set([...document.querySelectorAll('.vm [data-id]')].map((x) => x.dataset.id)); return Object.keys(w.entities).filter((id) => !on.has(id)) })
check(!drawn.length, `every country is on the voting map (missing: ${drawn.join(', ') || 'none'})`)
await goPage('Country delegations')
check((await page.locator('.dl-row').count()) === desks.n, 'the list has every delegation')

// The Security Council.
await goPage('Meetings')
await page.click('.kinds button:has-text("Emergency meeting")')
await page.locator('.un-body .hub-picker-btn').first().click()
await page.fill('.hub-picker-pop input', 'Ukraine')
await page.click('.hub-picker-list button:has-text("Ukraine")')
await press('Open the meeting')
await page.waitForSelector('.cs')
check((await page.locator('.cs-seat:not(.guest)').count()) === 15 && (await page.locator('.cs-seat:has-text("veto")').count()) === 5, 'the Council chamber has 15 seats, five with a veto')
await press('Next speaker')
check((await page.locator('.screen-who').count()) === 1, 'a member speaks in the Council')
await page.evaluate(() => window.__gameStore.getState().submitCommand('propose a UN resolution for sanctions against Russia'))
await idle()
const council = await un((w) => w.sim.order.un.resolutions.find((x) => x.council && x.passed === null)?.id)
await page.locator('.un-draft').first().click()
await press('Follow it in the hall')
await press('Call the vote now')
await page.waitForTimeout(4200)
const vetoed = await un((w, id) => w.sim.order.un.resolutions.find((x) => x.id === id).vetoedBy, council)
check(vetoed.includes('RUS') && /Vetoed by.*Russia/.test(await page.locator('.board-verdict').innerText()), `Russia vetoes sanctions on itself (${vetoed.join(', ')})`)
await shot('council-voted')

// Everything is still there after a reload.
const before = await un((w) => JSON.stringify([w.sim.order.un.sessions, w.sim.order.un.resolutions]))
await page.waitForTimeout(1500)
await page.reload()
await page.waitForFunction(() => window.__gameStore, null, { timeout: 60000 })
if (!(await page.waitForSelector('.top-bar', { timeout: 8000 }).catch(() => null))) {
  await page.locator('.save-card:has-text("Autosave") button:has-text("Load game")').click()
  await page.waitForSelector('.top-bar')
}
check((await un((w) => JSON.stringify([w.sim.order.un.sessions, w.sim.order.un.resolutions]))) === before, 'meetings, speeches and votes survive a reload')
await page.click('.topbar-un')
await page.waitForSelector('.desk')
check((await page.locator('.desk').count()) === desks.n, 'the hall opens again after a reload')
await page.locator('.desk[data-id="LTU"]').click()
await page.click('button:text-is("Full country profile")')
check(!(await page.locator('.un-window').count()), 'the country profile opens on the map')

check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join(' | ')}` : ''}`)
await browser.close()
console.log(failures ? `${failures} FAILED` : 'all ok')
process.exit(failures ? 1 : 0)
