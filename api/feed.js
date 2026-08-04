/** GET /api/feed/<token>.ics — a student's own plan, as a subscribable feed.
 *
 *  The outbound half of the calendar integration. Apple Calendar, Google
 *  Calendar and Outlook fetch this URL from THEIR servers on their own
 *  schedule, so it cannot read anything from the browser — the data has to come
 *  from the synced copy in Firestore.
 *
 *  How the lookup works:
 *    1. The app writes  feeds/<token> = { uid, prefs }  when the student
 *       publishes (they must be signed in; that is where the uid comes from).
 *    2. This endpoint reads that mapping, then reads users/<uid>/data/main,
 *       and renders the same .ics the in-app "Download .ics" button produces.
 *
 *  The token is the only credential, so it is treated like one: it is a bearer
 *  secret, never logged, and "Reset link" in the app orphans it.
 *
 *  Access: Firestore's own rules block anonymous reads, so this authenticates
 *  with a service account over the REST API. Set ONE of:
 *    FIREBASE_SERVICE_ACCOUNT       the service-account JSON, as a single line
 *    GOOGLE_APPLICATION_CREDENTIALS a path to it (local dev)
 *  Without either, the endpoint answers 503 and says so, rather than failing
 *  in a way that looks like a broken link.
 */
import { createSign } from "node:crypto";
import { buildICS } from "../app/js/icsBuild.mjs";

const PROJECT_ID = "aevenspace-76c30";
const FS = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents`;

function serviceAccount() {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { return null; }
}

/* Mint a short-lived OAuth token for the service account. A signed JWT
 * exchanged for an access token — the same handshake the Admin SDK performs,
 * without pulling the SDK in for one read. */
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

async function getDoc(path, token) {
  const r = await fetch(`${FS}/${path}`, { headers: { Authorization: `Bearer ${token}` } });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`firestore ${r.status}`);
  return r.json();
}

/* Firestore's REST shape wraps every value in a type tag. Unwrap to plain JS. */
function unwrap(v) {
  if (v == null) return null;
  if ("stringValue" in v) return v.stringValue;
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return v.doubleValue;
  if ("booleanValue" in v) return v.booleanValue;
  if ("nullValue" in v) return null;
  if ("mapValue" in v) {
    const o = {};
    for (const [k, x] of Object.entries(v.mapValue.fields || {})) o[k] = unwrap(x);
    return o;
  }
  if ("arrayValue" in v) return (v.arrayValue.values || []).map(unwrap);
  return null;
}
const fields = (doc) => {
  const o = {};
  for (const [k, v] of Object.entries(doc?.fields || {})) o[k] = unwrap(v);
  return o;
};

export default async function handler(req, res) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    return res.status(405).json({ error: "GET only" });
  }

  // /api/feed/<token>.ics — also accept ?token= so the route works either way.
  const raw = (req.query?.token) || (req.url || "").split("/").pop() || "";
  const token = String(raw).replace(/\.ics$/i, "").split("?")[0].trim();
  if (!/^[a-z0-9]{8,64}$/i.test(token)) {
    return res.status(400).json({ error: "Bad feed link" });
  }

  const sa = serviceAccount();
  if (!sa) {
    return res.status(503).json({
      error: "Calendar feeds aren't configured on this deployment. Use “Download .ics” in AevenSpace instead.",
    });
  }

  try {
    const auth = await accessToken(sa);

    const map = await getDoc(`feeds/${encodeURIComponent(token)}`, auth);
    if (!map) return res.status(404).json({ error: "This feed link is no longer active" });
    const { uid, prefs } = fields(map);
    if (!uid) return res.status(404).json({ error: "This feed link is no longer active" });

    const doc = await getDoc(`users/${encodeURIComponent(uid)}/data/main`, auth);
    if (!doc) return res.status(404).json({ error: "No plan to publish yet" });
    const data = fields(doc);

    const ics = buildICS(
      { assignments: data.assignments || [], courses: data.courses || [] },
      {
        blocks: prefs?.blocks !== false,
        deadlines: prefs?.deadlines !== false,
        breaks: !!prefs?.breaks,
        name: "AevenSpace",
      }
    );

    res.setHeader("Content-Type", "text/calendar; charset=utf-8");
    res.setHeader("Content-Disposition", 'inline; filename="aevenspace.ics"');
    // Subscribers poll on their own schedule; a short cache keeps a shared
    // link from turning into repeated Firestore reads.
    res.setHeader("Cache-Control", "public, max-age=900");
    // A feed link is a bearer secret — keep it out of search engines.
    res.setHeader("X-Robots-Tag", "noindex, nofollow");
    return res.status(200).send(ics);
  } catch (e) {
    // Never echo the token or the internal error to the caller.
    console.error("[feed] failed:", e?.message || e);
    return res.status(500).json({ error: "Couldn't build the feed right now" });
  }
}
