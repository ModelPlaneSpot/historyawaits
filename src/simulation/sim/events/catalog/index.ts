import type { EventDef } from '../types'
import { CONFLICT } from './conflict'
import { DIPLOMACY } from './diplomacy'
import { DISASTER } from './disaster'
import { ECONOMY } from './economy'
import { ENERGY } from './energy'
import { MILITARY } from './military'
import { POLITICS } from './politics'
import { SOCIETY } from './society'
import { TECHNOLOGY } from './technology'
import { TRANSPORT } from './transport'

/** All 200 kinds of international event, in the order of the brief. */
export const EVENT_DEFS: EventDef[] = [...DIPLOMACY, ...MILITARY, ...POLITICS, ...ECONOMY, ...ENERGY, ...CONFLICT, ...TECHNOLOGY, ...DISASTER, ...TRANSPORT, ...SOCIETY]
export const EVENT_BY_ID: Record<string, EventDef> = Object.fromEntries(EVENT_DEFS.map((d) => [d.id, d]))
