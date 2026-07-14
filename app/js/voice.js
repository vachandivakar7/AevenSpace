/**
 * AevenSpace — voice chat (browser-native, no API key, no cost)
 * Speech-to-text via the Web Speech API's SpeechRecognition, and
 * text-to-speech via SpeechSynthesis. Both are built into modern browsers.
 *
 * Support varies: Chrome has full SpeechRecognition support; Safari's is
 * more limited/newer (may not exist on older versions). Every function
 * here checks for support first and no-ops/returns false if unavailable,
 * so the rest of the app never has to guard against it.
 */

const SpeechRecognitionCtor = window.SpeechRecognition || window.webkitSpeechRecognition;

/* ── ElevenLabs text-to-speech ──
 * Aeven speaks with a natural ElevenLabs voice when a key + voice are set.
 * Paste your restricted (TTS-only) API key and the voice ID below. If either
 * is left blank — or the ElevenLabs call fails/quota runs out — speak() falls
 * back to the browser's built-in SpeechSynthesis, so voice never fully breaks.
 *
 *   1. ELEVENLABS_API_KEY  — your key (use a TTS-scoped, capped key: it's
 *                            client-side and therefore public).
 *   2. ELEVENLABS_VOICE_ID — the voice's ID from your ElevenLabs Voices page.
 */
const ELEVENLABS_API_KEY = "sk_360f33f31c40f383a42f0d6cc14a3c7432143a3740dff45e";      // ⚠️ public if set — use a restricted TTS-only key
const ELEVENLABS_MODEL = "eleven_turbo_v2_5"; // fast + natural; good for chat

/* Selectable voices — all verified working ElevenLabs premade voices.
 * The user picks one in Settings → Aeven AI → Voice; the choice is stored in
 * S.settings.aiVoice (a voice id). `DEFAULT_VOICE` is used until they choose. */
export const AEVEN_VOICES = [
  { id: "EXAVITQu4vr4xnSDxMaL", name: "Sarah", desc: "Warm · female" },
  { id: "cgSgspJ2msm6clMCkdW9", name: "Jessica", desc: "Bright · female" },
  { id: "Xb7hH8MSUJpSbSDYk0k2", name: "Alice", desc: "Clear · British female" },
  { id: "JBFqnCBsd6RMkjVDRZzb", name: "George", desc: "Storyteller · British male" },
  { id: "nPczCjzI2devNBz1zQrb", name: "Brian", desc: "Deep · male" },
  { id: "iP95p4xoKVk53GoZ742B", name: "Chris", desc: "Down-to-earth · male" },
  { id: "SAz9YHcvj6GT2YYXdXww", name: "River", desc: "Neutral · calm" },
];
const DEFAULT_VOICE = "EXAVITQu4vr4xnSDxMaL"; // Sarah

let activeVoiceId = DEFAULT_VOICE;
/** Set the active TTS voice (called from settings). Falls back to default if
 *  the id isn't one we know. */
export function setAevenVoice(id) {
  activeVoiceId = AEVEN_VOICES.some((v) => v.id === id) ? id : DEFAULT_VOICE;
}
export function getAevenVoice() { return activeVoiceId; }

const useElevenLabs = () => !!ELEVENLABS_API_KEY && !!activeVoiceId;

export const canListen = () => !!SpeechRecognitionCtor;
export const canSpeak = () => useElevenLabs() || "speechSynthesis" in window;

let recognizer = null;
let listening = false;
let currentAudio = null; // active ElevenLabs <audio>, so we can stop it

/* ── output analysis (voice mode) ──
 * When enabled, ElevenLabs playback is routed through a WebAudio analyser so
 * the voice-mode orb can pulse with Aeven's real speech. Off by default: the
 * plain <audio> path is safer for ordinary chat (no AudioContext involved). */
let outCtx = null;
let outAnalyser = null;
let routeOutput = false;
export function enableOutputAnalysis() {
  routeOutput = true;
  try {
    if (!outCtx) {
      outCtx = new (window.AudioContext || window.webkitAudioContext)();
      outAnalyser = outCtx.createAnalyser();
      outAnalyser.fftSize = 512;
      outAnalyser.smoothingTimeConstant = 0.75;
      outAnalyser.connect(outCtx.destination);
    }
    outCtx.resume?.();
  } catch { outCtx = null; outAnalyser = null; }
}
export function disableOutputAnalysis() { routeOutput = false; }
export function getOutputAnalyser() { return routeOutput ? outAnalyser : null; }

/* ── preferred voice ──
 * "Daniel" (en-GB) is the user's pick — a more natural-sounding built-in
 * voice than the platform default. Voices load asynchronously in most
 * browsers (getVoices() can return [] on the very first call), so this
 * caches the list once loaded and re-resolves the preferred voice then.
 * Falls back to the browser's default voice on devices that don't have
 * "Daniel" installed (e.g. Android, some Linux/Chrome builds). */
// Ordered by preference — first installed match wins. "Samantha" is
// Apple's most-refined classic voice; the "(Enhanced)"/"(Premium)" suffixed
// variants (added in recent macOS versions) sound noticeably better than
// the classic set if installed. Falls back to the browser default if none
// of these are present on the device.
const PREFERRED_VOICE_NAMES = ["Samantha (Enhanced)", "Samantha (Premium)", "Samantha"];
let cachedVoices = [];

function refreshVoices() {
  if (!canSpeak()) return;
  cachedVoices = window.speechSynthesis.getVoices();
}
if (canSpeak()) {
  refreshVoices();
  window.speechSynthesis.onvoiceschanged = refreshVoices;
}

function pickVoice() {
  for (const name of PREFERRED_VOICE_NAMES) {
    const v = cachedVoices.find((v) => v.name === name);
    if (v) return v;
  }
  return null; // null = browser default
}

/**
 * Start listening for speech. Calls onResult(text) once a final
 * transcript is ready, or onError(message) if something goes wrong.
 * Returns false immediately (no-op) if the browser doesn't support it.
 */
export function startListening({ onResult, onError, onEnd } = {}) {
  if (!canListen()) {
    onError?.("Voice input isn't supported in this browser. Try Chrome or Safari 16+.");
    return false;
  }
  if (listening) return false;

  recognizer = new SpeechRecognitionCtor();
  recognizer.lang = "en-US";
  recognizer.continuous = false;      // one utterance, then stop — Safari-friendly
  recognizer.interimResults = true;   // Safari delivers results more reliably with interims on
  recognizer.maxAlternatives = 1;

  // Buffer the best final transcript, then deliver it ONCE in onend. Firing
  // onResult here (Chrome) vs. relying on onend (Safari) caused the inverted
  // "click to stop = actually captures" behaviour; onend is the single source
  // of truth so both browsers behave the same.
  let finalText = "";
  recognizer.onresult = (e) => {
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i];
      if (r.isFinal) {
        finalText = (r[0]?.transcript || "").trim();
        // once we have a final result, stop so it commits immediately
        try { recognizer.stop(); } catch {}
      }
    }
  };
  recognizer.onerror = (e) => {
    // "no-speech"/"aborted" fire on normal pauses/stops — not real errors
    if (e.error !== "no-speech" && e.error !== "aborted") onError?.(`Voice input error: ${e.error}`);
  };
  recognizer.onend = () => {
    listening = false;
    if (finalText) onResult?.(finalText);
    onEnd?.();
  };

  try {
    recognizer.start();
    listening = true;
    return true;
  } catch {
    onError?.("Couldn't start listening — check microphone permissions.");
    return false;
  }
}

export function stopListening() {
  if (recognizer && listening) { try { recognizer.stop(); } catch {} }
}

export function isListening() { return listening; }

/**
 * Speak text aloud. Cancels any speech already in progress first, so
 * replies never overlap. Uses ElevenLabs when configured, otherwise the
 * browser's built-in voice. Returns false (no-op) if nothing can speak.
 */
export function speak(text, { onEnd } = {}) {
  if (!text) { onEnd?.(); return false; }
  stopSpeaking(); // never overlap
  const clean = stripForSpeech(text);
  if (useElevenLabs()) { speakEleven(clean, onEnd); return true; }
  return speakBrowser(clean, onEnd);
}

/* ElevenLabs streaming TTS → an <audio> element. Falls back to the browser
 * voice on any network/quota/permission failure so it always speaks. */
function speakEleven(text, onEnd) {
  // optimize_streaming_latency=3 tells ElevenLabs to prioritise fast first-byte
  // over marginal quality — noticeably quicker time-to-speech for short replies.
  const url = `https://api.elevenlabs.io/v1/text-to-speech/${activeVoiceId}?optimize_streaming_latency=3&output_format=mp3_44100_64`;
  fetch(url, {
    method: "POST",
    headers: { "xi-api-key": ELEVENLABS_API_KEY, "Content-Type": "application/json", Accept: "audio/mpeg" },
    body: JSON.stringify({
      text,
      model_id: ELEVENLABS_MODEL,
      voice_settings: { stability: 0.4, similarity_boost: 0.7, style: 0.15, use_speaker_boost: true },
    }),
  })
    .then((res) => { if (!res.ok) throw new Error(`ElevenLabs ${res.status}`); return res.blob(); })
    .then((blob) => {
      const audio = new Audio(URL.createObjectURL(blob));
      currentAudio = audio;
      // Voice mode: pipe playback through the analyser so the orb can follow
      // the actual waveform. A media element can only be wired once, and each
      // reply is a fresh <audio>, so this is safe to do per-utterance.
      if (routeOutput && outCtx && outAnalyser) {
        try { outCtx.createMediaElementSource(audio).connect(outAnalyser); outCtx.resume?.(); } catch {}
      }
      const done = () => { URL.revokeObjectURL(audio.src); if (currentAudio === audio) currentAudio = null; onEnd?.(); };
      audio.onended = done;
      audio.onerror = done;
      audio.play().catch(done);
    })
    .catch((err) => {
      console.warn("[voice] ElevenLabs failed, using browser voice:", err.message);
      speakBrowser(text, onEnd); // graceful fallback
    });
}

function speakBrowser(text, onEnd) {
  if (!("speechSynthesis" in window)) { onEnd?.(); return false; }
  window.speechSynthesis.cancel();
  const utter = new SpeechSynthesisUtterance(text);
  const voice = pickVoice();
  if (voice) { utter.voice = voice; utter.lang = voice.lang; }
  utter.rate = 1.02;
  utter.onend = () => onEnd?.();
  utter.onerror = () => onEnd?.();
  window.speechSynthesis.speak(utter);
  return true;
}

export function stopSpeaking() {
  if (currentAudio) { try { currentAudio.pause(); } catch {} currentAudio = null; }
  if ("speechSynthesis" in window) window.speechSynthesis.cancel();
}

/** Strip markdown-ish formatting (**bold**, bullets) so it isn't read aloud literally. */
function stripForSpeech(text) {
  return String(text)
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/\*(.+?)\*/g, "$1")
    .replace(/^•\s*/gm, "")
    .replace(/\n+/g, ". ");
}
