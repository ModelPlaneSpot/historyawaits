import { useEffect, useMemo, useState } from 'react'
import { computeRollingCalendar } from '@/simulation/rollingCalendar'
import { loadWorldMap } from './liveMap'
import type { SiteCountry, SiteData } from './siteData'
import { SiteMap } from './SiteMap'
import './site.css'

const PLAY = `${import.meta.env.BASE_URL}play`
const NOTHING_SELECTED = 'Click a province'
const HOVER_HINT = 'Move over the map'

function people(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)} billion`
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)} million`
  return Math.round(n).toLocaleString('en-US')
}
function dollars(n: number): string {
  if (n >= 1e12) return `$${(n / 1e12).toFixed(2)} trillion`
  if (n >= 1e9) return `$${(n / 1e9).toFixed(1)} billion`
  return `$${Math.round(n / 1e6).toLocaleString('en-US')} million`
}

export function Site() {
  const { startYear, endYear } = useMemo(() => computeRollingCalendar(), [])
  const [countries, setCountries] = useState<SiteData['countries'] | null>(null)
  const [countryId, setCountryId] = useState<string | null>(null)
  const [focus, setFocus] = useState<{ id: string; nonce: number } | null>(null)
  const [selected, setSelected] = useState(NOTHING_SELECTED)
  const [hovering, setHovering] = useState(HOVER_HINT)

  useEffect(() => {
    // The map reports a failed load itself; the picker then stays on "Choose a country".
    loadWorldMap().then(
      (w) => setCountries(w.data.countries),
      () => {},
    )
  }, [])

  const list = useMemo(() => (countries ? Object.entries(countries).sort(([, a], [, b]) => a.name.localeCompare(b.name)) : null), [countries])
  const country: SiteCountry | null = (countryId && countries?.[countryId]) || null

  return (
    <div className="site">
      <header className="site-header">
        <a className="site-logo" href="#top">
          History Awaits
        </a>
        <nav className="site-links" aria-label="Main">
          <a href="#turn">How a turn works</a>
          <a href="#provinces">The map</a>
          <a href="#win">Winning</a>
          <a href="#questions">Questions</a>
        </nav>
        <a className="site-play" href={PLAY}>
          Play free
        </a>
      </header>

      <main id="top">
        <section className="site-hero" aria-label="Choose a country">
          <SiteMap
            label="The game’s world map. Click a country to choose it, drag to move, scroll to zoom. The country list does the same job."
            playerId={countryId}
            leftPanel={408}
            focus={focus}
            onSelect={(hit) => setCountryId(hit.countryId)}
          />
          <div className="site-picker">
            <h1>Pick a country. Run it for a hundred years.</h1>
            <label htmlFor="country">Click the map or choose here</label>
            <select
              id="country"
              value={countryId ?? ''}
              onChange={(e) => {
                const id = e.target.value
                setCountryId(id)
                setFocus((f) => ({ id, nonce: (f?.nonce ?? 0) + 1 }))
              }}
            >
              <option value="" disabled>
                Choose a country
              </option>
              {list?.map(([id, c]) => (
                <option key={id} value={id}>
                  {c.name}
                </option>
              ))}
            </select>
            <dl>
              <dt>Capital</dt>
              <dd>{country?.capital ?? '–'}</dd>
              <dt>People</dt>
              <dd>{country ? people(country.population) : '–'}</dd>
              <dt>Economy</dt>
              <dd>{country ? dollars(country.gdpUsd) : '–'}</dd>
              <dt>Active troops</dt>
              <dd>{country ? country.troops.toLocaleString('en-US') : '–'}</dd>
            </dl>
            <a className="site-play site-play-wide" href={country ? `${PLAY}?country=${countryId}` : PLAY}>
              {country ? `Play as ${country.name}` : 'Play free'}
            </a>
          </div>
        </section>

        <section id="turn" className="site-section site-split">
          <div>
            <h2>You write the order. The world decides what it costs.</h2>
            <p>History Awaits is a strategy game played in plain English. Tell your government what you want, and read what happened.</p>
          </div>
          <ol className="site-steps">
            <li>
              <strong>Type an order</strong>
              <p className="site-order">“Build 3 ports.”</p>
            </li>
            <li>
              <strong>It becomes law, or it doesn’t</strong>
              <p>Chile spends $6.0 billion and has $5.6 billion left. The ports open on December 31, {startYear + 2}.</p>
            </li>
            <li>
              <strong>Choose how far to jump</strong>
              <p>Move ahead 3 days, a month, or up to six months at a time.</p>
            </li>
            <li>
              <strong>Everyone else moves too</strong>
              <p>Every other country weighs its own wars, deals and debts, and at least one world event breaks every 3 days.</p>
            </li>
          </ol>
        </section>

        <section id="provinces" className="site-band">
          <div className="site-section">
            <h2>Down to the province</h2>
            <p className="site-mouse">Scroll to zoom and drag to move, just as you do in the game. Click any of about 4,400 states and provinces to see its name.</p>
            <p className="site-touch">Move the map with two fingers. Tap any of about 4,400 states and provinces to see its name.</p>
            <div className="site-provinces">
              <SiteMap
                label="The game’s map with every province. Drag to move, scroll to zoom, click a province to select it."
                playerId={countryId}
                selectProvinces
                onSelect={(hit) => setSelected(hit.label)}
                onHover={(hit) => setHovering(hit?.label ?? HOVER_HINT)}
                onReset={() => setSelected(NOTHING_SELECTED)}
              >
                <div className="site-map-info">
                  <div aria-live="polite">
                    <span className="site-map-info-label">Selected</span>
                    <strong>{selected}</strong>
                  </div>
                  <div className="site-mouse">
                    <span>Hovering</span>
                    {hovering}
                  </div>
                </div>
                <ul className="site-map-key">
                  <li className="key-player">Your country</li>
                  <li className="key-war">At war or frontline</li>
                  <li className="key-occupied">Occupied territory</li>
                  <li className="key-contested">Contested territory</li>
                </ul>
              </SiteMap>
            </div>
          </div>
        </section>

        <section id="win" className="site-section site-split">
          <div>
            <h2>Your hundred years start on January 1, {startYear}</h2>
            <p>On January 1, {endYear}, three races decide the winner. Lead the most of them and history is yours. Ties go to the best combined rank.</p>
          </div>
          <dl className="site-races">
            <dt>Largest country</dt>
            <dd>Every province you control, by land area.</dd>
            <dt>Strongest economy</dt>
            <dd>Your GDP, marked down for the debt behind it.</dd>
            <dt>Strongest military</dt>
            <dd>What you can field, compared with everyone else.</dd>
          </dl>
        </section>

        <div className="site-rule">
          <section id="questions" className="site-section site-split">
            <h2>Before you take office</h2>
            <div className="site-questions">
              <h3>Do I need to install anything?</h3>
              <p>No. It runs in your browser, with no account.</p>
              <h3>Does it need the AI?</h3>
              <p>No. An optional language model, about 1 GB, downloads to your browser and helps with looser phrasing. Without it, a built-in reader handles your orders.</p>
              <h3>Where are my games saved?</h3>
              <p>In your browser, on this device. They don’t follow you to another one.</p>
            </div>
          </section>
        </div>
      </main>

      <footer className="site-band">
        <div className="site-section site-footer">
          <p>{list ? list.length : 201} countries and territories are waiting.</p>
          <a href="https://github.com/ModelPlaneSpot/historyawaits">Source on GitHub</a>
          <a className="site-play" href={PLAY}>
            Play free
          </a>
        </div>
      </footer>
    </div>
  )
}
