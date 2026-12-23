import { useEffect, useState } from 'react'

/** Real-world local detail built by scripts/build-local-facts.ts and served
 *  as static files under public/data/, fetched the first time a panel needs
 *  them (keeps ~1MB out of the startup bundle). */
export interface RegionFacts {
  cities: { name: string; pop: number; capital?: boolean }[]
  airports: { name: string; iata?: string; large: boolean }[]
  airportCount: number
  ports: string[]
  bases: { name: string; operatorId?: string }[]
}

export interface CountryFacts {
  majorCities: string | null
  terrain: string | null
  resources: string | null
  roads: string | null
  railways: string | null
  airports: string | null
  ports: string | null
  forces: string | null
  personnel: string | null
  deployments: string | null
  background: string | null
  militaryExpenditure: string | null
  equipment: string | null
  exports: string | null
  imports: string | null
  exportsUsd: number | null
  importsUsd: number | null
  exportPartners: string | null
  importPartners: string | null
  exportCommodities: string | null
  inflation: string | null
  inflationPct: number | null
  gdpGrowthPct: number | null
  personnelActive: number | null
  militaryPctGdp: number | null
  unemployment: string | null
  unemploymentPct: number | null
  urbanization: string | null
  urbanPct: number | null
  populationGrowth: string | null
  populationGrowthPct: number | null
  languages: string | null
  literacy: string | null
  schoolYears: string | null
  educationSpending: string | null
  foreignForces: { fromId: string; text: string }[]
  foreignBases: { operatorId: string; count: number }[]
  coveredBy?: string
}

export interface LocalFacts {
  regions: Record<string, RegionFacts>
  countries: Record<string, CountryFacts>
}

export const FACT_SOURCES = 'Sources: CIA World Factbook (national figures), GeoNames (cities), OurAirports (airports), Wikidata (ports, military bases).'

let cache: LocalFacts | null = null
let pending: Promise<LocalFacts | null> | null = null

function load(): Promise<LocalFacts | null> {
  pending ??= Promise.all([
    fetch(`${import.meta.env.BASE_URL}data/region-facts.json`).then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status))))),
    fetch(`${import.meta.env.BASE_URL}data/country-facts.json`).then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status))))),
  ])
    .then(([regions, countries]) => (cache = { regions, countries }))
    .catch((err) => {
      console.error('Could not load local facts', err)
      pending = null // let a later panel open retry
      return null
    })
  return pending
}

/** null while loading (or if the files can't be fetched). */
export function useLocalFacts(): LocalFacts | null {
  const [facts, setFacts] = useState<LocalFacts | null>(cache)
  useEffect(() => {
    if (facts) return
    let cancelled = false
    void load().then((f) => {
      if (!cancelled && f) setFacts(f)
    })
    return () => {
      cancelled = true
    }
  }, [facts])
  return facts
}

export function formatPopulation(n: number): string {
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`
  if (n >= 1e3) return `${Math.round(n / 1e3)}k`
  return String(n)
}
