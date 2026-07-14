/** Preferences engine — applies the user's saved settings (theme, accent,
 *  motion, text size, density) to the document. The Profile and Settings UIs
 *  live in settingsModal.js; this module owns only the "apply" side so both
 *  boot and the modal share one code path. */
import { S } from "../store.js";
import { mountThemeDecor } from "../decor.js";
import { setAevenVoice } from "../voice.js";

// Valid theme ids. "light" is the default (no data-theme). "dusk" is retired —
// migrate any lingering users to light.
const THEMES = ["light", "sky", "space", "forest", "sunset"];
let lastTheme = null;

export function applyPrefs() {
  const st = S.settings;
  if (st.aiVoice) setAevenVoice(st.aiVoice); // apply the chosen Aeven voice
  let theme = st.theme || "light";
  if (theme === "dusk" || !THEMES.includes(theme)) { theme = "light"; st.theme = "light"; }
  document.documentElement.dataset.theme = theme === "light" ? "" : theme;
  document.documentElement.dataset.accent = st.accent === "meadow" ? "" : st.accent;
  document.documentElement.dataset.motion = st.reduceMotion ? "reduced" : "";
  document.documentElement.dataset.text = st.largeText ? "large" : "";
  document.documentElement.dataset.density = st.density && st.density !== "cozy" ? st.density : "";
  document.documentElement.dataset.nav = st.navPosition === "bottom" ? "bottom" : "";
  // Base font scale (85–125%). Combines multiplicatively with the fixed
  // "larger text" bump handled via [data-text=large].
  const scale = Math.max(85, Math.min(125, st.fontScale || 100));
  document.documentElement.style.setProperty("--font-scale", (scale / 100).toFixed(2));
  mountThemeDecor(theme); // clouds for sky, stars/planets/rocket for space
  applyDaylight();
  // Re-render the current view ONLY when the theme actually changed, so
  // theme-conditional decor (Forest grass/vines) updates immediately without
  // wiping live view state (e.g. an open Aeven chat) on unrelated toggles.
  if (typeof window !== "undefined" && lastTheme !== null && lastTheme !== theme) {
    window.dispatchEvent(new Event("aeven:refresh"));
  }
  lastTheme = theme;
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
