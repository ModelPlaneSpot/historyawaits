/**
 * The living-world simulation layer. Importing this module registers every
 * system's save upgrades, so call ensureSim through here.
 */
export { ensureSim, nationOf, currentSimVersion, SIM_VERSION } from './core'
export { recordHistory, countryHistory, HISTORY_CATEGORY_LABELS } from './history'
// Systems (importing them registers their save upgrades):
import './markets'
import './people'
import './strategy'
import './research'
import './organizations'
import './intel'
import './finance'
import './taxes'
import './society'
import './companies'
import './parties'
import './order'
// Fleets: their phrases ("send the Sixth Fleet to...") come before the strait orders.
import './navy'
// Before the other orders: its phrases are the more specific ones.
import './order/hallOrders'
import './order/orders'
import './life'
import './life/orders'
import './diary'
import './affairs'
import './diary/orders'
import './laws'
import './labor'
import './epidemics'
import './climate'
import './investment'
import './lending'
import './funds'
import './lobbying'
import './regions'
import './culture'
import './plans'
import './relations'
import './geopolitics'
import './statecraftOrders'
import './publicOrders'
import './events'

/** Ticks per simulated month (30 days). */
export const MONTH_TICKS = 10
