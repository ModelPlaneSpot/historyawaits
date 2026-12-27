// Browser check of International Chat: private and group conversations,
// proposals, saving, turns, and a phone-sized window.
//   node scripts/smoke-test-chat.mjs [baseUrl] [screenshotDir]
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
const world = (fn, arg) => page.evaluate(([f, a]) => new Function('w', 'a', `return (${f})(w, a)`)(window.__gameStore.getState().worldState, a), [fn.toString(), arg])
const idle = () => page.waitForFunction(() => !window.__gameStore.getState().busy, null, { timeout: 60000 })
const say = async (text) => { const n = await page.locator('.chat-row:not(.mine)').count(); await page.fill('.chat-input textarea', text); await page.click('.chat-input button[type=submit]'); await page.waitForFunction((k) => document.querySelectorAll('.chat-row:not(.mine)').length > k, n, { timeout: 30000 }); await idle(); return (await page.locator('.chat-row:not(.mine)').allInnerTexts()).slice(n) }
const pick = async (name) => { await page.fill('.chat-new-tools input', name); await page.locator('.chat-pick', { has: page.locator(`strong:text-is("${name}")`) }).click() }

await page.goto(`${BASE}/play`)
await page.waitForSelector('text=HISTORY AWAITS', { timeout: 60000 })
await page.fill('.country-search', 'Italy')
await page.dblclick('.entity-picker-row:has-text("Italy")')
await page.waitForSelector('.top-bar', { timeout: 60000 })
await page.evaluate(() => window.__gameStore.getState().setAutoAdvanceDays(0))

// The country selection.
await page.click('.topbar-chat')
await page.waitForSelector('.chat-window')
await shot('chat-start')
await page.click('.chat-new-btn')
const all = await page.locator('.chat-pick').count()
check(all >= 190, `every other government can be chosen (${all})`)
await page.click('.chat-new-tools button:text-is("Select all")')
check((await page.locator('.chat-chosen').count()) === all, 'Select all has no limit')
await page.click('.chat-new-tools button:text-is("Clear")')
check(await page.locator('.chat-new-foot .primary').isDisabled(), 'Create Chat waits for a selection')
for (const n of ['Germany', 'France', 'China', 'Russia', 'United States', 'Ukraine', 'Poland', 'Iran', 'Japan', 'Brazil', 'India', 'Türkiye', 'Egypt']) await pick(n)
await page.click('.chat-chosen button[aria-label="Remove Egypt"]')
check(/^12 countries/.test(await page.locator('.chat-new-chosen h4').innerText()), 'the counter follows the selection')
await page.fill('.chat-new-tools input', '')
await shot('chat-new')
check((await world((w) => Object.keys(w.sim.chats ?? {}).length)) === 0, 'nothing exists before Create Chat')
await page.click('.chat-new-foot .primary')
await page.waitForSelector('.chat-input textarea')
await idle()

// A crisis discussed with twelve governments.
const a = await say('What is your position on the war between Russia and Ukraine?')
check(a.length >= 3 && a.some((x) => /^Ukraine/.test(x)) && a.some((x) => /^Russia/.test(x)), `${a.length} governments answer, the parties among them`)
await say('Russia is responsible for this war. We should all put pressure on Russia.')
const de = await say('Germany, what do you think we should do?')
check(/^Germany/.test(de[0]), `Germany answers when asked: ${de[0].replace(/\n/g, ' ').slice(0, 160)}`)
await shot('chat-group')

// A formal proposal to everyone.
await page.click('.chat-action-btn')
await page.waitForSelector('.chat-actions-grid')
await shot('chat-actions')
await page.click('.chat-actions-grid button:has-text("Economic partnership")')
await page.locator('.chat-form select').first().selectOption('trade')
await shot('chat-form')
await page.click('.chat-form-foot .primary')
await page.waitForSelector('.chat-proposal')
await idle()
const deal = await world((w) => { const p = Object.values(w.sim.chats)[0].proposals.at(-1); const signed = (id) => Object.values(w.treaties).some((t) => t.active && t.type === 'trade_agreement' && t.memberIds.length === 2 && t.memberIds.includes('ITA') && t.memberIds.includes(id)); return Object.entries(p.answers).map(([id, x]) => [id, x.answer, signed(id)]) })
check(new Set(deal.map((x) => x[1])).size > 1, `each answers for itself: ${deal.map((x) => `${x[0]} ${x[1]}`).join(', ')}`)
check(deal.every((x) => (x[1] === 'accept') === x[2]), 'treaties exist exactly with those who accepted')
await page.locator('.chat-proposal').last().scrollIntoViewIfNeeded()
await shot('chat-proposal')
const terms = page.locator('.chat-proposal button:has-text("Accept terms")').first()
if (await terms.count()) { const n = deal.filter((x) => x[2]).length; await terms.click(); await idle(); const now = await world((w) => Object.values(w.treaties).filter((t) => t.active && t.type === 'trade_agreement' && t.memberIds.length === 2 && t.memberIds.includes('ITA')).length); check(now === n + 1, 'accepting the other terms signs one more treaty') }

// Rename, and the same conversation after a reload of the page.
await page.click('.chat-head-tools button:text-is("Rename")')
await page.fill('.chat-head-text input', 'Rome crisis group')
await page.press('.chat-head-text input', 'Enter')
await idle()
const count = await world((w) => Object.values(w.sim.chats)[0].messages.length)

// A private conversation with a group that is not a state.
await page.click('.chat-new-btn')
await pick('Hamas')
await page.click('.chat-new-foot .primary')
await page.waitForSelector('.chat-head h2:text-is("Hamas")')
await idle()
const ham = await say('We propose a ceasefire.')
check(ham[0].length > 10 && /Gaza Strip/.test(await page.locator('.chat-head').innerText()), `Hamas answers: ${ham[0].replace(/\n/g, ' ').slice(0, 110)}`)
await page.keyboard.press('Escape')
check((await page.locator('.chat-window').count()) === 0, 'Escape closes the window')

// Typed in the command bar.
await page.fill('.command-input-row input', 'open talks with brazil')
await page.press('.command-input-row input', 'Enter')
await page.waitForSelector('.chat-head h2:text-is("Brazil")', { timeout: 15000 })
await page.click('.chat-close')

// Months go by; governments write on their own.
await page.evaluate(() => window.__gameStore.getState().submitCommand('set military spending to 6 percent of GDP'))
await idle()
await page.evaluate(() => window.__gameStore.getState().pendingCommand && window.__gameStore.getState().confirmPendingCommand())
await idle()
let unread = 0
for (let i = 0; i < 12 && !unread; i++) {
  await page.evaluate(() => { window.__gameStore.getState().setTurnLengthDays(30); return window.__gameStore.getState().endTurn() })
  await idle()
  await page.evaluate(() => window.__gameStore.getState().dismissTurnSummary())
  unread = await world((w) => Object.values(w.sim.chats).reduce((x, c) => x + c.unread, 0))
}
check(unread > 0 && (await page.locator('.topbar-chat .chat-badge').innerText()) === String(unread), `foreign governments have written (${unread} unread)`)
if (unread) {
  await page.waitForSelector('.chat-toast', { timeout: 5000 })
  await shot('chat-toast')
  await page.click('.chat-toast-main')
  await page.waitForSelector('.chat-log')
  await page.waitForFunction((u) => Object.values(window.__gameStore.getState().worldState.sim.chats).reduce((x, c) => x + c.unread, 0) < u, unread)
  await shot('chat-incoming')
}
await page.evaluate(() => window.__gameStore.getState().saveNow())
await idle()
await page.reload()
await page.waitForSelector('text=HISTORY AWAITS')
await page.locator('button:has-text("Load"), button:has-text("Continue")').first().click()
await page.waitForSelector('.top-bar', { timeout: 60000 })
const kept = await world((w) => Object.values(w.sim.chats).find((c) => c.title === 'Rome crisis group')?.messages.length ?? 0)
check(kept >= count, `the conversation is there after a reload (${kept} messages)`)

// A phone.
await page.setViewportSize({ width: 390, height: 800 })
check(await page.locator('.topbar-chat').isVisible(), 'the button is there on a phone')
await page.click('.topbar-chat')
await shot('chat-phone-list')
await page.click('.chat-item:has-text("Rome crisis group")')
await page.waitForSelector('.chat-log')
await page.waitForTimeout(300)
const wide = await page.evaluate(() => { const r = document.querySelector('.chat-window'); return r.scrollWidth - r.clientWidth })
check(wide <= 0 && (await page.locator('.chat-input button[type=submit]').isVisible()), 'the conversation fits a phone')
await shot('chat-phone')
await page.click('.chat-back')

// Archive, search and delete.
await page.setViewportSize({ width: 1440, height: 900 })
await page.fill('.chat-side input', 'Rome crisis')
check((await page.locator('.chat-item').count()) === 1, 'search finds the conversation')
await page.click('.chat-item')
await page.click('.chat-head-tools button:text-is("Archive")')
await idle()
await page.fill('.chat-side input', '')
check((await page.locator('.chat-item:has-text("Rome crisis group")').count()) === 0 && (await page.locator('.chat-archive-btn').count()) === 1, 'archived conversations leave the list')
const treaties = () => world((w) => Object.values(w.treaties).filter((t) => t.active && t.memberIds.includes('ITA')).length)
const before = await treaties()
await page.click('.chat-head-tools button:text-is("Delete")')
await page.click('.chat-confirm .danger')
await page.waitForFunction(() => !Object.values(window.__gameStore.getState().worldState.sim.chats).some((c) => c.title === 'Rome crisis group'))
check((await treaties()) === before, 'deleting it leaves the treaties in force')

check(errors.length === 0, `page errors: ${errors.length ? errors.join(' | ') : 'none'}`)
await browser.close()
process.exit(failures ? 1 : 0)
