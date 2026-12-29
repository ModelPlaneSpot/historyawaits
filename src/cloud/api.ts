/**
 * The account server (server/ in this repository). Its address is set at
 * build time (VITE_API_URL); the live site uses the History Awaits server
 * on Render. Without one, the game runs as before, saving in the browser.
 */
const fromEnv = (import.meta.env.VITE_API_URL as string | undefined)?.trim()
export const API_URL = (fromEnv ?? (import.meta.env.PROD ? 'https://historyawaits-api.onrender.com' : '')).replace(/\/$/, '')

const TOKEN = 'historyawaits.cloud.session'
const DEVICE = 'historyawaits.cloud.device'

export const session = {
  get: (): string | null => { try { return localStorage.getItem(TOKEN) } catch { return null } },
  set: (t: string | null) => { try { if (t) localStorage.setItem(TOKEN, t); else localStorage.removeItem(TOKEN) } catch { /* private mode */ } },
}

/** This browser, the same on every visit. */
export function deviceId(): string {
  try {
    let id = localStorage.getItem(DEVICE)
    if (!id) {
      id = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('')
      localStorage.setItem(DEVICE, id)
    }
    return id
  } catch {
    return 'unknown-device'
  }
}

/** "Chrome on Windows", "Safari on iPhone"… as the account lists devices. */
export function deviceLabel(ua = navigator.userAgent): string {
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser'
  const os = /iPad/.test(ua) ? 'iPad' : /iPhone/.test(ua) ? 'iPhone' : /Android/.test(ua) ? (/Mobile/.test(ua) ? 'Android phone' : 'Android tablet') : /CrOS/.test(ua) ? 'ChromeOS' : /Windows/.test(ua) ? 'Windows' : /Mac OS X|Macintosh/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'unknown system'
  return `${browser} on ${os}`
}

export class ApiError extends Error {
  status: number
  body: Record<string, unknown>
  constructor(status: number, message: string, body: Record<string, unknown> = {}) {
    super(message)
    this.status = status
    this.body = body
  }
}
/** Told when the server no longer knows this device's session (signed out
 *  elsewhere, or the account deleted). */
let onExpired: (() => void) | null = null
export function whenExpired(fn: () => void) { onExpired = fn }

/** The server could not be reached at all (offline, or still waking up). */
export class Offline extends Error {}

export async function api<T = Record<string, unknown>>(method: string, path: string, body?: unknown, opts: { timeout?: number; raw?: boolean } = {}): Promise<T> {
  const token = session.get()
  const binary = body instanceof Uint8Array || body instanceof Blob
  let res: Response
  try {
    res = await fetch(`${API_URL}${path}`, {
      method,
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'content-type': binary ? 'application/octet-stream' : 'application/json' } : {}) },
      body: body === undefined ? undefined : binary ? (body as BodyInit) : JSON.stringify(body),
      signal: AbortSignal.timeout(opts.timeout ?? 75_000),
    })
  } catch (e) {
    throw new Offline((e as Error).message)
  }
  if (opts.raw && res.ok) return res as unknown as T
  const data = (res.headers.get('content-type') ?? '').includes('json') ? ((await res.json().catch(() => ({}))) as Record<string, unknown>) : {}
  if (res.status === 401 && token && session.get() === token) onExpired?.()
  if (!res.ok) throw new ApiError(res.status, String(data.error ?? `The cloud server answered ${res.status}`), data)
  return data as T
}

/** Gzip in the browser (CompressionStream): a save is 5-10× smaller. */
export async function pack(text: string): Promise<Uint8Array> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}
export async function unpack(data: ArrayBuffer | Uint8Array): Promise<string> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'))
  return new Response(stream).text()
}
