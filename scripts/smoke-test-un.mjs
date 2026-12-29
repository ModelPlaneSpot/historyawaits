// Browser check of the United Nations button and window in the top bar.
//   node scripts/smoke-test-un.mjs [baseUrl] [screenshotDir]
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
const store = (fn) => page.evaluate((f) => new Function('s', `return (${f})(s)`)(window.__gameStore.getState()), fn.toString())
const idle = () => page.waitForFunction(() => !window.__gameStore.getState().busy, null, { timeout: 60000 })

await page.goto(`${BASE}/play`)
await page.waitForSelector('text=HISTORY AWAITS', { timeout: 60000 })
await page.fill('.country-search', 'France')
await page.dblclick('.entity-picker-row:has-text("France")')
await page.waitForSelector('.top-bar', { timeout: 60000 })
await page.evaluate(() => window.__gameStore.getState().setAutoAdvanceDays(0))

// The button sits next to International Chat and opens the window.
check(await page.locator('.top-bar .topbar-un').isVisible(), 'the United Nations button is in the top bar')
await page.click('.topbar-un')
await page.waitForSelector('.un-window')
check(/Permanent, with veto/.test(await page.locator('.un-seat').innerText()), 'France is shown as a permanent member')
check((await page.locator('.un-page').count()) === 9, 'nine pages, the hall included')
check(await page.locator('.hall').isVisible(), 'the assembly hall opens first')
await shot('un-open')

// The Security Council page.
await page.click('.un-page:has-text("Security Council")')
const chips = await page.locator('.cs-seat:not(.guest)').count()
check(chips === 15, `the Council has 15 members (${chips})`)

// Proposing a resolution keeps the window open and shows the answer.
await page.click('.un-page:has-text("Propose a resolution")')
await page.click('.un-body .hub-picker-btn')
await page.fill('.un-body .hub-picker-pop input', 'Iran')
await page.click('.un-body .hub-picker-list button:text-is("Iran")')
await page.click('.un-body button:text-is("Sanctions")')
await idle()
await page.waitForSelector('.un-reply')
const reply = await page.locator('.un-reply').innerText()
check(/Security Council/.test(reply) && /vote is on/.test(reply), `the window shows the answer: "${reply.slice(0, 90)}…"`)
check(await page.locator('.un-window').isVisible(), 'the window stays open after the order')
const drafts = await page.locator('.un-draft').count()
check(drafts >= 1, `the draft is listed in the sidebar (${drafts})`)
await shot('un-proposed')

// A draft page: vote and lobby.
await page.locator('.un-draft').first().click()
check(/Sanctions against Iran/.test(await page.locator('.un-head h3').innerText()), 'a draft opens on its own page')
await page.click('.un-body button:text-is("Ask for yes") >> nth=0')
await idle()
await page.waitForSelector('.un-reply')
check((await page.locator('.un-reply').innerText()).length > 10, 'lobbying answers in the window')
await shot('un-draft')

// A draft by another government waits for our vote: the badge.
await page.evaluate(() => {
  const s = window.__gameStore.getState()
  const w = structuredClone(s.worldState)
  w.sim.order.un.resolutions.push({ id: 'UNR-T1', no: 0, kind: 'humanitarian', council: false, proposerId: 'DEU', subjectIds: ['YEM'], title: 'Emergency aid for Yemen', why: 'A test', turn: w.turn, voteTurn: w.turn + 20, pledges: { DEU: 'yes' }, votes: {}, passed: null, vetoedBy: [], effect: null })
  window.__gameStore.setState({ worldState: w })
})
await page.keyboard.press('Escape')
check(!(await page.locator('.un-window').count()), 'Escape closes the window')
const badge = await page.locator('.topbar-un .chat-badge').innerText().catch(() => '')
check(badge === '1', `the button counts votes waiting for us (${badge || 'none'})`)
await page.click('.topbar-un')
check((await page.locator('.un-draft.unread').count()) === 1, 'the draft waiting for us stands out in the sidebar')

// Voting from the window (on our own draft, which the simulation knows).
await page.locator('.un-draft:has-text("Sanctions against Iran")').click()
await page.click('.un-body button:text-is("Abstain")')
await idle()
check((await store((s) => s.worldState.sim.order.un.resolutions.find((x) => x.title === 'Sanctions against Iran')?.pledges.FRA)) === 'abstain', 'voting from the window records our vote')
check(/abstain/.test(await page.locator('.un-reply').innerText()), 'the vote is confirmed in the window')

// Clicking a country flies the map there and closes the window.
await page.click('.un-page:has-text("Security Council")')
await page.locator('.un-aside .hub-chip').first().click()
check(!(await page.locator('.un-window').count()), 'a country chip closes the window and shows the map')

// Typed commands.
await page.fill('.command-input-row textarea, .command-input-row input', 'open the UN')
await page.keyboard.press('Enter')
check(await page.locator('.un-window').isVisible().catch(() => false), '"open the UN" opens the window')
await page.keyboard.press('Escape')

// International Chat and the UN replace each other.
await page.click('.topbar-un')
await page.evaluate(() => window.__gameStore.getState().openChats())
check((await page.locator('.chat-window').count()) === 1 && !(await page.locator('.un-window').count()), 'opening Chat closes the UN window')
await page.keyboard.press('Escape')

// Phone-sized window.
await page.setViewportSize({ width: 390, height: 800 })
await page.waitForTimeout(300)
check(await page.locator('.topbar-un').isVisible(), 'the button stays on a phone-sized window')
await page.click('.topbar-un')
check(await page.locator('.hall-view').isVisible(), 'the hall opens on a phone')
await page.click('.un-head .chat-back')
await page.click('.un-page:has-text("Past votes")')
check(await page.locator('.un-head h3').isVisible(), 'pages open full-screen on a phone')
await page.click('.un-head .chat-back')
check(await page.locator('.un-page').first().isVisible(), 'Back returns to the list of pages')
await shot('un-phone')

check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join(' | ')}` : ''}`)
await browser.close()
console.log(failures ? `${failures} FAILED` : 'all ok')
process.exit(failures ? 1 : 0)
