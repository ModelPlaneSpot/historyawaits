/**
 * The living-world simulation layer. Importing this module registers every
 * system's save upgrades, so call ensureSim through here.
 */
export { ensureSim, nationOf, currentSimVersion, SIM_VERSION } from './core'
export { recordHistory, countryHistory, HISTORY_CATEGORY_LABELS } from './history'
// Systems (importing them registers their save upgrades):
import './markets'

/** Ticks per simulated month (30 days). */
export const MONTH_TICKS = 10
