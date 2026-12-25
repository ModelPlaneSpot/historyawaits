// Gaza and Hamas are one polity (war on either is war on both), separate
// from the Palestinian Authority; vague orders like "advance into Austria"
// invade and push the front at once.
//   node scripts/smoke-test-gaza-advance.mjs [baseUrl]
import { chromium } from 'playwright'

const baseUrl = process.argv[2] ?? 'http://localhost:5173'
const browser = await chromium.launch()
let failed = false
const check = (ok, msg) => {
  if (!ok) failed = true
  console.log(`[${ok ? 'ok' : 'FAIL'}] ${msg}`)
}
const errors = []
async function play(country, orders) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
  page.on('pageerror', (e) => errors.push(String(e)))
  await page.goto(`${baseUrl}/play`)
  await page.waitForSelector('text=HISTORY AWAITS', { timeout: 20000 })
  await page.fill('.country-search', country)
  await page.dblclick(`.entity-picker-row:has-text("${country}")`)
  await page.waitForSelector('.top-bar', { timeout: 20000 })
  const chat = page.locator('.command-input-row input')
  for (const text of orders) {
    await page.waitForFunction(() => !window.__gameStore.getState().busy)
    const n = await page.locator('.dispatch').count()
    await chat.fill(text)
    await chat.press('Enter')
    const confirm = page.locator('.pending-command-row button:has-text("Confirm")')
    await Promise.race([page.waitForFunction((k) => document.querySelectorAll('.dispatch').length > k, n, { timeout: 15000 }), confirm.waitFor({ timeout: 15000 }).then(() => confirm.click())]).catch(() => {})
    await page.waitForFunction((k) => document.querySelectorAll('.dispatch').length > k && !window.__gameStore.getState().busy, n, { timeout: 30000 })
  }
  const ws = await page.evaluate(() => window.__gameStore.getState().worldState)
  const last = await page.locator('.dispatch').last().textContent()
  await page.close()
  return { ws, last }
}

const isr = await play('Israel', ['attack hamas'])
const gazaHeld = ['GAZ-NORTH', 'GAZ-CITY', 'GAZ-DEIR', 'GAZ-KHAN', 'GAZ-RAFAH'].filter((id) => isr.ws.regions[id].controllerId === 'ISR').length
const gazaWar = Object.values(isr.ws.wars).find((w) => w.active && w.defenderIds.includes('GAZ'))
const gazaAssault = Object.values(gazaWar?.front?.progress ?? {}).some((p) => p.by === 'ISR' && p.pct > 0)
check(!!gazaWar && gazaHeld < 5 && (gazaHeld >= 1 || gazaAssault), `"attack hamas" is war on Gaza, fought governorate by governorate (${gazaHeld} of 5 held, assault under way: ${gazaAssault}): ${isr.last.slice(0, 160)}`)
check(isr.ws.regions['PSE-WBK'].controllerId === 'PSE' && !Object.values(isr.ws.wars).some((w) => w.active && [...w.attackerIds, ...w.defenderIds].includes('PSE')), 'the Palestinian Authority (West Bank) is a separate territory, untouched and not at war')

const deu = await play('Germany', ['advance into austria', 'push deeper into austria', 'advance into austria'])
const war = Object.values(deu.ws.wars).find((w) => w.defenderIds.includes('AUT'))
const held = Object.values(deu.ws.regions).filter((r) => r.countryId === 'AUT' && r.controllerId === 'DEU').length
const assaults = Object.values(war.front?.progress ?? {}).filter((p) => p.by === 'DEU').length
check(war.active && held + assaults >= 2 && held < 9, `three vague "advance into Austria" orders: Germany holds ${held} Austrian regions and is attacking ${assaults} more, in stages`)
check(errors.length === 0, `page errors: ${errors.length ? errors.join(' | ') : 'none'}`)
await browser.close()
process.exit(failed ? 1 : 0)
