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

export default async function handler(req, res) {
  if (!applyCors(req, res)) return res.status(403).json({ error: "Origin not allowed" });
  if (req.method === "OPTIONS") return res.status(204).end();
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

  const buf = Buffer.from(await upstream.arrayBuffer());
  res.setHeader("Content-Type", "audio/mpeg");
  res.setHeader("Cache-Control", "no-store");
  return res.status(200).send(buf);
}
