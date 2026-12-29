import { useEffect, useRef, useState } from 'react'
import type { SaveRecord } from '@/persistence/db'
import { useGameStore } from '@/state/gameStore'
import { API_URL } from '@/cloud/api'
import {
  deleteAccount, deleteCampaign, duplicateCampaign, library, openCampaign, postpone, refreshAccount, refreshCampaigns, renameCampaign, resolve, restoreVersion, signIn, signOut, signOutDevice, syncNow, unsent, useCloud, versionsOf,
  type CloudVersion, type LibraryEntry,
} from '@/cloud/cloud'

const WHEN = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const DAY = new Intl.DateTimeFormat(undefined, { dateStyle: 'long' })
const at = (t: string | number | null) => (t ? WHEN.format(typeof t === 'number' ? t : Date.parse(t)) : 'never')
const size = (b: number) => (b < 1e6 ? `${Math.max(1, Math.round(b / 1e3))} KB` : `${(b / 1e6).toFixed(1)} MB`)
function hours(s: number) {
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  return h ? `${h} h ${m} min` : `${m} min`
}
const err = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong')

/** "Saving…", "Saved to cloud", "Synchronization failed", "Offline – changes waiting to sync". */
export function CloudStatus({ compact = false }: { compact?: boolean }) {
  const { status, sync, syncError, pending, lastSyncAt, slow, conflict, user } = useCloud()
  // Nothing to say about a cloud that isn't there (not set up, or down) to someone who never signed in.
  if (status === 'off' || (status === 'unreachable' && !user)) return null
  let text: string
  let kind: string
  let tip: string
  if (status === 'signed-out') { text = 'Not signed in'; kind = 'out'; tip = 'Your game is saved in this browser only. Sign in with Google to keep it in the cloud.' }
  else if (status === 'connecting') { text = slow ? 'Waking the cloud…' : 'Connecting…'; kind = 'busy'; tip = 'Connecting to your account. Your game is saved in this browser meanwhile.' }
  else if (status === 'unreachable') { text = 'Cloud unavailable'; kind = 'off'; tip = 'The cloud server cannot be reached. Your game is saved in this browser.' }
  else if (conflict || /another device/.test(syncError ?? '')) { text = 'Choose a version'; kind = 'failed'; tip = 'A campaign was played on two devices. Both versions are kept: click to choose which to continue.' }
  else if (sync === 'saving') { text = 'Saving…'; kind = 'busy'; tip = 'Uploading to your account.' }
  else if (sync === 'offline') { text = pending ? 'Offline – changes waiting to sync' : 'Offline'; kind = 'offline'; tip = 'No connection. Your game is saved in this browser and uploads when the connection returns.' }
  else if (sync === 'failed') { text = 'Synchronization failed'; kind = 'failed'; tip = `${syncError ?? 'The last upload failed.'} Click to try again.` }
  else if (pending) { text = `${pending} waiting to sync`; kind = 'busy'; tip = 'About to upload.' }
  else { text = lastSyncAt ? 'Saved to cloud' : 'Cloud on'; kind = 'ok'; tip = lastSyncAt ? `Last saved to your account ${at(lastSyncAt)}.` : 'Signed in: your campaigns save to your account.' }
  const click = () => (status === 'signed-out' ? signIn() : status === 'signed-in' ? void syncNow() : useCloud.getState().set({ accountOpen: true }))
  return (
    <button className={`cloud-status cloud-${kind}${compact ? ' compact' : ''}`} onClick={click} title={tip} aria-label={`${text}. ${tip}`}>
      <span className="cloud-dot" aria-hidden />
      <span className="cloud-text">{text}</span>
    </button>
  )
}

function Avatar({ src, name, big = false }: { src: string | null; name: string; big?: boolean }) {
  const [broken, setBroken] = useState(false)
  return src && !broken ? (
    <img className={`cloud-avatar${big ? ' big' : ''}`} src={src} alt="" referrerPolicy="no-referrer" onError={() => setBroken(true)} />
  ) : (
    <span className={`cloud-avatar initial${big ? ' big' : ''}`} aria-hidden>{name.slice(0, 1).toUpperCase()}</span>
  )
}

/** Google's own sign-in button style. */
export function GoogleButton({ label = 'Continue with Google' }: { label?: string }) {
  const { status, slow } = useCloud()
  const disabled = status === 'connecting' || status === 'unreachable'
  return (
    <button className="google-button" onClick={signIn} disabled={disabled} title={status === 'unreachable' ? 'The cloud server cannot be reached right now.' : 'Sign in with your Google account. History Awaits sees your name and picture, and keeps your campaigns in your account.'}>
      <svg viewBox="0 0 48 48" width="18" height="18" aria-hidden>
        <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9 3.5l6.7-6.7C35.6 2.4 30.2 0 24 0 14.6 0 6.6 5.4 2.6 13.2l7.8 6.1C12.3 13.6 17.7 9.5 24 9.5z" />
        <path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.6 7l7.2 5.6c4.2-3.9 7.1-9.6 7.1-17.1z" />
        <path fill="#FBBC05" d="M10.4 28.7c-.5-1.4-.7-2.9-.7-4.7s.3-3.3.7-4.7l-7.8-6.1C1 16.5 0 20.1 0 24s1 7.5 2.6 10.8l7.8-6.1z" />
        <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.2-5.6c-2.2 1.5-5 2.4-8.7 2.4-6.3 0-11.7-4.1-13.6-9.8l-7.8 6.1C6.6 42.6 14.6 48 24 48z" />
      </svg>
      <span>{status === 'connecting' ? (slow ? 'Waking the cloud…' : 'Connecting…') : label}</span>
    </button>
  )
}

/** The account in the main menu's corner: sign in, or who is signed in. */
export function AccountChip() {
  const { status, user } = useCloud()
  if (status === 'off' || status === 'unreachable') return null
  if (status === 'signed-in' && user)
    return (
      <button className="account-chip" onClick={() => useCloud.getState().set({ accountOpen: true })} title="Your account">
        <Avatar src={user.picture} name={user.name} />
        <span className="account-chip-name">{user.name}</span>
        <CloudStatusDot />
      </button>
    )
  return <GoogleButton />
}
function CloudStatusDot() {
  const { sync, pending } = useCloud()
  const kind = sync === 'failed' ? 'failed' : sync === 'offline' ? 'offline' : sync === 'saving' || pending ? 'busy' : 'ok'
  return <span className={`cloud-dot cloud-${kind}`} aria-hidden />
}

/** A word after signing in, or what went wrong. */
export function CloudNotice() {
  const notice = useCloud((s) => s.notice)
  useEffect(() => {
    if (!notice || notice.kind === 'error') return
    const t = setTimeout(() => useCloud.getState().set({ notice: null }), 7000)
    return () => clearTimeout(t)
  }, [notice])
  if (!notice) return null
  return (
    <div className={`cloud-notice ${notice.kind}`} role={notice.kind === 'error' ? 'alert' : 'status'}>
      <span>{notice.text}</span>
      <button aria-label="Dismiss" onClick={() => useCloud.getState().set({ notice: null })}>×</button>
    </div>
  )
}

/** In a game: the same campaign is open on another device. */
export function OthersBanner() {
  const others = useCloud((s) => s.others)
  const [hidden, setHidden] = useState('')
  const key = others.map((o) => o.deviceLabel).join(',')
  if (!others.length || hidden === key) return null
  return (
    <div className="cloud-others" role="status">
      <strong>Also open on {others.map((o) => o.deviceLabel).join(', ')}.</strong> Progress is protected: if both devices change this campaign, you will be asked which version to keep.
      <button aria-label="Dismiss" onClick={() => setHidden(key)}>×</button>
    </div>
  )
}

// ---- The account dashboard ------------------------------------------------------
export function AccountPanel() {
  const { accountOpen, account, user, lastSyncAt, status } = useCloud()
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<'signout' | 'delete' | null>(null)
  const [waitingN, setWaitingN] = useState(0)
  const [typed, setTyped] = useState('')
  const [alsoHere, setAlsoHere] = useState(true)
  const close = () => { useCloud.getState().set({ accountOpen: false }); setConfirm(null); setTyped(''); setError(null) }
  useEffect(() => {
    if (!accountOpen) return
    void refreshAccount().catch(() => undefined)
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close()
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [accountOpen])
  if (!accountOpen) return null
  const run = async (what: string, fn: () => Promise<unknown>) => {
    setBusy(what)
    setError(null)
    try { await fn() } catch (e) { setError(err(e)) } finally { setBusy(null) }
  }
  const u = account?.user ?? user
  return (
    <div className="modal-overlay" onClick={close}>
      <div className="account-panel" role="dialog" aria-modal="true" aria-labelledby="account-title" onClick={(e) => e.stopPropagation()}>
        <button className="account-close" aria-label="Close" onClick={close}>×</button>
        {!u || status !== 'signed-in' ? (
          <div className="account-signed-out">
            <h2 id="account-title">Your account</h2>
            <p>Sign in with Google to keep every campaign, setting and saved world in your account, and continue on any computer, tablet or phone.</p>
            <GoogleButton />
          </div>
        ) : (
          <>
            <header className="account-head">
              <Avatar src={u.picture} name={u.name} big />
              <div>
                <h2 id="account-title">{u.name}</h2>
                {u.email && <div className="account-email">{u.email}</div>}
                <div className="account-id" title="Your permanent player ID">Player ID <code>{u.id}</code></div>
              </div>
            </header>
            <dl className="account-facts">
              <div><dt>Member since</dt><dd>{DAY.format(Date.parse(u.createdAt))}</dd></div>
              <div><dt>Campaigns</dt><dd>{account?.campaigns ?? '…'}</dd></div>
              <div><dt>Time played</dt><dd>{hours(u.playtimeSeconds)}</dd></div>
              <div><dt>Last synchronized</dt><dd>{at(lastSyncAt)}</dd></div>
              <div className="wide">
                <dt>Cloud storage</dt>
                <dd>
                  {account ? `${size(account.storage.bytes)} of ${size(account.storage.limit)}` : '…'}
                  {account && <span className="account-meter"><span style={{ width: `${Math.min(100, (100 * account.storage.bytes) / account.storage.limit)}%` }} /></span>}
                </dd>
              </div>
            </dl>
            <h3 className="account-sub">Signed-in devices</h3>
            <ul className="account-devices">
              {(account?.devices ?? []).map((d) => (
                <li key={d.id}>
                  <span><strong>{d.label}</strong>{d.current && <span className="save-badge">This device</span>}</span>
                  <span className="account-device-seen">Last active {at(d.lastSeenAt)}</span>
                  {!d.current && <button className="danger-ghost" disabled={!!busy} onClick={() => run('device', () => signOutDevice(d.id))}>Sign out</button>}
                </li>
              ))}
            </ul>
            {error && <div className="account-error" role="alert">{error}</div>}
            {confirm === 'signout' ? (
              <div className="account-confirm">
                <p>{waitingN ? `${waitingN} change${waitingN === 1 ? ' has' : 's have'} not reached the cloud yet. They stay on this device and upload the next time you sign in here.` : 'Your campaigns stay in your account. Their copies on this device are removed, so the next person using this browser cannot open them.'}</p>
                <div className="confirm-actions">
                  <button onClick={() => setConfirm(null)}>Cancel</button>
                  <button className="danger" disabled={!!busy} onClick={() => run('signout', signOut)}>Sign out</button>
                </div>
              </div>
            ) : confirm === 'delete' ? (
              <div className="account-confirm danger-zone">
                <p><strong>This permanently deletes your account and every campaign and setting in the cloud.</strong> It cannot be undone. Type <code>DELETE</code> to confirm.</p>
                <input value={typed} onChange={(e) => setTyped(e.target.value)} aria-label="Type DELETE to confirm" placeholder="DELETE" autoFocus />
                <label className="hub-check"><input type="checkbox" checked={alsoHere} onChange={(e) => setAlsoHere(e.target.checked)} /> Also delete the copies on this device</label>
                <div className="confirm-actions">
                  <button onClick={() => { setConfirm(null); setTyped('') }}>Cancel</button>
                  <button className="danger" disabled={typed !== 'DELETE' || !!busy} onClick={() => run('delete', () => deleteAccount(alsoHere))}>Delete account</button>
                </div>
              </div>
            ) : (
              <div className="account-actions">
                <button className="primary" disabled={!!busy} onClick={() => run('sync', syncNow)}>{busy === 'sync' ? 'Synchronizing…' : 'Synchronize now'}</button>
                <button onClick={() => { close(); document.querySelector('.menu-continue')?.scrollIntoView({ behavior: 'smooth' }) }}>View saved campaigns</button>
                <a className="button-link" href="https://myaccount.google.com/connections" target="_blank" rel="noopener noreferrer" title="Your Google account's list of connected apps: remove History Awaits there to revoke its access">Manage account</a>
                <button onClick={async () => { setWaitingN(await unsent()); setConfirm('signout') }}>Sign out</button>
                <button className="danger-ghost" onClick={() => setConfirm('delete')}>Delete account…</button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}

// ---- The campaign library ---------------------------------------------------------
const WHERE: Record<LibraryEntry['where'], [string, string]> = {
  synced: ['In the cloud', 'Saved in your account and on this device'],
  cloud: ['In the cloud', 'Saved in your account; it downloads when you continue'],
  pending: ['Waiting to sync', 'Changes on this device not yet in the cloud'],
  conflict: ['Two versions', 'Played on two devices: choose which version to keep'],
}

export function CampaignLibrary({ saves }: { saves: SaveRecord[] }) {
  const campaigns = useCloud((s) => s.campaigns)
  const pending = useCloud((s) => s.pending)
  const busyGame = useGameStore((s) => s.busy)
  const [entries, setEntries] = useState<LibraryEntry[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<LibraryEntry | null>(null)
  const [deleting, setDeleting] = useState<LibraryEntry | null>(null)
  const [versions, setVersions] = useState<LibraryEntry | null>(null)
  useEffect(() => { void refreshCampaigns().catch(() => undefined) }, [])
  useEffect(() => {
    let live = true
    void library(saves).then((e) => live && setEntries(e))
    return () => { live = false }
  }, [saves, campaigns, pending])
  const run = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key)
    setError(null)
    try { await fn() } catch (e) { setError(err(e)) } finally { setBusy(null) }
    void useGameStore.getState().refreshSaves()
  }
  if (!entries) return <div className="save-empty">Loading your campaigns…</div>
  if (!entries.length) return <div className="save-empty">No campaigns yet. Start a new game: it saves to your account at the end of every turn.</div>
  return (
    <>
      {error && <div className="account-error" role="alert">{error}</div>}
      <ul className="save-list campaign-list">
        {entries.map((e) => (
          <li key={e.key} className={`save-card campaign-card${e.where === 'conflict' ? ' conflict' : ''}`}>
            <div className="campaign-thumb" aria-hidden>{e.thumbnail ? <img src={e.thumbnail} alt="" /> : e.flagCode ? <span className={`fi fi-${e.flagCode}`} /> : null}</div>
            <div className="campaign-main">
              <div className="save-card-head">
                {e.flagCode && <span className={`fi fi-${e.flagCode} save-card-flag`} />}
                <div className="save-card-title">
                  <div className="save-card-country">{e.countryName}</div>
                  <div className="save-card-name">
                    {e.name}
                    {e.isAutosave && <span className="save-badge">Autosave</span>}
                  </div>
                </div>
              </div>
              <div className="save-card-meta">
                <span className={`campaign-where ${e.where}`} title={WHERE[e.where][1]}>{WHERE[e.where][0]}</span>
                <span>{e.gameDate} · Turn {e.turn}</span>
                {e.startDate && <span>Began {e.startDate}</span>}
                <span className="save-card-saved">Played {at(e.playedAt)}{e.cloud?.updatedBy ? ` on ${e.cloud.updatedBy}` : ''}</span>
              </div>
              <div className="save-card-actions">
                <button className="primary" disabled={busyGame || !!busy} onClick={() => run(e.key, () => (e.cloud && e.where !== 'pending' ? openCampaign(e.cloud) : useGameStore.getState().continueFromSave(e.saveId!)))}>
                  {busy === e.key ? 'Opening…' : 'Continue'}
                </button>
                <button disabled={!!busy} onClick={() => setRenaming(e)}>Rename</button>
                <button disabled={!!busy} onClick={() => run(`dup-${e.key}`, () => duplicateCampaign(e))}>{busy === `dup-${e.key}` ? 'Copying…' : 'Duplicate'}</button>
                {e.cloud && <button disabled={!!busy} onClick={() => setVersions(e)}>Versions</button>}
                <button className="danger-ghost" disabled={!!busy} onClick={() => setDeleting(e)}>Delete</button>
              </div>
            </div>
          </li>
        ))}
      </ul>
      {renaming && <RenameDialog entry={renaming} onClose={() => setRenaming(null)} onSave={(n) => run(`ren-${renaming.key}`, () => renameCampaign(renaming, n)).then(() => setRenaming(null))} />}
      {deleting && (
        <div className="modal-overlay" onClick={() => setDeleting(null)}>
          <div className="confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="del-title" onClick={(ev) => ev.stopPropagation()}>
            <h3 id="del-title">Delete campaign?</h3>
            <p>“{deleting.name}” ({deleting.countryName}) will be permanently deleted from your account{deleting.saveId ? ' and from this device' : ''}, with all its versions. This can't be undone.</p>
            <div className="confirm-actions">
              <button onClick={() => setDeleting(null)}>Cancel</button>
              <button className="danger" onClick={() => run(`del-${deleting.key}`, () => deleteCampaign(deleting)).then(() => setDeleting(null))}>Delete</button>
            </div>
          </div>
        </div>
      )}
      {versions?.cloud && <VersionsDialog entry={versions} onClose={() => setVersions(null)} />}
    </>
  )
}

function RenameDialog({ entry, onClose, onSave }: { entry: LibraryEntry; onClose: () => void; onSave: (name: string) => void }) {
  const [name, setName] = useState(entry.name)
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => { ref.current?.select() }, [])
  return (
    <div className="modal-overlay" onClick={onClose}>
      <form className="confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="ren-title" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); if (name.trim()) onSave(name) }}>
        <h3 id="ren-title">Rename campaign</h3>
        <input ref={ref} className="campaign-rename" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} aria-label="Campaign name" />
        <div className="confirm-actions">
          <button type="button" onClick={onClose}>Cancel</button>
          <button className="primary" type="submit" disabled={!name.trim()}>Rename</button>
        </div>
      </form>
    </div>
  )
}

function VersionsDialog({ entry, onClose }: { entry: LibraryEntry; onClose: () => void }) {
  const [list, setList] = useState<CloudVersion[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const load = () => versionsOf(entry.cloud!.id).then(setList, (e) => setError(err(e)))
  useEffect(() => { void load() }, []) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="confirm-dialog versions-dialog" role="dialog" aria-modal="true" aria-labelledby="ver-title" onClick={(e) => e.stopPropagation()}>
        <h3 id="ver-title">Versions of “{entry.name}”</h3>
        <p className="hub-muted">The current version and the ones before it, and any saved on another device at the same time. Restoring one makes it current; the one it replaces is kept.</p>
        {error && <div className="account-error" role="alert">{error}</div>}
        {!list ? <div className="save-empty">Loading…</div> : (
          <ul className="versions-list">
            {list.map((v) => (
              <li key={v.id} className={v.kind}>
                <div>
                  <strong>{v.gameDate ?? 'Unknown date'} · Turn {v.turn ?? '?'}</strong>
                  {v.current && <span className="save-badge">Current</span>}
                  {v.kind === 'conflict' && <span className="save-badge warn">From another device</span>}
                </div>
                <div className="hub-muted">Saved {at(v.savedAt)}{v.device ? ` on ${v.device}` : ''} · {size(v.bytes)}</div>
                {!v.current && (
                  <button disabled={!!busy} onClick={async () => {
                    setBusy(v.id)
                    try { await restoreVersion(entry.cloud!.id, v.id); await load() } catch (e) { setError(err(e)) } finally { setBusy(null) }
                  }}>{busy === v.id ? 'Restoring…' : 'Restore this version'}</button>
                )}
              </li>
            ))}
          </ul>
        )}
        <div className="confirm-actions"><button onClick={onClose}>Close</button></div>
      </div>
    </div>
  )
}

// ---- Two versions of one campaign --------------------------------------------------
export function ConflictDialog() {
  const conflict = useCloud((s) => s.conflict)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (!conflict) return null
  const choose = async (c: 'cloud' | 'device' | 'newest') => {
    setBusy(true)
    setError(null)
    try { await resolve(c) } catch (e) { setError(err(e)) } finally { setBusy(false) }
  }
  const cloudNewer = Date.parse(conflict.cloud.savedAt) > conflict.local.savedAt
  return (
    <div className="modal-overlay">
      <div className="confirm-dialog conflict-dialog" role="alertdialog" aria-modal="true" aria-labelledby="conf-title">
        <h3 id="conf-title">“{conflict.name}” was played on two devices</h3>
        <p>Both versions are kept: nothing has been overwritten. Choose which one to continue with; the other stays among the campaign's versions.</p>
        <div className="conflict-sides">
          <div className={!cloudNewer ? 'newer' : ''}>
            <div className="conflict-label">This device{!cloudNewer && <span className="save-badge">Newest</span>}</div>
            <strong>{conflict.local.gameDate}</strong>
            <span>Turn {conflict.local.turn}</span>
            <span className="hub-muted">Saved {at(conflict.local.savedAt)}</span>
          </div>
          <div className={cloudNewer ? 'newer' : ''}>
            <div className="conflict-label">{conflict.cloud.device ? `${conflict.cloud.device} (cloud)` : 'The cloud'}{cloudNewer && <span className="save-badge">Newest</span>}</div>
            <strong>{conflict.cloud.gameDate ?? 'Unknown date'}</strong>
            <span>Turn {conflict.cloud.turn}</span>
            <span className="hub-muted">Saved {at(conflict.cloud.savedAt)}</span>
          </div>
        </div>
        {error && <div className="account-error" role="alert">{error}</div>}
        <div className="confirm-actions">
          <button onClick={postpone} disabled={busy}>Decide later</button>
          <button onClick={() => choose(cloudNewer ? 'device' : 'cloud')} disabled={busy}>Use {cloudNewer ? "this device's" : 'the cloud'} version</button>
          <button className="primary" onClick={() => choose('newest')} disabled={busy}>{busy ? 'Working…' : 'Restore the newest save'}</button>
        </div>
      </div>
    </div>
  )
}

/** The menu's word on the cloud when the player has not signed in. */
export function SignInPrompt() {
  const status = useCloud((s) => s.status)
  if (status === 'off' || status === 'signed-in' || status === 'unreachable' || status === 'connecting') return null
  return (
    <div className="cloud-prompt">
      <span>Sign in to keep your campaigns in the cloud and continue on any device. Games saved here move to your account.</span>
      <GoogleButton />
    </div>
  )
}

export const cloudConfigured = !!API_URL
