// The /starter action library inside the command chat: opening it, browsing,
// target selection, real simulation effects, edited instructions, history
// persistence and the phone layout.
//   node scripts/smoke-test-action-library.mjs [baseUrl]
import { chromium } from 'playwright'
import fs from 'node:fs'

const baseUrl = process.argv[2] ?? 'http://localhost:5173'
const browser = await chromium.launch()
fs.mkdirSync('.smoke-screens', { recursive: true })
let failed = false
const check = (ok, msg) => {
  if (!ok) failed = true
  console.log(`[${ok ? 'ok' : 'FAIL'}] ${msg}`)
}
const errors = []
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
page.on('pageerror', (e) => errors.push(String(e)))
const ws = () => page.evaluate(() => window.__gameStore.getState().worldState)

await page.goto(`${baseUrl}/play`)
await page.waitForSelector('text=HISTORY AWAITS', { timeout: 20000 })
await page.dblclick('.entity-picker-row:has-text("United States")')
await page.waitForSelector('.top-bar', { timeout: 20000 })
// Order-by-order tests: no automatic time passing (smoke-test-turn-camera covers that).
await page.evaluate(() => window.__gameStore.getState().setAutoAdvanceDays(0))
const chat = page.locator('.command-input-row input')

// 1. Opening: "/" alone, "/starter", the button.
await chat.fill('/')
await page.waitForSelector('.action-library', { timeout: 5000 })
check(true, 'typing "/" opens the action library')
const count = await page.locator('.al-item').count()
const tabText = (await page.textContent('.al-tabs')).replace(/\s+/g, ' ')
check(count === 50 && /Government 10/.test(tabText) && /International Actions 10/.test(tabText), `50 actions, category counts shown (${tabText.slice(0, 120)})`)
await page.keyboard.press('Escape')
check((await page.$('.action-library')) === null, 'Escape closes it')
await chat.fill('/starter')
await chat.press('Enter')
await page.waitForSelector('.action-library', { timeout: 5000 })
check(true, '"/starter" + Enter opens it')
await page.click('.al-header .advisor-close')
await page.click('.library-button')
await page.waitForSelector('.action-library', { timeout: 5000 })
check(true, 'the Actions button next to the chat opens it')

// 2. Browsing: category tab, search, favorites.
await page.click('.al-tab:has-text("Military")')
check((await page.locator('.al-item').count()) === 10, 'Military tab shows its 10 actions')
await page.fill('.al-search', 'loan')
const loanNames = await page.$$eval('.al-item-name', (els) => els.map((e) => e.textContent))
check(loanNames.length === 2 && loanNames.every((n) => /Loan/.test(n)), `search finds loan actions across categories: ${loanNames.join(', ')}`)
await page.fill('.al-search', '')
await page.click('.al-tab:has-text("All")')
await page.locator('.al-item:has-text("Send Military Aid") .al-fav').click()
await page.click('.al-tab:has-text("Favorites")')
check((await page.locator('.al-item').count()) === 1, 'starred action appears under Favorites')
await page.click('.al-tab:has-text("All")')

// 3. Unsupported action is honest.
await page.click('.al-item:has-text("Issue a Diplomatic Ultimatum") .al-item-main')
const basePreview = await page.textContent('.al-detail')
check(/Not simulated yet/.test(basePreview) && (await page.isDisabled('.al-actions button:has-text("Not available yet")')), 'unsupported action is labelled and cannot be executed')

// 4. Sanctions on Venezuela via the target picker (consequential -> confirm).
await page.click('.al-item:has-text("Impose Economic Sanctions") .al-item-main')
const pv = await page.textContent('.al-detail')
check(/Potential consequences/.test(pv) && /Target countries/.test(pv), 'preview shows consequences and target selection')
check(await page.isDisabled('.al-actions button.primary'), 'Execute is disabled until a target is chosen (no automatic target)')
await page.fill('.target-search', 'venez')
await page.click('.target-row:has-text("Venezuela")')
await page.screenshot({ path: '.smoke-screens/library-sanctions.png' })
const instruction = await page.inputValue('.al-instruction')
check(/Impose sanctions on Venezuela/.test(instruction), `instruction generated: "${instruction}"`)
await page.click('.al-actions button.primary')
check((await page.textContent('.al-confirm-note')).includes('confirm'), 'consequential action asks for confirmation')
await page.click('.al-actions button.danger')
await page.waitForFunction(() => !!window.__gameStore.getState().worldState.sanctions['SANC-USA-VEN'], null, { timeout: 10000 })
check(true, 'sanction recorded in the simulation')
const log = await page.textContent('.command-log')
check(/Impose sanctions on Venezuela/.test(log) && /Announces Economic Sanctions Against Venezuela/.test(log), 'instruction and result appear in the chat')

// 5. Military aid moves real equipment.
const before = await ws()
await page.click('.library-button')
await page.click('.al-item:has-text("Send Military Aid") .al-item-main')
await page.fill('.target-search', 'kenya')
await page.click('.target-row:has-text("Kenya")')
await page.fill('.al-field:has-text("Quantity") input', '7')
await page.click('.al-actions button.primary')
await page.waitForFunction((n) => window.__gameStore.getState().worldState.entities.KEN.military.equipment.tanks === n, before.entities.KEN.military.equipment.tanks + 7, { timeout: 10000 })
const after = await ws()
check(after.entities.USA.military.equipment.tanks === before.entities.USA.military.equipment.tanks - 7, 'military aid: 7 tanks moved from the US to Kenya')

// 6. Edited instruction goes through the parser.
await page.click('.library-button')
await page.click('.al-item:has-text("Provide a Foreign Loan") .al-item-main')
await page.fill('.target-search', 'egypt')
await page.click('.target-row:has-text("Egypt")')
await page.fill('.al-instruction', 'lend $3 billion to Egypt over 10 years')
check(/Edited/.test(await page.textContent('.al-hint')), 'editing the instruction switches to parser mode')
const histBefore = (await ws()).actionHistory?.length ?? 0
const egyBefore = (await ws()).entities.EGY.economy.debtToGdpPct
await page.click('.al-actions button.primary')
await page.waitForFunction((n) => (window.__gameStore.getState().worldState.actionHistory?.length ?? 0) > n, histBefore, { timeout: 10000 })
const last = (await ws()).actionHistory.at(-1)
const egyAfter = (await ws()).entities.EGY.economy.debtToGdpPct
check(last.label.startsWith('lend $3 billion') && (egyAfter > egyBefore || /rejected/.test(last.message)), `edited loan instruction executed by the parser: ${last.message.slice(0, 100)}`)

// 7. History, persisted through save + load.
await page.click('.library-button')
await page.click('.al-tab:has-text("History")')
const hist = await page.locator('.al-history-item').count()
check(hist >= 3, `History tab lists ${hist} decisions`)
await page.screenshot({ path: '.smoke-screens/library-history.png' })
await page.keyboard.press('Escape')
await page.evaluate(() => window.__gameStore.getState().saveNow('Library test'))
await page.evaluate(() => window.__gameStore.getState().returnToMenu())
await page.click('.save-card:has-text("Library test") button:has-text("Load game")')
await page.waitForSelector('.top-bar', { timeout: 20000 })
const histAfterLoad = (await ws()).actionHistory?.length ?? 0
check(histAfterLoad === hist, `action history survives save/load (${histAfterLoad})`)
check(!!(await ws()).sanctions['SANC-USA-VEN'], 'sanction survives save/load')

// 8. Existing chat commands still work.
await chat.fill('mobilize 1000 troops')
await chat.press('Enter')
await page
  .waitForFunction(() => /mobilization of 1,000 reservists/.test(document.querySelector('.command-log').textContent), null, { timeout: 10000 })
  .then(() => check(true, 'plain chat commands still work'), () => check(false, 'plain chat commands still work'))

// 9. Desktop screenshot of a preview with a form.
await page.click('.library-button')
await page.click('.al-item:has-text("Mobilize the Armed Forces") .al-item-main')
await page.screenshot({ path: '.smoke-screens/library-mobilize.png' })
await page.close()

// 10. Phone: list and preview one at a time, nothing off screen.
{
  const p = await browser.newPage({ viewport: { width: 390, height: 844 } })
  p.on('pageerror', (e) => errors.push(String(e)))
  await p.goto(`${baseUrl}/play`)
  await p.waitForSelector('text=HISTORY AWAITS', { timeout: 20000 })
  await p.dblclick('.entity-picker-row:has-text("Japan")')
  await p.waitForSelector('.top-bar', { timeout: 20000 })
  await p.click('.library-button')
  await p.waitForSelector('.action-library')
  await p.screenshot({ path: '.smoke-screens/library-390-list.png' })
  await p.click('.al-item:has-text("Sign a Trade Agreement") .al-item-main')
  const listHidden = !(await p.isVisible('.al-list'))
  const overflow = await p.$eval('.action-library', (el) => el.scrollWidth - el.clientWidth)
  await p.screenshot({ path: '.smoke-screens/library-390-detail.png' })
  check(listHidden && overflow <= 0, `phone: detail replaces the list, no horizontal overflow (${overflow}px)`)
  await p.click('.al-back')
  check(await p.isVisible('.al-list'), 'phone: back returns to the list')
  await p.close()
}
check(errors.length === 0, `page errors: ${errors.length ? errors.join(' | ') : 'none'}`)
await browser.close()
process.exit(failed ? 1 : 0)
