import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { createNewGame } from '@/simulation/newGame'
import { buildSiteData } from './siteData'

it('the website map matches a new game (if not, run `npm run gen:site`)', () => {
  const saved = JSON.parse(readFileSync('public/data/site-map.json', 'utf8'))
  expect(saved).toEqual(JSON.parse(JSON.stringify(buildSiteData(createNewGame('BRA', 2027)))))
})
