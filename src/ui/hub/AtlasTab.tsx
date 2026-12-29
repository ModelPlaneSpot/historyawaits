import { useState } from 'react'
import { formatShortGameDate } from '@/simulation/gameDate'
import { awayNow, capitalRanking, COLOURS, designIn, flagText, identityOf, worksOf } from '@/simulation/sim/affairs'
import { nextCensus, yearOf } from '@/simulation/sim/diary'
import { nameOf } from '@/simulation/sim/order'
import { Btn, Card, Empty, Table } from './cards'
import { CountryPicker } from './common'
import { fmtCount, fmtUsd } from './format'
import { NO_DATA, pair, useOrder, type TabProps } from './kit'

/** National profiles, flags, capitals, universities, museums and solidarity. */
export function AtlasTab({ state, entityId, setEntityId }: TabProps) {
  const order = useOrder()
  const [colors, setColors] = useState(['green', 'white', 'red'])
  const [emblem, setEmblem] = useState('no emblem')
  const [vertical, setVertical] = useState(false)
  const [all, setAll] = useState(false)
  const a = state.sim?.affairs
  const me = state.playerEntityId
  const id = entityId ?? me
  const e = state.entities[id]
  if (!a || !e) return NO_DATA
  const p = identityOf(state, id)
  const flag = a.flags[id]
  const caps = capitalRanking(state)
  const place = caps.findIndex((x) => x.id === id)
  const unis = a.universities
  const own = worksOf(state, id)
  const loans = [...a.loans].reverse()
  const wish = `${vertical ? 'vertical ' : ''}${colors.join(', ')}${emblem === 'no emblem' ? '' : ` with a ${emblem}`}`
  const preview = designIn(wish)
  const HEX = COLOURS
  return (
    <div className="hub-sys">
      <div className="hub-row"><CountryPicker state={state} value={id} onChange={setEntityId} includeDead={false} /></div>
      <Card id="profile" title={`National profile: ${e.name}`}>
        <div className="atlas-profile">
          <span className={`fi fi-${e.flagCode} atlas-flag`} role="img" aria-label={`Flag of ${e.name}`} />
          <div>
            {pair('Official name', p.official)}{pair('Capital', place >= 0 ? `${e.capital}, ${caps[place].millions.toFixed(1)} million people` : e.capital)}{pair('Languages', p.languages)}{pair('Religions', p.religions)}
            {p.symbol && pair('Symbols', p.symbol)}{p.known && pair('Known for', p.known)}{p.day && pair('National day', p.day)}
            {pair('Next census', String(nextCensus(id, yearOf(state.turn))), 'announced at the start of the year')}
          </div>
        </div>
        {flag && <p className="hub-muted wo-note">New flag since {formatShortGameDate(flag.turn)}, after {flag.why}: {flagText(flag.design)}.</p>}
      </Card>
      {id === me && <Card id="flag" title="Give our country a new flag">
        <div className="hub-row">
          {colors.map((c, i) => <select key={i} aria-label={`Colour ${i + 1}`} value={c} onChange={(x) => setColors(colors.map((y, k) => (k === i ? x.target.value : y)))}>{Object.keys(COLOURS).map((n) => <option key={n}>{n}</option>)}</select>)}
          <select aria-label="Emblem" value={emblem} onChange={(x) => setEmblem(x.target.value)}>{['no emblem', 'star', 'sun', 'crescent', 'circle'].map((n) => <option key={n}>{n}</option>)}</select>
          <label><input type="checkbox" checked={vertical} onChange={(x) => setVertical(x.target.checked)} /> Vertical stripes</label>
          <span className="flag-preview" aria-hidden="true" style={{ background: `linear-gradient(${vertical ? '90deg' : '180deg'}, ${colors.map((c, i) => `${HEX[c]} ${(i / 3) * 100}% ${((i + 1) / 3) * 100}%`).join(', ')})` }} />
        </div>
        <div className="hub-row"><button className="hub-btn" disabled={!preview} onClick={() => order(`change our flag to ${wish}`)}>Raise this flag</button>{flag && <Btn label="Bring back the old flag" onClick={() => order('restore the old flag')} />}</div>
      </Card>}
      <div className="hub-cols hub-cols-wide">
        <Card id="capitals" title="Largest capitals" note="People in the city and its suburbs. Smaller capitals are estimates.">
          <Table me={id} head={['#', 'City', 'Country', 'Million']} num={[0, 3]} rows={[...caps.slice(0, 15), ...(place >= 15 ? [caps[place]] : [])].map((x) => ({ key: x.id, cells: [caps.indexOf(x) + 1, x.city, nameOf(state, x.id), x.millions.toFixed(1)] }))} />
        </Card>
        <Card id="universities" title="World university rankings" note="A new table every September. Better schools, more research money and peace help a country's universities climb.">
          <Table head={['#', 'University', 'Country', 'Score']} num={[0, 3]} rows={unis.filter((x, i) => all || i < 15 || x.countryId === id).map((x) => ({ key: x.name, mine: x.countryId === id, cells: [<>{x.rank}{x.was !== x.rank && <span className={x.was > x.rank ? 'num up' : 'num down'}> {x.was > x.rank ? '▲' : '▼'}{Math.abs(x.was - x.rank)}</span>}</>, x.name, nameOf(state, x.countryId), x.score.toFixed(1)] }))} />
          {!all && <Btn label={`Show all ${unis.length}`} onClick={() => setAll(true)} />}
        </Card>
        <Card id="loans" title="Museum loans">
          {!loans.length && <Empty text="No treasures are travelling." />}
          {loans.slice(0, 8).map((x) => pair(`${x.work}: ${nameOf(state, x.fromId)} to ${nameOf(state, x.toId)}`, x.untilTurn > state.turn ? `until ${formatShortGameDate(x.untilTurn)}` : 'returned'))}
          {id !== me && worksOf(state, me).slice(0, 2).map((w) => <Btn key={w.name} label={`Lend ${w.name}`} onClick={() => order(`lend ${w.name} to ${e.name}`)} />)}
          {id !== me && own.slice(0, 2).map((w) => <Btn key={w.name} label={`Ask for ${w.name}`} onClick={() => order(`ask ${e.name} to lend us ${w.name}`)} />)}
          {id === me && own.length > 0 && <p className="hub-muted wo-note">Our museums could lend {own.map((w) => w.name).join(' and ')}{awayNow(state, own[0].name) ? '' : ': choose a country above'}.</p>}
        </Card>
        <Card id="sympathy" title="Solidarity after disasters">
          {!a.sympathy.length && <Empty text="No great disaster yet." />}
          {[...a.sympathy].reverse().slice(0, 6).map((x) => <div key={`${x.countryId}${x.turn}`} className="wo-note"><span className="hub-muted">{formatShortGameDate(x.turn)}</span> <strong>{nameOf(state, x.countryId)}</strong>, {x.why}: condolences from {x.fromIds.length} governments.{x.aid.length ? ` Help: ${x.aid.map(([k, v]) => `${nameOf(state, k)} ${fmtUsd(v)}`).join(', ')}.` : ''}</div>)}
          <p className="hub-muted">People in the world: {fmtCount(Object.values(state.entities).reduce((s, x) => s + x.population.total, 0))}</p>
        </Card>
      </div>
    </div>
  )
}
