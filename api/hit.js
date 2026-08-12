/** POST /api/hit — first-party, cookieless page-view counting.
 *
 *  Answers "how many people visited aevenspace.org, and what did they look
 *  at" without any third party and without identifying anybody.
 *
 *  WHY IT IS BUILT THIS WAY
 *
 *  The privacy policy promises no third-party advertising and no cross-site
 *  tracking, and the product is sold to students and schools. That rules out
 *  dropping Google Analytics in, and it also rules out the usual "anonymous"
 *  workarounds that are not: no cookie, no localStorage id, no fingerprint,
 *  no IP stored.
 *
 *  What is stored is a set of COUNTERS, never a row per person:
 *
 *      analytics/daily/days/{YYYY-MM-DD}
 *        views                 total page views
 *        visitors              distinct sessions that day (see below)
 *        pages.{slug}          views per page
 *        referrers.{host}      views per referring host
 *        devices.{type}        desktop | mobile | tablet
 *
 *  "Visitors" is counted from a per-tab sessionStorage flag the client sends
 *  as `first: true` on its first hit. That is deliberately the weakest useful
 *  signal: it dies when the tab closes, cannot follow anyone between sites,
 *  and is never sent to the server as an identifier — only as a boolean.
 *  It slightly over-counts (two tabs = two visitors) and that is the correct
 *  trade for not tracking people.
 *
 *  Bots are dropped rather than counted, since a dashboard full of crawler
 *  traffic answers nothing.
 *
 *  Failure is silent by design: analytics must never break a page load, so
 *  every error path still returns 204.
 */
import { createSign } from "crypto";

const PROJECT_ID = "aevenspace-76c30";
const FS = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents`;

const ALLOWED_ORIGINS = [
  "https://aevenspace.org",
  "https://www.aevenspace.org",
];

/* Obvious automated traffic. Not exhaustive — it does not need to be, it just
   needs to keep the numbers honest enough to act on. */
const BOT = /bot|crawler|spider|crawling|slurp|bingpreview|headless|lighthouse|pagespeed|curl|wget|python-requests|axios|monitor|uptime|pingdom|semrush|ahrefs|facebookexternalhit|whatsapp|preview/i;

function serviceAccount() {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { return null; }
}

let cached = { token: null, exp: 0 };
async function accessToken(sa) {
  if (cached.token && Date.now() < cached.exp - 60_000) return cached.token;
  const now = Math.floor(Date.now() / 1000);
  const claim = {
    iss: sa.client_email,
    scope: "https://www.googleapis.com/auth/datastore",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600,
  };
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const unsigned = `${b64({ alg: "RS256", typ: "JWT" })}.${b64(claim)}`;
  const sig = createSign("RSA-SHA256").update(unsigned).sign(sa.private_key, "base64url");
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: `${unsigned}.${sig}`,
    }),
  });
  if (!r.ok) throw new Error(`auth failed (${r.status})`);
  const j = await r.json();
  cached = { token: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000 };
  return cached.token;
}

/* Firestore field paths are dot-delimited, so a segment containing a dot (any
   hostname, any path) has to be escaped or it silently nests. Backticks are
   Firestore's own quoting for this. */
const fieldPath = (...parts) => parts.map((p) => "`" + String(p).replace(/`/g, "") + "`").join(".");

/* Keys become Firestore map fields, so they must be short, printable and
   free of anything that could be read back as structure. */
function safeKey(s, max = 60) {
  return String(s || "")
    .slice(0, max)
    // "·" is kept deliberately: pageKey uses it as the path separator, and
    // stripping it turned /legal/privacy into the unreadable "legalprivacy".
    .replace(/[^\w\-.·/: ]/g, "")
    .replace(/^\s+|\s+$/g, "") || "other";
}

function deviceType(ua) {
  if (/iPad|Tablet|PlayBook|Silk/i.test(ua)) return "tablet";
  if (/Mobi|Android|iPhone|iPod/i.test(ua)) return "mobile";
  return "desktop";
}

/* Referrer reduced to a bare host — enough to say "people came from Reddit",
   not enough to reconstruct anyone's browsing. Same-origin reads as "direct",
   because an internal link is not a referral. */
function referrerHost(ref, host) {
  if (!ref) return "direct";
  try {
    const h = new URL(ref).hostname.replace(/^www\./, "");
    if (!h || h === String(host || "").replace(/^www\./, "")) return "direct";
    return safeKey(h, 80);
  } catch { return "direct"; }
}

/* A path, normalised so the counters stay readable: query and hash dropped,
   trailing slash removed, "/" named "home". */
function pageKey(p) {
  let s = String(p || "/").split("?")[0].split("#")[0];
  if (s.length > 1) s = s.replace(/\/+$/, "");
  if (!s || s === "/") return "home";
  return safeKey(s.replace(/^\//, "").replace(/\//g, "·"), 80);
}

export default async function handler(req, res) {
  /* Never let analytics be the reason a page breaks: always 204, whatever
     happens. The outcome is reported in a response header instead — the
     endpoint is otherwise a black box that returns 204 whether it counted a
     view or silently gave up, which makes "is it working?" unanswerable
     without redeploying. Header only; the body stays empty. */
  const done = (why) => {
    try { res.setHeader("X-Hit", why || "ok"); } catch { /* headers already sent */ }
    res.status(204).end();
  };

  try {
    const origin = req.headers.origin || "";
    if (origin && !ALLOWED_ORIGINS.includes(origin)) return done("bad-origin");
    if (req.method === "OPTIONS") {
      res.setHeader("Access-Control-Allow-Origin", origin || ALLOWED_ORIGINS[0]);
      res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type");
      return done("preflight");
    }
    if (req.method !== "POST") return done("not-post");

    const ua = req.headers["user-agent"] || "";
    if (!ua || BOT.test(ua)) return done("bot");

    /* Vercel usually parses a JSON body for us, but not always — a
       sendBeacon Blob can arrive as a raw string, and with no body at all
       this is undefined. Accepting only an object silently dropped the page
       and referrer and counted every hit as "/". Parse the string form too,
       exactly as api/groq.js does. */
    let body = req.body;
    if (typeof body === "string") { try { body = JSON.parse(body); } catch { body = null; } }
    if (!body || typeof body !== "object") body = {};
    const day = new Date().toISOString().slice(0, 10);
    const page = pageKey(body.p);
    const ref = referrerHost(body.r, req.headers.host);
    const dev = deviceType(ua);
    const first = body.first === true;

    const sa = serviceAccount();
    if (!sa) return done("no-service-account");
    const token = await accessToken(sa);

    /* One atomic commit. Firestore's transform API increments server-side, so
       concurrent hits cannot clobber each other the way read-modify-write
       would. */
    const inc = (fp) => ({ fieldPath: fp, increment: { integerValue: "1" } });
    const transforms = [
      inc("views"),
      inc(fieldPath("pages", page)),
      inc(fieldPath("referrers", ref)),
      inc(fieldPath("devices", dev)),
    ];
    if (first) transforms.push(inc("visitors"));

    const commit = await fetch(`${FS}:commit`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        writes: [{
          transform: {
            document: `projects/${PROJECT_ID}/databases/(default)/documents/analytics/daily/days/${day}`,
            fieldTransforms: transforms,
          },
        }],
      }),
    });

    if (origin) res.setHeader("Access-Control-Allow-Origin", origin);
    return done(commit.ok ? "counted" : `firestore-${commit.status}`);
  } catch (e) {
    return done("error-" + String((e && e.message) || e).slice(0, 60).replace(/[^\w -]/g, ""));
  }
}
