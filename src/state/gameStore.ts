import { HALL_ORDERS } from '@/simulation/sim/order/hallOrders'
import { create } from 'zustand'
import { findOp, placeOf } from '@/simulation/sim/ops'
import { positionOf, SEA } from '@/simulation/sim/navy'
import { useOpsStore } from './opsStore'
import type { StructuredAction, StructuredPlan, WorldState, ExecutedAction } from '@/domain/schemas'
import { workerClient } from './workerClient'
import type { ChatOp } from '@/simulation/playerOrders'
import type { MapLayer } from '@/ui/map/mapLayers'
import { interpretCommand } from '@/command/commandOrchestrator'
import { buildResolverIndex, resolveEntity } from '@/command/entityResolver'
import { groupTerritory } from '@/simulation/sim/talkPartners'
import { confidenceTier } from '@/command/types'
import { localAiEngine, type AiEngineStatus } from '@/ai/localAiEngine'
import type { InitProgressReport } from '@mlc-ai/web-llm'
import { sendAdvisorMessage, emptyAdvisorState, type AdvisorState } from '@/ai/advisorChat'
import { usePreferences, wants } from './preferences'
import { useCinema } from './cinemaStore'
import { cinemaQueue } from '@/simulation/sim/ops'
import { buildTurnSummary, type TurnSummary } from './turnSummary'
import { DEFAULT_TURN_LENGTH_DAYS, LEGACY_START_YEAR, TURN_LENGTH_OPTIONS, formatGameDate, isGameOver, setActiveCalendarStartYear } from '@/simulation/gameDate'
import { syncRollingCalendar, type RollingCalendar } from '@/simulation/rollingCalendar'
import { mapThumbnail } from '@/cloud/thumbnail'
import {
  saveGame,
  updateSave,
  loadGame,
  listSaves,
  AUTOSAVE_ID,
  saveAdvisorState,
  loadAdvisorState,
  type SaveRecord,
} from '@/persistence/db'

/** Local AI is the only AI backend the game has (no cloud fallback) -- start
 *  loading it as soon as a game is entered so it's the default experience,
 *  not something the player has to discover and opt into. No-op if it's
 *  already loading/ready, or if the browser doesn't support WebGPU. */
function startLocalAiIfSupported(): void {
  if (localAiEngine.getStatus() === 'unloaded' && localAiEngine.supportsWebGpu()) {
    void localAiEngine.initialize()
  }
}

const TURN_LENGTH_KEY = 'historyawaits.turnLengthDays'
const AUTO_ADVANCE_KEY = 'historyawaits.autoAdvanceDays'
const IMPORTANCE_RANK: Record<string, number> = { minor: 0, medium: 1, major: 2, critical: 3 }
const AUTO_ADVANCE_OPTIONS = [0, 3, 30]
function loadAutoAdvance(): number {
  try {
    const v = Number(localStorage.getItem(AUTO_ADVANCE_KEY))
    return AUTO_ADVANCE_OPTIONS.includes(v) && localStorage.getItem(AUTO_ADVANCE_KEY) !== null ? v : 3
  } catch {
    return 3
  }
}

function loadTurnLength(): number {
  try {
    const saved = Number(localStorage.getItem(TURN_LENGTH_KEY))
    if (TURN_LENGTH_OPTIONS.some((o) => o.days === saved)) return saved
  } catch {
    // storage unavailable -- fall through to the default
  }
  return DEFAULT_TURN_LENGTH_DAYS
}

/** Who turned the player's intent into an action: the local language model,
 *  the deterministic parser, or an IGPT suggestion the player executed. */
export type CommandSource = 'ai' | 'fallback' | 'igpt' | 'library'

export interface FocusTarget {
  entityId: string | null
  regionId: string | null
  /** The operation (sim/ops) to open, and places to frame ([lon, lat]). */
  opId?: string
  points?: [number, number][]
}

export interface LogEntry {
  id: string
  turn: number
  kind: 'player' | 'result' | 'error' | 'system' | 'turn'
  text: string
  source?: CommandSource
  /** Structured per-step results (status, measured changes) for command results. */
  executed?: ExecutedAction[]
  /** The news-style write-up of the order (shown as the main response). */
  dispatch?: { headline: string; dateline: string; paragraphs: string[] } | null
  /** For 'turn' entries: the world events of the time that just passed. */
  events?: { id: string; headline: string; entityIds: string[]; importance: string }[]
}

export interface PendingCommand {
  raw: string
  plan: StructuredPlan
  source: 'ai' | 'fallback'
  summary: string
}

/** Figures out which of a resolved step's ids are a region vs. a country, so
 *  a later "there"/"them" pronoun in the next command resolves against the
 *  right kind of thing. */
function lastTargetsFrom(action: StructuredAction, worldState: WorldState): { entityId: string | null; regionId: string | null } {
  let entityId: string | null = null
  let regionId: string | null = null
  if (action.target) {
    if (worldState.regions[action.target]) regionId = action.target
    else if (worldState.entities[action.target]) entityId = action.target
  }
  if (action.organization && worldState.entities[action.organization]) entityId = action.organization
  return { entityId, regionId }
}

interface GameStore {
  screen: 'menu' | 'playing'
  worldState: WorldState | null
  currentSaveId: string
  selectedEntityId: string | null
  selectedRegionId: string | null
  log: LogEntry[]
  aiStatus: AiEngineStatus
  aiProgress: InitProgressReport | null
  saves: SaveRecord[]
  /** The rolling 100-year window new campaigns start in (rollingCalendar.ts). */
  calendar: RollingCalendar
  /** Re-derives the window from the real date; called on start, every
   *  minute and whenever the tab regains focus. */
  refreshCalendar: () => void
  busy: boolean
  advisorState: AdvisorState
  advisorOpen: boolean
  /** The /starter action library over the command console. */
  libraryOpen: boolean
  advisorBusy: boolean
  advisorError: string | null

  turnSummary: TurnSummary | null
  showTurnSummary: boolean
  focusTarget: FocusTarget | null
  focusNonce: number
  cameraAutoFollow: boolean
  newsOpen: boolean
  storyDetailId: string | null
  /** How many in-game days "End Turn" advances (3, 30, 60, 90 or 180). */
  turnLengthDays: number
  /** Days that pass automatically after each executed order (0 = off). */
  autoAdvanceDays: number
  setAutoAdvanceDays: (days: number) => void
  /** The current automatic camera tour (actor -> target -> both), if any. */
  cameraTour: { ids: string[]; roles: Record<string, 'player' | 'target' | 'ally' | 'hostile' | 'event'> } | null
  cameraTourNonce: number
  /** The data layer the world map is coloured by. */
  mapLayer: MapLayer
  /** Fleets drawn on the map. */
  showFleets: boolean
  /** Cities on the map, and the one whose page is open. */
  showCities: boolean
  setShowCities: (on: boolean) => void
  cityId: string | null
  openCity: (id: string | null) => void
  setShowFleets: (on: boolean) => void
  /** The fleet the Navies page opens on. */
  navyFleetId: string | null
  openNavy: (fleetId?: string | null) => void
  setMapLayer: (layer: MapLayer) => void
  /** The organization the Alliances & unions map layer shows. */
  mapOrgId: string
  setMapOrgId: (id: string) => void
  cancelCameraTour: () => void
  standingsOpen: boolean
  igptOpen: boolean
  /** The World command-center window: which tab is open (null = closed),
   *  and the country it is focused on, if any. */
  hubTab: HubTab | null
  hubEntityId: string | null
  openHub: (tab: HubTab, entityId?: string | null) => void
  closeHub: () => void
  /** The international event the World Events page shows on top. */
  eventFocusId: string | null
  openEvent: (eventId?: string | null) => void
  /** Opens the conversation with one government, or the list. */
  openTalk: (entityId: string) => void
  openTalks: () => void
  /** International Chat: the conversation on the screen (null: the list),
   *  or a government the player is about to write to for the first time. */
  chatOpen: boolean
  chatId: string | null
  chatWith: string | null
  /** The country selection; ids already chosen when it opens. */
  chatPicker: { ids: string[]; into: string | null } | null
  /** Set when the last message could not be handled. */
  chatError: string | null
  openChats: () => void
  /** The United Nations window: which page of it is on the screen
   *  ('menu', 'drafts', 'propose', 'council', 'votes', or a draft id;
   *  'menu' is the list of pages on a phone and the drafts elsewhere). */
  unOpen: boolean
  unView: string
  openUn: (view?: string) => void
  closeUn: () => void
  openChat: (chatId: string) => void
  closeChat: () => void
  setChatPicker: (p: { ids: string[]; into: string | null } | null) => void
  chatDo: (op: ChatOp) => Promise<boolean>
  /** Selects a country and flies the map to it (closing the World window). */
  goToCountry: (id: string) => void

  /** What the player's last resolved command was about, for pronoun
   *  resolution ("send another 20,000 there" / "attack them"). */
  lastEntityId: string | null
  lastRegionId: string | null
  pendingCommand: PendingCommand | null

  startNewGame: (playerEntityId: string) => Promise<void>
  continueFromSave: (id: string) => Promise<void>
  /** Saves the game over its campaign (and so to the cloud, when signed in). */
  persist: (state?: WorldState) => Promise<void>
  /** Saves only if something changed since the last save. */
  persistIfChanged: () => void
  refreshSaves: () => Promise<void>
  submitCommand: (text: string) => Promise<void>
  executePlan: (plan: StructuredPlan, source: CommandSource, label?: string) => Promise<void>
  /** Runs an action-library instruction: the prepared plan when the text is
   *  unchanged, otherwise the edited text goes through the normal parser. */
  submitLibraryAction: (text: string, plan: StructuredPlan, edited: boolean) => Promise<void>
  setLibraryOpen: (open: boolean) => void
  executeIgptSuggestion: (action: StructuredAction, summary: string) => Promise<void>
  confirmPendingCommand: () => Promise<void>
  cancelPendingCommand: () => void
  endTurn: () => Promise<void>
  selectEntity: (id: string | null) => void
  selectRegion: (id: string | null) => void
  selectRegionAndEntity: (regionId: string, entityId: string) => void
  enableAi: () => Promise<void>
  saveNow: (name?: string) => Promise<void>
  returnToMenu: () => void
  toggleAdvisor: () => void
  askAdvisor: (text: string) => Promise<void>
  focusOn: (target: FocusTarget) => void
  clearFocus: () => void
  setCameraAutoFollow: (v: boolean) => void
  dismissTurnSummary: () => void
  toggleNews: () => void
  openStory: (id: string) => void
  closeStory: () => void
  toggleFollowStory: (id: string) => Promise<void>
  setTurnLengthDays: (days: number) => void
  toggleStandings: () => void
  toggleIgpt: () => void
  setIgptAutopilot: (enabled: boolean) => Promise<void>
}

/** A fleet where it is, and where it is going. */
function fleetPoints(state: WorldState, ref: string | null): [number, number][] | null {
  const f = state.sim?.navy?.fleets.find((x) => ref?.startsWith(`${x.id}|`))
  if (!f) return null
  const p = positionOf(f, state.turn)
  const goal = f.route.length ? SEA[f.route[f.route.length - 1].seaId] : null
  return [[p.lon, p.lat], ...(goal ? [[goal.lon, goal.lat] as [number, number]] : [])]
}

let logCounter = 0
function makeLogEntry(partial: Omit<LogEntry, 'id'>): LogEntry {
  logCounter += 1
  return { id: `log-${logCounter}`, ...partial }
}

/** Tabs of the World window (ui/hub/WorldHub.tsx). */
export type HubTab = 'econdash' | 'people' | 'geo' | 'affairs' | 'watch' | 'cabinet' | 'money' | 'atlas' | 'diary' | 'planning' | 'data' | 'documentary' | 'work' | 'climate' | 'investment' | 'regions' | 'economy' | 'society' | 'companies' | 'newspaper' | 'timeline' | 'rankings' | 'markets' | 'politics' | 'research' | 'infrastructure' | 'space' | 'diplomacy' | 'intelligence' | 'crises' | 'events' | 'order' | 'forces' | 'supply' | 'un' | 'calendar' | 'diplolife' | 'nationlife' | 'navy' | 'fdi' | 'operations' | 'command' | 'milintel'

/** Starts the camera tour of the markers a turn put on the map; false if
 *  there is none, or the player turned it off. */
function playNew(before: WorldState, after: WorldState): boolean {
  const p = usePreferences.getState()
  if (!p.cinematic) return false
  const q = cinemaQueue(before, after, useOpsStore.getState().standing)
  if (!q.length) return false
  // A tour of the countries of an order plays first (ui/map/cinema.ts waits for it).
  useCinema.getState().start(p.cinemaAll ? q : q.slice(0, 1))
  return true
}

/** The world as last saved: a save is due when it differs. */
let lastSaved: WorldState | null = null

export const useGameStore = create<GameStore>((set, get) => ({
  screen: 'menu',
  worldState: null,
  currentSaveId: AUTOSAVE_ID,
  selectedEntityId: null,
  selectedRegionId: null,
  log: [],
  aiStatus: localAiEngine.getStatus(),
  aiProgress: localAiEngine.getProgress(),
  saves: [],
  calendar: syncRollingCalendar(),
  refreshCalendar: () => {
    const next = syncRollingCalendar()
    if (next.startYear !== get().calendar.startYear || next.lastProcessedDecember1 !== get().calendar.lastProcessedDecember1) set({ calendar: next })
  },
  busy: false,
  advisorState: emptyAdvisorState(),
  advisorOpen: false,
  libraryOpen: false,
  advisorBusy: false,
  advisorError: null,

  turnSummary: null,
  showTurnSummary: false,
  focusTarget: null,
  focusNonce: 0,
  cameraAutoFollow: true,
  newsOpen: false,
  storyDetailId: null,
  turnLengthDays: loadTurnLength(),
  autoAdvanceDays: loadAutoAdvance(),
  setAutoAdvanceDays: (days) => {
    try {
      localStorage.setItem(AUTO_ADVANCE_KEY, String(days))
    } catch {
      /* not persisted */
    }
    set({ autoAdvanceDays: days })
  },
  cameraTour: null,
  mapLayer: 'political',
  showFleets: true,
  showCities: true,
  setShowCities: (on) => set({ showCities: on }),
  cityId: null,
  openCity: (id) => set({ cityId: id }),
  setShowFleets: (on) => set({ showFleets: on }),
  navyFleetId: null,
  openNavy: (fleetId = null) => {
    const f = fleetId ? get().worldState?.sim?.navy?.fleets.find((x) => x.id === fleetId) : null
    set({ hubTab: 'navy', hubEntityId: f?.ownerId ?? null, navyFleetId: fleetId, eventFocusId: null, unOpen: false, chatOpen: false })
  },
  setMapLayer: (layer) => set({ mapLayer: layer }),
  mapOrgId: 'NATO',
  setMapOrgId: (id) => set({ mapOrgId: id }),
  cameraTourNonce: 0,
  cancelCameraTour: () => set({ cameraTour: null }),
  standingsOpen: false,
  igptOpen: false,

  lastEntityId: null,
  lastRegionId: null,
  pendingCommand: null,

  startNewGame: async (playerEntityId: string) => {
    useCinema.getState().stop()
    set({ busy: true })
    // A new campaign starts on January 1 of the current rolling window.
    get().refreshCalendar()
    const res = await workerClient.newGame(playerEntityId, get().calendar.startYear)
    if (res.type === 'STATE') {
      set({
        worldState: res.state,
        screen: 'playing',
        // Each campaign its own save, kept up to date as it is played.
        currentSaveId: `c-${crypto.randomUUID()}`,
        selectedEntityId: playerEntityId,
        selectedRegionId: null,
        log: [makeLogEntry({ turn: 0, kind: 'system', text: `New game started as ${res.state.entities[playerEntityId]?.name}.` })],
        advisorState: emptyAdvisorState(),
        busy: false,
      })
      startLocalAiIfSupported()
      const name = `${res.state.entities[playerEntityId]?.name ?? 'Campaign'} ${res.state.calendarStartYear ?? get().calendar.startYear}`
      lastSaved = res.state
      await saveGame(res.state, name, true, get().currentSaveId)
      await saveAdvisorState(get().currentSaveId, emptyAdvisorState())
      await get().refreshSaves()
    } else {
      set({ busy: false })
    }
  },

  continueFromSave: async (id: string) => {
    // A loaded game replays nothing: its markers are simply there.
    useCinema.getState().stop()
    set({ busy: true })
    const state = await loadGame(id)
    if (!state) {
      set({ busy: false })
      return
    }
    const res = await workerClient.loadState(state)
    if (res.type === 'STATE') {
      const advisorState = (await loadAdvisorState(id)) ?? emptyAdvisorState()
      lastSaved = res.state
      set({
        worldState: res.state,
        screen: 'playing',
        currentSaveId: id,
        selectedEntityId: res.state.playerEntityId,
        selectedRegionId: null,
        log: [makeLogEntry({ turn: res.state.turn, kind: 'system', text: 'Game loaded.' })],
        advisorState,
        busy: false,
      })
      startLocalAiIfSupported()
    } else {
      set({ busy: false })
    }
  },

  persist: async (state) => {
    const st = state ?? get().worldState
    if (!st || get().screen !== 'playing') return
    lastSaved = st
    const player = st.entities[st.playerEntityId]?.name ?? 'Campaign'
    await updateSave(get().currentSaveId, st, `${player} ${st.calendarStartYear ?? ''}`.trim(), mapThumbnail())
  },
  persistIfChanged: () => {
    const st = get().worldState
    if (st && st !== lastSaved && get().screen === 'playing' && !get().busy) void get().persist(st).catch(() => undefined)
  },

  refreshSaves: async () => {
    set({ saves: await listSaves() })
  },

  submitCommand: async (text: string) => {
    const { worldState, selectedRegionId, lastEntityId, lastRegionId } = get()
    if (!worldState || get().busy) return
    const reply = text.trim().toLowerCase().replace(/[.!]+$/, '')
    if (/^(?:yes|y|yeah|yep|confirm|ok|okay|do it|go ahead|proceed)$/.test(reply) || /^(?:no|n|nope|cancel|stop|never mind|nevermind)$/.test(reply)) {
      const yes = !/^(?:no|n|nope|cancel|stop|never mind|nevermind)$/.test(reply)
      if (get().pendingCommand) return yes ? get().confirmPendingCommand() : get().cancelPendingCommand()
      set((s) => ({
        log: [...s.log, makeLogEntry({ turn: worldState.turn, kind: 'player', text }), makeLogEntry({ turn: worldState.turn, kind: 'system', text: 'There is nothing waiting for confirmation -- give an order, e.g. "mobilize 50,000 troops".' })],
      }))
      return
    }
    // "UN", "open the United Nations", "show the Security Council": the UN window.
    if (/^(?:(?:open|show|go to)\s+)?(?:the\s+)?(?:un|united nations|security council)(?:\s+(?:page|window))?$/i.test(text.trim().replace(/[.!]+$/, ''))) { get().openUn(/security council/i.test(text) ? 'council' : 'hall'); return }
    // "talk to Japan", "open talks with Hamas", "message Brazil": the talks window.
    const talkTo = text.trim().replace(/[.!]+$/, '').match(/^(?:(?:i\s+want\s+to|let'?s|let\s+us)\s+)?(?:talk|speak|chat|negotiate|write)\s+(?:to|with)\s+(.+)$|^(?:open|start|begin|hold)\s+(?:talks|a\s+(?:conversation|dialogue|chat))\s+with\s+(.+)$|^(?:message|contact)\s+(.+)$/i)
    if (talkTo) {
      const who = (talkTo[1] ?? talkTo[2] ?? talkTo[3]).replace(/^(?:the\s+(?:government|leaders?|leadership)\s+of\s+)/i, '')
      const group = groupTerritory(worldState, who)
      const found = group ? null : resolveEntity(who, buildResolverIndex(worldState))
      const id = group ?? (found && found.confidence >= 0.9 ? found.id : null)
      if (id && worldState.entities[id] && id !== worldState.playerEntityId) {
        get().openTalk(id)
        return
      }
      if (/^(?:everyone|anyone|other countries|someone|all)$/i.test(who)) { get().openTalks(); return }
    }
    // Locked from the moment the order is sent, so it can't be sent twice.
    set((s) => ({ log: [...s.log, makeLogEntry({ turn: worldState.turn, kind: 'player', text })], pendingCommand: null, busy: true }))

    let parsed: Awaited<ReturnType<typeof interpretCommand>>
    try {
      parsed = await interpretCommand(text, { worldState, playerEntityId: worldState.playerEntityId, selectedRegionId, lastEntityId, lastRegionId })
    } finally {
      set({ busy: false })
    }
    if (!parsed.ok || !parsed.plan) {
      set((s) => ({
        log: [...s.log, makeLogEntry({ turn: worldState.turn, kind: 'error', text: parsed.clarificationQuestion ?? parsed.error ?? 'Could not understand that command.', source: parsed.source })],
      }))
      return
    }

    const tier = confidenceTier(parsed.confidence)
    if (tier === 'medium') {
      const summary = parsed.interpretedSummary ?? 'the command above'
      set((s) => ({
        log: [...s.log, makeLogEntry({ turn: worldState.turn, kind: 'system', text: `Interpreted as: ${summary}. Confirm or cancel below.`, source: parsed.source })],
        pendingCommand: { raw: text, plan: parsed.plan!, source: parsed.source, summary },
      }))
      return
    }

    await get().executePlan(parsed.plan, parsed.source, text)
  },

  executePlan: async (plan: StructuredPlan, source: CommandSource, label?: string) => {
    const { worldState } = get()
    if (!worldState) return
    let carried = false
    set({ busy: true })
    try {
      const res = await workerClient.submitAction(plan, label)
      if (res.type !== 'ACTION_RESULT') return
      const lastStep = plan.steps[plan.steps.length - 1]
      const { entityId, regionId } = lastStep ? lastTargetsFrom(lastStep, worldState) : { entityId: null, regionId: null }
      set((s) => ({
        log: [...s.log, makeLogEntry({ turn: worldState.turn, kind: res.ok ? 'result' : 'error', text: res.message, source, executed: res.executed, dispatch: res.dispatch })],
        worldState: res.state ?? s.worldState,
        lastEntityId: entityId ?? s.lastEntityId,
        lastRegionId: regionId ?? s.lastRegionId,
        pendingCommand: null,
      }))

      const done = res.executed.filter((e) => e.status === 'executed')
      if (done.length === 0) return // a refused or invalid order never costs a turn
      carried = true

      // What happens in the hall of the UN takes place within one sitting.
      if (plan.steps.every((x) => x.action === 'civic_order' && HALL_ORDERS.includes((x.note ?? '').split('|')[0]))) return

      // Fly the camera over the countries involved: actor, then target(s).
      const player = worldState.playerEntityId
      const roles: Record<string, 'player' | 'target' | 'ally' | 'hostile' | 'event'> = { [player]: 'player' }
      for (const e of done) {
        if (!e.targetId || !worldState.entities[e.targetId] || e.targetId === player) continue
        roles[e.targetId] = ['declare_war', 'sanction', 'downgrade_relations'].includes(e.action) ? 'hostile' : ['form_alliance', 'sign_treaty'].includes(e.action) ? 'ally' : 'target'
      }
      for (const r of done.flatMap((e) => e.reactions ?? [])) roles[r.entityId] ??= 'event'
      const ids = Object.keys(roles).filter((id) => id === player || roles[id] !== 'event').slice(0, 4)
      // A new operation of ours: the camera goes to it and its way there.
      const known = new Set((worldState.sim?.ops?.list ?? []).map((o) => o.id))
      const fresh = res.state?.sim?.ops?.list.find((o) => !known.has(o.id) && o.ownerId === player)
      if (fresh) {
        if (get().cameraAutoFollow) { get().focusOn({ entityId: null, regionId: null, opId: fresh.id }); useOpsStore.getState().set({ followId: fresh.id }) } else useOpsStore.getState().selectOp(fresh.id)
      } else if (get().cameraAutoFollow || !res.executed.some((e) => e.action === 'civic_order' && /operation/.test(e.params.note ?? ''))) set((s) => ({ cameraTour: { ids, roles }, cameraTourNonce: s.cameraTourNonce + 1 }))

      // Then the world moves on (one event round by default).
      const days = get().autoAdvanceDays
      const current = get().worldState
      if (!days || !current || isGameOver(current.turn)) { if (current) playNew(worldState, current); return }
      const fromTurn = current.turn
      const adv = await workerClient.endTurn(days)
      if (adv.type !== 'STATE') return
      const events = adv.state.news
        .filter((n) => n.turn > fromTurn && wants(usePreferences.getState(), n, adv.state.playerEntityId))
        .sort((a, b) => IMPORTANCE_RANK[b.importance] - IMPORTANCE_RANK[a.importance])
        .slice(0, 3)
        .map((n) => ({ id: n.id, headline: n.headline, entityIds: n.entityIds, importance: n.importance }))
      const count = adv.state.news.filter((n) => n.turn > fromTurn && wants(usePreferences.getState(), n, adv.state.playerEntityId)).length
      set((s) => ({
        worldState: adv.state,
        log: [
          ...s.log,
          makeLogEntry({
            turn: adv.state.turn,
            kind: 'turn',
            text: `Turn ${adv.state.turnsPlayed ?? 0} · ${days} days passed (${formatGameDate(fromTurn)} → ${formatGameDate(adv.state.turn)}) · ${count} new world event${count === 1 ? '' : 's'}`,
            events,
          }),
        ],
      }))
      playNew(worldState, adv.state)
    } finally {
      set({ busy: false })
      // What was ordered should not be lost with the browser tab.
      const now = get().worldState
      if (carried && now) void get().persist(now).catch(() => undefined)
    }
  },

  executeIgptSuggestion: async (action, summary) => {
    const worldState = get().worldState
    if (!worldState) return
    set((s) => ({ log: [...s.log, makeLogEntry({ turn: worldState.turn, kind: 'player', text: `IGPT: ${summary}`, source: 'igpt' })] }))
    await get().executePlan({ steps: [action] }, 'igpt', `IGPT: ${summary}`)
  },

  confirmPendingCommand: async () => {
    const pending = get().pendingCommand
    if (!pending) return
    await get().executePlan(pending.plan, pending.source, pending.raw)
  },

  submitLibraryAction: async (text, plan, edited) => {
    const worldState = get().worldState
    if (!worldState) return
    set({ libraryOpen: false })
    if (edited) return get().submitCommand(text)
    set((s) => ({ log: [...s.log, makeLogEntry({ turn: worldState.turn, kind: 'player', text, source: 'library' })], pendingCommand: null }))
    await get().executePlan(plan, 'library', text)
  },

  setLibraryOpen: (open) => set({ libraryOpen: open }),

  cancelPendingCommand: () => {
    const worldState = get().worldState
    set((s) => ({
      pendingCommand: null,
      log: [...s.log, makeLogEntry({ turn: worldState?.turn ?? 0, kind: 'system', text: 'Cancelled.' })],
    }))
  },

  endTurn: async () => {
    const prevState = get().worldState
    if (!prevState || isGameOver(prevState.turn)) return
    set({ busy: true })
    const res = await workerClient.endTurn(get().turnLengthDays)
    if (res.type === 'STATE') {
      const prefs = usePreferences.getState()
      const all = buildTurnSummary(prevState, res.state)
      const heard = all.worldEvents.filter((n) => wants(prefs, n, res.state.playerEntityId))
      const summary: TurnSummary = { ...all, worldEvents: heard, hiddenEvents: all.worldEvents.length - heard.length }
      const gameOver = isGameOver(res.state.turn)
      set((s) => ({
        worldState: res.state,
        busy: false,
        log: [
          ...s.log,
          makeLogEntry({
            turn: res.state.turn,
            kind: 'system',
            text: gameOver ? `${formatGameDate(res.state.turn)}: the century is over.` : `${formatGameDate(res.state.turn)} begins.`,
          }),
        ],
        turnSummary: summary,
        showTurnSummary: !gameOver && prefs.turnReport,
        standingsOpen: gameOver,
      }))

      // Critical events (major war, civil war, coup, collapse, major
      // territorial change...) pull the camera toward them automatically,
      // unless the player has turned that off.
      const followed = useOpsStore.getState().followId
      if (followed && res.state.sim?.ops?.list.some((o) => o.id === followed)) {
        // The player asked to stay with one operation.
        get().focusOn({ entityId: null, regionId: null, opId: followed })
        useOpsStore.getState().set({ followId: followed })
      } else if (playNew(prevState, res.state)) {
        // The camera visits the new markers of the turn (ui/map/cinema.ts).
      } else if (get().cameraAutoFollow) {
        // A tour over the countries of the turn's major events (wars,
        // crises, summits); a lone critical event gets a direct fly-to.
        const major = res.state.news
          .filter((n) => n.turn > prevState.turn && wants(prefs, n, res.state.playerEntityId) && (n.importance === 'critical' || n.importance === 'major'))
          .sort((a, b) => IMPORTANCE_RANK[b.importance] - IMPORTANCE_RANK[a.importance])
        const ids: string[] = []
        for (const n of major) {
          const id = n.locationEntityId ?? n.entityIds[0]
          if (id && res.state.entities[id] && !ids.includes(id)) ids.push(id)
          if (ids.length >= 4) break
        }
        const critical = summary.worldEvents.find((e) => e.importance === 'critical')
        if (ids.length >= 2) {
          const roles = Object.fromEntries(ids.map((id) => [id, 'event' as const]))
          set((s) => ({ cameraTour: { ids, roles }, cameraTourNonce: s.cameraTourNonce + 1 }))
        } else if (critical && (critical.locationEntityId || critical.locationRegionId)) {
          get().focusOn({ entityId: critical.locationEntityId, regionId: critical.locationRegionId, opId: critical.opId })
        }
      }

      await get().persist(res.state)
      await get().refreshSaves()
    } else {
      set({ busy: false })
    }
  },

  selectEntity: (id) => set({ selectedEntityId: id, selectedRegionId: null }),
  selectRegion: (id) => set({ selectedRegionId: id }),
  selectRegionAndEntity: (regionId, entityId) => set({ selectedRegionId: regionId, selectedEntityId: entityId }),

  enableAi: async () => {
    await localAiEngine.initialize()
  },

  saveNow: async (name = `Save ${new Date().toLocaleString()}`) => {
    const { worldState, advisorState } = get()
    if (!worldState) return
    const id = await saveGame(worldState, name, false, `c-${crypto.randomUUID()}`, mapThumbnail())
    lastSaved = worldState
    await saveAdvisorState(id, advisorState)
    set({ currentSaveId: id })
    await get().refreshSaves()
  },

  // What changed since the last save is saved first.
  returnToMenu: () => (get().persistIfChanged(), useCinema.getState().stop(), set({ screen: 'menu', worldState: null, advisorOpen: false, libraryOpen: false, standingsOpen: false, igptOpen: false })),

  toggleAdvisor: () => {
    set((s) => ({ advisorOpen: !s.advisorOpen, advisorError: null }))
    // Belt-and-suspenders: the model already starts loading as soon as a
    // game is entered, but this catches it if that somehow hasn't fired yet.
    if (get().advisorOpen) startLocalAiIfSupported()
  },

  askAdvisor: async (text: string) => {
    const { worldState, advisorState, currentSaveId } = get()
    if (!worldState) return
    set({ advisorBusy: true, advisorError: null })
    try {
      const { state: newState } = await sendAdvisorMessage(worldState, advisorState, text)
      set({ advisorState: newState, advisorBusy: false })
      await saveAdvisorState(currentSaveId, newState)
    } catch (err) {
      console.error('Advisor chat failed', err)
      set({ advisorBusy: false, advisorError: 'The advisor failed to respond. Try again.' })
    }
  },

  focusOn: (target) => {
    // Asking to see something ends the tour of new markers.
    useCinema.getState().stop()
    // News of an operation opens the operation, at the place where it is now.
    const state = get().worldState
    const op = target.opId && state ? findOp(state, target.opId) : null
    if (op && state) {
      useOpsStore.getState().selectOp(op.id)
      const here = placeOf(op, state.turn).at
      target = { ...target, points: op.kind === 'fleet' ? fleetPoints(state, op.refId) ?? [here] : op.move && op.status !== 'completed' ? [here, op.move.path[op.move.path.length - 1]] : [here] }
    }
    set((s) => ({ focusTarget: target, focusNonce: s.focusNonce + 1, cameraTour: null }))
  },
  clearFocus: () => set({ focusTarget: null }),
  setCameraAutoFollow: (v) => set({ cameraAutoFollow: v }),
  dismissTurnSummary: () => set({ showTurnSummary: false }),
  toggleNews: () => set((s) => ({ newsOpen: !s.newsOpen })),

  openStory: (id) => set({ storyDetailId: id }),
  closeStory: () => set({ storyDetailId: null }),
  toggleFollowStory: async (id) => {
    const res = await workerClient.toggleFollowStory(id)
    if (res.type === 'STATE') set({ worldState: res.state })
  },

  setTurnLengthDays: (days) => {
    try {
      localStorage.setItem(TURN_LENGTH_KEY, String(days))
    } catch {
      // not persisted; still applies for this session
    }
    set({ turnLengthDays: days })
  },
  toggleStandings: () => set((s) => ({ standingsOpen: !s.standingsOpen })),
  hubTab: null,
  hubEntityId: null,
  openHub: (tab, entityId = null) => set({ hubTab: tab, hubEntityId: entityId, eventFocusId: null }),
  eventFocusId: null,
  openEvent: (eventId = null) => set({ hubTab: 'events', hubEntityId: null, eventFocusId: eventId }),
  closeHub: () => set({ hubTab: null }),
  chatOpen: false,
  chatId: null,
  chatWith: null,
  chatPicker: null,
  chatError: null,
  unOpen: false,
  unView: 'menu',
  openUn: (view = 'hall') => set({ unOpen: true, unView: view, chatOpen: false, chatPicker: null, hubTab: null }),
  closeUn: () => set({ unOpen: false }),
  openChats: () => set({ unOpen: false, chatOpen: true, chatId: null, chatWith: null, chatPicker: null, chatError: null, hubTab: null }),
  openChat: (chatId) => {
    set({ unOpen: false, chatOpen: true, chatId, chatWith: null, chatPicker: null, chatError: null, hubTab: null })
  },
  closeChat: () => set({ chatOpen: false, chatPicker: null, chatError: null }),
  setChatPicker: (p) => set({ chatPicker: p, chatOpen: true }),
  chatDo: async (op) => {
    // The worker takes one thing at a time; nothing is sent during a turn.
    const quiet = op.op === 'read'
    if (get().busy) return false
    set(quiet ? {} : { busy: true, chatError: null })
    try {
      const res = await workerClient.chat(op)
      if (res.type !== 'STATE') { set({ chatError: 'Your message could not be delivered. Nothing has changed; please try again.' }); return false }
      set((s) => ({ worldState: res.state, ...(op.op === 'read' ? {} : op.op === 'delete' ? (s.chatId === op.chatId ? { chatId: null } : {}) : res.chatId && (op.op === 'open' || op.op === 'write') ? { chatId: res.chatId, chatWith: null, chatPicker: null } : {}) }))
      // A signed treaty should not be lost with the browser tab.
      if (!quiet) await get().persist(res.state)
      return true
    } catch {
      set({ chatError: 'Your message could not be delivered. Nothing has changed; please try again.' })
      return false
    } finally {
      if (!quiet) set({ busy: false })
    }
  },
  openTalks: () => get().openChats(),
  openTalk: (entityId) => {
    const chats = Object.values(get().worldState?.sim?.chats ?? {}).filter((c) => !c.group && c.memberIds[0] === entityId).sort((a, b) => b.lastTurn - a.lastTurn)
    const now = get().worldState?.sim?.talks?.[entityId]?.chatId
    const c = chats.find((x) => x.id === now) ?? chats[0]
    if (c) get().openChat(c.id)
    else set({ chatOpen: true, chatId: null, chatWith: entityId, chatPicker: null, chatError: null, hubTab: null })
  },
  goToCountry: (id) => {
    set({ hubTab: null, unOpen: false })
    get().selectEntity(id)
    get().focusOn({ entityId: id, regionId: null })
  },
  toggleIgpt: () => set((s) => ({ igptOpen: !s.igptOpen })),
  setIgptAutopilot: async (enabled) => {
    const res = await workerClient.setIgptAutopilot(enabled)
    if (res.type !== 'STATE') return
    set((s) => ({
      worldState: res.state,
      log: [...s.log, makeLogEntry({ turn: res.state.turn, kind: 'system', text: enabled ? 'IGPT autopilot ON: IGPT will run your country as turns advance.' : 'IGPT autopilot OFF: you are back in command.' })],
    }))
  },
}))

// Every date on screen is formatted against the campaign being played: keep
// the shared calendar in step with whichever world state is loaded. (This
// listener was registered first, so it runs before components re-render.)
useGameStore.subscribe((s, prev) => {
  if (s.worldState !== prev.worldState && s.worldState) setActiveCalendarStartYear(s.worldState.calendarStartYear ?? LEGACY_START_YEAR)
})

// The window moves on December 1 (UTC); notice it while the game is open.
if (typeof window !== 'undefined') {
  window.setInterval(() => useGameStore.getState().refreshCalendar(), 60_000)
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && useGameStore.getState().refreshCalendar())
}

// Dev-only handle for the Playwright smoke tests (scripts/smoke-test-*.mjs).
if (import.meta.env.DEV && typeof window !== 'undefined') (window as unknown as { __gameStore: typeof useGameStore }).__gameStore = useGameStore

localAiEngine.onStatusChange((status, report) => {
  useGameStore.setState({ aiStatus: status, aiProgress: report ?? null })
})

export function isAutosave(save: SaveRecord): boolean {
  return save.id === AUTOSAVE_ID
}
// Browser tests: load a modified world (e.g. with a crisis under way) into the worker.
if (import.meta.env.DEV && typeof window !== 'undefined')
  (window as unknown as { __loadWorld: (s: WorldState) => Promise<void> }).__loadWorld = async (s: WorldState) => {
    const res = await workerClient.loadState(s)
    if (res.type === 'STATE') useGameStore.setState({ worldState: res.state })
  }
