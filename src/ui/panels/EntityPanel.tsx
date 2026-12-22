import { useState } from 'react'
import type { PowerRole, UnitType, WorldEntity } from '@/domain/schemas'
import { useGameStore } from '@/state/gameStore'
import { FACT_SOURCES, useLocalFacts, type CountryFacts } from '@/data/localFacts'
import { UNIT_COST_USD } from '@/simulation/modules/military'
import { FactRow } from './FactRow'
import { parseBranches, partySupport } from './countryPanelData'

function fmtUsd(n: number): string {
  if (Math.abs(n) >= 1e12) return `$${(n / 1e12).toFixed(2)}T`
  if (Math.abs(n) >= 1e9) return `$${(n / 1e9).toFixed(1)}B`
  if (Math.abs(n) >= 1e6) return `$${(n / 1e6).toFixed(1)}M`
  return `$${Math.round(n).toLocaleString()}`
}
function fmtNum(n: number): string {
  return Math.round(n).toLocaleString()
}

export function EntityPanel({ entity }: { entity: WorldEntity }) {
  const facts = useLocalFacts()
  const f = facts?.countries[entity.id] ?? null
  return (
    <>
      <section>
        <div className="entity-title">
          <span className="color-swatch" style={{ background: entity.mapColor }} />
          <span className={`fi fi-${entity.flagCode}`} />
          <span>{entity.name}</span>
        </div>
        <div style={{ color: 'var(--text-dim)', fontSize: '0.82rem' }}>{entity.officialName}</div>
        <div className="stat-row">
          <span>Capital</span>
          <span>{entity.capital}</span>
        </div>
        {entity.kind === 'disputed_entity' && (
          <div className="stat-row">
            <span>Status</span>
            <span>{entity.status.replace(/_/g, ' ')}</span>
          </div>
        )}
      </section>
      {f?.background && <Overview text={f.background} />}
      <GovernmentSection entity={entity} />
      <section>
        <h3>Population</h3>
        <div className="stat-row">
          <span>Total</span>
          <span>{fmtNum(entity.population.total)}</span>
        </div>
        <div className="stat-row">
          <span>Urbanization</span>
          <span>{entity.population.urbanizationPct.toFixed(0)}%</span>
        </div>
        <div className="stat-row">
          <span>Unrest</span>
          <span>{entity.population.unrest.toFixed(0)}%</span>
        </div>
      </section>
      <section>
        <h3>Economy</h3>
        <div className="stat-row">
          <span>GDP</span>
          <span>{fmtUsd(entity.economy.gdpUsd)}</span>
        </div>
        <div className="stat-row">
          <span>GDP / capita</span>
          <span>{fmtUsd(entity.economy.gdpPerCapitaUsd)}</span>
        </div>
        <div className="stat-row">
          <span>Growth</span>
          <span>{entity.economy.growthRatePct.toFixed(1)}%</span>
        </div>
        <div className="stat-row">
          <span>Treasury</span>
          <span>{fmtUsd(entity.economy.treasuryUsd)}</span>
        </div>
        <div className="stat-row">
          <span>National debt</span>
          <span>
            {fmtUsd((entity.economy.debtToGdpPct / 100) * entity.economy.gdpUsd)} ({entity.economy.debtToGdpPct.toFixed(0)}% of GDP)
          </span>
        </div>
      </section>
      <MilitarySection entity={entity} facts={f} />
      {f && <GeographySection entity={entity} facts={f} />}
    </>
  )
}

/** The Factbook background: a short history and where the country stands
 *  now. Collapsed to its opening by default -- many run to 2,000+ chars. */
function Overview({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  const preview = text.length > 320 ? `${text.slice(0, text.lastIndexOf(' ', 300))}…` : text
  return (
    <section>
      <h3>Overview</h3>
      <p className="country-overview">{open ? text : preview}</p>
      {text.length > 320 && (
        <button className="link-button" onClick={() => setOpen(!open)}>
          {open ? 'Show less' : 'Read more'}
        </button>
      )}
    </section>
  )
}

const GOVERNMENT_LABELS: Record<WorldEntity['government']['type'], string> = {
  democracy: 'Democracy',
  authoritarian: 'Authoritarian',
  monarchy: 'Monarchy',
  theocracy: 'Theocracy',
  military_junta: 'Military junta',
  communist_state: 'Communist state',
  failed_state: 'Failed state',
}

const ROLE_LABELS: Record<PowerRole, string> = {
  power: 'Holds power',
  shared: 'Shares power',
  mostly_ceremonial: 'Mostly ceremonial',
  ceremonial: 'Ceremonial',
}

function LeaderRow({ title, name, role }: { title: string; name: string; role?: PowerRole }) {
  return (
    <div className="leader-row">
      <div className="leader-title">
        {title}
        {role && <span className={`power-tag ${role}`}>{ROLE_LABELS[role]}</span>}
      </div>
      <div className="leader-name">{name}</div>
    </div>
  )
}

/** Party support starts from each party's share of seats in the latest
 *  election and then moves with the simulation. Countries without party
 *  competition get a description instead. */
function PartiesBlock({ entity }: { entity: WorldEntity }) {
  const g = entity.government
  if (g.partySystem === 'none' || g.partySystem === 'summary') {
    return (
      <>
        <div className="subhead">Political parties</div>
        {entity.parties.map((p) => (
          <div className="stat-row" key={p.id}>
            <span>
              {p.name}
              {p.ruling ? ' (ruling)' : ''}
            </span>
          </div>
        ))}
        {g.partyNote && <div className="power-note">{g.partyNote}</div>}
      </>
    )
  }
  return (
    <>
      <div className="subhead">Party support</div>
      {partySupport(entity.parties).map((p) => (
        <div className="stat-row" key={p.name}>
          <span className={p.name.startsWith('Other') ? 'dim' : ''}>
            {p.name}
            {p.ruling ? ' (ruling)' : ''}
          </span>
          <span>{p.pct}%</span>
        </div>
      ))}
      {g.partySource && <div className="power-note">Starts from seat shares in the {g.partySource} (source: IPU Parline), then shifts as the game runs.</div>}
      {g.partyNote && <div className="power-note">{g.partyNote}</div>}
    </>
  )
}

function GovernmentSection({ entity }: { entity: WorldEntity }) {
  const g = entity.government
  return (
    <section>
      <h3>Government &amp; politics</h3>
      <div className="stat-row">
        <span>System</span>
        <span>{GOVERNMENT_LABELS[g.type]}</span>
      </div>
      <div className="stat-row">
        <span>Stability</span>
        <span>{g.stability.toFixed(0)}%</span>
      </div>
      <LeaderRow title={g.headOfStateTitle ?? 'Head of state'} name={g.headOfState} role={g.headOfStateRole} />
      {g.headOfGovernment && <LeaderRow title={g.headOfGovernmentTitle ?? 'Head of government'} name={g.headOfGovernment} role={g.headOfGovernmentRole ?? undefined} />}
      {g.powerNote && <div className="power-note">{g.powerNote}</div>}
      <PartiesBlock entity={entity} />
    </section>
  )
}

const UNIT_LABELS: Record<Exclude<UnitType, 'troops'>, string> = { tanks: 'Tanks', aircraft: 'Aircraft', ships: 'Ships', artillery: 'Artillery' }

function MilitarySection({ entity, facts }: { entity: WorldEntity; facts: CountryFacts | null }) {
  const entities = useGameStore((s) => s.worldState?.entities)
  const name = (id: string) => entities?.[id]?.name ?? id
  const m = entity.military
  const eq = m.equipment
  const units = (Object.keys(UNIT_LABELS) as (keyof typeof UNIT_LABELS)[]).map((u) => ({ u, count: eq[u], value: eq[u] * UNIT_COST_USD[u] }))
  const totalValue = units.reduce((s, x) => s + x.value, 0)
  const budget = (entity.economy.gdpUsd * entity.economy.militarySpendingPctOfGdp) / 100
  const branches = facts?.forces ? parseBranches(facts.forces) : null
  const foreign = facts
    ? [
        ...facts.foreignForces.map((x) => `${name(x.fromId)}: ${x.text}`),
        ...facts.foreignBases.filter((b) => !facts.foreignForces.some((x) => x.fromId === b.operatorId)).map((b) => `${name(b.operatorId)}: operates ${b.count} base${b.count === 1 ? '' : 's'}`),
      ]
    : []

  return (
    <section>
      <h3>Military</h3>
      {facts?.forces && (
        <FactRow label="Branches">
          {branches ? (
            <ul className="fact-list">
              {branches.map((b) => (
                <li key={b}>{b}</li>
              ))}
            </ul>
          ) : (
            facts.forces
          )}
        </FactRow>
      )}
      <div className="stat-row">
        <span>Active personnel</span>
        <span>{fmtNum(m.personnelActive)}</span>
      </div>
      <div className="stat-row">
        <span>Reserve</span>
        <span>{fmtNum(m.personnelReserve)}</span>
      </div>
      <table className="equipment-table">
        <thead>
          <tr>
            <th>Equipment</th>
            <th>Count</th>
            <th>Est. value</th>
            <th>Share</th>
          </tr>
        </thead>
        <tbody>
          {units.map(({ u, count, value }) => (
            <tr key={u}>
              <td>{UNIT_LABELS[u]}</td>
              <td>{fmtNum(count)}</td>
              <td>{fmtUsd(value)}</td>
              <td>{totalValue > 0 ? `${Math.round((value / totalValue) * 100)}%` : '–'}</td>
            </tr>
          ))}
          <tr className="total">
            <td>Total</td>
            <td />
            <td>{fmtUsd(totalValue)}</td>
            <td />
          </tr>
        </tbody>
      </table>
      <div className="stat-row">
        <span>Technology / morale / mobilization</span>
        <span>
          {m.techLevel.toFixed(0)} / {m.morale.toFixed(0)} / {m.mobilizationLevel.toFixed(0)}%
        </span>
      </div>
      <div className="stat-row">
        <span>Budget</span>
        <span>
          {fmtUsd(budget)}/yr ({entity.economy.militarySpendingPctOfGdp.toFixed(1)}% of GDP)
        </span>
      </div>
      {facts?.militaryExpenditure && <FactRow label="Real-world spending">{facts.militaryExpenditure}</FactRow>}
      {facts?.personnel && <FactRow label="Real-world personnel">{facts.personnel}</FactRow>}
      {facts?.equipment && <FactRow label="Where its equipment comes from">{facts.equipment}</FactRow>}
      {facts && <FactRow label="Foreign forces present">{foreign.length ? foreign.join('; ') : 'None listed'}</FactRow>}
      {facts && <FactRow label="Deployed abroad">{facts.deployments ?? 'None listed'}</FactRow>}
    </section>
  )
}

/** Real-world geography and infrastructure from the CIA World Factbook. */
function GeographySection({ entity, facts: f }: { entity: WorldEntity; facts: CountryFacts }) {
  const entities = useGameStore((s) => s.worldState?.entities)
  const name = (id: string) => entities?.[id]?.name ?? id
  return (
    <section>
      <h3>Geography &amp; infrastructure</h3>
      <FactRow label="Major cities">{f.majorCities}</FactRow>
      <FactRow label="Terrain">{f.terrain}</FactRow>
      <FactRow label="Natural resources">{f.resources}</FactRow>
      <FactRow label="Roads / railways">{[f.roads && `Roads ${f.roads}`, f.railways && `Railways ${f.railways}`].filter(Boolean).join('; ') || null}</FactRow>
      <FactRow label="Airports / ports">{[f.airports && `${f.airports} airports`, f.ports && `Ports: ${f.ports}`].filter(Boolean).join('; ') || null}</FactRow>
      <p className="region-note">
        Overview, real-world figures and geography reflect the start of the game; the simulation's own numbers change as you play. {FACT_SOURCES}
        {f.coveredBy ? ` The Factbook includes ${entity.name} in ${name(f.coveredBy)}; these are ${name(f.coveredBy)}'s figures.` : ''}
      </p>
    </section>
  )
}
