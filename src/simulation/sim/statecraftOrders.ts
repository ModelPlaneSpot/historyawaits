import type { WorldState } from '@/domain/schemas'
import { clamp, round } from './ids'
import { adjustOpinion } from '../modules/diplomacy'
import { forcesOf } from '../modules/military'
import { applyAnnex, occupiedBy, regionList } from '../modules/sovereignty'
import { transferRegion } from '../modules/territory'
import { pushNews, withArticles } from '../modules/news'
import { lastAnnexation, listText, newDeal, weighDeal } from './agreements'
import { moneyIn, refuse, registerOrders, usdText, type ParseHelp } from './civicOrders'
import { opinionOf } from './negotiation'
import { changeConduct, endTreaty, remember, TREATY_NAME, treatiesBetween } from './relations'
import { nuclearYears } from './statecraft'
import { peaceTermsIn, talk, talkWith, threaten } from './talks'
import { signEnergyDeal, supplyRefusal, type EnergyGood } from './energyDeals'

/** Orders of foreign policy and territory, given in plain language. */
const nm = (w: WorldState, id: string | null) => (id ? (w.entities[id]?.name ?? id) : 'another country')
const other = (t: string, h: ParseHelp): string | null => { const id = h.country(t); return id && id !== h.me.id ? id : null }
/** The country in "... of/in/with/from/to X". */
const after = (t: string, h: ParseHelp, re: RegExp): string | null => { const m = t.match(re); return m ? other(m[1].trim(), h) : null }

const ARMS: Record<string, { name: string; usd: number; re: RegExp }> = {
  ifv: { name: 'infantry fighting vehicles', usd: 6e6, re: /infantry\s+fighting\s+vehicles?/i },
  apc: { name: 'armoured personnel carriers', usd: 2.5e6, re: /armou?red\s+personnel\s+carriers?/i },
  rocketArtillery: { name: 'rocket artillery launchers', usd: 7e6, re: /rocket\s+(?:artillery|launchers?)/i },
  airDefence: { name: 'air defence systems', usd: 6e7, re: /air[- ]defen[cs]e\s+(?:systems?|batter(?:y|ies)|launchers?)/i },
  helicopters: { name: 'helicopters', usd: 2.5e7, re: /helicopters?/i },
}
const TREATY_WORD: [RegExp, string][] = [
  [/trade\s+(?:agreement|deal|treaty|pact)/i, 'trade_agreement'], [/non-?\s?aggression/i, 'non_aggression'], [/economic\s+union/i, 'economic_union'], [/(?:security\s+)?guarantee/i, 'guarantee'],
  [/(?:military\s+)?base\s+(?:agreement|treaty)?/i, 'military_base'], [/technology\s+(?:partnership|agreement)/i, 'technology'], [/peace\s+treaty/i, 'peace_treaty'], [/arms\s+(?:deal|sale|purchase|contract)/i, 'arms_sale'],
]

registerOrders(
  {
    kind: 'say_to', category: 'diplomacy', prompt: 'say_to|<the message> (target = country): a diplomatic message or proposal; the other government answers',
    // "tell Austria: ..." is read before the text is split into clauses.
    parse: (t, h) => {
      const m = t.match(/^(?:tell|message|write\s+to|say\s+to|inform)\s+([^:]{3,40}):\s*(.+)$/i) ?? t.match(/^(?:offer|propose|demand)\s+(?:a\s+)?peace\s+(?:to|with|from)\s+([^:]{3,40}):\s*(.+)$/i)
      if (m) {
        const id = other(m[1].replace(/\s+(?:on|under|with)\s+(?:these|the\s+following)\s+(?:terms|conditions)$/i, ''), h)
        // An offer without any term we can read is a plain peace proposal.
        if (id && /^(?:offer|propose|demand)/i.test(t) && !peaceTermsIn(h.world, m[2], h.me.id, id).length) return null
        return id ? { target: id, detail: `${/^(?:offer|propose|demand)/i.test(t) ? 'We propose peace: ' : ''}${m[2]}` } : null
      }
      const b = t.match(/^(?:establish|set\s+up|open|build|request)\s+(?:a\s+|an\s+)?(?:military|naval|air)\s+base\s+in\s+(.+)$/i)
      const id = b ? other(b[1], h) : null
      return id ? { target: id, detail: 'We want to establish a military base in your territory.' } : null
    },
    label: (p, w) => `Say to ${nm(w, p.target)}: "${p.detail}"`,
    apply: (d, id, p, turn) => {
      if (!p.target || !d.entities[p.target] || p.target === id) refuse('Say this to which country?')
      if (id !== d.playerEntityId) refuse('Only the player writes messages this way.')
      const answer = talk(d, p.target!, p.detail, turn)
      if (!answer) refuse('There is no government there to talk to.')
      const last = talkWith(d, p.target!).messages
      const done = last.filter((m) => m.from === 'record' && m.turn === turn).slice(-1)[0]
      return withArticles(`${nm(d, p.target)}: "${answer}"${done && last.indexOf(done) >= last.length - 2 ? ` ${done.text}` : ''}`)
    },
  },
  {
    kind: 'annex_held', category: 'territory', importance: 'major', prompt: 'annex_held (target = country): annex all the land we occupy of that country',
    parse: (t, h) => {
      if (!/\bannex\b/i.test(t) || !/\b(?:occup\w+|all\s+(?:the\s+)?(?:land|territor\w+|regions)|everything\s+we\s+hold|we\s+hold|we\s+control)\b/i.test(t)) return null
      const id = after(t, h, /\b(?:of|in|from|occupied)\s+(.+)$/i) ?? Object.values(h.world.regions).find((r) => r.controllerId === h.me.id && r.countryId !== h.me.id)?.countryId ?? null
      return id ? { target: id } : null
    },
    label: (p, w) => `Annex all occupied land of ${nm(w, p.target)}`,
    apply: (d, id, p, turn) => {
      const l = occupiedBy(d, id, p.target)
      if (!l.length) refuse(`We hold no occupied land of ${nm(d, p.target)}.`)
      const recs = applyAnnex(d, id, l.map((r) => r.id), turn)
      return withArticles(`${regionList(d, l.map((r) => r.id))} ${l.length > 1 ? 'are' : 'is'} now legally part of ${nm(d, id)}: ${(recs.reduce((a, r) => a + r.people, 0) / 1e6).toFixed(1)} million people and ${usdText(recs.reduce((a, r) => a + r.gdpUsd, 0))} of yearly output.`)
    },
  },
  {
    kind: 'return_land', category: 'territory', importance: 'major', prompt: 'return_land (target = country): withdraw from all the land we occupy of that country',
    parse: (t, h) => {
      if (!/\b(?:withdraw|return|give\s+back|hand\s+back|end\s+the\s+occupation|pull\s+out)\b/i.test(t) || !/\boccup\w+/i.test(t)) return null
      const id = after(t, h, /\b(?:to|of|from|occupied)\s+(.+)$/i) ?? Object.values(h.world.regions).find((r) => r.controllerId === h.me.id && r.countryId !== h.me.id)?.countryId ?? null
      return id ? { target: id } : null
    },
    label: (p, w) => `Return all occupied land to ${nm(w, p.target)}`,
    headline: (p, w, A) => `${A} Withdraws From Occupied ${nm(w, p.target)}`,
    apply: (d, id, p, turn) => {
      const l = occupiedBy(d, id, p.target)
      if (!l.length) refuse(`We hold no occupied land of ${nm(d, p.target)}.`)
      const names = regionList(d, l.map((r) => r.id))
      for (const r of l) transferRegion(d, r.id, r.countryId, turn)
      adjustOpinion(d, p.target!, id, 12)
      changeConduct(d, id, { aggression: -8, credibility: 3 })
      remember(d, p.target!, id, 'support', 10, 'Withdrew from our land', turn)
      return withArticles(`${names} is back under ${nm(d, p.target)}. Relations improve.`)
    },
  },
  {
    kind: 'end_treaty', category: 'diplomacy', importance: 'major', prompt: 'end_treaty|<trade_agreement, non_aggression, economic_union, guarantee, military_base, technology, peace_treaty, arms_sale> (target = country)',
    parse: (t, h) => {
      const m = t.match(/^(?:break|cancel|end|terminate|scrap|tear\s+up|withdraw\s+from|leave)\s+(?:the\s+|our\s+|a\s+)?(.+?)\s+with\s+(.+)$/i)
      const kind = m && TREATY_WORD.find(([re]) => re.test(m[1]))?.[1]
      const id = m ? other(m[2], h) : null
      return kind && id ? { detail: kind, target: id } : null
    },
    label: (p, w) => `End the ${TREATY_NAME[p.detail as 'guarantee'] ?? 'treaty'} with ${nm(w, p.target)}`,
    headline: (p, w, A) => `${A} Withdraws From Its ${(TREATY_NAME[p.detail as 'guarantee'] ?? 'treaty').replace(/\b[a-z]/g, (c) => c.toUpperCase())} With ${nm(w, p.target)}`,
    apply: (d, id, p, turn) => {
      const t = treatiesBetween(d, id, p.target ?? '').find((x) => x.type === p.detail)
      if (!t) refuse(`We have no ${TREATY_NAME[p.detail as 'guarantee'] ?? 'such treaty'} in force with ${nm(d, p.target)}.`)
      const before = d.sim!.nations[id].conduct?.credibility ?? 70
      endTreaty(d, t!, turn, 'broken', id)
      adjustOpinion(d, p.target!, id, -12)
      const now = d.sim!.nations[id].conduct?.credibility ?? 70
      return withArticles(`The ${TREATY_NAME[t!.type]} is over, and so are its benefits. ${nm(d, p.target)} resents it; our word is worth less to others (credibility ${Math.round(before)} to ${Math.round(now)} out of 100).`)
    },
  },
  {
    kind: 'nuclear', category: 'military', importance: 'critical', prompt: 'nuclear|start or nuclear|stop or nuclear|disarm (weapons programme)',
    parse: (t) => {
      if (!/\b(?:nuclear|atomic)\s+(?:weapons?|bombs?|arsenal|warheads?|deterrent)\b/i.test(t) || /\?$/.test(t)) return null
      if (/\b(?:disarm|dismantle|give\s+up|destroy|scrap|renounce)\b/i.test(t)) return { detail: 'disarm' }
      if (/\b(?:stop|end|cancel|halt|freeze)\b/i.test(t)) return { detail: 'stop' }
      return /\b(?:build|develop|start|acquire|make|create|produce|get|expand|begin|launch)\b/i.test(t) ? { detail: 'start' } : null
    },
    label: (p) => ({ start: 'Start a nuclear weapons programme', stop: 'Stop the nuclear weapons programme', disarm: 'Give up all nuclear weapons' })[p.detail] ?? 'Nuclear weapons',
    headline: (p, _w, A) => ({ start: `${A} Launches a Nuclear Weapons Programme`, stop: `${A} Halts Its Nuclear Weapons Programme`, disarm: `${A} Gives Up Nuclear Weapons` })[p.detail] ?? null,
    lean: (p) => (p.detail === 'start' ? -0.6 : null),
    mood: (p) => (p.detail === 'start' ? -2 : 1),
    apply: (d, id, p, turn) => {
      const e = d.entities[id]
      const b = d.sim!.nations[id].bonuses
      const f = (e.military.forces ??= forcesOf(e))
      if (p.detail === 'start') {
        if (b.nukeCost) refuse(`The programme is already running (${Math.round((b.nukeProgress ?? 0) * 100)}% done; ${f.warheads} warheads).`)
        if (e.economy.gdpUsd < 2.5e10) refuse('Our economy is far too small for such a programme.')
        b.nukeCost = round(clamp((4e9 / e.economy.gdpUsd) * 100, 0.05, 2), 2)
        if (f.warheads > 0) b.nukeProgress = 1
        return f.warheads > 0 ? `The arsenal of ${f.warheads} warheads will grow by about four a year, for ${b.nukeCost}% of GDP a year.` : `The first test is about ${nuclearYears(d, id)} years away. It costs ${b.nukeCost}% of GDP a year. Once we have a weapon, other countries will hardly dare to attack; until then we face suspicion and sanctions.`
      }
      if (p.detail === 'stop') {
        if (!b.nukeCost) refuse('No nuclear weapons programme is running.')
        delete b.nukeCost
        for (const r of e.relations) if (r.opinion < 40) adjustOpinion(d, r.otherEntityId, id, 1.5)
        return `The programme stops at ${Math.round((b.nukeProgress ?? 0) * 100)}%. The money is saved and other countries are relieved.`
      }
      if (!f.warheads) refuse('We have no nuclear weapons.')
      const n = f.warheads
      f.warheads = 0
      delete b.nukeCost
      b.nukeProgress = 0.6
      changeConduct(d, id, { prestige: 15, credibility: 8, aggression: -15 })
      for (const r of e.relations) adjustOpinion(d, r.otherEntityId, id, 5)
      pushNews(d, turn, `The World Welcomes ${e.name}'s Disarmament`, `${e.name} dismantled its ${n} nuclear warheads. Governments everywhere praised the decision; its generals did not.`, [id], { category: 'military', importance: 'major' })
      return `${n} warheads are dismantled. Our standing in the world rises, but nothing but our conventional forces and allies now deters an attack.`
    },
  },
  {
    kind: 'procure', category: 'military', prompt: 'procure|ifv, procure|apc, procure|rocketArtillery, procure|airDefence, procure|helicopters (quantity) or procure|munitions (quantity = US dollars)',
    parse: (t) => {
      if (!/\b(?:build|buy|order|procure|produce|purchase|acquire|stockpile|make|invest|spend)\b/i.test(t)) return null
      // A plant or factory to make them is a construction project (start_project).
      if (/\b(?:plants?|factor(?:y|ies)|works|shipyards?)\b/i.test(t)) return null
      if (/\b(?:ammunition|munitions|artillery\s+shells)\b/i.test(t)) return { detail: 'munitions', quantity: moneyIn(t) }
      const k = Object.entries(ARMS).find(([, a]) => a.re.test(t))?.[0]
      const q = Number(t.match(/\b(\d[\d,]*)\b/)?.[1]?.replace(/,/g, '')) || null
      return k && q && !/\b(?:from|sell)\b/i.test(t) ? { detail: k, quantity: q } : null
    },
    label: (p) => (p.detail === 'munitions' ? `Build up ammunition stocks${p.quantity ? ` for ${usdText(p.quantity)}` : ''}` : `Order ${(p.quantity ?? 0).toLocaleString('en-US')} ${ARMS[p.detail]?.name ?? 'weapons'}`),
    headline: (p, _w, A) => (p.detail === 'munitions' ? `${A} Stocks Up on Ammunition` : `${A} Orders ${(p.quantity ?? 0).toLocaleString('en-US')} ${(ARMS[p.detail]?.name ?? 'weapons').replace(/\b[a-z]/g, (c) => c.toUpperCase())}`),
    apply: (d, id, p) => {
      const e = d.entities[id]
      const f = (e.military.forces ??= forcesOf(e))
      if (p.detail === 'munitions') {
        const perPoint = Math.max(2e7, e.military.personnelActive * 4000)
        const usd = p.quantity ?? perPoint * 15
        if (usd <= 0) refuse('For how much?')
        if (usd > e.economy.treasuryUsd) refuse(`That costs ${usdText(usd)}; the treasury holds ${usdText(e.economy.treasuryUsd)}.`)
        if (f.munitions >= 99) refuse('The depots are full.')
        const before = f.munitions
        f.munitions = round(clamp(f.munitions + usd / perPoint, 0, 100), 1)
        const used = Math.min(usd, (f.munitions - before) * perPoint)
        e.economy.treasuryUsd -= used
        return `Ammunition stocks go from ${Math.round(before)} to ${Math.round(f.munitions)} out of 100 for ${usdText(used)}.`
      }
      const a = ARMS[p.detail]
      if (!a || !p.quantity) refuse('Order what, and how many?')
      const usd = a!.usd * p.quantity!
      if (usd > e.economy.treasuryUsd) refuse(`${p.quantity!.toLocaleString('en-US')} ${a!.name} cost ${usdText(usd)}; the treasury holds ${usdText(e.economy.treasuryUsd)}.`)
      e.economy.treasuryUsd -= usd
      const k = p.detail as 'ifv'
      f[k] += p.quantity!
      return `${p.quantity!.toLocaleString('en-US')} ${a!.name} for ${usdText(usd)}: the army now has ${f[k].toLocaleString('en-US')}.`
    },
  },
  {
    kind: 'un_seat', category: 'diplomacy', importance: 'critical', prompt: 'un_seat (bid for a permanent seat on the UN Security Council)',
    parse: (t) => (/\b(?:permanent\s+)?(?:un\s+|security\s+council\s+)+(?:permanent\s+)?seat\b|\bpermanent\s+(?:seat|member\w*)\b/i.test(t) && /\b(?:bid|apply|request|demand|seek|campaign|ask|put\s+forward|vote)\b/i.test(t) && !/\?$/.test(t) ? {} : null),
    label: () => 'Put our bid for a permanent UN Security Council seat to a vote',
    apply: (d, id, _p, turn) => {
      const org = d.sim!.orgs.UN
      if (!org?.active || !org.memberIds.includes(id)) refuse('We are not a member of the United Nations.')
      if (org.vetoIds.includes(id)) refuse('We already hold a permanent seat.')
      const n = d.sim!.nations[id]
      if (n.bonuses.unBidTurn && turn - n.bonuses.unBidTurn < 122) refuse('The General Assembly voted on this less than a year ago.')
      n.bonuses.unBidTurn = turn
      let yes = 1
      let no = 0
      const veto: string[] = []
      for (const m of org.memberIds) {
        if (m === id || !d.entities[m]?.territoryRegionIds.length) continue
        const pledged = treatiesBetween(d, id, m).some((t) => t.type === 'un_support')
        const s = pledged ? 1 : weighDeal(d, newDeal('un_support', id, m), m).score
        if (s >= 0) yes++
        else if (s < -0.12) no++
        if (org.vetoIds.includes(m) && s < -0.05) veto.push(m)
      }
      const need = Math.ceil((yes + no) * (2 / 3))
      const passed = yes >= need && !veto.length
      const tally = `${yes} countries in favour, ${no} against${veto.length ? `, vetoed by ${listText(veto.map((v) => nm(d, v)))}` : ''}`
      if (passed) { org.vetoIds.push(id); changeConduct(d, id, { prestige: 20 }) } else changeConduct(d, id, { prestige: -3 })
      pushNews(d, turn, withArticles(passed ? `${nm(d, id)} Wins a Permanent Seat on the Security Council` : `${nm(d, id)} Fails to Win a Permanent Security Council Seat`), withArticles(`The vote: ${tally}. ${need} votes and the consent of every permanent member were needed.`), [id, ...veto], { category: 'diplomacy', importance: passed ? 'critical' : 'major' })
      return withArticles(`The vote: ${tally}. ${passed ? 'We now hold a permanent seat, with a veto over its decisions.' : `We needed ${need} votes and no veto. Pledges can be won by talking to governments one by one.`}`)
    },
  },
  {
    kind: 'recognize_annexation', category: 'diplomacy', importance: 'major', prompt: 'recognize_annexation|yes or recognize_annexation|no (target = the country that annexed)',
    parse: (t, h) => {
      const m = t.match(/^(recogni[sz]e|accept|reject|condemn|refuse\s+to\s+recogni[sz]e)\s+(?:the\s+)?(?:(.+?)(?:'s|s')\s+)?annexation\b(.*)$/i)
      if (!m) return null
      const own = Object.values(h.world.sim?.ownership ?? []).filter((o) => o.kind === 'annexation' && o.reversedTurn == null).reverse()
      const id = (m[2] ? other(m[2], h) : null) ?? own.find((o) => o.toId !== h.me.id && (!m[3].trim() || o.regionIds.some((r) => m[3].toLowerCase().includes((h.world.regions[r]?.name ?? '§').toLowerCase())) || other(m[3].replace(/^\s*(?:of|by)\s*/, ''), h) === o.fromId))?.toId ?? null
      return id ? { target: id, detail: /^(?:reject|condemn|refuse)/i.test(m[1]) ? 'no' : 'yes' } : null
    },
    label: (p, w) => `${p.detail === 'no' ? 'Reject' : 'Recognize'} the latest annexation by ${nm(w, p.target)}`,
    headline: (p, w, A) => `${A} ${p.detail === 'no' ? 'Refuses to Recognize' : 'Recognizes'} the Annexation by ${nm(w, p.target)}`,
    apply: (d, id, p, turn) => {
      const o = lastAnnexation(d, p.target ?? '')
      if (!o) refuse(`${nm(d, p.target)} has annexed nothing that is still in question.`)
      const yes = p.detail !== 'no'
      if ((yes ? o!.recognizedBy : o!.rejectedBy).includes(id)) refuse('That is already our position.')
      o!.recognizedBy = o!.recognizedBy.filter((x) => x !== id)
      o!.rejectedBy = o!.rejectedBy.filter((x) => x !== id)
      ;(yes ? o!.recognizedBy : o!.rejectedBy).push(id)
      adjustOpinion(d, o!.toId, id, yes ? 10 : -8)
      adjustOpinion(d, o!.fromId, id, yes ? -16 : 8)
      if (yes) remember(d, o!.fromId, id, 'interference', -12, `Recognized the annexation of our land by ${nm(d, o!.toId)}`, turn)
      return withArticles(yes ? `We recognize ${regionList(d, o!.regionIds)} as part of ${nm(d, o!.toId)}, which thanks us; ${nm(d, o!.fromId)} will not forget it.` : `We continue to regard ${regionList(d, o!.regionIds)} as part of ${nm(d, o!.fromId)}, which is grateful.`)
    },
  },
  {
    kind: 'threaten', category: 'diplomacy', prompt: 'threaten (target = country)',
    parse: (t, h) => { const id = after(t, h, /^(?:threaten|intimidate|(?:issue|send)\s+(?:an\s+)?ultimatum\s+to)\s+(.+?)(?:\s+with\s+.+)?$/i); return id ? { target: id } : null },
    label: (p, w) => `Threaten ${nm(w, p.target)}`,
    apply: (d, id, p, turn) => {
      if (!p.target || p.target === id) refuse('Threaten which country?')
      const before = opinionOf(d, p.target!, id)
      return withArticles(`${nm(d, p.target)}: "${threaten(d, id, p.target!, turn)}" Its opinion of us falls from ${Math.round(before)} to ${Math.round(opinionOf(d, p.target!, id))}, and others take note.`)
    },
  },
  {
    kind: 'back_opposition', category: 'diplomacy', prompt: 'back_opposition (target = country, quantity = US dollars): openly support the opposition there',
    parse: (t, h) => { const id = /^(?:openly\s+)?(?:support|back|fund|finance)\b.*\bopposition\b/i.test(t) ? after(t, h, /\bopposition\s+(?:movement\s+|parties\s+|groups?\s+)?(?:in|of|to\s+the\s+government\s+of)\s+(.+?)(?:\s+(?:with|for)\s+.*)?$/i) : null; return id ? { target: id, quantity: moneyIn(t) } : null },
    label: (p, w) => `Openly support the opposition in ${nm(w, p.target)}${p.quantity ? ` with ${usdText(p.quantity)}` : ''}`,
    headline: (p, w, A) => `${A} Backs the Opposition in ${nm(w, p.target)}`,
    apply: (d, id, p, turn) => {
      const T = d.entities[p.target ?? '']
      if (!T || T.id === id) refuse('Support the opposition in which country?')
      const usd = p.quantity ?? Math.max(2e7, T.economy.gdpUsd * 0.0002)
      const e = d.entities[id]
      if (usd > e.economy.treasuryUsd) refuse(`The treasury does not hold ${usdText(usd)}.`)
      e.economy.treasuryUsd -= usd
      const force = clamp(1 + Math.log10(1 + (usd / T.economy.gdpUsd) * 5000) * 3, 1, 8)
      const before = T.population.unrest
      T.population.unrest = round(clamp(before + force, 0, 100), 1)
      T.government.stability = round(clamp(T.government.stability - force * 0.6, 0, 100), 1)
      const n = d.sim!.nations[T.id]
      if (n) n.politics.decisionMood = clamp(n.politics.decisionMood - force, -40, 40)
      adjustOpinion(d, T.id, id, -18)
      remember(d, T.id, id, 'interference', -18, 'Backed the opposition against our government', turn)
      return withArticles(`${usdText(usd)} goes to opposition groups in ${T.name}: unrest there rises from ${Math.round(before)} to ${Math.round(T.population.unrest)} and its government loses support. It accuses us of interference.`)
    },
  },
  {
    kind: 'sphere', category: 'diplomacy', importance: 'major', prompt: 'sphere (target = country): declare it part of our sphere of influence',
    parse: (t, h) => { if (!/\bsphere\s+of\s+influence\b/i.test(t)) return null; const id = after(t, h, /\b(?:over|in|includes?|cover\w*)\s+((?!our\b|the\b)[\w' -]+?)$/i) ?? after(t, h, /\b(?:declare|claim|make|put|place)\s+(.+?)\s+(?:as\s+|to\s+be\s+|part\s+of|in|within|inside)/i); return id ? { target: id } : null },
    label: (p, w) => `Declare ${nm(w, p.target)} part of our sphere of influence`,
    headline: (p, w, A) => `${A} Declares ${nm(w, p.target)} Part of Its Sphere of Influence`,
    apply: (d, id, p, turn) => {
      const T = d.entities[p.target ?? '']
      if (!T || T.id === id) refuse('Which country?')
      const n = d.sim!.nations[id]
      const list = (n.bonuses.spheres ?? 0)
      n.bonuses.spheres = list + 1
      const friendly = opinionOf(d, T.id, id) >= 45
      adjustOpinion(d, T.id, id, friendly ? -8 : -22)
      remember(d, T.id, id, 'threat', friendly ? -6 : -16, 'Claimed us as part of its sphere of influence', turn)
      if (!friendly) T.economy.militarySpendingPctOfGdp = round(Math.min(8, T.economy.militarySpendingPctOfGdp * 1.12), 1)
      // Others with designs on it are warned off; that is the point of it.
      let warned = 0
      for (const r of T.relations) if (r.opinion < -40 && r.otherEntityId !== id && d.entities[r.otherEntityId]?.territoryRegionIds.length) { d.entities[r.otherEntityId].military.mobilizationLevel = clamp(d.entities[r.otherEntityId].military.mobilizationLevel + 4, 0, 100); warned++ }
      return withArticles(`${T.name} ${friendly ? 'is uneasy about being spoken for' : 'rejects the claim and raises its defence spending'}${warned ? `; its ${warned === 1 ? 'rival has' : `${warned} rivals have`} been warned off` : ''}. Other governments are drawing their conclusions about our intentions.`)
    },
  },
  {
    kind: 'energy_deal', category: 'economy', importance: 'major', prompt: 'energy_deal|oil or energy_deal|gas (target = the supplying country): a ten-year supply agreement',
    parse: (t, h) => {
      if (!/\b(?:oil|gas|lng|petroleum|crude)\b/i.test(t) || !/\b(?:supply|deal|agreement|contract|deliver\w*)\b/i.test(t)) return null
      const id = other(t, h)
      return id ? { target: id, detail: /\b(?:gas|lng)\b/i.test(t) ? 'gas' : 'oil' } : null
    },
    label: (p, w) => `Sign a ten-year ${p.detail} supply agreement with ${nm(w, p.target)}`,
    headline: (p, w, A) => `${A} Signs a ${p.detail === 'gas' ? 'Gas' : 'Oil'} Deal with ${nm(w, p.target)}`,
    apply: (d, id, p, turn) => {
      const g = (p.detail === 'gas' ? 'gas' : 'oil') as EnergyGood
      if (!p.target || !d.entities[p.target]) refuse('From which country?')
      const no = supplyRefusal(d, p.target!, id, g)
      if (no) refuse(no)
      const deal = signEnergyDeal(d, p.target!, id, g, turn)
      return withArticles(`${nm(d, p.target)} will deliver ${Math.round(deal.share * 100)}% of the ${g} we import for ten years, whatever world prices do. If relations with them collapse, or war or sanctions come between us, the deliveries stop.`)
    },
  },
)
