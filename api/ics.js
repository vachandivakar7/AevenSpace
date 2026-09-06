/** GET /api/ics?url=<calendar feed url>
 *
 *  AevenSpace's own calendar-feed relay. Most LMS hosts (Canvas/Instructure,
 *  Schoology, Moodle…) don't send CORS headers on their .ics feeds, so the
 *  browser can't fetch them directly. This function fetches the feed
 *  server-side and returns it with permissive CORS — no third-party relay,
 *  no feed URL leaving our infrastructure.
 *
 *  Abuse guards: GET only, http(s) only, no private/loopback hosts (SSRF),
 *  8s upstream timeout, 2 MB cap, and the response must actually be an
 *  iCalendar document (BEGIN:VCALENDAR) so this can't be used as a generic
 *  open proxy. */

const MAX_BYTES = 2 * 1024 * 1024;

function isBlockedHost(hostname) {
  const hRaw = hostname.toLowerCase().replace(/\.$/, "");
  const h = hRaw.replace(/^\[|\]$/g, ""); // strip IPv6 brackets
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal")) return true;
  if (h === "::1" || h === "::" || h.startsWith("fe80:") || h.startsWith("fc") || h.startsWith("fd")) return true; // IPv6 loopback/link-local/ULA
  const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    if (a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) return true;
  }
  return false;
}

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "GET") return res.status(405).json({ error: "GET only" });

  const raw = req.query?.url;
  if (!raw) return res.status(400).json({ error: "Missing ?url=" });

  let url;
  try { url = new URL(String(raw)); } catch { return res.status(400).json({ error: "Invalid URL" }); }
  // webcal:// is how many LMSs label their feed links — it's just https
  if (url.protocol === "webcal:") url = new URL("https://" + String(raw).replace(/^webcal:\/\//i, ""));
  if (url.protocol !== "https:" && url.protocol !== "http:") return res.status(400).json({ error: "Only http(s) feeds" });
  if (isBlockedHost(url.hostname)) return res.status(400).json({ error: "Host not allowed" });

  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 8000);
  let upstream;
  try {
    upstream = await fetch(url.toString(), {
      signal: ctl.signal,
      redirect: "follow",
      headers: {
        // some LMS hosts 403 requests with no UA; look like a calendar client
        "User-Agent": "AevenSpace-Calendar/1.0 (+https://aeven-space.vercel.app)",
        "Accept": "text/calendar, text/plain, */*",
      },
    });
  } catch (e) {
    clearTimeout(t);
    const timedOut = e?.name === "AbortError";
    return res.status(504).json({ error: timedOut ? "The feed host took too long to respond" : "Couldn't reach the feed host" });
  }
  clearTimeout(t);

  if (!upstream.ok) return res.status(502).json({ error: `Feed host answered ${upstream.status}` });

  let text;
  try { text = await upstream.text(); } catch { return res.status(502).json({ error: "Couldn't read the feed" }); }
  if (text.length > MAX_BYTES) return res.status(413).json({ error: "Feed too large" });
  // must actually be a calendar — keeps this from being an open proxy
  if (!/^﻿?\s*BEGIN:VCALENDAR/i.test(text.slice(0, 200))) {
    return res.status(415).json({ error: "That URL isn't an iCalendar (.ics) feed" });
  }

  res.setHeader("Content-Type", "text/calendar; charset=utf-8");
  // Automatic checks default to "Manually only", so pressing "Sync now" is how
  // most feeds get refreshed at all — and five minutes of caching meant a
  // student who added an assignment in Canvas and pressed it could be handed
  // the copy fetched before they added it. From the outside that is
  // indistinguishable from a sync that doesn't work. A minute still spares the
  // feed host a burst from a student pressing the button twice.
  res.setHeader("Cache-Control", "public, max-age=0, s-maxage=60");
  return res.status(200).send(text);
}
