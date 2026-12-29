import { useState } from 'react'
import { NewsCategory, type NewsImportance, type WorldState } from '@/domain/schemas'
import { useGameStore, type HubTab } from '@/state/gameStore'
import { usePreferences } from '@/state/preferences'
import { EXPORTS, download } from '@/state/exportData'
import { MAP_LAYERS } from '@/ui/map/mapLayers'
import { CountryPicker } from './common'
import { ALL_TABS } from './tabs'

const IMPORTANCE: { id: NewsImportance; label: string }[] = [{ id: 'minor', label: 'Everything' }, { id: 'medium', label: 'Medium and above' }, { id: 'major', label: 'Major and critical' }, { id: 'critical', label: 'Critical only' }]
const words = (x: string) => (x[0].toUpperCase() + x.slice(1)).replace('_', ' ')

/** Files to take away, views to come back to, and what to be told about. */
export function DataTab({ state }: { state: WorldState }) {
  const p = usePreferences()
  const { mapLayer, setMapLayer, openHub, cameraAutoFollow, setCameraAutoFollow } = useGameStore()
  const [name, setName] = useState('')
  const [tab, setTab] = useState<HubTab>('economy')
  const [country, setCountry] = useState<string | null>(null)
  const layer = MAP_LAYERS.find((l) => l.id === mapLayer)?.label
  const title = name.trim() || `${ALL_TABS.find((t) => t.id === tab)?.label}${country ? `: ${state.entities[country]?.name}` : ''}`
  const save = () => {
    p.change({ views: [...p.views.filter((v) => v.name !== title), { name: title, tab, entityId: country, layer: mapLayer }].slice(-20) })
    setName('')
  }
  return (
    <div className="hub-sys hub-economy">
      <section className="hub-card">
        <div className="hub-card-title">Export data</div>
        {EXPORTS.map((x) => (
          <div key={x.id} className="hub-pair">
            <span><strong>{x.label}</strong> <span className="hub-muted">{x.hint}</span></span>
            <span><button className="hub-btn" onClick={() => download(state, x.id)}>Download {x.ext === 'csv' ? 'spreadsheet (CSV)' : 'JSON'}</button></span>
          </div>
        ))}
      </section>
      <section className="hub-card">
        <div className="hub-card-title">Saved views</div>
        {p.views.length === 0 && <div className="hub-muted">None yet. A view remembers a page, a country and the map colours.</div>}
        {p.views.map((v) => (
          <div key={v.name} className="hub-pair">
            <span><button className="hub-link" onClick={() => { if (MAP_LAYERS.some((l) => l.id === v.layer)) setMapLayer(v.layer); openHub(ALL_TABS.some((t) => t.id === v.tab) ? v.tab : 'economy', v.entityId && state.entities[v.entityId] ? v.entityId : null) }}>{v.name}</button> <span className="hub-muted">map: {MAP_LAYERS.find((l) => l.id === v.layer)?.label ?? 'Political'}</span></span>
            <span><button className="hub-btn" aria-label={`Remove ${v.name}`} onClick={() => p.change({ views: p.views.filter((x) => x !== v) })}>Remove</button></span>
          </div>
        ))}
        <div className="hub-row">
          <select aria-label="Page" value={tab} onChange={(ev) => setTab(ev.target.value as HubTab)}>{ALL_TABS.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}</select>
          <CountryPicker state={state} value={country} onChange={setCountry} allLabel="My country or the world" />
          <input className="hub-search" placeholder={title} aria-label="Name of the view" value={name} onChange={(ev) => setName(ev.target.value)} />
          <button className="hub-btn primary" onClick={save}>Save view</button>
        </div>
        <div className="hub-muted hub-hint">It keeps the map colours in use now: {layer}.</div>
      </section>
      <section className="hub-card">
        <div className="hub-card-title">Notifications</div>
        <div className="hub-row">
          <label>Report news that is <select value={p.minImportance} onChange={(ev) => p.change({ minImportance: ev.target.value as NewsImportance })}>{IMPORTANCE.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select></label>
          <label>about <select value={p.scope} onChange={(ev) => p.change({ scope: ev.target.value as 'world' | 'own' })}><option value="world">the whole world</option><option value="own">my country only</option></select></label>
        </div>
        <div className="hub-row">
          {NewsCategory.options.map((k) => <label key={k} className="hub-check"><input type="checkbox" checked={!p.muted.includes(k)} onChange={(ev) => p.change({ muted: ev.target.checked ? p.muted.filter((x) => x !== k) : [...p.muted, k] })} /> {words(k)}</label>)}
        </div>
        <label className="hub-check"><input type="checkbox" checked={p.turnReport} onChange={(ev) => p.change({ turnReport: ev.target.checked })} /> Show a report after every turn</label>
        <label className="hub-check"><input type="checkbox" checked={cameraAutoFollow} onChange={(ev) => setCameraAutoFollow(ev.target.checked)} /> Move the map to important events</label>
        <label className="hub-check"><input type="checkbox" checked={p.cinematic} onChange={(ev) => p.change({ cinematic: ev.target.checked })} /> Fly to each new marker on the map after a turn</label>
        <div className="hub-row">
          <label className="hub-check">Speed <select value={p.cinemaSpeed} onChange={(ev) => p.change({ cinemaSpeed: ev.target.value as typeof p.cinemaSpeed })}><option value="slow">Slow</option><option value="normal">Normal</option><option value="fast">Fast</option></select></label>
          <label className="hub-check"><input type="checkbox" checked={p.cinemaAll} onChange={(ev) => p.change({ cinemaAll: ev.target.checked })} /> All new markers (otherwise only the first)</label>
        </div>
        <div className="hub-muted hub-hint">This decides what the turn report, the chat and the camera show you. Nothing is lost: the timeline and the news keep everything. Critical news about your own country always gets through.</div>
      </section>
    </div>
  )
}
