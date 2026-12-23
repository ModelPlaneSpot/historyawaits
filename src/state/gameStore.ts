import { create } from 'zustand'
import type { StructuredAction, StructuredPlan, WorldState, ExecutedAction } from '@/domain/schemas'
import { workerClient } from './workerClient'
import { interpretCommand } from '@/command/commandOrchestrator'
import { confidenceTier } from '@/command/types'
import { localAiEngine, type AiEngineStatus } from '@/ai/localAiEngine'
import type { InitProgressReport } from '@mlc-ai/web-llm'
import { sendAdvisorMessage, emptyAdvisorState, type AdvisorState } from '@/ai/advisorChat'
import { buildTurnSummary, type TurnSummary } from './turnSummary'
import { DEFAULT_TURN_LENGTH_DAYS, LEGACY_START_YEAR, TURN_LENGTH_OPTIONS, formatGameDate, isGameOver, setActiveCalendarStartYear } from '@/simulation/gameDate'
import { syncRollingCalendar, type RollingCalendar } from '@/simulation/rollingCalendar'
import {
  saveGame,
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
}

export interface LogEntry {
  id: string
  turn: number
  kind: 'player' | 'result' | 'error' | 'system'
  text: string
  source?: CommandSource
  /** Structured per-step results (status, measured changes) for command results. */
  executed?: ExecutedAction[]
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
  standingsOpen: boolean
  igptOpen: boolean

  /** What the player's last resolved command was about, for pronoun
   *  resolution ("send another 20,000 there" / "attack them"). */
  lastEntityId: string | null
  lastRegionId: string | null
  pendingCommand: PendingCommand | null

  startNewGame: (playerEntityId: string) => Promise<void>
  continueFromSave: (id: string) => Promise<void>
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

let logCounter = 0
function makeLogEntry(partial: Omit<LogEntry, 'id'>): LogEntry {
  logCounter += 1
  return { id: `log-${logCounter}`, ...partial }
}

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
  standingsOpen: false,
  igptOpen: false,

  lastEntityId: null,
  lastRegionId: null,
  pendingCommand: null,

  startNewGame: async (playerEntityId: string) => {
    set({ busy: true })
    // A new campaign starts on January 1 of the current rolling window.
    get().refreshCalendar()
    const res = await workerClient.newGame(playerEntityId, get().calendar.startYear)
    if (res.type === 'STATE') {
      set({
        worldState: res.state,
        screen: 'playing',
        currentSaveId: AUTOSAVE_ID,
        selectedEntityId: playerEntityId,
        selectedRegionId: null,
        log: [makeLogEntry({ turn: 0, kind: 'system', text: `New game started as ${res.state.entities[playerEntityId]?.name}.` })],
        advisorState: emptyAdvisorState(),
        busy: false,
      })
      startLocalAiIfSupported()
      await saveGame(res.state, 'Autosave', true)
      await saveAdvisorState(AUTOSAVE_ID, emptyAdvisorState())
      await get().refreshSaves()
    } else {
      set({ busy: false })
    }
  },

  continueFromSave: async (id: string) => {
    set({ busy: true })
    const state = await loadGame(id)
    if (!state) {
      set({ busy: false })
      return
    }
    const res = await workerClient.loadState(state)
    if (res.type === 'STATE') {
      const advisorState = (await loadAdvisorState(id)) ?? emptyAdvisorState()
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

  refreshSaves: async () => {
    set({ saves: await listSaves() })
  },

  submitCommand: async (text: string) => {
    const { worldState, selectedRegionId, lastEntityId, lastRegionId } = get()
    if (!worldState) return
    set((s) => ({ log: [...s.log, makeLogEntry({ turn: worldState.turn, kind: 'player', text })], pendingCommand: null }))

    const parsed = await interpretCommand(text, { worldState, playerEntityId: worldState.playerEntityId, selectedRegionId, lastEntityId, lastRegionId })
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
    const res = await workerClient.submitAction(plan, label)
    if (res.type === 'ACTION_RESULT') {
      const lastStep = plan.steps[plan.steps.length - 1]
      const { entityId, regionId } = lastStep ? lastTargetsFrom(lastStep, worldState) : { entityId: null, regionId: null }
      set((s) => ({
        log: [...s.log, makeLogEntry({ turn: worldState.turn, kind: res.ok ? 'result' : 'error', text: res.message, source, executed: res.executed })],
        worldState: res.state ?? s.worldState,
        lastEntityId: entityId ?? s.lastEntityId,
        lastRegionId: regionId ?? s.lastRegionId,
        pendingCommand: null,
      }))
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
      const summary = buildTurnSummary(prevState, res.state)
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
        showTurnSummary: !gameOver,
        standingsOpen: gameOver,
      }))

      // Critical events (major war, civil war, coup, collapse, major
      // territorial change...) pull the camera toward them automatically,
      // unless the player has turned that off.
      if (get().cameraAutoFollow) {
        const critical = summary.worldEvents.find((e) => e.importance === 'critical')
        if (critical && (critical.locationEntityId || critical.locationRegionId)) {
          get().focusOn({ entityId: critical.locationEntityId, regionId: critical.locationRegionId })
        }
      }

      await saveGame(res.state, 'Autosave', true)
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
    const id = await saveGame(worldState, name, false)
    await saveAdvisorState(id, advisorState)
    set({ currentSaveId: id })
    await get().refreshSaves()
  },

  returnToMenu: () => set({ screen: 'menu', worldState: null, advisorOpen: false, libraryOpen: false, standingsOpen: false, igptOpen: false }),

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

  focusOn: (target) => set((s) => ({ focusTarget: target, focusNonce: s.focusNonce + 1 })),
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
if (import.meta.env.DEV) (window as unknown as { __gameStore: typeof useGameStore }).__gameStore = useGameStore

localAiEngine.onStatusChange((status, report) => {
  useGameStore.setState({ aiStatus: status, aiProgress: report ?? null })
})

export function isAutosave(save: SaveRecord): boolean {
  return save.id === AUTOSAVE_ID
}
