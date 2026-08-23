/** POST /api/groq
 *
 *  Server-side proxy to Groq's chat-completions API. The Groq key lives ONLY
 *  in the GROQ_API_KEY environment variable on the server — it never reaches
 *  the browser. The client POSTs the same OpenAI-shaped body it would send to
 *  Groq ({ model, messages, temperature, max_tokens }); this function adds the
 *  Authorization header and forwards it.
 *
 *  Guards: an origin allow-list, a per-IP rate limit, POST only, JSON body,
 *  small size cap, an allow-list of models (so it can't be used as a general
 *  LLM proxy on someone else's dime), and a 15s upstream timeout. Returns
 *  Groq's JSON (or its error) straight through.
 */

import { rateLimit, sendRateLimited, applyCors } from "./_ratelimit.js";

/* Looser than the voice limit: chat is far cheaper per call, and a real
   conversation legitimately sends several messages in quick succession.

   Sized against how the client actually behaves, not how it reads: ai.js walks
   GROQ_MODELS and retries the next model on any non-ok response, so a single
   user message can be up to three requests here. Sixty a minute leaves room
   for twenty such turns, which no real conversation approaches, while still
   being far too low to run a workload through. */
const LIMIT = 60;
const WINDOW_MS = 60_000;

const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
// Must match the models the client asks for (app/js/ai.js GROQ_MODELS).
/* Must stay in sync with GROQ_MODELS in app/js/ai.js. The two llama entries
   that used to be here were decommissioned upstream and returned
   model_not_found on every call. */
const ALLOWED_MODELS = new Set([
  "openai/gpt-oss-120b",
  "openai/gpt-oss-20b",
]);
const MAX_BODY = 256 * 1024; // 256 KB is plenty for a chat request

export default async function handler(req, res) {
  if (!applyCors(req, res)) return res.status(403).json({ error: "Origin not allowed" });
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });

  /* Before the body is parsed: a throttled caller should cost as little as
     possible to turn away. */
  const limited = rateLimit(req, { limit: LIMIT, windowMs: WINDOW_MS, key: "groq" });
  if (limited) return sendRateLimited(res, limited, "Too many requests — try again shortly");

  const key = process.env.GROQ_API_KEY;
  if (!key) return res.status(503).json({ error: "AI is not configured" });

  // Vercel parses JSON bodies automatically; fall back to raw for safety.
  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch { body = null; } }
  if (!body || typeof body !== "object") return res.status(400).json({ error: "Invalid JSON body" });
  if (JSON.stringify(body).length > MAX_BODY) return res.status(413).json({ error: "Request too large" });
  if (!ALLOWED_MODELS.has(body.model)) return res.status(400).json({ error: "Model not allowed" });
  if (!Array.isArray(body.messages) || !body.messages.length) return res.status(400).json({ error: "messages required" });

  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 15000);
  let upstream;
  try {
    upstream = await fetch(GROQ_URL, {
      method: "POST",
      signal: ctl.signal,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model: body.model,
        messages: body.messages,
        temperature: typeof body.temperature === "number" ? body.temperature : 0.6,
        max_tokens: Math.min(Number(body.max_tokens) || 640, 2000),
      }),
    });
  } catch (e) {
    clearTimeout(t);
    return res.status(504).json({ error: e?.name === "AbortError" ? "AI timed out" : "Couldn't reach the AI service" });
  }
  clearTimeout(t);

  // Pass Groq's status + JSON straight through so the client's existing
  // handling (429 quota fallback, model rotation) keeps working unchanged.
  const data = await upstream.json().catch(() => ({ error: { message: "Bad response from AI" } }));
  return res.status(upstream.status).json(data);
}
