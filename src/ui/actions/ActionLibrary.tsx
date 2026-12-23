import { useEffect, useMemo, useRef, useState } from 'react'
import { useGameStore } from '@/state/gameStore'
import { formatShortGameDate } from '@/simulation/gameDate'
import { ACTIONS, ACTIONS_BY_ID, CATEGORIES, initialValues, problemsFor, type ActionCategory, type ActionDef, type Field, type FormContext } from './actionCatalog'
import { ActionIcon } from './ActionIcon'
import { TargetPicker } from './TargetPicker'

type Tab = 'all' | 'favorites' | 'recent' | 'history' | ActionCategory

/** Per-player conveniences; the game works the same without them. */
function loadList(key: string): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? '[]')
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string' && ACTIONS_BY_ID[x]) : []
  } catch {
    return []
  }
}
function saveList(key: string, list: string[]) {
  try {
    localStorage.setItem(key, JSON.stringify(list))
  } catch {
    /* storage unavailable -- favorites/recents just won't persist */
  }
}
const FAV_KEY = 'ha.actionFavorites'
const RECENT_KEY = 'ha.actionRecent'

const SUPPORT_LABEL = { full: 'Simulated', partial: 'Partly simulated', none: 'Not simulated yet' } as const

/** The /starter action library: browse 50 national actions, fill in the
 *  details, pick targets, review the instruction and send it to the chat. */
export function ActionLibrary() {
  const open = useGameStore((s) => s.libraryOpen)
  if (!open) return null
  return <LibraryDialog />
}

function LibraryDialog() {
  const setOpen = useGameStore((s) => s.setLibraryOpen)
  const worldState = useGameStore((s) => s.worldState)!
  const player = worldState.entities[worldState.playerEntityId]
  const submit = useGameStore((s) => s.submitLibraryAction)
  const busy = useGameStore((s) => s.busy)

  const [tab, setTab] = useState<Tab>('all')
  const [query, setQuery] = useState('')
  const [favorites, setFavorites] = useState<string[]>(() => loadList(FAV_KEY))
  const [recent, setRecent] = useState<string[]>(() => loadList(RECENT_KEY))
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const searchRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    searchRef.current?.focus()
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [setOpen])

  const counts = useMemo(() => {
    const c: Record<string, number> = {}
    for (const a of ACTIONS) c[a.category] = (c[a.category] ?? 0) + 1
    return c
  }, [])

  const list = useMemo(() => {
    const q = query.trim().toLowerCase()
    let base: ActionDef[]
    if (tab === 'favorites') base = favorites.map((id) => ACTIONS_BY_ID[id])
    else if (tab === 'recent') base = recent.map((id) => ACTIONS_BY_ID[id])
    else if (tab === 'all' || tab === 'history') base = ACTIONS
    else base = ACTIONS.filter((a) => a.category === tab)
    if (!q) return base
    // Search always covers the whole library.
    return ACTIONS.filter((a) => `${a.name} ${a.description} ${a.category}`.toLowerCase().includes(q))
  }, [tab, query, favorites, recent])

  const toggleFavorite = (id: string) => {
    const next = favorites.includes(id) ? favorites.filter((x) => x !== id) : [...favorites, id]
    setFavorites(next)
    saveList(FAV_KEY, next)
  }
  const markUsed = (id: string) => {
    const next = [id, ...recent.filter((x) => x !== id)].slice(0, 10)
    setRecent(next)
    saveList(RECENT_KEY, next)
  }

  const selected = selectedId ? ACTIONS_BY_ID[selectedId] : null

  return (
    <div className="modal-overlay" onClick={() => setOpen(false)}>
      <div className="action-library" role="dialog" aria-modal="true" aria-label="Action library" onClick={(e) => e.stopPropagation()}>
        <header className="al-header">
          <div>
            <div className="al-title">Action Library</div>
            <div className="al-subtitle">
              {ACTIONS.length} national actions · {player.name}
            </div>
          </div>
          <input ref={searchRef} className="al-search" placeholder="Search actions..." value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search actions" />
          <button className="advisor-close" onClick={() => setOpen(false)} aria-label="Close">
            ✕
          </button>
        </header>

        <nav className="al-tabs" aria-label="Action categories">
          <TabButton id="all" tab={tab} setTab={setTab} label="All" count={ACTIONS.length} />
          {CATEGORIES.map((c) => (
            <TabButton key={c.id} id={c.id} tab={tab} setTab={setTab} label={c.label} count={counts[c.id]} />
          ))}
          <span className="al-tab-sep" />
          <TabButton id="favorites" tab={tab} setTab={setTab} label="★ Favorites" count={favorites.length} />
          <TabButton id="recent" tab={tab} setTab={setTab} label="Recent" count={recent.length} />
          <TabButton id="history" tab={tab} setTab={setTab} label="History" count={worldState.actionHistory?.length ?? 0} />
        </nav>

        <div className={`al-body${selected ? ' has-selection' : ''}`}>
          {tab === 'history' && !query ? (
            <ActionHistory />
          ) : (
            <div className="al-list" role="listbox" aria-label="Actions">
              {list.length === 0 && (
                <div className="al-empty">{tab === 'favorites' ? 'No favorites yet -- star an action to pin it here.' : tab === 'recent' ? 'Actions you execute appear here.' : 'No actions match your search.'}</div>
              )}
              {list.map((a) => (
                <div key={a.id} className={`al-item${a.id === selectedId ? ' selected' : ''}${a.support === 'none' ? ' unsupported' : ''}`} title={`${a.description}\n\n${a.consequences.map((x) => `• ${x}`).join('\n')}`}>
                  <button className="al-item-main" role="option" aria-selected={a.id === selectedId} onClick={() => setSelectedId(a.id)}>
                    <span className="al-icon">
                      <ActionIcon name={a.icon} />
                    </span>
                    <span className="al-item-text">
                      <span className="al-item-name">{a.name}</span>
                      <span className="al-item-desc">{a.description}</span>
                      <span className="al-badges">
                        <span className="al-badge">{CATEGORIES.find((c) => c.id === a.category)?.label}</span>
                        {a.target !== 'none' && <span className="al-badge target">{a.target === 'multi' ? 'Targets: one or more' : 'Target country'}</span>}
                        {a.support !== 'full' && <span className={`al-badge support-${a.support}`}>{SUPPORT_LABEL[a.support]}</span>}
                      </span>
                    </span>
                  </button>
                  <button className={`al-fav${favorites.includes(a.id) ? ' on' : ''}`} onClick={() => toggleFavorite(a.id)} aria-label={favorites.includes(a.id) ? 'Remove from favorites' : 'Add to favorites'} aria-pressed={favorites.includes(a.id)}>
                    ★
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="al-preview">
            {selected ? (
              <ActionPreview
                key={selected.id}
                def={selected}
                busy={busy}
                onBack={() => setSelectedId(null)}
                onExecute={(text, plan, edited) => {
                  markUsed(selected.id)
                  void submit(text, plan, edited)
                }}
              />
            ) : (
              <div className="al-preview-empty">
                <div className="al-preview-empty-title">Select an action</div>
                <div>Pick an action to see what it does, fill in the details and send it to your government.</div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

function TabButton({ id, tab, setTab, label, count }: { id: Tab; tab: Tab; setTab: (t: Tab) => void; label: string; count: number }) {
  return (
    <button className={`al-tab${tab === id ? ' active' : ''}`} onClick={() => setTab(id)} aria-pressed={tab === id}>
      {label} <span className="al-count">{count}</span>
    </button>
  )
}

function ActionPreview({ def, busy, onBack, onExecute }: { def: ActionDef; busy: boolean; onBack: () => void; onExecute: (text: string, plan: { steps: import('@/domain/schemas').StructuredAction[] }, edited: boolean) => void }) {
  const worldState = useGameStore((s) => s.worldState)!
  const player = worldState.entities[worldState.playerEntityId]
  const [values, setValues] = useState(() => initialValues(def, worldState, player))
  const [targetIds, setTargetIds] = useState<string[]>([])
  const [editedText, setEditedText] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)

  const ctx: FormContext = { state: worldState, player, targets: targetIds.map((id) => worldState.entities[id]).filter(Boolean), values }
  const problems = problemsFor(def, ctx)
  const ready = problems.length === 0
  const built = ready || def.support === 'none' ? def.build(ctx) : null
  const generated = built?.text ?? ''
  const text = editedText ?? generated
  const edited = editedText !== null && editedText.trim() !== generated.trim()
  const canRun = def.support !== 'none' && (edited ? text.trim().length > 0 : ready)

  const run = () => {
    if (!canRun) return
    if (def.consequential && !confirming) return setConfirming(true)
    const steps = (built?.steps ?? []).map((s) => ({ ...s, actor: player.id }))
    onExecute(text.trim(), { steps }, edited)
  }

  return (
    <div className="al-detail">
      <button className="al-back link-button" onClick={onBack}>
        ← All actions
      </button>
      <div className="al-detail-head">
        <span className="al-icon large">
          <ActionIcon name={def.icon} size={20} />
        </span>
        <div>
          <div className="al-detail-label">Action</div>
          <h3 className="al-detail-name">{def.name}</h3>
        </div>
      </div>
      <p className="al-detail-desc">{def.description}</p>

      <div className="al-block">
        <div className="al-block-title">Potential consequences</div>
        <ul className="al-consequences">
          {def.consequences.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
        {def.supportNote && <div className={`al-support support-${def.support}`}>{SUPPORT_LABEL[def.support]}: {def.supportNote}</div>}
      </div>

      {def.support !== 'none' && (
        <>
          {def.target !== 'none' && (
            <div className="al-block">
              <div className="al-block-title">{def.target === 'multi' ? 'Target countries' : 'Target country'}</div>
              <TargetPicker state={worldState} player={player} multi={def.target === 'multi'} selectedIds={targetIds} onChange={(ids) => (setTargetIds(ids), setConfirming(false))} filter={def.targetFilter} emptyHint={def.targetEmptyHint} />
            </div>
          )}

          {def.fields.length > 0 && (
            <div className="al-block">
              <div className="al-block-title">Details</div>
              <div className="al-fields">
                {def.fields.map((f) => (
                  <FieldInput key={f.key} field={f} value={values[f.key] ?? ''} onChange={(v) => (setValues({ ...values, [f.key]: v }), setConfirming(false))} />
                ))}
              </div>
            </div>
          )}

          <div className="al-block">
            <div className="al-block-title">
              Instruction to your government
              {edited && (
                <button className="link-button al-reset" onClick={() => setEditedText(null)}>
                  Reset
                </button>
              )}
            </div>
            <textarea className="al-instruction" rows={3} value={text} placeholder={ready ? '' : 'Complete the details above to generate the instruction.'} onChange={(e) => setEditedText(e.target.value)} aria-label="Instruction" />
            <div className="al-hint">
              {edited ? 'Edited: your text will be interpreted by the command parser (local AI when loaded).' : 'Sent exactly as prepared, with the targets and values above.'}
            </div>
          </div>

          {!edited && problems.length > 0 && (
            <ul className="al-problems" role="alert">
              {problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          )}
        </>
      )}

      <div className="al-actions">
        <button onClick={onBack}>Cancel</button>
        <button className={confirming ? 'danger' : 'primary'} disabled={!canRun || busy} onClick={run}>
          {def.support === 'none' ? 'Not available yet' : confirming ? 'Confirm and execute' : 'Execute action'}
        </button>
      </div>
      {confirming && <div className="al-confirm-note">This is a consequential decision. Press again to confirm.</div>}
    </div>
  )
}

function FieldInput({ field, value, onChange }: { field: Field; value: string; onChange: (v: string) => void }) {
  const label = (
    <span className="al-field-label">
      {field.label}
      {field.optional && <span className="dim"> (optional)</span>}
    </span>
  )
  if (field.kind === 'select') {
    return (
      <label className="al-field">
        {label}
        <select value={value} onChange={(e) => onChange(e.target.value)}>
          {field.optional && <option value="">--</option>}
          {field.options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        {field.help && <span className="al-help">{field.help}</span>}
      </label>
    )
  }
  return (
    <label className="al-field">
      {label}
      <input
        type={field.kind === 'number' ? 'number' : 'text'}
        inputMode={field.kind === 'number' ? 'decimal' : undefined}
        step={field.kind === 'number' ? (field.unit === 'usd_b' || field.unit === 'percent' ? 0.1 : 1) : undefined}
        min={field.kind === 'number' ? field.min : undefined}
        max={field.kind === 'number' ? field.max : undefined}
        placeholder={field.kind === 'text' ? field.placeholder : undefined}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      {field.help && <span className="al-help">{field.help}</span>}
    </label>
  )
}

function ActionHistory() {
  const history = useGameStore((s) => s.worldState?.actionHistory ?? [])
  if (history.length === 0) return <div className="al-list"><div className="al-empty">No decisions yet. Everything you order -- from the chat, this library or IGPT -- is recorded here and saved with your game.</div></div>
  return (
    <ol className="al-list al-history" reversed>
      {[...history].reverse().map((h, i) => (
        <li key={`${h.turn}-${i}`} className={`al-history-item${h.ok ? '' : ' failed'}`}>
          <div className="al-history-head">
            <span className="al-history-date">{formatShortGameDate(h.turn)}</span>
            <span className={`al-badge ${h.ok ? 'ok' : 'fail'}`}>{h.ok ? 'Carried out' : 'Not carried out'}</span>
          </div>
          <div className="al-history-label">{h.label}</div>
          <div className="al-history-msg">{h.message}</div>
        </li>
      ))}
    </ol>
  )
}
