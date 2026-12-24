// Main menu: continent filters, search, row selection -> live country preview
// (from the country database), Start button, saved-game cards with Load and
// a Delete confirmation, and layout at desktop / tablet / phone widths.
//   node scripts/smoke-test-main-menu.mjs [baseUrl]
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
await page.goto(`${baseUrl}/play`)
await page.waitForSelector('text=HISTORY AWAITS', { timeout: 20000 })
const total = await page.locator('.entity-picker-row').count()
check(total > 190, `country list has ${total} countries`)
check((await page.textContent('.country-preview')).includes('SELECT A COUNTRY'), 'empty preview: SELECT A COUNTRY')
await page.waitForSelector('.country-preview.empty .mini-map-land', { timeout: 15000 }).then(() => check(true, 'empty preview shows the world silhouette'), () => check(false, 'empty preview world silhouette'))

await page.click('.chip:has-text("Europe")')
const europe = await page.locator('.entity-picker-row').count()
const europeNames = await page.$$eval('.entity-picker-name', (els) => els.map((e) => e.textContent))
check(europe > 40 && europe < 60 && europeNames.includes('France') && !europeNames.includes('Japan'), `Europe filter: ${europe} countries, France in, Japan out`)
await page.click('.chip:has-text("Europe")') // toggle off
check((await page.locator('.entity-picker-row').count()) === total, 'clicking the active filter again shows all')
for (const c of ['Africa', 'Asia', 'North America', 'South America', 'Oceania']) {
  await page.click(`.chip:has-text("${c}")`)
  const n = await page.locator('.entity-picker-row').count()
  check(n > 5, `${c}: ${n} countries`)
}
await page.click('.chip:has-text("All")')

await page.fill('.country-search', 'isr')
await page.click('.entity-picker-row:has-text("Israel")', { position: { x: 300, y: 10 } }) // far right of the row, not the name
await page.waitForSelector('.country-preview-name')
let preview = await page.textContent('.country-preview')
check(preview.includes('Israel') && preview.includes('Jerusalem') && preview.includes('Gadi Eisenkot') && preview.includes('Democracy') && preview.includes('$616.6B') && preview.includes('10.12M'), `preview (whole row clickable): ${preview.slice(0, 160)}`)
check((await page.$('.entity-picker-row.selected:has-text("Israel")')) !== null, 'selected row highlighted')
// Every requested field, from the country database.
const fields = { continent: 'Asia', urban: 'Urban93%', perCapita: '$60,925', growth: '+0.9%', personnel: '170.0Kactive', defence: 'Defence / GDP8.0%', hog: 'Prime Minister of Israel' }
const flat = preview.replace(/\s+/g, '')
for (const [k, v] of Object.entries(fields)) check(flat.includes(v.replace(/\s+/g, '')), `Israel ${k}: ${v}`)
check(!preview.includes('est.'), 'Israel: no estimate tags (all figures published)')
await page.waitForSelector('.mini-map-country', { timeout: 15000 })
check(true, 'mini map highlights the country')
await page.waitForTimeout(400)
await page.screenshot({ path: '.smoke-screens/menu-1440-israel.png' })

await page.fill('.country-search', 'japan')
await page.click('.entity-picker-row:has-text("Japan")')
preview = await page.textContent('.country-preview')
check(preview.includes('Japan') && preview.includes('Tokyo') && !preview.includes('Jerusalem') && !preview.includes('Eisenkot') && !preview.includes('170.0K'), 'preview updates every field to Japan')
await page.fill('.country-search', 'vatican')
await page.click('.entity-picker-row:has-text("Vatican")')
const vat = (await page.textContent('.country-preview')) ?? ''
check(vat.includes('est.') && /Growth\s*No data/.test(vat), 'Vatican: estimates tagged, unknown growth shown as No data')
await page.waitForSelector('.mini-map-dot', { timeout: 5000 }).then(() => check(true, 'tiny country gets a location marker'), () => check(false, 'tiny country marker'))

// Start a game from the preview button, save it, go back to the menu.
await page.fill('.country-search', 'israel')
await page.click('.entity-picker-row:has-text("Israel")')
await page.click('.country-preview-start')
await page.waitForSelector('.top-bar', { timeout: 20000 })
check((await page.textContent('.top-bar')).includes('Israel'), 'Start button starts the game as Israel')
await page.evaluate(() => window.__gameStore.getState().saveNow('My Israel campaign'))
await page.evaluate(() => window.__gameStore.getState().returnToMenu())
await page.waitForSelector('.save-card', { timeout: 10000 })
const cards = await page.locator('.save-card').count()
const named = page.locator('.save-card:has-text("My Israel campaign")')
const cardText = await named.textContent()
check(cards >= 2 && /Israel/.test(cardText) && /January 1, 2027/.test(cardText) && /Year 1 of 100/.test(cardText) && /Saved /.test(cardText), `save card shows country, name, date, year, saved time: ${cardText}`)
check((await page.textContent('.save-card:has-text("Autosave")')).includes('Autosave'), 'autosave still created and listed')
await page.screenshot({ path: '.smoke-screens/menu-1440-saves.png' })

// Delete: cancel keeps it, confirm removes it.
await named.locator('button:has-text("Delete")').click()
await page.waitForSelector('.confirm-dialog')
await page.screenshot({ path: '.smoke-screens/menu-delete-confirm.png' })
await page.click('.confirm-dialog button:has-text("Cancel")')
check((await page.locator('.save-card:has-text("My Israel campaign")').count()) === 1, 'Cancel keeps the save')
await named.locator('button:has-text("Delete")').click()
await page.click('.confirm-dialog button.danger')
await page.waitForFunction(() => !document.body.textContent.includes('My Israel campaign'), null, { timeout: 5000 }).then(() => check(true, 'Confirm deletes the save'), () => check(false, 'Confirm deletes the save'))

// Load the autosave.
await page.click('.save-card:has-text("Autosave") button:has-text("Load game")')
await page.waitForSelector('.top-bar', { timeout: 20000 })
check((await page.textContent('.top-bar')).includes('Israel'), 'Load game continues the autosave')
await page.close()

// Layout at other widths: no horizontal overflow, preview visible.
for (const [w, h] of [[1024, 800], [390, 844]]) {
  const p = await browser.newPage({ viewport: { width: w, height: h } })
  p.on('pageerror', (e) => errors.push(String(e)))
  await p.goto(`${baseUrl}/play`)
  await p.waitForSelector('text=HISTORY AWAITS', { timeout: 20000 })
  await p.click('.entity-picker-row:has-text("Brazil")')
  await p.waitForSelector('.mini-map-country', { timeout: 15000 })
  const overflow = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  check(overflow <= 0, `${w}px: no horizontal overflow (${overflow}px)`)
  await p.waitForTimeout(400)
  await p.screenshot({ path: `.smoke-screens/menu-${w}.png`, fullPage: true })
  await p.close()
}
// Double-click on a not-yet-selected country starts right away (the first
// click selects it and must not shift the list under the cursor).
{
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  p.on('pageerror', (e) => errors.push(String(e)))
  await p.goto(`${baseUrl}/play`)
  await p.waitForSelector('text=HISTORY AWAITS', { timeout: 20000 })
  await p.fill('.country-search', 'kenya')
  await p.dblclick('.entity-picker-row:has-text("Kenya")')
  const started = await p.waitForSelector('.top-bar', { timeout: 20000 }).then(() => true, () => false)
  check(started && (await p.textContent('.top-bar')).includes('Kenya'), 'double-click on a country starts the game')
  await p.close()
}
check(errors.length === 0, `page errors: ${errors.length ? errors.join(' | ') : 'none'}`)
await browser.close()
process.exit(failed ? 1 : 0)
