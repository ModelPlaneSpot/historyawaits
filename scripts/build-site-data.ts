// Writes public/data/site-map.json, the website's snapshot of a new game.
//   npm run gen:site
import { writeFileSync } from 'node:fs'
import { createNewGame } from '@/simulation/newGame'
import { buildSiteData } from '@/site/siteData'

const json = JSON.stringify(buildSiteData(createNewGame('BRA', 2027)))
writeFileSync('public/data/site-map.json', json)
console.log(`public/data/site-map.json: ${Math.round(json.length / 1024)} KB`)
