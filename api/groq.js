/** POST /api/groq
 *
 *  Server-side proxy to Groq's chat-completions API. The Groq key lives ONLY
 *  in the GROQ_API_KEY environment variable on the server — it never reaches
 *  the browser. The client POSTs the same OpenAI-shaped body it would send to
 *  Groq ({ model, messages, temperature, max_tokens }); this function adds the
 *  Authorization header and forwards it.
 *
 *  Guards: POST only, JSON body, small size cap, an allow-list of models (so
 *  it can't be used as a general LLM proxy on someone else's dime), and a
 *  15s upstream timeout. Returns Groq's JSON (or its error) straight through.
 */

const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
// Must match the models the client asks for (app/js/ai.js GROQ_MODELS).
const ALLOWED_MODELS = new Set([
  "llama-3.3-70b-versatile",
  "llama-3.1-8b-instant",
  "openai/gpt-oss-120b",
]);
const MAX_BODY = 256 * 1024; // 256 KB is plenty for a chat request

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });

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
