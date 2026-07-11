/**
 * AevenSpace — global focus timer (Pomodoro)
 * Singleton: keeps ticking across view changes; topbar shows a live pill.
 * Completed focus blocks are logged to the store as study sessions.
 */
import { S, logFocus } from "./store.js";

/* Block lengths come from Settings → Study & Focus (with sane fallbacks).
 * Getters so a settings change applies to the NEXT block automatically. */
export const MODES = {
  get focus() { return Math.max(1, S.settings.focusMin || 25) * 60; },
  get short() { return Math.max(1, S.settings.shortBreakMin || 5) * 60; },
  get long() { return Math.max(1, S.settings.longBreakMin || 15) * 60; },
};

export const T = {
  mode: "focus",
  total: MODES.focus,
  left: MODES.focus,
  running: false,
  task: null, // {id, title}
  sessions: 0,
};

let iv = null;
let subs = [];
export function onTick(fn) { subs.push(fn); return () => (subs = subs.filter((f) => f !== fn)); }
const emit = () => subs.forEach((f) => { try { f(T); } catch {} });

export function setMode(mode) {
  T.mode = mode; T.total = MODES[mode]; T.left = T.total;
  pause(); emit();
}
export function start() {
  if (T.running) return;
  T.running = true;
  iv = setInterval(() => {
    T.left--;
    if (T.left <= 0) finishBlock();
    emit();
  }, 1000);
  emit();
}
export function pause() {
  T.running = false;
  if (iv) { clearInterval(iv); iv = null; }
  emit();
}
export function toggle() { T.running ? pause() : start(); }
export function reset() {
  // log partial focus time (≥5 min) so honest work still counts
  if (T.mode === "focus") { const spent = Math.floor((T.total - T.left) / 60); if (spent >= 5) logFocus(spent); }
  T.left = T.total; pause();
}
export function skip() { finishBlock(true); }

function finishBlock(skipped = false) {
  pause();
  if (T.mode === "focus") {
    const spent = Math.floor((T.total - T.left) / 60);
    if (!skipped) { logFocus(Math.round(T.total / 60)); T.sessions++; }
    else if (spent >= 5) logFocus(spent);
    const next = T.sessions > 0 && T.sessions % 4 === 0 ? "long" : "short";
    T.mode = next; T.total = MODES[next]; T.left = T.total;
    // honor Settings → Study & Focus → auto-start breaks
    if (!skipped && S.settings.autoStartBreaks) start();
  } else {
    T.mode = "focus"; T.total = MODES.focus; T.left = T.total;
  }
  emit();
  if (!skipped) chime();
  if (!skipped && "Notification" in window && Notification.permission === "granted") {
    try { new Notification("AevenSpace", { body: T.mode === "focus" ? "Break over — back to focus." : "Focus block complete. Take your break!" }); } catch {}
  }
}

/* A soft two-note completion chime (WebAudio, no asset). Gated by the
 * Settings → Notifications → sounds toggle. */
function chime() {
  if (!S.settings.sounds) return;
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    [[523.25, 0], [783.99, 0.18]].forEach(([freq, at]) => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = "sine"; o.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, ctx.currentTime + at);
      g.gain.exponentialRampToValueAtTime(0.12, ctx.currentTime + at + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + at + 0.5);
      o.connect(g).connect(ctx.destination);
      o.start(ctx.currentTime + at); o.stop(ctx.currentTime + at + 0.55);
    });
    setTimeout(() => ctx.close(), 1200);
  } catch {}
}
export function setTask(task) { T.task = task; emit(); }

/* Set a custom focus-block length (minutes) — used when starting a focus
 * session sized to a specific assignment/plan block. Switches to focus mode,
 * resets the clock to that length, and stops any running timer. */
export function setFocusDuration(mins) {
  const secs = Math.max(60, Math.round((mins || 25) * 60));
  T.mode = "focus"; T.total = secs; T.left = secs;
  pause(); emit();
}
