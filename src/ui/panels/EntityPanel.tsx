import { creditOf, leaderApproval } from '@/simulation/sim/life'
import { useState, type ReactNode } from 'react'
import type { PowerRole, UnitType, WorldEntity } from '@/domain/schemas'
import { partnerName } from '@/simulation/sim/talkPartners'
import { useGameStore } from '@/state/gameStore'
import { FACT_SOURCES, useLocalFacts, type CountryFacts } from '@/data/localFacts'
import { UNIT_COST_USD } from '@/simulation/modules/military'
import { formatGameDate, campaignYear } from '@/simulation/gameDate'
import { PROJECTS, projectLabel, projectProgress } from '@/simulation/modules/projects'
import { FactRow } from './FactRow'
import { fmtCompact, fmtUsd, GOVERNMENT_LABELS, ROLE_LABELS } from '../labels'
import { parseBranches, partySupport } from './countryPanelData'
import { GOODS } from '@/domain/schemas'
import { GOOD_INFO, GOOD_INDEX } from '@/simulation/sim/goods'
import { CONFIDENCE_LABEL, estimate } from '@/simulation/sim/intel'
import { Assessment } from '../hub/IntelTabs'

function fmtNum(n: number): string {
  return Math.round(n).toLocaleString()
}
function pct(n: number, digits = 1): string {
  return `${n.toFixed(digits)}%`
}



/** The country profile: headline figures, then leadership, economy,
 *  military, and population & society. Live numbers come from the
 *  simulation; real-world context (trade partners, languages, education,
 *  service branches...) from the CIA World Factbook, as of the game start. */
export function EntityPanel({ entity }: { entity: WorldEntity }) {
  const facts = useLocalFacts()
  const f = facts?.countries[entity.id] ?? null
  const turn = useGameStore((s) => s.worldState?.turn ?? 0)
  const year = campaignYear(turn)

  return (
    <div className="country-profile">
      <header className="cp-header">
        <div className="cp-title">
          <span className={`fi fi-${entity.flagCode}`} />
          <h2 className="entity-title">{entity.name}</h2>
          <span className="color-swatch" style={{ background: entity.mapColor }} title="Map color" />
        </div>
        <div className="cp-sub">
          {entity.officialName} · Capital: {entity.capital}
          {entity.kind === 'disputed_entity' && ` · ${entity.status.replace(/_/g, ' ')}`}
        </div>
        <div className="cp-date">
          {formatGameDate(turn).toUpperCase()} · YEAR {year}
        </div>
        <div className="kpi-grid">
          <Kpi label="GDP" value={fmtUsd(entity.economy.gdpUsd)} />
          <Kpi label="Population" value={fmtCompact(entity.population.total)} />
          <Kpi label="Stability" value={pct(entity.government.stability, 0)} />
          <Kpi label="Treasury" value={fmtUsd(entity.economy.treasuryUsd)} />
        </div>
        <CountryLinks entity={entity} />
      </header>

      <TradeSummary entity={entity} />
      <RecentHistory entity={entity} />

      <LeadershipSection entity={entity} />
      <EconomySection entity={entity} facts={f} />
      <ConstructionSection entity={entity} turn={turn} />
      <MilitarySection entity={entity} facts={f} />
      <IntelSection entity={entity} />
      <SocietySection entity={entity} facts={f} />

      {f?.background && (
        <Collapsible title="History & overview">
          <p className="country-overview">{f.background}</p>
        </Collapsible>
      )}
      {f && (
        <Collapsible title="Geography & infrastructure">
          <FactRow label="Major cities">{f.majorCities}</FactRow>
          <FactRow label="Terrain">{f.terrain}</FactRow>
          <FactRow label="Natural resources">{f.resources}</FactRow>
          <FactRow label="Roads / railways">{[f.roads && `Roads ${f.roads}`, f.railways && `Railways ${f.railways}`].filter(Boolean).join('; ') || null}</FactRow>
          <FactRow label="Airports / ports">{[f.airports && `${f.airports} airports`, f.ports && `Ports: ${f.ports}`].filter(Boolean).join('; ') || null}</FactRow>
        </Collapsible>
      )}
      {f && (
        <p className="region-note cp-sources">
          Live figures come from the simulation and change as you play; descriptive details are real-world, as of the start of the game. {FACT_SOURCES}
          {f.coveredBy ? ` The Factbook includes ${entity.name} in ${f.coveredBy}; those figures are used.` : ''}
        </p>
      )}
    </div>
  )
}

function Kpi({ label, value }: { label: string; value: string }) {
  return (
    <div className="kpi">
      <div className="kpi-label">{label}</div>
      <div className="kpi-value">{value}</div>
    </div>
  )
}

/** What the player's intelligence service believes about a foreign
 *  country: estimates through the fog, with their confidence. */
function IntelSection({ entity }: { entity: WorldEntity }) {
  const state = useGameStore((s) => s.worldState)
  const openHub = useGameStore((s) => s.openHub)
  if (!state?.sim || entity.id === state.playerEntityId || !state.sim.nations[entity.id]) return null
  const agency = state.sim.nations[state.playerEntityId]?.intel.agency
  const conf = estimate(state, state.playerEntityId, entity.id, 'x', 1)
  return (
    <Section title="Intelligence assessment">
      <div className="cp-row">
        <div className="cp-row-main">
          <span className="cp-label">{agency ?? 'No intelligence service'}</span>
          <span className={`hub-badge hub-conf-${conf.confidence}`}>{CONFIDENCE_LABEL[conf.confidence]} · {conf.coverage}%</span>
        </div>
      </div>
      <div className="cp-assess"><Assessment state={state} viewerId={state.playerEntityId} target={entity} /></div>
      <div className="cp-links"><button onClick={() => openHub('intelligence', entity.id)}>Intelligence options</button></div>
    </Section>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="cp-section">
      <h3>{title}</h3>
      {children}
    </section>
  )
}

/** A label/value row; `sub` is a dimmer second line (context or source). */
function Row({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="cp-row">
      <div className="cp-row-main">
        <span className="cp-label">{label}</span>
        <span className="cp-value">{value}</span>
      </div>
      {sub && <div className="cp-row-sub">{sub}</div>}
    </div>
  )
}

function Collapsible({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <section className="cp-section cp-collapsible">
      <button className="cp-collapse-toggle" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span>{title}</span>
        <span className="cp-chevron">{open ? '−' : '+'}</span>
      </button>
      {open && <div className="cp-collapse-body">{children}</div>}
    </section>
  )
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

function Meter({ value }: { value: number }) {
  return (
    <div className="cp-meter" aria-hidden>
      <span style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
    </div>
  )
}

/** The leader's own approval and what lenders think of the country. */
function LeaderStanding({ id }: { id: string }) {
  const state = useGameStore((s) => s.worldState)
  if (!state) return null
  const a = leaderApproval(state, id)
  const c = creditOf(state, id)
  return (
    <>
      {a != null && <Row label="Leader's approval" value={`${a}%`} />}
      {c && <Row label="Credit rating" value={c.label} sub={`Outlook: ${c.outlook}`} />}
    </>
  )
}

function LeadershipSection({ entity }: { entity: WorldEntity }) {
  const g = entity.government
  const support = g.partySystem === 'parties' ? partySupport(entity.parties) : []
  const rulingParty = entity.parties.find((p) => p.ruling)
  const rulingSupport = support.find((s) => s.ruling)
  const approval = rulingSupport ? `${rulingSupport.pct}%` : g.partySystem === 'parties' ? 'No governing party' : 'Not measured'
  return (
    <Section title="National leadership">
      <LeaderRow title={g.headOfStateTitle ?? 'Head of state'} name={g.headOfState} role={g.headOfStateRole} />
      {g.headOfGovernment && <LeaderRow title={g.headOfGovernmentTitle ?? 'Head of government'} name={g.headOfGovernment} role={g.headOfGovernmentRole ?? undefined} />}
      {g.powerNote && <div className="power-note">{g.powerNote}</div>}
      <Row label="Government type" value={GOVERNMENT_LABELS[g.type]} />
      <Row label="Ruling party" value={rulingParty?.name ?? (g.partySystem === 'none' ? 'No political parties' : 'None (non-partisan government)')} />
      <Row
        label="Approval rating"
        value={approval}
        sub={g.partySystem === 'parties' ? 'Support for the governing party' : g.partySystem === 'none' ? 'No free party competition' : 'No free elections'}
      />
      {rulingSupport && <Meter value={rulingSupport.pct} />}
      <LeaderStanding id={entity.id} />
      <PartiesBlock entity={entity} support={support} />
    </Section>
  )
}

/** Party support starts from each party's share of seats in the latest
 *  election and then moves with the simulation. Countries without party
 *  competition get a description instead. */
function PartiesBlock({ entity, support }: { entity: WorldEntity; support: ReturnType<typeof partySupport> }) {
  const g = entity.government
  if (g.partySystem === 'none' || g.partySystem === 'summary') {
    return g.partyNote ? <div className="power-note">{g.partyNote}</div> : null
  }
  return (
    <>
      <div className="subhead">Party support</div>
      {support.map((p) => (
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

/** Projects this country has ordered (paid, being built) and what it has
 *  completed during the campaign. Hidden when there is nothing to show. */
function ConstructionSection({ entity, turn }: { entity: WorldEntity; turn: number }) {
  const active = (entity.projects ?? []).filter((p) => p.status === 'in_progress')
  const built = Object.entries(entity.built ?? {}).filter(([, n]) => n > 0)
  if (active.length === 0 && built.length === 0) return null
  return (
    <Section title="Construction">
      {active.map((p) => {
        const def = PROJECTS[p.type]
        const pct = Math.round(projectProgress(p, turn) * 100)
        return (
          <div className="cp-row" key={p.id}>
            <div className="cp-row-main">
              <span className="cp-label">{projectLabel(def, p.quantity)}</span>
              <span className="cp-value">{pct}%</span>
            </div>
            <Meter value={pct} />
            <div className="cp-row-sub">
              {fmtUsd(p.costUsd)} paid · due {formatGameDate(p.completeTurn)}
            </div>
          </div>
        )
      })}
      {built.length > 0 && (
        <Row
          label="Completed this campaign"
          value=""
          sub={built.map(([type, n]) => projectLabel(PROJECTS[type as keyof typeof PROJECTS], n)).join(' · ')}
        />
      )}
    </Section>
  )
}

function EconomySection({ entity, facts: f }: { entity: WorldEntity; facts: CountryFacts | null }) {
  const e = entity.economy
  const debtUsd = (e.debtToGdpPct / 100) * e.gdpUsd
  const growth = `${e.growthRatePct >= 0 ? '+' : ''}${e.growthRatePct.toFixed(1)}% growth / yr`
  const hasTrade = !!(f?.exportsUsd && f?.importsUsd)
  const trade = hasTrade ? `${fmtUsd(f!.exportsUsd!)} / ${fmtUsd(f!.importsUsd!)}` : `Balance ${e.tradeBalanceUsd >= 0 ? '+' : ''}${fmtUsd(e.tradeBalanceUsd)}`
  const tradeSub = [
    hasTrade ? `Exports / imports · balance ${f!.exportsUsd! >= f!.importsUsd! ? '+' : ''}${fmtUsd(f!.exportsUsd! - f!.importsUsd!)}` : null,
    f?.exportPartners ? `Top export markets: ${f.exportPartners}` : null,
    f?.exportCommodities ? `Main exports: ${f.exportCommodities}` : null,
    f?.importPartners ? `Top suppliers: ${f.importPartners}` : null,
  ].filter((t): t is string => !!t)
  return (
    <Section title="Economy">
      <Row label="GDP" value={fmtUsd(e.gdpUsd)} sub={`${fmtUsd(e.gdpPerCapitaUsd)} per person · ${growth}`} />
      <Row label="National debt" value={fmtUsd(debtUsd)} sub={`${pct(e.debtToGdpPct, 0)} of GDP`} />
      <Row label="Inflation" value={pct(e.inflationPct)} />
      <Row label="Unemployment" value={pct(e.unemploymentRatePct)} />
      <Row label="Tax rate" value={pct(e.taxRatePct, 0)} />
      <Row
        label="Imports and exports"
        value={trade}
        sub={
          tradeSub.length ? (
            <ul className="cp-sublist">
              {tradeSub.map((t) => (
                <li key={t}>{t}</li>
              ))}
            </ul>
          ) : undefined
        }
      />
    </Section>
  )
}

/** The Factbook name of the branch matching a keyword, e.g. "Israeli Air
 *  Force (Heyl Ha'Avir)" for the air force. */
function branchName(branches: string[] | null, pattern: RegExp): string | null {
  return branches?.find((b) => pattern.test(b)) ?? null
}

const UNIT_LABELS: Record<Exclude<UnitType, 'troops'>, string> = { tanks: 'Tanks', aircraft: 'Aircraft', ships: 'Ships', artillery: 'Artillery' }

function MilitarySection({ entity, facts }: { entity: WorldEntity; facts: CountryFacts | null }) {
  const entities = useGameStore((s) => s.worldState?.entities)
  const name = (id: string) => entities?.[id]?.name ?? id
  const m = entity.military
  const eq = m.equipment
  const branches = facts?.forces ? parseBranches(facts.forces) : null
  const units = (Object.keys(UNIT_LABELS) as (keyof typeof UNIT_LABELS)[]).map((u) => ({ u, count: eq[u], value: eq[u] * UNIT_COST_USD[u] }))
  const totalValue = units.reduce((s, x) => s + x.value, 0)
  const budget = (entity.economy.gdpUsd * entity.economy.militarySpendingPctOfGdp) / 100
  const foreign = facts
    ? [
        ...facts.foreignForces.map((x) => `${name(x.fromId)}: ${x.text}`),
        ...facts.foreignBases.filter((b) => !facts.foreignForces.some((x) => x.fromId === b.operatorId)).map((b) => `${name(b.operatorId)}: operates ${b.count} base${b.count === 1 ? '' : 's'}`),
      ]
    : []

  return (
    <Section title="Military">
      <Row
        label="Army"
        value={`${fmtCompact(m.personnelActive)} active`}
        sub={`${branchName(branches, /army|ground|land forces/i) ?? 'Ground forces'} · ${fmtCompact(m.personnelReserve)} reserve · ${fmtNum(eq.tanks)} tanks · ${fmtNum(eq.artillery)} artillery`}
      />
      <Row label="Air force" value={`${fmtNum(eq.aircraft)} aircraft`} sub={branchName(branches, /air( |-)?force|\bair\b|aerospace/i) ?? undefined} />
      <Row label="Navy" value={`${fmtNum(eq.ships)} ships`} sub={branchName(branches, /nav(y|al)|maritime|coast guard/i) ?? undefined} />
      <div className="cp-row">
        <div className="cp-row-main">
          <span className="cp-label">Equipment</span>
          <span className="cp-value">{fmtUsd(totalValue)}</span>
        </div>
        <table className="equipment-table">
          <thead>
            <tr>
              <th>Type</th>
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
          </tbody>
        </table>
        <div className="cp-row-sub">
          Technology {m.techLevel.toFixed(0)}/100 · Morale {m.morale.toFixed(0)}/100 · Mobilization {m.mobilizationLevel.toFixed(0)}%
        </div>
        {facts?.equipment && <div className="cp-row-sub">{facts.equipment}</div>}
      </div>
      <Row
        label="Defence spending"
        value={`${fmtUsd(budget)} / yr`}
        sub={`${pct(entity.economy.militarySpendingPctOfGdp)} of GDP${facts?.militaryExpenditure ? ` · real-world: ${facts.militaryExpenditure}` : ''}`}
      />
      {facts && <FactRow label="Foreign forces present">{foreign.length ? foreign.join('; ') : 'None listed'}</FactRow>}
      {facts?.deployments && <FactRow label="Deployed abroad">{facts.deployments}</FactRow>}
    </Section>
  )
}

/** "15 years (2022 est.)" -> "15 years" */
function stripYear(t: string): string {
  return t.replace(/\s*\([^)]*\)\s*$/, '')
}

function SocietySection({ entity, facts: f }: { entity: WorldEntity; facts: CountryFacts | null }) {
  const p = entity.population
  const education = [f?.schoolYears && `${stripYear(f.schoolYears)} of schooling`, f?.literacy && `literacy ${stripYear(f.literacy)}`, f?.educationSpending && `spending ${stripYear(f.educationSpending)}`]
    .filter((t): t is string => !!t)
    .join(' · ')
  return (
    <Section title="Population and society">
      <Row label="Population" value={fmtNum(p.total)} />
      <Row label="Urbanization" value={pct(p.urbanizationPct, 0)} sub="Share of people living in cities" />
      <Row label="Population growth" value={`${p.growthRatePct >= 0 ? '+' : ''}${p.growthRatePct.toFixed(2)}% / yr`} />
      <Row label="Unrest" value={pct(p.unrest, 0)} />
      <Meter value={p.unrest} />
      {education && <Row label="Education" value="" sub={education} />}
      {f?.languages && <FactRow label="Languages">{f.languages}</FactRow>}
    </Section>
  )
}

/** Opens this country's pages in the World window. */
function CountryLinks({ entity }: { entity: WorldEntity }) {
  const openHub = useGameStore((s) => s.openHub)
  const openTalk = useGameStore((s) => s.openTalk)
  const talk = useGameStore((s) => s.worldState?.sim?.talks?.[entity.id])
  const world = useGameStore((s) => s.worldState)
  return (
    <div className="cp-links">
      {!entity.isPlayerControlled && <button className="cp-talk" onClick={() => openTalk(entity.id)}>Talk to {world ? partnerName(world, entity.id).name : entity.name}{talk?.unread ? ' (new message)' : talk?.open ? ' (offer open)' : ''}</button>}
      <button onClick={() => openHub('timeline', entity.id)}>History</button>
      <button onClick={() => openHub('rankings', entity.id)}>Rankings</button>
      <button onClick={() => openHub('politics', entity.id)}>Politics</button>
      <button onClick={() => openHub('diplomacy', entity.id)}>Diplomacy</button>
      <button onClick={() => openHub('research', entity.id)}>Research</button>
      <button onClick={() => openHub('space', entity.id)}>Space</button>
      <button onClick={() => openHub('markets', entity.id)}>Trade</button>
    </div>
  )
}

/** Exports, imports, main goods and any shortages, from the trade model. */
function TradeSummary({ entity }: { entity: WorldEntity }) {
  const sim = useGameStore((s) => s.worldState?.sim)
  const openHub = useGameStore((s) => s.openHub)
  const n = sim?.nations[entity.id]
  if (!sim || !n || n.trade.exportsUsd + n.trade.importsUsd <= 0) return null
  const t = n.trade
  const top = (arr: number[]) =>
    GOODS.map((g) => ({ g, v: arr[GOOD_INDEX[g]] * (sim.markets[g]?.price ?? 1) }))
      .filter((x) => x.v > 0.5)
      .sort((a, b) => b.v - a.v)
      .slice(0, 3)
      .map((x) => GOOD_INFO[x.g].label.toLowerCase())
      .join(', ')
  const short = GOODS.filter((g) => t.cons[GOOD_INDEX[g]] > 0 && t.shortage[GOOD_INDEX[g]] / t.cons[GOOD_INDEX[g]] > 0.03).map((g) => GOOD_INFO[g].label.toLowerCase())
  const bal = t.exportsUsd - t.importsUsd
  return (
    <Collapsible title="Trade">
      <div className="cp-trade">
        <div><span>Exports</span><strong>{fmtUsd(t.exportsUsd)}</strong></div>
        <div><span>Imports</span><strong>{fmtUsd(t.importsUsd)}</strong></div>
        <div><span>Balance</span><strong>{bal >= 0 ? '+' : '−'}{fmtUsd(Math.abs(bal))}</strong></div>
        <div><span>Tariff</span><strong>{t.tariffPct}%</strong></div>
        <p>Sells mostly {top(t.exports) || '—'}; buys mostly {top(t.imports) || '—'}.</p>
        {short.length > 0 && <p className="cp-trade-short">Shortages: {short.join(', ')}</p>}
        {t.embargoes.length > 0 && <p>Embargo on {t.embargoes.length} countr{t.embargoes.length === 1 ? 'y' : 'ies'}</p>}
        <button className="cp-trade-more" onClick={() => openHub('markets', entity.id)}>Full trade report</button>
      </div>
    </Collapsible>
  )
}

/** The latest notable events involving this country, from the campaign's
 *  historical record. */
function RecentHistory({ entity }: { entity: WorldEntity }) {
  const history = useGameStore((s) => s.worldState?.sim?.history)
  const openHub = useGameStore((s) => s.openHub)
  const recent: NonNullable<typeof history> = []
  if (history) {
    for (let i = history.length - 1; i >= 0 && recent.length < 5; i--) {
      const h = history[i]
      if (h.importance !== 'minor' && h.entityIds.includes(entity.id)) recent.push(h)
    }
  }
  if (recent.length === 0) return null
  return (
    <Collapsible title="Recent history">
      <ul className="cp-history">
        {recent.map((h) => (
          <li key={h.id}>
            <span className="cp-history-date">{formatGameDate(h.turn)}</span> {h.title}
          </li>
        ))}
      </ul>
      <button className="hub-link" onClick={() => openHub('timeline', entity.id)}>
        Full history of {entity.name} →
      </button>
    </Collapsible>
  )
}
