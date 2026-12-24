// The website at "/": it loads without the game's code, the map can be clicked,
// dragged and zoomed, the page still scrolls past it, and Play opens the game
// at /play with the chosen country selected.
//   node scripts/smoke-test-website.mjs [baseUrl]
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
const page = await browser.newPage({ viewport: { width: 1360, height: 900 } })
page.on('pageerror', (e) => errors.push(String(e)))
let bytes = 0
page.on('response', async (r) => {
  if (r.url().endsWith('.js')) bytes += (await r.body().catch(() => Buffer.alloc(0))).length
})
await page.goto(baseUrl)
const drawn = (p) => p.waitForFunction(() => [...document.querySelectorAll('canvas')].filter((c) => c.width > 300).length === 2, null, { timeout: 20000 })
await drawn(page)
await page.waitForTimeout(400)
console.log(`JavaScript loaded for the website: ${Math.round(bytes / 1024)} KB`)
const picture = (i) =>
  page.evaluate((n) => {
    const c = document.querySelectorAll('canvas')[n]
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
    let h = 0
    for (let j = 0; j < d.length; j += 97) h = (h * 31 + d[j]) | 0
    return h
  }, i)
const scrollY = () => page.evaluate(() => scrollY)

check((await page.locator('#country option').count()) === 202, 'the picker lists 201 countries and "Choose a country"')
check((await page.inputValue('#country')) === '' && !(await page.textContent('.site-picker')).includes('Play as'), 'no country is chosen to begin with')
await page.screenshot({ path: '.smoke-screens/site-1360.png' })

// Top map
await page.mouse.move(740, 370)
await page.mouse.move(750, 380)
await page.mouse.click(750, 380)
check((await page.inputValue('#country')) === 'BRA', `clicking the map picks a country (${await page.inputValue('#country')})`)
let before = await picture(0)
await page.mouse.wheel(0, -500)
await page.waitForTimeout(250)
check(before !== (await picture(0)) && (await scrollY()) === 0, 'the wheel zooms the map without moving the page')
await page.mouse.wheel(0, 2000)
await page.waitForTimeout(250)
await page.mouse.wheel(0, 400)
await page.waitForTimeout(250)
check((await scrollY()) > 0, 'scrolling down with the map zoomed out moves the page')

// Province map
const map = page.locator('.site-provinces canvas')
await map.evaluate((c) => c.scrollIntoView({ block: 'center', behavior: 'instant' }))
await page.waitForTimeout(200)
const box = await map.boundingBox()
const [x, y] = [box.x + box.width * 0.363, box.y + box.height * 0.52]
await page.mouse.move(x, y)
await page.mouse.move(x + 2, y)
await page.mouse.click(x, y)
await page.waitForTimeout(100)
check((await page.textContent('.site-map-info')).includes(', Brazil'), `clicking selects a province (${await page.textContent('.site-map-info strong')})`)
const y0 = await scrollY()
before = await picture(1)
await page.mouse.down()
await page.mouse.move(x - 200, y - 60, { steps: 6 })
await page.mouse.up()
await page.waitForTimeout(150)
const dragged = await picture(1)
check(before !== dragged && (await scrollY()) === y0, 'dragging moves the map')
await page.mouse.wheel(0, -600)
await page.waitForTimeout(250)
check(dragged !== (await picture(1)) && (await scrollY()) === y0, 'the wheel zooms the province map')
await page.screenshot({ path: '.smoke-screens/site-provinces.png' })
await page.locator('.site-provinces').getByLabel('Reset the map').click()
check((await page.textContent('.site-map-info strong')) === 'Click a province', 'reset clears the selected province')
await page.waitForTimeout(700)
await page.screenshot({ path: '.smoke-screens/site-full.png', fullPage: true })

// Phone
const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
phone.on('pageerror', (e) => errors.push(String(e)))
await phone.goto(baseUrl)
await drawn(phone)
await phone.waitForTimeout(400)
check(await phone.locator('p.site-touch').isVisible(), 'phones get the two-finger instructions')
check(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scrolling on a phone')
await phone.screenshot({ path: '.smoke-screens/site-390.png', fullPage: true })

// A failed map load says so, and the rest of the page still works.
const broken = await browser.newPage()
await broken.route('**/geo/**', (r) => r.abort())
await broken.goto(baseUrl)
check(await broken.getByText('The map didn’t load').first().waitFor({ timeout: 10000 }).then(() => true, () => false), 'a failed map load is explained')

// Play
await page.selectOption('#country', 'BRA')
check((await page.textContent('.site-picker')).includes('213.4 million'), "choosing Brazil shows its figures")
await page.selectOption('#country', 'JPN')
await page.click('text=Play as Japan')
await page.waitForSelector('.country-preview-name', { timeout: 20000 })
check(new URL(page.url()).pathname === '/play', 'Play opens the game at /play')
check((await page.textContent('.country-preview')).includes('Tokyo'), 'with Japan already selected')
check((await page.locator('.main-menu-card').evaluate((el) => getComputedStyle(el).borderRadius)) === '8px', 'the game has its own styles')
await page.screenshot({ path: '.smoke-screens/site-play.png' })
await page.click('.country-preview-start')
await page.waitForSelector('.top-bar', { timeout: 30000 })
check((await page.textContent('.top-bar')).includes('Japan'), 'and the game starts as Japan')
await page.goto(`${baseUrl}/play?country=NOPE`)
await page.waitForSelector('.country-preview.empty', { timeout: 20000 }).then(() => check(true, 'an unknown country in the link is ignored'), () => check(false, 'an unknown country in the link is ignored'))

check(errors.length === 0, `no page errors ${errors.join(' | ')}`)
await browser.close()
process.exit(failed ? 1 : 0)
