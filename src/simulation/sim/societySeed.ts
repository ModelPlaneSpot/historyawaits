import seed from '@/data/generated/society-seed.json'

/** Real starting figures (CIA World Factbook; scripts/build-society-seed.ts).
 *  null: not published, estimated by the simulation. */
export interface SocietySeedRow {
  age0: number | null
  age65: number | null
  medianAge: number | null
  birth: number | null
  death: number | null
  migration: number | null
  tfr: number | null
  infantMortality: number | null
  lifeExp: number | null
  healthPctGdp: number | null
  physicians: number | null
  beds: number | null
  literacy: number | null
  eduPctGdp: number | null
  schoolYears: number | null
  gini: number | null
  poverty: number | null
  remittancesPct: number | null
  externalDebtUsd: number | null
  government: number | null
  investment: number | null
  currency: string | null
  currencyName: string | null
  fx: number | null
}
export const SOCIETY_SEED = seed as unknown as Record<string, SocietySeedRow | undefined>
