import type { Region, War, WorldState } from '@/domain/schemas'
import { FACT_SOURCES, formatPopulation, useLocalFacts } from '@/data/localFacts'
import { FactRow } from './FactRow'
import { useOrder } from '../hub/kit'
import { formatShortGameDate } from '@/simulation/gameDate'
import { STATUS_HINT, STATUS_LABEL, TRANSFER_LABEL, landOf, ownershipHistory, regionStatus } from '@/simulation/modules/sovereignty'

const UNAVAILABLE = 'Data unavailable'

function fmtNum(n: number): string {
  return Math.round(n).toLocaleString()
}
function fmtUsd(n: number): string {
  if (Math.abs(n) >= 1e12) return `$${(n / 1e12).toFixed(2)}T`
  if (Math.abs(n) >= 1e9) return `$${(n / 1e9).toFixed(1)}B`
  if (Math.abs(n) >= 1e6) return `$${(n / 1e6).toFixed(1)}M`
  return `$${n.toFixed(0)}`
}

export function RegionPanel({ region, worldState }: { region: Region; worldState: WorldState }) {
  const controller = worldState.entities[region.controllerId]
  const originalOwner = worldState.entities[region.countryId] // whose land it legally is
  const status = regionStatus(worldState, region)
  const player = worldState.playerEntityId
  const order = useOrder()
  const claimants = region.contestedByIds.map((id) => worldState.entities[id]?.name ?? id)
  const record = ownershipHistory(worldState, region.id)
  const occupier = region.occupyingOrganizationId ? worldState.organizations[region.occupyingOrganizationId] : null
  const swatchColor = (controller ?? originalOwner)?.mapColor

  const estimatedPopulation = originalOwner ? Math.round(originalOwner.population.total * region.populationShare) : null
  const estimatedGdp = originalOwner ? originalOwner.economy.gdpUsd * region.gdpShare : null

  const activeWar = Object.values(worldState.wars).find(
    (w) => w.active && w.contestedRegionIds.includes(region.id),
  )
  const isForeignControlled = region.controllerId !== region.countryId && !occupier

  return (
    <section className="region-panel">
      <div className="region-panel-header">
        <span className="region-eyebrow">Region</span>
        {swatchColor && <span className="color-swatch" style={{ background: swatchColor }} />}
        <h2 className="region-name">{region.name}</h2>
        <div className="region-subtitle">
          {originalOwner ? `Region of ${originalOwner.name}` : UNAVAILABLE}
          {region.isCapitalRegion && <span className="region-tag capital-tag">Capital region</span>}
        </div>
      </div>

      <div className="stat-row">
        <span>Current controller</span>
        <span>{occupier ? occupier.name : (controller?.name ?? UNAVAILABLE)}</span>
      </div>
      <div className="stat-row">
        <span>Legal owner</span>
        <span>{originalOwner?.name ?? UNAVAILABLE}</span>
      </div>
      <div className="stat-row">
        <span>Status</span>
        <span title={STATUS_HINT[status]}>{STATUS_LABEL[status]}{occupier ? ` by ${occupier.name}` : isForeignControlled && controller ? ` by ${controller.name}` : ''}</span>
      </div>
      <div className="stat-row">
        <span>Claimed by others</span>
        <span>{claimants.length ? claimants.join(', ') : 'No'}</span>
      </div>
      <div className="region-note">{STATUS_HINT[status]}</div>
      {isForeignControlled && region.controllerId === player && (
        <div className="region-actions">
          <button className="primary" onClick={() => order(`annex ${region.name}`)}>Annex {region.name}</button>
          <button onClick={() => order(`return the occupied land to ${originalOwner?.name}`)}>Return all occupied land</button>
        </div>
      )}
      <div className="stat-row">
        <span>Frontline status</span>
        <span>{activeWar ? 'Active frontline (contested in ongoing war)' : 'No active conflict'}</span>
      </div>

      <h3>Population &amp; economy</h3>
      <div className="stat-row">
        <span>Population (est.)</span>
        <span>{estimatedPopulation !== null ? fmtNum(estimatedPopulation) : UNAVAILABLE}</span>
      </div>
      <div className="stat-row">
        <span>Share of national population</span>
        <span>{(region.populationShare * 100).toFixed(1)}%</span>
      </div>
      <div className="stat-row">
        <span>Economic output (est.)</span>
        <span>{estimatedGdp !== null ? fmtUsd(estimatedGdp) : UNAVAILABLE}</span>
      </div>
      <div className="stat-row">
        <span>Share of national GDP</span>
        <span>{(region.gdpShare * 100).toFixed(1)}%</span>
      </div>
      <div className="stat-row">
        <span>Infrastructure level</span>
        <span>{region.infrastructureLevel.toFixed(0)}/100</span>
      </div>
      <div className="stat-row">
        <span>Stability (unrest)</span>
        <span>{(100 - region.unrest).toFixed(0)}/100</span>
      </div>

      {record.length > 0 && (
        <>
          <h3>Ownership history</h3>
          {record.slice(-8).reverse().map((o) => (
            <div className="stat-row" key={o.id}>
              <span>{formatShortGameDate(o.turn)}</span>
              <span>{TRANSFER_LABEL[o.kind]}: {worldState.entities[o.fromId]?.name ?? o.fromId} → {worldState.entities[o.toId]?.name ?? o.toId}{o.kind === 'annexation' && (o.recognizedBy.length || o.rejectedBy.length) ? ` (recognized by ${o.recognizedBy.length}, rejected by ${o.rejectedBy.length})` : ''}{o.reversedTurn != null ? ' (reversed)' : ''}</span>
            </div>
          ))}
        </>
      )}

      <LocalDetail region={region} worldState={worldState} activeWar={activeWar ?? null} />
    </section>
  )
}

/** Real-world detail for the region (cities, airports, ports, bases placed by
 *  their coordinates) plus the country's national figures, and which forces
 *  are actually here right now in the simulation. */
function LocalDetail({ region, worldState, activeWar }: { region: Region; worldState: WorldState; activeWar: War | null }) {
  const facts = useLocalFacts()
  const name = (id: string) => worldState.entities[id]?.name ?? id
  if (!facts) {
    return (
      <>
        <h3>Local detail</h3>
        <div className="region-note">Loading local detail…</div>
      </>
    )
  }
  const local = facts.regions[region.id]
  // Geography stays with the land, whoever owns it now.
  const national = facts.countries[landOf(region)]
  const controller = worldState.entities[region.controllerId]
  const occupier = region.occupyingOrganizationId ? worldState.organizations[region.occupyingOrganizationId] : null

  const forces: string[] = []
  if (activeWar) forces.push(`Frontline: ${activeWar.attackerIds.map(name).join(', ')} vs ${activeWar.defenderIds.map(name).join(', ')}`)
  if (occupier) forces.push(`${occupier.name} fighters (strength ${occupier.strength}/100)`)
  if (controller) forces.push(`${controller.name}: ${Math.round(controller.military.personnelActive).toLocaleString()} active troops nationwide (not tracked per region)`)
  const foreignHere = new Map<string, number>()
  for (const b of local?.bases ?? []) if (b.operatorId) foreignHere.set(b.operatorId, (foreignHere.get(b.operatorId) ?? 0) + 1)
  for (const [op, n] of foreignHere) forces.push(`${name(op)}: ${n} base${n === 1 ? '' : 's'} in this region`)

  return (
    <>
      <h3>Local detail</h3>
      <FactRow label="Major cities">
        {local?.cities.length
          ? local.cities.map((c) => `${c.name}${c.capital ? ' (capital)' : ''} ${formatPopulation(c.pop)}`).join(', ')
          : 'No city over 15,000 people'}
      </FactRow>
      <FactRow label="Terrain" scope="nationwide">
        {national?.terrain}
      </FactRow>
      <FactRow label="Local resources" scope="nationwide">
        {national?.resources}
      </FactRow>
      <FactRow label="Roads / railways" scope="nationwide">
        {[national?.roads && `Roads ${national.roads}`, national?.railways && `Railways ${national.railways}`].filter(Boolean).join('; ') || null}
      </FactRow>
      <FactRow label="Airports / ports">
        {[
          local?.airports.length
            ? `Airports: ${local.airports.map((a) => (a.iata ? `${a.name} (${a.iata})` : a.name)).join(', ')}${local.airportCount > local.airports.length ? ` +${local.airportCount - local.airports.length} more` : ''}`
            : 'No airport with scheduled flights',
          local?.ports.length ? `Ports: ${local.ports.join(', ')}` : null,
        ]
          .filter(Boolean)
          .join('. ')}
      </FactRow>
      <FactRow label="Military bases">
        {local?.bases.length ? local.bases.map((b) => (b.operatorId ? `${b.name} (${name(b.operatorId)})` : b.name)).join(', ') : 'No major bases listed'}
      </FactRow>
      <FactRow label="Military forces present">{forces.join('. ')}</FactRow>
      <p className="region-note">
        {FACT_SOURCES}
        {national?.coveredBy ? ` National figures are ${name(national.coveredBy)}'s, which the Factbook includes ${name(landOf(region))} in.` : ''}
      </p>
    </>
  )
}
