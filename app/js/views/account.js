/** Preferences engine — applies the user's saved settings (theme, accent,
 *  motion, text size, density) to the document. The Profile and Settings UIs
 *  live in settingsModal.js; this module owns only the "apply" side so both
 *  boot and the modal share one code path. */
import { S } from "../store.js";
import { mountThemeDecor } from "../decor.js";
import { setAevenVoice } from "../voice.js";

// Valid theme ids. "light" is the default (no data-theme). "dusk" is retired —
// migrate any lingering users to light.
const THEMES = ["light", "dark", "system"];
/* The retired themes all resolve to one of the two real ones. Space and Night
   were dark, so an account that chose either lands on dark rather than being
   yanked into a bright app on next load. */
const LEGACY_THEME = { space: "dark", night: "dark", dusk: "dark", sky: "light", forest: "light", sunset: "light" };
const prefersDark = () => window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;

/* On "system", follow the OS live — someone on a sunset schedule should not
   have to reload to stop being blinded. Bound once; applyPrefs re-resolves. */
if (typeof window !== "undefined" && window.matchMedia) {
  const mq = window.matchMedia("(prefers-color-scheme: dark)");
  const onChange = () => { if ((S.settings.theme || "light") === "system") applyPrefs(); };
  if (mq.addEventListener) mq.addEventListener("change", onChange);
  else if (mq.addListener) mq.addListener(onChange); // Safari < 14
}
let lastTheme = null;

/* ── automatic performance mode ──
 * Budget Windows laptops (weak GPU, no high-refresh display) choke on the
 * always-running decorative animations + heavy blurs, which manifests as
 * severe jank: skipped frames make animations visibly "pop" between states.
 * We auto-enable a lite mode (data-perf="lite") that CSS uses to drop those
 * ambient effects while keeping meaningful motion (typing dots, spinners,
 * the Aeven heartbeat). Two signals: (1) cheap hardware hints at boot, and
 * (2) a short real-frame sampling that downgrades if we're actually janking. */
function coarseHardwareIsWeak() {
  const cores = navigator.hardwareConcurrency || 8;   // undefined on some browsers → assume ok
  const mem = navigator.deviceMemory || 8;            // GB, Chrome-only → assume ok
  // Very weak: few cores or little RAM. Conservative so we don't punish normal machines.
  return cores <= 4 || mem <= 4;
}
let perfSampled = false;
export function applyPerfMode() {
  const el = document.documentElement;
  const pref = S.settings.perfLite; // true=force on, false=force off, null=auto
  // Explicit user choice wins in both directions.
  if (pref === true) { el.dataset.perf = "lite"; return; }
  if (pref === false) { el.dataset.perf = ""; return; }

  // Auto (no explicit choice): weak hardware → lite immediately.
  if (coarseHardwareIsWeak()) el.dataset.perf = "lite";

  // Live check: sample real frame timing once, a moment after boot. If we're
  // consistently below ~45fps, drop to lite even on "capable-looking" hardware.
  if (perfSampled || typeof requestAnimationFrame === "undefined") return;
  perfSampled = true;
  let frames = 0;
  const start = performance.now();
  const tick = (now) => {
    frames++;
    if (now - start < 1000) { requestAnimationFrame(tick); return; }
    const fps = (frames * 1000) / (now - start);
    if (fps < 45) el.dataset.perf = "lite";
  };
  // Delay so the sample isn't polluted by the initial paint/layout burst.
  setTimeout(() => requestAnimationFrame(tick), 1200);
}

export function applyPrefs() {
  const st = S.settings;
  applyPerfMode(); // auto-detect weak devices and enable lite mode
  if (st.aiVoice) setAevenVoice(st.aiVoice); // apply the chosen Aeven voice
  let theme = st.theme || "light";
  if (LEGACY_THEME[theme]) { theme = LEGACY_THEME[theme]; st.theme = theme; }
  if (!THEMES.includes(theme)) { theme = "light"; st.theme = "light"; }
  // "system" is a preference, not a paint: resolve it to a real theme here so
  // everything downstream only ever sees light or dark.
  const resolved = theme === "system" ? (prefersDark() ? "dark" : "light") : theme;
  document.documentElement.dataset.theme = resolved === "light" ? "" : resolved;
  document.documentElement.dataset.accent = st.accent === "meadow" ? "" : st.accent;
  document.documentElement.dataset.motion = st.reduceMotion ? "reduced" : "";
  document.documentElement.dataset.text = st.largeText ? "large" : "";
  document.documentElement.dataset.density = st.density && st.density !== "cozy" ? st.density : "";
  document.documentElement.dataset.nav = (st.navPosition === "bottom" || st.navPosition === "orbit") ? st.navPosition : "";
  // Base font scale (85–125%). Combines multiplicatively with the fixed
  // "larger text" bump handled via [data-text=large].
  const scale = Math.max(85, Math.min(125, st.fontScale || 100));
  document.documentElement.style.setProperty("--font-scale", (scale / 100).toFixed(2));
  mountThemeDecor(resolved); // Organic has no theme decor; kept for legacy scenes
  applyDaylight();
  // Re-render the current view ONLY when the theme actually changed, so
  // theme-conditional decor (Forest grass/vines) updates immediately without
  // wiping live view state (e.g. an open Aeven chat) on unrelated toggles.
  if (typeof window !== "undefined" && lastTheme !== null && lastTheme !== resolved) {
    window.dispatchEvent(new Event("aeven:refresh"));
  }
  lastTheme = resolved;
}

/* Ambient corner light that shifts with the time of day:
   morning → soft yellow sun, afternoon → bright gold, evening → orange
   sunset, night → cool moon. Drives the .app-sun element via a data attr. */
export function applyDaylight() {
  const hr = new Date().getHours();
  const phase = hr < 5 ? "night" : hr < 11 ? "morning" : hr < 17 ? "afternoon" : hr < 20 ? "evening" : "night";
  document.documentElement.dataset.daylight = phase;
}
// keep it current if the app stays open across a phase boundary
if (typeof window !== "undefined" && !window.__daylightTimer) {
  window.__daylightTimer = setInterval(() => applyDaylight(), 5 * 60 * 1000);
}
