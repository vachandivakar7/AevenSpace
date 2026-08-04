/** Google OAuth 2.0 for AevenSpace — Authorization Code flow with PKCE.
 *
 *  PKCE (RFC 7636) is the flow Google designed for public clients: apps that
 *  run entirely in a browser and therefore cannot keep a secret. Instead of a
 *  client secret, we generate a random `code_verifier`, send only its SHA-256
 *  hash on the way out, and prove ownership by revealing the verifier at token
 *  exchange. That means:
 *
 *    • the Client ID below is public by design — it ships to every visitor
 *    • there is NO client secret anywhere in this repo, so there is nothing to
 *      leak, nothing for GitHub's scanner to auto-revoke, and no env var to set
 *    • token exchange and refresh happen straight from the browser against
 *      Google's CORS-enabled token endpoint — no backend in the middle, which
 *      keeps the "no server sees your data" promise the rest of this app makes
 *
 *  Tokens live in the store with everything else, and are sent only to Google.
 *
 *  ── SETUP (one time, ~10 minutes in the browser) ──
 *  See docs/google-calendar-setup.md for the exact clicks. The short version:
 *    1. console.cloud.google.com → new project
 *    2. Enable the "Google Calendar API"
 *    3. OAuth consent screen → External → add yourself under Test users
 *    4. Credentials → Create OAuth client ID → Web application
 *       Authorised JavaScript origins:  https://aevenspace.org
 *                                       http://localhost:8000
 *       Authorised redirect URIs:       https://aevenspace.org/app
 *                                       http://localhost:8000/app/index.html
 *       (These must match location.origin + location.pathname EXACTLY — see
 *        redirectUri() below. A mismatch is the #1 cause of sign-in failing.)
 *    5. Paste the Client ID into CLIENT_ID below. There is no secret to copy.
 */
import { S, save } from "./store.js";

/* The only credential this flow needs. Public by design — safe in source
 * control, safe in the bundle. Replace with your own from step 5 above. */
export const CLIENT_ID = "602597445164-138g2ig4ao08rsv4fer1uie8hso020ch.apps.googleusercontent.com";

/* Read + write, because AevenSpace syncs both directions: it imports events
 * as assignments and pushes study blocks back out. `calendar.events` is the
 * narrowest scope that allows both — it can touch events but cannot create,
 * delete or share whole calendars. */
const SCOPES = [
  "https://www.googleapis.com/auth/calendar.events",
  "https://www.googleapis.com/auth/calendar.readonly",
  "openid",
  "email",
].join(" ");

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const REVOKE_URL = "https://oauth2.googleapis.com/revoke";

/* Where Google sends the user back. Must match a registered redirect URI
 * exactly — same origin, same path, no query string, no trailing-slash drift. */
export function redirectUri() {
  return `${location.origin}${location.pathname}`;
}

export function isConfigured() { return !!CLIENT_ID; }

/* ── PKCE primitives ── */
const b64url = (bytes) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

function randomVerifier() {
  // 96 bytes → 128 base64url chars, the maximum length the spec allows.
  return b64url(crypto.getRandomValues(new Uint8Array(96)));
}
async function challengeFor(verifier) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return b64url(digest);
}

/* ── token storage (rides the existing store, so it syncs + clears with it) ── */
function slot() {
  if (!S.integrations) S.integrations = {};
  if (!S.integrations.gcal) S.integrations.gcal = {};
  return S.integrations.gcal;
}
export function tokens() { return slot().tokens || null; }
function setTokens(t) {
  // expires_in is seconds-from-now; store an absolute deadline instead so a
  // reload doesn't think a long-expired token is still fresh.
  slot().tokens = {
    access_token: t.access_token,
    refresh_token: t.refresh_token || slot().tokens?.refresh_token || null,
    expires_at: Date.now() + (Number(t.expires_in) || 3600) * 1000,
    scope: t.scope || SCOPES,
  };
  save();
}
export function clearTokens() { delete slot().tokens; save(); }

/* ── step 1: send the user to Google ──
 * The verifier and a CSRF `state` go into sessionStorage (not the store) —
 * they are single-use and must not outlive the tab or ride the cloud sync. */
export async function beginAuth() {
  if (!isConfigured()) {
    throw new Error("Google Calendar isn't set up yet — add your Client ID in app/js/googleAuth.js (see docs/google-calendar-setup.md)");
  }
  const verifier = randomVerifier();
  const state = b64url(crypto.getRandomValues(new Uint8Array(16)));
  sessionStorage.setItem("gcal_pkce_verifier", verifier);
  sessionStorage.setItem("gcal_pkce_state", state);
  // Remember where the user was so the redirect back doesn't dump them on the
  // dashboard after leaving from Integrations.
  sessionStorage.setItem("gcal_return_hash", location.hash || "");

  const params = new URLSearchParams({
    client_id: CLIENT_ID,
    redirect_uri: redirectUri(),
    response_type: "code",
    scope: SCOPES,
    code_challenge: await challengeFor(verifier),
    code_challenge_method: "S256",
    state,
    access_type: "offline",   // ask for a refresh token
    prompt: "consent",        // force the refresh token to be re-issued
    include_granted_scopes: "true",
  });
  location.assign(`${AUTH_URL}?${params}`);
}

/* ── step 2: handle the redirect back ──
 * Called once on app boot. Returns "connected" | "error" | null (not a
 * callback). Always strips the OAuth params from the URL so a refresh can't
 * replay a spent authorization code. */
export async function completeAuthIfRedirected() {
  const q = new URLSearchParams(location.search);
  const code = q.get("code");
  const err = q.get("error");
  const state = q.get("state");
  if (!code && !err) return null;

  const expected = sessionStorage.getItem("gcal_pkce_state");
  const verifier = sessionStorage.getItem("gcal_pkce_verifier");
  const backTo = sessionStorage.getItem("gcal_return_hash") || "";
  sessionStorage.removeItem("gcal_pkce_state");
  sessionStorage.removeItem("gcal_pkce_verifier");
  sessionStorage.removeItem("gcal_return_hash");

  // Scrub the URL before anything can throw, so a failed attempt doesn't leave
  // a stale ?code= sitting in the address bar.
  history.replaceState(null, "", `${location.pathname}${backTo}`);

  if (err) return { status: "error", message: err === "access_denied" ? "Google access was declined" : `Google returned: ${err}` };
  if (!verifier) return { status: "error", message: "That sign-in didn't start in this tab — try connecting again" };
  if (!state || state !== expected) return { status: "error", message: "Sign-in state didn't match — try connecting again" };

  try {
    const t = await exchange({
      client_id: CLIENT_ID,
      code,
      code_verifier: verifier,
      grant_type: "authorization_code",
      redirect_uri: redirectUri(),
    });
    setTokens(t);
    const email = await fetchEmail(t.access_token).catch(() => "");
    if (email) { slot().account = email; save(); }
    return { status: "connected", email };
  } catch (e) {
    return { status: "error", message: e.message };
  }
}

async function exchange(body) {
  let r;
  try {
    r = await fetch(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(body),
    });
  } catch { throw new Error("Couldn't reach Google — are you online?"); }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    // Google's own description is usually the most useful thing we can say.
    throw new Error(data.error_description || data.error || `Google token error ${r.status}`);
  }
  return data;
}

/* ── a valid access token, refreshing when it's close to expiring ──
 * 60s of slack so a token doesn't die mid-request. */
export async function accessToken() {
  const t = tokens();
  if (!t) throw new Error("Google Calendar isn't connected");
  if (t.access_token && Date.now() < t.expires_at - 60_000) return t.access_token;
  if (!t.refresh_token) {
    clearTokens();
    throw new Error("Google sign-in expired — connect again");
  }
  try {
    const fresh = await exchange({
      client_id: CLIENT_ID,
      refresh_token: t.refresh_token,
      grant_type: "refresh_token",
    });
    setTokens(fresh);
    return fresh.access_token;
  } catch (e) {
    // A refresh token is dead for good once revoked or expired — make the user
    // reconnect rather than retrying a token that will never work again.
    clearTokens();
    throw new Error(`Google sign-in expired — connect again (${e.message})`);
  }
}

async function fetchEmail(token) {
  const r = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!r.ok) return "";
  return (await r.json()).email || "";
}

/* Ask Google to forget us, then drop the local copy. Best-effort: if the
 * network call fails the local tokens still go, so the UI can't get stuck
 * "connected" to a token we can't use. */
export async function revoke() {
  const t = tokens();
  if (t?.refresh_token || t?.access_token) {
    try {
      await fetch(REVOKE_URL, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token: t.refresh_token || t.access_token }),
      });
    } catch { /* offline, or already revoked — local clear is what matters */ }
  }
  const s = slot();
  delete s.tokens; delete s.account; delete s.connected;
  save();
}
