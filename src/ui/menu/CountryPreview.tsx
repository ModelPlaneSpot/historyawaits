import type { ReactNode } from 'react'
import type { PowerRole, WorldEntity } from '@/domain/schemas'
import { continentOf } from '@/simulation/newGame'
import dataSources from '@/data/generated/startingDataSources.json'
import { fmtCompact, fmtUsd, GOVERNMENT_LABELS, ROLE_LABELS } from '../labels'
import { CountryMiniMap } from './CountryMiniMap'
import { campaignCalendar, formatDate } from '@/simulation/gameDate'

type Source = 'factbook' | 'researched' | 'estimate'
type Field = 'population' | 'gdp' | 'gdpGrowth' | 'urbanization' | 'personnel' | 'defenceSpending'
const SOURCES = dataSources as Record<string, Partial<Record<Field, Source>>>

/** Right-hand side of New Game: the selected country as it starts the game.
 *  Every figure comes from the country database; figures that are only
 *  estimates there are labelled as such (or hidden where a guess would mislead). */
export function CountryPreview({ entity, busy, onStart, startYear }: { entity: WorldEntity | null; busy: boolean; onStart: () => void; startYear: number }) {
  if (!entity) {
    return (
      <div className="country-preview empty">
        <CountryMiniMap entityId={null} />
        <div className="country-preview-empty">
          <div className="country-preview-empty-title">SELECT A COUNTRY</div>
          <div>Choose a nation from the list to review its starting position. Double-click to begin immediately.</div>
        </div>
      </div>
    )
  }
  const g = entity.government
  const e = entity.economy
  const continent = continentOf(entity)
  const subregion = 'subregion' in entity ? entity.subregion : null
  const src = SOURCES[entity.id] ?? {}
  const isEstimate = (f: Field) => src[f] === 'estimate'
  const growth = `${e.growthRatePct >= 0 ? '+' : ''}${e.growthRatePct.toFixed(1)}%`

  return (
    <div className="country-preview" key={entity.id}>
      <div className="country-preview-head">
        <span className={`fi fi-${entity.flagCode} country-preview-flag`} />
        <div className="country-preview-names">
          <div className="country-preview-name">{entity.name}</div>
          <div className="country-preview-official">{entity.officialName}</div>
          {entity.kind === 'disputed_entity' && <div className="country-preview-disputed">Disputed territory · {entity.status.replace(/_/g, ' ')}</div>}
        </div>
      </div>

      <CountryMiniMap entityId={entity.id} latlng={entity.latlng} />

      <PreviewSection icon={<IconGovernment />} title="Government">
        <div className="pv-grid">
          <Fact label="Capital" value={entity.capital || null} />
          <Fact label="Continent" value={continent} title={subregion ?? undefined} />
          <Fact label="Government" value={GOVERNMENT_LABELS[g.type]} />
        </div>
        <div className="pv-leaders">
          <Leader title={g.headOfStateTitle ?? 'Head of state'} name={g.headOfState} role={g.headOfStateRole} />
          {g.headOfGovernment && <Leader title={g.headOfGovernmentTitle ?? 'Head of government'} name={g.headOfGovernment} role={g.headOfGovernmentRole ?? undefined} />}
        </div>
      </PreviewSection>

      <div className="pv-stat-row">
        <PreviewSection icon={<IconPopulation />} title="Population">
          <Big value={fmtCompact(entity.population.total)} estimate={isEstimate('population')} />
          <Small label="Urban" value={`${entity.population.urbanizationPct.toFixed(0)}%`} estimate={isEstimate('urbanization')} />
        </PreviewSection>
        <PreviewSection icon={<IconEconomy />} title="Economy">
          <Big value={fmtUsd(e.gdpUsd)} estimate={isEstimate('gdp')} />
          <Small label="Per capita" value={fmtUsd(e.gdpPerCapitaUsd)} estimate={isEstimate('gdp') || isEstimate('population')} />
          <Small label="Growth" value={isEstimate('gdpGrowth') ? null : growth} />
        </PreviewSection>
        <PreviewSection icon={<IconMilitary />} title="Military">
          <Big value={fmtCompact(entity.military.personnelActive)} unit="active" estimate={isEstimate('personnel')} />
          <Small label="Defence / GDP" value={`${e.militarySpendingPctOfGdp.toFixed(1)}%`} estimate={isEstimate('defenceSpending')} />
        </PreviewSection>
      </div>

      <button className="primary country-preview-start" onClick={onStart} disabled={busy}>
        {busy ? 'Starting...' : `Start as ${entity.name}`}
      </button>
      <div className="country-preview-start-note">
        Campaign runs {formatDate(campaignCalendar(startYear).startDate)} – {formatDate(campaignCalendar(startYear).endDate)}
      </div>
    </div>
  )
}

function PreviewSection({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <section className="pv-section">
      <h4 className="pv-section-title">
        {icon}
        {title}
      </h4>
      {children}
    </section>
  )
}

function Fact({ label, value, title }: { label: string; value: string | null; title?: string }) {
  return (
    <div className="pv-fact" title={title}>
      <div className="pv-label">{label}</div>
      <div className={`pv-value${value ? '' : ' missing'}`}>{value ?? 'No data'}</div>
    </div>
  )
}

function Big({ value, unit, estimate }: { value: string; unit?: string; estimate?: boolean }) {
  return (
    <div className="pv-big">
      {value}
      {unit && <span className="pv-unit"> {unit}</span>}
      {estimate && <EstTag />}
    </div>
  )
}

function Small({ label, value, estimate }: { label: string; value: string | null; estimate?: boolean }) {
  return (
    <div className="pv-small">
      <span className="pv-label">{label}</span>
      <span className={value ? '' : 'missing'}>
        {value ?? 'No data'}
        {value && estimate && <EstTag />}
      </span>
    </div>
  )
}

function EstTag() {
  return (
    <span className="pv-est" title="No published figure in the country database -- this is the game's estimate">
      est.
    </span>
  )
}

function Leader({ title, name, role }: { title: string; name: string; role?: PowerRole }) {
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

/* Small line icons (inline SVG, inherit the text color). */
const iconProps = { width: 14, height: 14, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true } as const
function IconGovernment() {
  return (
    <svg {...iconProps}>
      <path d="M3 21h18M5 21V10M19 21V10M9 21V10M15 21V10M2 10l10-6 10 6z" />
    </svg>
  )
}
function IconPopulation() {
  return (
    <svg {...iconProps}>
      <circle cx="9" cy="8" r="3.5" />
      <path d="M2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6" />
      <path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14.3c2.1.7 3.5 2.8 3.5 5.7" />
    </svg>
  )
}
function IconEconomy() {
  return (
    <svg {...iconProps}>
      <path d="M3 3v18h18" />
      <path d="M7 15l4-4 3 3 6-7" />
    </svg>
  )
}
function IconMilitary() {
  return (
    <svg {...iconProps}>
      <path d="M12 3l8 3v6c0 4.5-3.4 8.2-8 9-4.6-.8-8-4.5-8-9V6z" />
    </svg>
  )
}
