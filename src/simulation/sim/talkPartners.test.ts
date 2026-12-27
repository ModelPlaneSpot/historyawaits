import { describe, it, expect } from 'vitest'
import { produce } from 'immer'
import { createNewGame } from '@/simulation/newGame'
import { fallbackParser } from '@/command/fallbackParser'
import { applyDeclareWar } from '@/simulation/modules/war'
import { governingGroup, groupTerritory, partnerName, talkPartners } from './talkPartners'
import { talk, topicsFor } from './talks'

describe('talking to any government, and to Hamas for Gaza', () => {
  const s = createNewGame('ISR', 2027)

  it('lists every other government, with Hamas as the group governing Gaza', () => {
    const all = talkPartners(s)
    expect(all.length).toBe(Object.keys(s.entities).length - 1)
    expect(all.some((p) => p.id === 'ISR')).toBe(false)
    const hamas = all.find((p) => p.id === 'GAZ')!
    expect(hamas).toMatchObject({ name: 'Hamas', group: true, note: 'governs the Gaza Strip' })
    // Groups that live in a country without governing it are not its voice.
    expect(governingGroup(s, 'LBN')).toBeNull()
    expect(partnerName(s, 'LBN').name).toBe('Lebanon')
  })

  it('"Hamas" in an order means the Gaza Strip', async () => {
    expect(groupTerritory(s, 'Hamas')).toBe('GAZ')
    expect(groupTerritory(s, 'the Hamas leadership')).toBe('GAZ')
    expect(groupTerritory(s, 'Hezbollah')).toBeNull()
    const p = await fallbackParser.parse('tell hamas to release the hostages', { worldState: s, playerEntityId: 'ISR', selectedRegionId: null, lastEntityId: null, lastRegionId: null })
    expect(p.plan?.steps[0]).toMatchObject({ action: 'civic_order', target: 'GAZ' })
  })

  it('Hamas answers as a group: no bases or UN votes to offer, and peace only when there is a war', () => {
    const shorts = topicsFor(s, 'GAZ').map((t) => t.short).join(' | ')
    expect(shorts).not.toMatch(/military base|UN Security Council|buying aircraft/)
    let r = ''
    produce(s, (d) => { r = talk(d, 'GAZ', 'We propose a ceasefire.', d.turn) })
    expect(r).toMatch(/There is no war between us/)
    const atWar = produce(s, (d) => { applyDeclareWar(d, 'ISR', 'GAZ', 0) })
    produce(atWar, (d) => { r = talk(d, 'GAZ', 'We propose a trade agreement.', d.turn) })
    expect(r).toMatch(/^We are at war with you/)
  })
})
