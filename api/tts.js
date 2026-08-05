/** POST /api/tts   body: { text, voiceId, model_id?, voice_settings? }
 *
 *  Server-side proxy to ElevenLabs text-to-speech. The ElevenLabs key lives
 *  ONLY in the ELEVENLABS_API_KEY environment variable — never in the browser.
 *  The client POSTs the text + voice id; this function calls ElevenLabs with
 *  the secret xi-api-key header and streams the MP3 audio straight back.
 *
 *  Guards: an origin allow-list, a per-IP rate limit, POST only, JSON body, a
 *  text length cap (TTS bills per character, so cap it hard), a voice-id
 *  format check, and a 20s upstream timeout.
 */

import { rateLimit, sendRateLimited, applyCors } from "./_ratelimit.js";

const MAX_TEXT = 1200; // characters — a spoken reply is short; caps abuse/cost
const DEFAULT_MODEL = "eleven_turbo_v2_5";

/* The tightest limit of the two proxies, because this is the one that bills per
   character against a small monthly quota. Twelve spoken replies a minute is
   far more than the app asks for in real use and still leaves a stranger's
   script unable to do meaningful damage before it is cut off. */
const LIMIT = 12;
const WINDOW_MS = 60_000;

/* ── The spend ceiling ────────────────────────────────────────────────────
   Voice is free for everyone and must never produce a bill, so this is a hard
   stop rather than a throttle: once the month's characters are gone, the
   endpoint refuses and the client falls back to browser speech.

   The count comes from ElevenLabs itself (/v1/user/subscription reports
   character_count and character_limit) rather than a local tally. That matters
   — a counter in module scope resets on every cold start, so a local tally
   would drift far under the true figure and the cap would not hold. Asking the
   source of truth is the only version of this that actually works.

   The answer is cached briefly: it changes slowly, and one upstream call per
   synthesis would double the latency of every reply. */
const BUDGET = 10_000;          // characters per month — the free tier
const RESERVE = 200;            // stop this far short, so a final long reply cannot cross
const USAGE_TTL_MS = 60_000;    // re-check at most once a minute

let usageCache = { at: 0, used: null, limit: null };

async function charactersUsed(key) {
  const now = Date.now();
  if (usageCache.used !== null && now - usageCache.at < USAGE_TTL_MS) return usageCache;
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 5000);
  try {
    const r = await fetch("https://api.elevenlabs.io/v1/user/subscription", {
      headers: { "xi-api-key": key }, signal: ctl.signal
    });
    clearTimeout(t);
    if (!r.ok) return usageCache;               // keep the last good reading
    const d = await r.json();
    usageCache = {
      at: now,
      used: Number(d.character_count) || 0,
      /* Trust whichever ceiling is lower: if the account's own limit is below
         our budget, that is the real wall. */
      limit: Math.min(BUDGET, Number(d.character_limit) || BUDGET)
    };
    return usageCache;
  } catch {
    clearTimeout(t);
    return usageCache;
  }
}

export default async function handler(req, res) {
  if (!applyCors(req, res)) return res.status(403).json({ error: "Origin not allowed" });
  if (req.method === "OPTIONS") return res.status(204).end();

  /* GET /api/tts — a cheap budget probe, so the UI can decide whether to offer
     voice mode at all rather than opening it and failing on the first reply.
     Deliberately says nothing about the key or the account beyond a boolean
     and the two numbers behind it. */
  if (req.method === "GET") {
    const k = process.env.ELEVENLABS_API_KEY;
    if (!k) return res.status(200).json({ available: false, reason: "unconfigured" });
    const u = await charactersUsed(k);
    if (u.used === null) return res.status(200).json({ available: true, reason: "unknown" });
    const ceiling = (u.limit ?? BUDGET) - RESERVE;
    return res.status(200).json({
      available: u.used < ceiling,
      reason: u.used < ceiling ? "ok" : "budget",
      used: u.used,
      limit: u.limit ?? BUDGET
    });
  }

  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });

  /* Checked before the body is parsed or the key is read: a throttled caller
     should cost as little as possible to turn away. */
  const limited = rateLimit(req, { limit: LIMIT, windowMs: WINDOW_MS, key: "tts" });
  if (limited) return sendRateLimited(res, limited, "Too many voice requests — try again shortly");

  const key = process.env.ELEVENLABS_API_KEY;
  if (!key) return res.status(503).json({ error: "Voice is not configured" });

  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch { body = null; } }
  if (!body || typeof body !== "object") return res.status(400).json({ error: "Invalid JSON body" });

  const text = String(body.text || "").trim();
  const voiceId = String(body.voiceId || "").trim();
  if (!text) return res.status(400).json({ error: "text required" });
  if (text.length > MAX_TEXT) return res.status(413).json({ error: "text too long" });
  if (!/^[A-Za-z0-9]{8,40}$/.test(voiceId)) return res.status(400).json({ error: "invalid voiceId" });

  /* The spend ceiling. 402 rather than 429: this is not "slow down", it is
     "there is none left this month", and the client must stop asking rather
     than retry. Checked including THIS request's characters, so the reply that
     would cross the line is refused rather than being the one that bills. */
  const usage = await charactersUsed(key);
  if (usage.used !== null) {
    const ceiling = (usage.limit ?? BUDGET) - RESERVE;
    if (usage.used + text.length > ceiling) {
      res.setHeader("X-Voice-Budget-Spent", "1");
      return res.status(402).json({
        error: "Voice budget for this month is used up",
        budgetSpent: true,
        used: usage.used,
        limit: usage.limit ?? BUDGET
      });
    }
  }

  const url = `https://api.elevenlabs.io/v1/text-to-speech/${voiceId}?optimize_streaming_latency=3&output_format=mp3_44100_64`;
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 20000);
  let upstream;
  try {
    upstream = await fetch(url, {
      method: "POST",
      signal: ctl.signal,
      headers: { "xi-api-key": key, "Content-Type": "application/json", Accept: "audio/mpeg" },
      body: JSON.stringify({
        text,
        model_id: typeof body.model_id === "string" ? body.model_id : DEFAULT_MODEL,
        voice_settings: (body.voice_settings && typeof body.voice_settings === "object")
          ? body.voice_settings
          : { stability: 0.4, similarity_boost: 0.7, style: 0.15, use_speaker_boost: true },
      }),
    });
  } catch (e) {
    clearTimeout(t);
    return res.status(504).json({ error: e?.name === "AbortError" ? "Voice timed out" : "Couldn't reach the voice service" });
  }
  clearTimeout(t);

  if (!upstream.ok) {
    // ElevenLabs returns JSON errors; surface the status so the client can
    // fall back to the browser voice.
    return res.status(upstream.status).json({ error: `Voice service answered ${upstream.status}` });
  }

  /* Bank the characters we just spent against the cached reading, so the
     ceiling still holds for the rest of the minute before the next refresh.
     Without this, a burst inside one TTL window is checked entirely against a
     stale count and could overshoot the budget. */
  if (usageCache.used !== null) usageCache.used += text.length;

  const buf = Buffer.from(await upstream.arrayBuffer());
  res.setHeader("Content-Type", "audio/mpeg");
  res.setHeader("Cache-Control", "no-store");
  return res.status(200).send(buf);
}
