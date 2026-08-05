/** Shared rate limiting + origin checking for the API proxies.
 *
 *  Both /api/groq and /api/tts spend real money per call and were reachable by
 *  anyone who found the URL: CORS was "*" and there was no request ceiling, so
 *  a loop from a stranger's laptop could drain the ElevenLabs character quota
 *  in seconds. These are the two guards that close that off.
 *
 *  ── On the storage ────────────────────────────────────────────────────────
 *  The counters live in module scope, which on Vercel means per warm serverless
 *  instance rather than globally. That is a real limitation and worth stating
 *  plainly: under load Vercel runs several instances, so the effective ceiling
 *  is the configured limit multiplied by however many are warm, and a burst
 *  spread across cold starts can slip through entirely.
 *
 *  It is still worth having. The threat here is a casual script hammering one
 *  endpoint — that traffic keeps hitting the same warm instance and gets shut
 *  down immediately. A distributed attack would need real infrastructure
 *  (Upstash/Redis via @vercel/kv) to stop, which is a dependency, a service and
 *  a monthly bill for a personal site that currently has none of those. If the
 *  bill ever justifies it, swap the Map for a KV store and the call sites here
 *  do not change.
 */

/* ip → { count, resetAt }. Entries are pruned lazily, so an instance that has
   been warm for a long time does not accumulate a row per visitor forever. */
const buckets = new Map();
const MAX_BUCKETS = 5000;      // hard ceiling; a runaway Map is its own outage

function prune(now) {
  for (const [k, v] of buckets) if (v.resetAt <= now) buckets.delete(k);
  /* Still oversized after pruning live entries — drop the oldest-expiring
     half. Rate limiting is best-effort; running out of memory is not. */
  if (buckets.size > MAX_BUCKETS) {
    const sorted = [...buckets.entries()].sort((a, b) => a[1].resetAt - b[1].resetAt);
    for (let i = 0; i < Math.floor(sorted.length / 2); i++) buckets.delete(sorted[i][0]);
  }
}

/** The client's address. x-forwarded-for is a comma-separated chain and the
 *  ORIGINAL client is the first entry; taking the last gives you Vercel's own
 *  proxy, which would put every visitor in one bucket. */
export function clientIp(req) {
  const xff = req.headers["x-forwarded-for"];
  if (typeof xff === "string" && xff.length) return xff.split(",")[0].trim();
  return req.headers["x-real-ip"] || req.socket?.remoteAddress || "unknown";
}

/** Fixed-window limiter. Returns null when the request may proceed, or an
 *  object describing the rejection.
 *
 *  A fixed window rather than a sliding one on purpose: it is a handful of
 *  lines and has no per-request allocation. Its known flaw is that a caller can
 *  send `limit` at the very end of one window and `limit` again at the start of
 *  the next — a 2x burst at the boundary. For a spend ceiling that is fine;
 *  the cost of that burst is bounded and small. */
export function rateLimit(req, { limit, windowMs, key }) {
  const now = Date.now();
  if (buckets.size > 64) prune(now);

  const id = `${key}:${clientIp(req)}`;
  const hit = buckets.get(id);

  if (!hit || hit.resetAt <= now) {
    buckets.set(id, { count: 1, resetAt: now + windowMs });
    return null;
  }
  hit.count++;
  if (hit.count > limit) {
    return {
      retryAfter: Math.max(1, Math.ceil((hit.resetAt - now) / 1000)),
      limit,
      remaining: 0
    };
  }
  return null;
}

/** Writes the standard headers and the 429. Kept here so both endpoints answer
 *  a throttled caller identically. */
export function sendRateLimited(res, info, message) {
  res.setHeader("Retry-After", String(info.retryAfter));
  res.setHeader("X-RateLimit-Limit", String(info.limit));
  res.setHeader("X-RateLimit-Remaining", "0");
  return res.status(429).json({ error: message || "Too many requests", retryAfter: info.retryAfter });
}

/* ── Origin allow-list ────────────────────────────────────────────────────
   These endpoints exist to serve this site's own pages, so CORS should say so
   rather than "*". Note this is a cost control, not a security boundary: a
   browser enforces it, curl does not, and Origin is trivially forged. The rate
   limit above is what actually bounds the spend. What this does buy is that a
   third-party site cannot quietly embed these endpoints and bill you for it. */
const ALLOWED = [
  /^https?:\/\/localhost(:\d+)?$/,
  /^https?:\/\/127\.0\.0\.1(:\d+)?$/,
  /^https:\/\/([a-z0-9-]+\.)*aevenspace\.org$/,
  /^https:\/\/([a-z0-9-]+\.)*vercel\.app$/      // preview deployments
];

/** Applies CORS for an allowed origin. Returns false if the caller should be
 *  refused outright.
 *
 *  A request with NO Origin header is allowed through: that is a same-origin
 *  navigation, a server-side call, or curl. Blocking it would break the app
 *  without stopping anybody, since the header is caller-controlled anyway. */
export function applyCors(req, res) {
  const origin = req.headers.origin;
  if (!origin) {
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    return true;
  }
  if (!ALLOWED.some((re) => re.test(origin))) return false;
  res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Vary", "Origin");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  return true;
}
