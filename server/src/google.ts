/**
 * Sign-in with Google: OAuth 2.0 authorization code flow with OpenID
 * Connect. The browser goes to Google, the player consents there, Google
 * sends a code back to this server, and the server exchanges it for the
 * player's identity directly with Google (using the client secret, which
 * never leaves the server). No password or Google token reaches the game.
 */
export interface GoogleIdentity { sub: string; email: string | null; emailVerified: boolean; name: string; picture: string | null }

export interface GoogleAuth {
  /** Where to send the browser to sign in. */
  authUrl(state: string, nonce: string): string
  /** Exchanges the code Google sent back; throws if anything is wrong. */
  exchange(code: string, nonce: string): Promise<GoogleIdentity>
}

const AUTH = 'https://accounts.google.com/o/oauth2/v2/auth'
const TOKEN = 'https://oauth2.googleapis.com/token'

export function google(clientId: string, clientSecret: string, redirectUri: string): GoogleAuth {
  return {
    authUrl: (state, nonce) =>
      `${AUTH}?${new URLSearchParams({ client_id: clientId, redirect_uri: redirectUri, response_type: 'code', scope: 'openid email profile', state, nonce, prompt: 'select_account', access_type: 'online' })}`,
    exchange: async (code, nonce) => {
      const res = await fetch(TOKEN, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ code, client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri, grant_type: 'authorization_code' }),
        signal: AbortSignal.timeout(15_000),
      })
      if (!res.ok) throw new Error(`Google refused the sign-in (${res.status})`)
      const body = (await res.json()) as { id_token?: string }
      if (!body.id_token) throw new Error('Google sent no identity')
      // Received straight from Google's token endpoint over TLS, the ID token
      // need not have its signature checked (OpenID Connect Core 3.1.3.7);
      // its claims still must be right.
      return identityOf(body.id_token, clientId, nonce)
    },
  }
}

export function identityOf(idToken: string, clientId: string, nonce: string, now = Date.now()): GoogleIdentity {
  const part = idToken.split('.')[1]
  if (!part) throw new Error('Malformed identity')
  const c = JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as Record<string, unknown>
  if (c.iss !== 'https://accounts.google.com' && c.iss !== 'accounts.google.com') throw new Error('Identity not issued by Google')
  const aud = Array.isArray(c.aud) ? c.aud : [c.aud]
  if (!aud.includes(clientId)) throw new Error('Identity meant for another app')
  if (typeof c.exp !== 'number' || c.exp * 1000 < now - 60_000) throw new Error('Identity expired')
  if (c.nonce !== nonce) throw new Error('Sign-in did not match this request')
  if (typeof c.sub !== 'string' || !c.sub) throw new Error('Identity has no account')
  const email = typeof c.email === 'string' ? c.email : null
  const name = typeof c.name === 'string' && c.name.trim() ? c.name.trim() : (email?.split('@')[0] ?? 'Player')
  return { sub: c.sub, email, emailVerified: c.email_verified === true, name: name.slice(0, 80), picture: typeof c.picture === 'string' && c.picture.startsWith('https://') ? c.picture : null }
}
