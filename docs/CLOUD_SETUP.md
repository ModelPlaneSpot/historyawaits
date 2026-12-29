# Accounts and cloud saves: switching them on

The game is ready for accounts: Google sign-in, cloud saves, settings that
follow the player, and protection against two devices overwriting each other.
It needs three things that only the owner of the game can create. Until they
exist, the live game works exactly as before (saves stay in the browser) and
shows nothing about accounts.

All three can be free:

| Part | Where | Cost |
|---|---|---|
| Database | Neon (neon.tech), free plan | $0: about 0.5 GB; never expires |
| Account server | Render, a free Web Service | $0: sleeps after ~15 min idle; the first request then takes up to a minute |
| Sign-in | Google Cloud, an OAuth client | $0 |

## 1. The database (Neon)

1. Sign up at https://neon.tech and create a project, e.g. `historyawaits`.
   Choose the region closest to the Render server (Render's free servers are
   in Oregon by default: pick **AWS US West (Oregon)**).
2. On the project's dashboard press **Connect** and copy the connection
   string (the direct one, without connection pooling, is simplest). It looks like:
   `postgresql://user:password@ep-something.us-west-2.aws.neon.tech/neondb?sslmode=require`
3. Keep it for step 3. It is a password: never put it in the repository.

The server creates its tables itself on first start.

## 2. Google sign-in (Google Cloud)

1. Go to https://console.cloud.google.com, create a project, e.g. `History Awaits`.
2. **Google Auth Platform → Branding**: app name `History Awaits`, a support
   email, your email as developer contact. Leave the logo empty (a logo needs
   Google's review).
3. **Audience**: User type **External**, then **Publish app** so anyone can
   sign in (while "Testing", only listed test users can). The game asks only
   for name, email and picture (`openid email profile`), which need no review.
4. **Clients → Create client**: type **Web application**, name `History Awaits`.
   Under **Authorized redirect URIs** add exactly:
   `https://historyawaits-api.onrender.com/api/auth/google/callback`
   (if Render gives the server another address in step 3, use that one).
5. Copy the **Client ID** and **Client secret**.

## 3. The account server (Render)

1. In the Render dashboard: **New → Web Service**, connect the
   `ModelPlaneSpot/historyawaits` repository, branch `master`.
2. Settings:
   - Name: `historyawaits-api` (its address becomes https://historyawaits-api.onrender.com)
   - Root Directory: `server`
   - Runtime: Node
   - Build Command: `npm ci && npm run build`
   - Start Command: `npm start`
   - Instance type: **Free**
   - Health Check Path, if offered: `/api/health`
3. Environment variables:
   - `DATABASE_URL`: the Neon connection string
   - `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`: from step 2
   - `APP_ORIGINS`: `https://historyawaits.onrender.com`
4. Create it. When it is live, https://historyawaits-api.onrender.com/api/health
   shows `{"ok":true,"signIn":true,...}`.

**If the address is not `historyawaits-api.onrender.com`** (the name was
taken), add an environment variable `VITE_API_URL` with the real address to
the existing static site `historyawaits` and redeploy it, and use that
address in Google's redirect URI.

Within a minute of the server going live, the game shows "Continue with
Google" in the main menu.

## What players get

- **Continue with Google** in the main menu. The first sign-in makes their
  account (a permanent player ID); every later one, on any device, finds the
  same account. The game remembers the sign-in for 180 days of use.
- Every campaign in their account: saved after every turn, after orders,
  treaties and messages, every 30 seconds while something changed, and when
  the tab is closed or hidden. A small indicator shows *Saving…*, *Saved to
  cloud*, *Synchronization failed* or *Offline – changes waiting to sync*.
- Games already saved in the browser move into the account at the first
  sign-in. Nothing is deleted.
- Offline, the game plays on and saves in the browser; it uploads when the
  connection returns.
- Two devices on one campaign: every upload names the version it started
  from, so an older copy can never replace a newer one. If both changed it,
  both versions are kept and the player chooses (or restores any of the last
  few versions later, under *Versions*).
- The account dashboard (main menu, top right): picture, name, player ID,
  creation date, campaigns, time played, last sync, storage used, signed-in
  devices (each can be signed out), *Synchronize now*, *Sign out*, and
  *Delete account* (everything in the cloud, for good).

## Limits (set to fit Neon's free 0.5 GB)

- 40 campaigns and 60 MB per player (a campaign is 1–2 MB compressed).
  Change with the server variables `USER_BYTES` (bytes).
- Two earlier versions of each campaign are kept besides the current one,
  plus up to six versions from another device waiting for a choice.
- Uploads stop at 460 MB in total (`TOTAL_BYTES`), with a clear message; the
  game stays saved in the browser. When it fills up, Neon's paid plan or
  Render's Postgres are drop-in replacements: only `DATABASE_URL` changes.

## Backups

Neon can restore the database to an earlier moment within a short recent
window (how far back depends on the plan: see Neon's pricing page). For a
full copy at any time:

    cd server
    DATABASE_URL="postgresql://…" npm run backup

writes `historyawaits-backup-YYYY-MM-DD.jsonl.gz`. It holds every player's
account and saves: keep it private (not in the repository, not in a public
place).

## Security, briefly

- Sign-in is Google's authorization code flow: the browser goes to Google,
  Google sends a code to the server, the server confirms it with Google using
  the client secret (never in the browser). One-time `state` and `nonce`
  values tie each sign-in to the browser that started it.
- The game holds a random session token (stored as a hash on the server), and
  every request is checked against it: a player can only ever reach their own
  account and campaigns.
- Uploads are checked on the server (format, size, the player's country,
  a cap against "zip bombs"), and only the game's own address may call the
  API from a browser.
- Why not Google's pop-up / "One Tap": the game runs in a cross-origin
  isolated page (needed by the local AI model), where those pop-ups cannot
  work. The full-page sign-in works everywhere, phones included.

## Developing and testing

    cd server && npm test                                     # the server, on an in-memory Postgres
    cd server && npx tsx test/harness.ts 8787 http://localhost:5194   # a TEST server with a stand-in for Google
    VITE_API_URL=http://localhost:8787 npx vite --port 5194   # the game, using it
    node scripts/smoke-test-cloud.mjs http://localhost:5194   # two devices, one account, in a real browser

The stand-in for Google exists only in `server/test/`; the real server
(`server/src/index.ts`) always signs in through Google.
