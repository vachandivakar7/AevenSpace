/**
 * AevenSpace — shared UI toolkit
 * h() element builder, icon set, modal/toast systems, SVG charts,
 * formatting helpers, empty states, segmented controls.
 */
import { S } from "./store.js"; // store has no imports — no cycle

/* ── element builder ── */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "html") el.innerHTML = v;
    else if (k === "style") el.setAttribute("style", v);
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === "dataset") Object.assign(el.dataset, v);
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c.nodeType ? c : document.createTextNode(c));
  }
  return el;
}
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));

/* ── icons (feather-style, stroke currentColor) ── */
const P = {
  home: '<path d="M3 10.5L12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/><path d="M9 21v-6h6v6"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>',
  check: '<polyline points="20 6 9 17 4 12"/>',
  checkSquare: '<path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>',
  book: '<path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/>',
  target: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>',
  spark: '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15z"/>',
  chart: '<line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/>',
  heart: '<path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/>',
  user: '<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h0a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h0a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v0a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
  search: '<circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>',
  bell: '<path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/>',
  plus: '<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>',
  x: '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
  edit: '<path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.12 2.12 0 0 1 3 3L12 15l-4 1 1-4z"/>',
  trash: '<polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
  clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
  flame: '<path d="M12 2c1 4-4 6-4 11a4 4 0 0 0 8 0c0-1.5-.5-2.5-1-3.5 2 .5 3 2 3 3.5a6 6 0 0 1-12 0c0-6 6-7 6-11z"/>',
  play: '<polygon points="6 4 20 12 6 20 6 4"/>',
  pause: '<rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/>',
  skip: '<polygon points="5 4 15 12 5 20 5 4"/><line x1="19" y1="5" x2="19" y2="19"/>',
  reset: '<polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 .49-3.5"/>',
  send: '<line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/>',
  chevL: '<polyline points="15 18 9 12 15 6"/>',
  chevR: '<polyline points="9 18 15 12 9 6"/>',
  chevD: '<polyline points="6 9 12 15 18 9"/>',
  menu: '<line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/>',
  collapse: '<polyline points="11 17 6 12 11 7"/><line x1="18" y1="17" x2="18" y2="7"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/>',
  alert: '<circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>',
  flag: '<path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" y1="22" x2="4" y2="15"/>',
  list: '<line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/>',
  drop: '<path d="M12 2.7s6.5 7.3 6.5 12a6.5 6.5 0 0 1-13 0c0-4.7 6.5-12 6.5-12z"/>',
  moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8z"/>',
  zap: '<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>',
  message: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  coffee: '<path d="M18 8h1a4 4 0 0 1 0 8h-1"/><path d="M2 8h16v9a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4z"/><line x1="6" y1="1" x2="6" y2="4"/><line x1="10" y1="1" x2="10" y2="4"/><line x1="14" y1="1" x2="14" y2="4"/>',
  award: '<circle cx="12" cy="8" r="7"/><polyline points="8.21 13.89 7 23 12 20 17 23 15.79 13.88"/>',
  camera: '<path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/>',
  lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  eye: '<path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7-11-7-11-7z"/><circle cx="12" cy="12" r="3"/>',
  arrowR: '<line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/>',
  arrowUp: '<line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 5 19 12"/>',
  arrowDn: '<line x1="12" y1="5" x2="12" y2="19"/><polyline points="19 12 12 19 5 12"/>',
  arrowUpRight: '<line x1="7" y1="17" x2="17" y2="7"/><polyline points="9 7 17 7 17 15"/>',
  wind: '<path d="M9.6 4.6A2 2 0 1 1 11 8H2"/><path d="M12.6 19.4A2 2 0 1 0 14 16H2"/><path d="M17.7 7.7A2.5 2.5 0 1 1 19.5 12H2"/>',
  mic: '<path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="23"/><line x1="8" y1="23" x2="16" y2="23"/>',
  micOff: '<line x1="1" y1="1" x2="23" y2="23"/><path d="M9 9v3a3 3 0 0 0 5.12 2.12M15 9.34V4a3 3 0 0 0-5.94-.6"/><path d="M17 16.95A7 7 0 0 1 5 12v-2m14 0v2a7 7 0 0 1-.11 1.23"/><line x1="12" y1="19" x2="12" y2="23"/><line x1="8" y1="23" x2="16" y2="23"/>',
  volume: '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.5 5.5a9 9 0 0 1 0 13"/>',
  volumeOff: '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/>',
  copy: '<rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  reply: '<polyline points="9 17 4 12 9 7"/><path d="M20 18v-2a4 4 0 0 0-4-4H4"/>',

  /* ── Orbit nav: seven custom celestial glyphs, one per section ──
   * Hand-drawn / astronomical feel to match Kalam + the sun-moon identity.
   * Used by the sidebar in orbit nav mode (see SECTIONS icons). */
  orbDashboard: '<path d="M12 3c-1 3-4 4-4 7a4 4 0 0 0 8 0c0-1-.4-2-.9-2.8"/><circle cx="12" cy="15.5" r="1.2" fill="currentColor" stroke="none"/>', // sprout / rising flame-leaf
  orbAcademics: '<path d="M4 6.5 12 3l8 3.5-8 3.5-8-3.5Z"/><path d="M7 8.6V13c0 1.4 2.2 2.6 5 2.6s5-1.2 5-2.6V8.6"/><path d="M20 6.8v4.5"/>', // constellation mortarboard
  orbToday: '<circle cx="12" cy="12" r="3.4"/><path d="M12 3.6v2.2M12 18.2v2.2M3.6 12h2.2M18.2 12h2.2M6.2 6.2l1.5 1.5M16.3 16.3l1.5 1.5M17.8 6.2l-1.5 1.5M7.7 16.3l-1.5 1.5"/>', // little radiant sun
  orbPlanner: '<rect x="4" y="5" width="16" height="15" rx="3"/><path d="M4 9.6h16"/><path d="M8.5 3v3.4M15.5 3v3.4"/><path d="M13.6 13.3a2.4 2.4 0 1 1-2.9-2.9 2.9 2.9 0 1 0 2.9 2.9Z" fill="currentColor" stroke="none"/>', // moon-phase calendar
  orbLearning: '<circle cx="12" cy="12" r="2.1"/><ellipse cx="12" cy="12" rx="9" ry="3.7"/><ellipse cx="12" cy="12" rx="9" ry="3.7" transform="rotate(60 12 12)"/><ellipse cx="12" cy="12" rx="9" ry="3.7" transform="rotate(120 12 12)"/>', // orbiting rings / atom
  orbAeven: '<path d="M12 3.4 13.8 9 19.4 10.6 13.8 12.2 12 17.8 10.2 12.2 4.6 10.6 10.2 9 12 3.4Z"/><path d="M18.6 15.4 19.1 17l1.6.5-1.6.5-.5 1.6-.5-1.6-1.6-.5 1.6-.5Z" fill="currentColor" stroke="none"/>', // twin-spark (AI)
  orbWellness: '<path d="M12 20.2s-6.8-4.2-6.8-9.1A3.7 3.7 0 0 1 12 8.2a3.7 3.7 0 0 1 6.8-2.6"/><path d="M12 20.2c0-3.1 1.6-5.2 4.2-6.3"/>', // heart growing a leaf

  /* ── Organic nav set (from the Claude Design spec: rounded, stroke 2.75) ── */
  oHome: '<path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  oCheck: '<rect x="3" y="3" width="18" height="18" rx="5"/><path d="m8.5 12 2.5 2.5 4.5-5"/>',
  oBook: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>',
  oGrid: '<rect x="3" y="3" width="7.5" height="7.5" rx="2.5"/><rect x="13.5" y="3" width="7.5" height="7.5" rx="2.5"/><rect x="3" y="13.5" width="7.5" height="7.5" rx="2.5"/><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="2.5"/>',
  oCal: '<rect x="3" y="4.5" width="18" height="17" rx="5"/><path d="M8 2.5v4M16 2.5v4M3 10h18"/>',
  oDoc: '<path d="M14.5 2.5H6.5a2 2 0 0 0-2 2v15a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V7.5z"/><path d="M14 2.5V8h5.5M8.5 13h7M8.5 17h4"/>',
  oSpark: '<path d="m12 3 2 5.6 5.6 2-5.6 2L12 18l-2-5.4-5.6-2 5.6-2z"/><path d="M19 4.5v2M18 5.5h2"/>',
  oSearch: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>',
  oSun: '<circle cx="12" cy="12" r="4.5"/><path d="M12 2.5v3M12 18.5v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2.5 12h3M18.5 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/>',
};

/* ── Solid nav glyphs (the rail only) ──
 * The rail reads as a column of small filled shapes rather than thin
 * outlines: at 22px inside a tinted tile, a stroked glyph goes wiry and the
 * tile swallows it, while a solid silhouette holds its weight and stays
 * legible against both the resting tile and the filled active one.
 * These are painted with fill=currentColor and NO stroke, so they must be
 * drawn as closed shapes — see iconSolid()/iconSolidEl() below, which are
 * the only correct way to render them (icon() forces fill="none" and would
 * render these as nothing at all). Counters use fill-rule:evenodd to punch
 * holes (windows, clock face) out of the silhouette. */
const SOLID = {
  /* speech bubble with a tail, two writing lines punched out by evenodd */
  navDebrief: '<path fill-rule="evenodd" d="M5 3.2h14a2.8 2.8 0 0 1 2.8 2.8v9.4a2.8 2.8 0 0 1-2.8 2.8H9.9l-4.3 3.4V18.2H5a2.8 2.8 0 0 1-2.8-2.8V6A2.8 2.8 0 0 1 5 3.2zm2.4 4.2h9.2a1 1 0 0 1 0 2H7.4a1 1 0 0 1 0-2zm0 4.2h5.4a1 1 0 0 1 0 2H7.4a1 1 0 0 1 0-2z"/>',
  /* house with a punched-out doorway — the doorway is the second subpath,
     wound the same direction and cut out by evenodd */
  navHome: '<path fill-rule="evenodd" d="M11.24 2.34a1.2 1.2 0 0 1 1.52 0l8.3 6.77c.28.23.44.57.44.93v10.21a2.4 2.4 0 0 1-2.4 2.4h-4.05v-6.06a3.05 3.05 0 0 0-6.1 0v6.06H4.9a2.4 2.4 0 0 1-2.4-2.4V10.04c0-.36.16-.7.44-.93zM12 11.02a1.55 1.55 0 0 0-1.55 1.55v.42a1.55 1.55 0 0 0 3.1 0v-.42A1.55 1.55 0 0 0 12 11.02z"/>',
  /* heart — one continuous filled lobe pair */
  navHeart: '<path d="M12 21.1a1.5 1.5 0 0 1-.98-.36C7.3 17.6 2.6 13.6 2.6 9.03A5.53 5.53 0 0 1 12 5.1a5.53 5.53 0 0 1 9.4 3.93c0 4.57-4.7 8.57-8.42 11.71a1.5 1.5 0 0 1-.98.36z"/>',
  /* Sun: solid disc + eight rays. The rays are ONE rounded bar (11.05→12.95
     wide, from y=0.9 to y=4.6) rotated in 45° steps about the icon's center —
     rotating a shared shape about 12,12 keeps every ray identical and exactly
     on the spoke, which per-ray x/y offsets did not. */
  navSun: '<circle cx="12" cy="12" r="5"/><g><rect x="11.05" y="0.9" width="1.9" height="3.7" rx="0.95"/><rect x="11.05" y="0.9" width="1.9" height="3.7" rx="0.95" transform="rotate(45 12 12)"/><rect x="11.05" y="0.9" width="1.9" height="3.7" rx="0.95" transform="rotate(90 12 12)"/><rect x="11.05" y="0.9" width="1.9" height="3.7" rx="0.95" transform="rotate(135 12 12)"/><rect x="11.05" y="0.9" width="1.9" height="3.7" rx="0.95" transform="rotate(180 12 12)"/><rect x="11.05" y="0.9" width="1.9" height="3.7" rx="0.95" transform="rotate(225 12 12)"/><rect x="11.05" y="0.9" width="1.9" height="3.7" rx="0.95" transform="rotate(270 12 12)"/><rect x="11.05" y="0.9" width="1.9" height="3.7" rx="0.95" transform="rotate(315 12 12)"/></g>',
  /* rounded square with the tick punched out of it */
  navCheck: '<path fill-rule="evenodd" d="M7 2.5h10A4.5 4.5 0 0 1 21.5 7v10a4.5 4.5 0 0 1-4.5 4.5H7A4.5 4.5 0 0 1 2.5 17V7A4.5 4.5 0 0 1 7 2.5zm9.06 6.35a1.15 1.15 0 0 0-1.62.13l-3.7 4.28-1.68-1.68a1.15 1.15 0 1 0-1.62 1.62l2.55 2.56a1.15 1.15 0 0 0 1.68-.06l4.5-5.2a1.15 1.15 0 0 0-.11-1.65z"/>',
  /* closed book: solid cover with the fore-edge gap cut out */
  navBook: '<path fill-rule="evenodd" d="M6.6 1.9h11.55c.94 0 1.7.76 1.7 1.7v16.8c0 .94-.76 1.7-1.7 1.7H6.6A4.1 4.1 0 0 1 2.5 18V6a4.1 4.1 0 0 1 4.1-4.1zm0 15.2a1.15 1.15 0 0 0 0 2.3h10.95v-2.3z"/>',
  /* four rounded tiles */
  navGrid: '<rect x="2.6" y="2.6" width="8.5" height="8.5" rx="2.9"/><rect x="12.9" y="2.6" width="8.5" height="8.5" rx="2.9"/><rect x="2.6" y="12.9" width="8.5" height="8.5" rx="2.9"/><rect x="12.9" y="12.9" width="8.5" height="8.5" rx="2.9"/>',
  /* calendar: solid body, two tabs on top, a punched date dot */
  navCal: '<rect x="6.9" y="1.2" width="2.3" height="4.4" rx="1.15"/><rect x="14.8" y="1.2" width="2.3" height="4.4" rx="1.15"/><path fill-rule="evenodd" d="M2.5 8.9h19V18a4.1 4.1 0 0 1-4.1 4.1H6.6A4.1 4.1 0 0 1 2.5 18zm9.5 4.15a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z"/><path d="M6.6 3.3h10.8a4.1 4.1 0 0 1 4.1 4.1H2.5a4.1 4.1 0 0 1 4.1-4.1z"/>',
  /* four-point sparkle + a small companion spark */
  navSpark: '<path d="M11 2.55a1.06 1.06 0 0 1 2 0l1.29 4.87a2.4 2.4 0 0 0 1.7 1.7l4.87 1.29a1.06 1.06 0 0 1 0 2l-4.87 1.29a2.4 2.4 0 0 0-1.7 1.7L13 20.27a1.06 1.06 0 0 1-2 0l-1.29-4.87a2.4 2.4 0 0 0-1.7-1.7l-4.87-1.29a1.06 1.06 0 0 1 0-2L8 9.12a2.4 2.4 0 0 0 1.7-1.7z"/><path d="M18.4 2.6a.62.62 0 0 1 1.2 0l.36 1.34a.62.62 0 0 0 .44.44l1.34.36a.62.62 0 0 1 0 1.2l-1.34.36a.62.62 0 0 0-.44.44l-.36 1.34a.62.62 0 0 1-1.2 0l-.36-1.34a.62.62 0 0 0-.44-.44l-1.34-.36a.62.62 0 0 1 0-1.2l1.34-.36a.62.62 0 0 0 .44-.44z"/>',
};

/* Renders a SOLID glyph. Separate from icon() on purpose: that helper hard-codes
 * fill="none" + a stroke, which is exactly wrong for these shapes. */
export function iconSolid(name, size = 22) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor" stroke="none" aria-hidden="true">${SOLID[name] || SOLID.navGrid}</svg>`;
}
export function iconSolidEl(name, size) { const s = document.createElement("span"); s.style.display = "inline-flex"; s.innerHTML = iconSolid(name, size); return s.firstChild; }
export function icon(name, size = 17, sw = 2) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name] || P.spark}</svg>`;
}
export function iconEl(name, size, sw) { const s = document.createElement("span"); s.style.display = "inline-flex"; s.innerHTML = icon(name, size, sw); return s.firstChild; }

/* A gradient-stroked icon — plain `color:` CSS can't paint a stroke with a
 * gradient (only solid colors), so this bakes a <linearGradient> into the
 * SVG itself and references it via stroke="url(#id)". Each call gets a
 * unique gradient id so multiple instances on one page don't collide. */
let gradIconSeq = 0;
export function iconGradient(name, colors, size = 17, sw = 2) {
  const id = `ig${gradIconSeq++}`;
  const stops = colors.map((c, i) => `<stop offset="${(i / (colors.length - 1)) * 100}%" stop-color="${c}"/>`).join("");
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="url(#${id})" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1">${stops}</linearGradient></defs>
    ${P[name] || P.spark}
  </svg>`;
}
export function iconGradientEl(name, colors, size, sw) { const s = document.createElement("span"); s.style.display = "inline-flex"; s.innerHTML = iconGradient(name, colors, size, sw); return s.firstChild; }

/* ── formatting ── */
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DOWS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export const fmt = {
  date(s) { if (!s) return "—"; const d = new Date(s + "T00:00:00"); return `${DOWS[d.getDay()]}, ${MONTHS[d.getMonth()]} ${d.getDate()}`; },
  short(s) { const d = new Date(s + "T00:00:00"); return `${MONTHS[d.getMonth()]} ${d.getDate()}`; },
  monthYear(d) { return `${["January","February","March","April","May","June","July","August","September","October","November","December"][d.getMonth()]} ${d.getFullYear()}`; },
  dow(i) { return DOWS[i]; },
  // honors Settings → Calendar → time format (12h default, 24h optional)
  time12(t) {
    if (!t) return "";
    const [H, M] = t.split(":").map(Number);
    if (S.settings.timeFormat === "24") return `${String(H).padStart(2, "0")}:${String(M).padStart(2, "0")}`;
    const ap = H >= 12 ? "pm" : "am";
    return `${((H + 11) % 12) + 1}:${String(M).padStart(2, "0")}${ap}`;
  },
  mins(m) { if (m >= 60) { const hrs = Math.floor(m / 60), r = m % 60; return r ? `${hrs}h ${r}m` : `${hrs}h`; } return `${m}m`; },
  ago(ts) {
    const s = Math.floor((Date.now() - ts) / 1000);
    if (s < 60) return "just now"; if (s < 3600) return `${Math.floor(s / 60)}m ago`;
    if (s < 86400) return `${Math.floor(s / 3600)}h ago`; return `${Math.floor(s / 86400)}d ago`;
  },
  clock(sec) { const m = Math.floor(sec / 60), s = sec % 60; return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`; },
};
export function relDue(dateStr, todayS) {
  if (!dateStr) return { label: "No date", tone: "" };
  const diff = Math.round((new Date(dateStr + "T00:00:00") - new Date(todayS + "T00:00:00")) / 86400000);
  if (diff < 0) return { label: `${-diff}d overdue`, tone: "urgent" };
  if (diff === 0) return { label: "Today", tone: "urgent" };
  if (diff === 1) return { label: "Tomorrow", tone: "warn" };
  if (diff <= 7) return { label: `In ${diff}d`, tone: "" };
  return { label: fmt.short(dateStr), tone: "" };
}
export const PRIO = { high: { label: "High" }, med: { label: "Med" }, low: { label: "Low" } };
export function diffDots(level) {
  return h("span", { class: "diff-dots", title: `Difficulty ${level}/3` },
    [1, 2, 3].map((i) => h("i", { class: i <= level ? "on" : "" })));
}
export const debounce = (fn, ms = 200) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

/* ── modal system ── */
let activeModal = null;
export function openModal({ title, body, footer, wide, onClose }) {
  closeModal(true);
  const root = document.getElementById("modal-root");
  const overlay = h("div", { class: "modal-overlay" });
  const modal = h("div", { class: "modal" + (wide ? " wide" : ""), role: "dialog", "aria-modal": "true" },
    h("div", { class: "modal-head" },
      h("span", { class: "modal-title" }, title),
      h("button", { class: "modal-x", "aria-label": "Close", html: icon("x", 15), onClick: () => closeModal() })),
    h("div", { class: "modal-body" }, body),
    footer ? h("div", { class: "modal-foot" }, footer) : null);
  overlay.append(modal);
  overlay.addEventListener("mousedown", (e) => { if (e.target === overlay) closeModal(); });
  root.append(overlay);
  activeModal = { overlay, onClose };
  const esc_ = (e) => { if (e.key === "Escape") closeModal(); };
  document.addEventListener("keydown", esc_);
  activeModal.escHandler = esc_;
  setTimeout(() => modal.querySelector("input,textarea,select,button:not(.modal-x)")?.focus(), 60);
  return { close: closeModal };
}
export function closeModal(instant) {
  if (!activeModal) return;
  const { overlay, onClose, escHandler } = activeModal;
  activeModal = null;
  document.removeEventListener("keydown", escHandler);
  onClose?.();
  if (instant) overlay.remove();
  else { overlay.classList.add("closing"); setTimeout(() => overlay.remove(), 190); }
}
export function confirmModal(title, message, confirmLabel = "Delete") {
  return new Promise((res) => {
    // Resolve exactly once. closeModal() also fires onClose, so without this
    // guard the button's res(true) would be clobbered by onClose's res(false)
    // and the confirm would always come back false (delete never happened).
    let settled = false;
    const done = (v) => { if (!settled) { settled = true; res(v); } };
    openModal({
      title,
      body: h("p", { style: "font-size:0.9rem;color:var(--slate);font-family:var(--font-serif);line-height:1.6" }, message),
      footer: [
        h("button", { class: "btn", onClick: () => { done(false); closeModal(); } }, "Cancel"),
        h("button", { class: "btn danger", onClick: () => { done(true); closeModal(); } }, confirmLabel),
      ],
      onClose: () => done(false),
    });
  });
}

/* ── toast ── */
export function toast(msg, type = "ok") {
  const root = document.getElementById("toast-root");
  const t = h("div", { class: "toast" + (type === "error" ? " error" : "") },
    h("span", { class: "t-ico", html: icon(type === "error" ? "alert" : "check", 13) }),
    h("span", null, msg));
  root.append(t);
  setTimeout(() => { t.classList.add("out"); setTimeout(() => t.remove(), 300); }, 3200);
}

/* ── toast with an Undo action ──
 * Same look as toast(), plus an Undo button. Clicking Undo runs onUndo()
 * (which restores the prior state) and dismisses the toast; otherwise it
 * fades on its own after a longer-than-usual window (undo needs reaction
 * time). Keyboard-reachable and screen-reader friendly (role=alert). */
export function toastUndo(msg, onUndo) {
  const root = document.getElementById("toast-root");
  let done = false;
  const undoBtn = h("button", { class: "t-undo", type: "button" }, "Undo");
  const t = h("div", { class: "toast has-undo", role: "alert" },
    h("span", { class: "t-ico", html: icon("check", 13) }),
    h("span", { class: "t-msg" }, msg),
    undoBtn);
  const dismiss = () => { if (t.isConnected) { t.classList.add("out"); setTimeout(() => t.remove(), 300); } };
  undoBtn.addEventListener("click", () => {
    if (done) return; done = true;
    try { onUndo(); } catch (e) { console.error("[aeven] undo failed:", e); }
    dismiss();
    toast("Change undone");
  });
  root.append(t);
  // Undo gets a longer window than a plain toast — 6s to react.
  setTimeout(dismiss, 6000);
  return t;
}

/* ── segmented control ── */
export function seg(options, value, onChange) {
  const wrap = h("div", { class: "seg", role: "tablist" });
  options.forEach((o) => {
    const b = h("button", {
      class: o.value === value ? "on" : "", role: "tab",
      onClick: () => { wrap.querySelectorAll("button").forEach((x) => x.classList.remove("on")); b.classList.add("on"); onChange(o.value); },
    }, o.label);
    wrap.append(b);
  });
  return wrap;
}

/* ── switch ── */
export function switchEl(on, onChange) {
  const s = h("button", { class: "switch" + (on ? " on" : ""), role: "switch", "aria-checked": String(!!on) });
  s.addEventListener("click", () => { const now = !s.classList.contains("on"); s.classList.toggle("on", now); s.setAttribute("aria-checked", String(now)); onChange(now); });
  return s;
}

/* ── empty state ──
 * `iconName` is a key from the icon set (renders in a soft tinted circle). */
export function emptyState(iconName, title, sub, action) {
  return h("div", { class: "empty" },
    h("span", { class: "em", html: icon(iconName, 22, 1.75) }), h("b", null, title), h("p", null, sub),
    action ? h("button", { class: "btn primary sm", onClick: action.onClick }, action.label) : null);
}

/* ── page head ── */
export function pageHead(eyebrow, title, sub, actions = [], modClass = "") {
  return h("div", { class: `page-head${modClass ? " " + modClass : ""}` },
    h("div", null,
      h("div", { class: "ph-eyebrow" }, eyebrow),
      h("h1", { class: "ph-title" }, title),
      sub ? h("p", { class: "ph-sub" }, sub) : null),
    actions.length ? h("div", { class: "ph-actions" }, actions) : null);
}

/* ── charts (pure SVG) ── */
export function barChart(values, { height = 120, labels = [], color = "var(--acc)", max } = {}) {
  const W = 100 * values.length + 20;
  const mx = max || Math.max(...values, 1);
  const bw = 52;
  let bars = "", txts = "";
  values.forEach((v, i) => {
    const x = 20 + i * 100 + (100 - bw) / 2;
    const bh = Math.max(4, (v / mx) * (height - 34));
    bars += `<rect x="${x}" y="${height - 22 - bh}" width="${bw}" height="${bh}" rx="9" fill="${v ? color : "var(--border-strong)"}" style="animation-delay:${i * 60}ms"><title>${v}</title></rect>`;
    if (labels[i] !== undefined) txts += `<text x="${x + bw / 2}" y="${height - 6}" text-anchor="middle" font-size="11" font-family="Space Mono, monospace" fill="var(--slate-light)">${labels[i]}</text>`;
  });
  const wrap = h("div", { class: "chart-wrap bar-anim" });
  wrap.innerHTML = `<svg viewBox="0 0 ${W} ${height}" preserveAspectRatio="xMidYMid meet">${bars}${txts}</svg>`;
  return wrap;
}
export function lineChart(values, { height = 110, min = 0, max, color = "var(--acc-deep)", fill = "var(--acc-glow)" } = {}) {
  const W = 320, pad = 8;
  const mx = max ?? Math.max(...values, 1), mn = min;
  const n = Math.max(values.length - 1, 1);
  const pts = values.map((v, i) => {
    const x = pad + (i / n) * (W - pad * 2);
    const y = height - pad - ((v - mn) / (mx - mn || 1)) * (height - pad * 2);
    return [x, y];
  });
  const line = pts.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" ");
  const area = `${line} L${pts[pts.length - 1][0]},${height - 2} L${pts[0][0]},${height - 2} Z`;
  const dots = pts.map((p) => `<circle cx="${p[0]}" cy="${p[1]}" r="3" fill="${color}"/>`).join("");
  const wrap = h("div", { class: "chart-wrap line-anim" });
  wrap.innerHTML = `<svg viewBox="0 0 ${W} ${height}"><path d="${area}" fill="${fill}" stroke="none"/><path class="line" d="${line}" fill="none" stroke="${color}" stroke-width="2.5" stroke-linecap="round"/>${dots}</svg>`;
  return wrap;
}
export function ringChart(pct, { size = 110, stroke = 9, color = "var(--acc-deep)", label, sub } = {}) {
  const r = (size - stroke) / 2, c = 2 * Math.PI * r;
  const off = c * (1 - Math.min(pct, 100) / 100);
  const wrap = h("div", { class: "chart-wrap", style: `width:${size}px;margin:0 auto;position:relative` });
  wrap.innerHTML = `<svg viewBox="0 0 ${size} ${size}" style="transform:rotate(-90deg)">
    <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="var(--border-strong)" stroke-width="${stroke}"/>
    <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${color}" stroke-width="${stroke}" stroke-linecap="round"
      stroke-dasharray="${c}" stroke-dashoffset="${c}" style="transition:stroke-dashoffset 1s var(--ease-out)"/>
  </svg>
  <div style="position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center">
    <b style="font-family:var(--font-hero);font-size:${size / 4.4}px;color:var(--ink);letter-spacing:0.5px">${label ?? pct + "%"}</b>
    ${sub ? `<span style="font-family:var(--font-mono);font-size:9.5px;letter-spacing:0.1em;text-transform:uppercase;color:var(--slate-light)">${esc(sub)}</span>` : ""}
  </div>`;
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const c2 = wrap.querySelectorAll("circle")[1]; if (c2) c2.style.strokeDashoffset = off;
  }));
  return wrap;
}
export function heatStrip(days) { // days: [{date, level 0..3, title}]
  const wrap = h("div", { class: "heat" });
  days.forEach((d) => wrap.append(h("i", { class: d.level ? `l${d.level}` : "", title: `${d.title || d.date}` })));
  return wrap;
}
export function progressBar(pct) { return h("div", { class: "pbar" }, h("i", { style: `width:${Math.min(pct, 100)}%` })); }

/* Tiny inline sparkline for KPI cells — an area + line with an emphasized
 * endpoint dot. Deliberately minimal (no axes) so it reads as a "trend at a
 * glance" chip in a dense stat rail. */
export function sparkline(values, { w = 96, h: ht = 30, color = "var(--acc-deep)", fill = "var(--acc-glow)" } = {}) {
  const n = Math.max(values.length - 1, 1);
  const mx = Math.max(...values, 1), mn = Math.min(...values, 0);
  const pad = 3;
  const pts = values.map((v, i) => [
    pad + (i / n) * (w - pad * 2),
    ht - pad - ((v - mn) / (mx - mn || 1)) * (ht - pad * 2),
  ]);
  const line = pts.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" ");
  const area = `${line} L${pts[pts.length - 1][0].toFixed(1)},${ht} L${pts[0][0].toFixed(1)},${ht} Z`;
  const last = pts[pts.length - 1];
  const wrap = h("span", { class: "spark" });
  wrap.innerHTML = `<svg viewBox="0 0 ${w} ${ht}" preserveAspectRatio="none" aria-hidden="true">
    <path d="${area}" fill="${fill}" stroke="none"/>
    <path d="${line}" fill="none" stroke="${color}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="${last[0].toFixed(1)}" cy="${last[1].toFixed(1)}" r="2.2" fill="${color}"/>
  </svg>`;
  return wrap;
}

/* count-up animation */
export function countUp(el, target, { dur = 650, suffix = "" } = {}) {
  const t0 = performance.now();
  const step = (t) => {
    const p = Math.min((t - t0) / dur, 1);
    el.textContent = Math.round(target * (1 - Math.pow(1 - p, 3))) + suffix;
    if (p < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/* dropdown positioning helper (anchored menus) */
let openMenu = null;
export function popMenu(anchor, content, { align = "right", width } = {}) {
  dismissMenu();
  const r = anchor.getBoundingClientRect();
  const horiz = align === "right" ? `right:${window.innerWidth - r.right}px` : `left:${r.left}px`;
  const m = h("div", { class: "menu", style: `${horiz};${width ? `width:${width}px` : ""}` }, content);
  m.style.position = "fixed";
  m.style.visibility = "hidden"; // measure first so we can flip up if needed
  document.body.append(m);
  // If opening below would push the menu off the bottom of the screen (e.g. the
  // profile button at the very bottom of the sidebar), open it UPWARD instead.
  const mh = m.offsetHeight;
  if (r.bottom + 8 + mh > window.innerHeight - 8) {
    m.style.top = `${Math.max(8, r.top - 8 - mh)}px`;
  } else {
    m.style.top = `${r.bottom + 8}px`;
  }
  m.style.visibility = "";
  openMenu = m;
  setTimeout(() => {
    const off = (e) => { if (!m.contains(e.target) && e.target !== anchor && !anchor.contains(e.target)) dismissMenu(); };
    document.addEventListener("mousedown", off);
    m._off = off;
  }, 0);
  return m;
}
export function dismissMenu() {
  if (openMenu) {
    if (openMenu._off) document.removeEventListener("mousedown", openMenu._off);
    openMenu.remove(); openMenu = null;
  }
}
