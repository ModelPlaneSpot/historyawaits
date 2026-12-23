import type { PowerRole, WorldEntity } from '@/domain/schemas'
import { continentOf } from '@/simulation/newGame'
import { fmtCompact, fmtUsd, GOVERNMENT_LABELS, ROLE_LABELS } from '../labels'
import { CountryMiniMap } from './CountryMiniMap'

/** Right-hand side of New Game: the selected country as it starts the game.
 *  Everything shown comes from the country database. */
export function CountryPreview({ entity, busy, onStart }: { entity: WorldEntity | null; busy: boolean; onStart: () => void }) {
  if (!entity) {
    return (
      <div className="country-preview empty">
        <div className="country-preview-empty">
          <div className="country-preview-empty-title">Choose your nation</div>
          <div>Select a country from the list to see its starting position. Double-click a country to start right away.</div>
        </div>
      </div>
    )
  }
  const g = entity.government
  const continent = continentOf(entity)
  const subregion = 'subregion' in entity ? entity.subregion : null
  return (
    <div className="country-preview" key={entity.id}>
      <div className="country-preview-head">
        <span className={`fi fi-${entity.flagCode} country-preview-flag`} />
        <div className="country-preview-names">
          <div className="country-preview-name">{entity.name}</div>
          <div className="country-preview-official">{entity.officialName}</div>
        </div>
      </div>
      {entity.kind === 'disputed_entity' && <div className="country-preview-disputed">Disputed territory · {entity.status.replace(/_/g, ' ')}</div>}

      <CountryMiniMap entityId={entity.id} latlng={entity.latlng} />
      {(subregion || continent) && <div className="country-preview-region">{subregion ?? continent}</div>}

      <dl className="country-preview-stats">
        <div>
          <dt>Capital</dt>
          <dd>{entity.capital}</dd>
        </div>
        <div>
          <dt>Population</dt>
          <dd>{fmtCompact(entity.population.total)}</dd>
        </div>
        <div>
          <dt>GDP</dt>
          <dd>{fmtUsd(entity.economy.gdpUsd)}</dd>
        </div>
        <div>
          <dt>Government</dt>
          <dd>{GOVERNMENT_LABELS[g.type]}</dd>
        </div>
      </dl>

      <div className="country-preview-leaders">
        <Leader title={g.headOfStateTitle ?? 'Head of state'} name={g.headOfState} role={g.headOfStateRole} />
        {g.headOfGovernment && <Leader title={g.headOfGovernmentTitle ?? 'Head of government'} name={g.headOfGovernment} role={g.headOfGovernmentRole ?? undefined} />}
      </div>

      <button className="primary country-preview-start" onClick={onStart} disabled={busy}>
        {busy ? 'Starting...' : `Start as ${entity.name}`}
      </button>
    </div>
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
