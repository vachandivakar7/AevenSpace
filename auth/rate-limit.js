/**
 * AevenSpace — attempt limiting for the sign-in and sign-up screens.
 *
 * ── What this is, and what it isn't ───────────────────────────────────────
 * Auth here runs entirely in the browser against Firebase, so there is no
 * server of ours between the form and the provider to meter. That makes this a
 * UX and quota guard, not a security boundary, and it is worth saying plainly:
 * anyone willing to open devtools can clear localStorage, and curl never loads
 * this file at all. The real ceiling on credential stuffing is Firebase's own
 * server-side throttle (`auth/too-many-requests`), which this module defers to
 * and then mirrors locally.
 *
 * What it does buy, which is not nothing:
 *   • A held key, a double-tap, or a retry loop stops at the fifth request
 *     instead of the five-hundredth. That traffic all comes from one browser,
 *     which is exactly what a per-device counter catches.
 *   • The user sees "try again in 4:32" with the clock running down, instead of
 *     Firebase's opaque "too many requests" after an unstated wait.
 *   • Password resets are real mail sent to a real inbox, and every Identity
 *     Platform verification past the free tier is billed. Neither is free to
 *     burn from a page that previously accepted submissions as fast as they
 *     could be typed.
 *
 * If auth ever moves behind an endpoint of ours, the ceilings below should be
 * re-stated there — this file would stay as the courtesy layer.
 */

/* ── Ceilings ─────────────────────────────────────────────────────────────
   Two scopes per action. The `id` scope is the email being tried, so one
   account can't be ground through a password list; the `device` scope is the
   browser as a whole, which is what catches a spray across many addresses. An
   action is blocked when EITHER is spent. */
export const RULES = {
  signin: [
    { per: "id", limit: 5, windowMs: 15 * 60_000 },
    { per: "device", limit: 20, windowMs: 15 * 60_000 },
  ],
  signup: [
    { per: "id", limit: 3, windowMs: 60 * 60_000 },
    { per: "device", limit: 6, windowMs: 60 * 60_000 },
  ],
  /* Tighter, because each success puts mail in somebody else's inbox. */
  reset: [
    { per: "id", limit: 3, windowMs: 15 * 60_000 },
    { per: "device", limit: 6, windowMs: 60 * 60_000 },
  ],
  /* The popup providers take the user off to Google to type their password, so
     there's no guessing to slow down here — this is only a loop stop. */
  provider: [{ per: "device", limit: 10, windowMs: 10 * 60_000 }],
};

/** How long to sit out after Firebase says it has throttled us. Firebase does
 *  not tell us how long its own block lasts, so this is a guess; erring short
 *  just means we find out again on the next try. */
export const SERVER_COOLDOWN_MS = 5 * 60_000;

const STORE_KEY = "aeven:authAttempts";
const MAX_ENTRIES = 200; // a runaway store is its own bug; buckets are tiny

/* Counters live in localStorage so a page reload doesn't hand out a fresh
   allowance — reloading is the first thing a retry loop does. When storage is
   unavailable (private mode, cookies off, quota full) `memory` takes over: the
   limit then only holds for the life of the page, which is still the common
   case of a stuck key or an impatient tap. */
let memory = {};
let storageOk = true;

/** Emails are never written out in the clear: a shared library machine
 *  shouldn't be left holding a list of who signed in on it. This is FNV-1a, so
 *  it is obfuscation and not protection — anyone holding the store can test
 *  candidate addresses against it. It only needs to keep addresses out of a
 *  casual look at devtools, and it does that. */
function fingerprint(value) {
  const s = String(value ?? "").trim().toLowerCase();
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36);
}

function keyFor(action, rule, id) {
  return `${action}:${rule.per}:${rule.per === "id" ? fingerprint(id) : "*"}`;
}

/* Reads the store and drops everything already expired. Pruning on read keeps
   the janitorial work proportional to use: the store only grows while somebody
   is actually attempting something. */
function read() {
  let data = null;
  if (storageOk) {
    try {
      data = JSON.parse(localStorage.getItem(STORE_KEY) || "{}");
    } catch {
      /* Corrupt JSON is recoverable (start over); a thrown getItem means
         storage is off for this browsing context, so stop reaching for it. */
      data = null;
      storageOk = typeof localStorage !== "undefined";
    }
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) data = memory;

  const now = Date.now();
  for (const key of Object.keys(data)) {
    const bucket = data[key];
    if (!bucket || typeof bucket.resetAt !== "number" || bucket.resetAt <= now) delete data[key];
  }
  return data;
}

function write(data) {
  const keys = Object.keys(data);
  if (keys.length > MAX_ENTRIES) {
    /* Drop the soonest-expiring first — they had the least life left to lose. */
    keys
      .sort((a, b) => data[a].resetAt - data[b].resetAt)
      .slice(0, keys.length - MAX_ENTRIES)
      .forEach((key) => delete data[key]);
  }
  memory = data;
  if (!storageOk) return;
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(data));
  } catch {
    storageOk = false; // full or blocked; `memory` carries the rest of the page
  }
}

/** Is this action spent? Returns null to proceed, or the rejection: how long
 *  is left, which ceiling was hit, and when it lifts.
 *
 *  When both scopes are spent the later reset wins, so the countdown shown to
 *  the user is the one they actually have to wait out. */
export function check(action, id) {
  const rules = RULES[action];
  if (!rules) return null;

  const now = Date.now();
  const store = read();
  let worst = null;

  for (const rule of rules) {
    const bucket = store[keyFor(action, rule, id)];
    if (!bucket || bucket.resetAt <= now || bucket.n < rule.limit) continue;
    if (!worst || bucket.resetAt > worst.resetAt) {
      worst = {
        limit: rule.limit,
        scope: rule.per,
        resetAt: bucket.resetAt,
        retryAfter: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)),
      };
    }
  }
  return worst;
}

/** Books one attempt against every ceiling for this action.
 *
 *  Fixed windows rather than sliding ones, matching api/_ratelimit.js: the
 *  first attempt starts the clock and the count stands until it expires. The
 *  known flaw is a caller spending a full window at the end of one and another
 *  at the start of the next. For a courtesy limit in front of a provider that
 *  is doing its own throttling, that burst is bounded and fine. */
export function record(action, id) {
  const rules = RULES[action];
  if (!rules) return;

  const now = Date.now();
  const store = read();
  for (const rule of rules) {
    const key = keyFor(action, rule, id);
    const bucket = store[key];
    if (!bucket || bucket.resetAt <= now) store[key] = { n: 1, resetAt: now + rule.windowMs };
    else bucket.n++;
  }
  write(store);
}

/** Give an attempt back — for tries that never reached Firebase at all, like a
 *  sign-in popup the user closed. Changing your mind isn't an attempt. */
export function refund(action, id) {
  const rules = RULES[action];
  if (!rules) return;

  const store = read();
  for (const rule of rules) {
    const bucket = store[keyFor(action, rule, id)];
    if (bucket && bucket.n > 0) bucket.n--;
  }
  write(store);
}

/** Forget this identity's count after it succeeds, so signing out and back in
 *  doesn't walk anyone into a lockout.
 *
 *  Deliberately only the `id` scope: the device ceiling is what bounds accounts
 *  created and passwords tried from one browser, and letting a success reset it
 *  would hand that bypass to anyone holding a single working login. */
export function clear(action, id) {
  const rules = RULES[action];
  if (!rules) return;

  const store = read();
  for (const rule of rules) {
    if (rule.per !== "id") continue;
    delete store[keyFor(action, rule, id)];
  }
  write(store);
}

/** Adopt the server's verdict. Firebase has already blocked this caller, so
 *  spend the local allowance too — every further tap would otherwise burn a
 *  request to be told the same thing. */
export function penalize(action, id, ms = SERVER_COOLDOWN_MS) {
  const rules = RULES[action];
  if (!rules) return;

  const now = Date.now();
  const store = read();
  for (const rule of rules) {
    const key = keyFor(action, rule, id);
    const resetAt = Math.max(store[key]?.resetAt || 0, now + ms);
    store[key] = { n: rule.limit, resetAt };
  }
  write(store);
}
