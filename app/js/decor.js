/** AevenSpace — ambient page decor
 *  Small green corner vines rendered on every page, as inline SVG (no image
 *  assets). Deliberately subtle: short, translucent, and painted BEHIND all
 *  content (see .vines-decor / .view-inner z-index rules in app.css), so
 *  they can never overlap or obscure text. */
import { h } from "./ui.js";
import { S } from "./store.js";

// Quadratic bezier point + tangent angle at parameter t (0..1).
function quadAt(p0, p1, p2, t) {
  const mt = 1 - t;
  const x = mt * mt * p0[0] + 2 * mt * t * p1[0] + t * t * p2[0];
  const y = mt * mt * p0[1] + 2 * mt * t * p1[1] + t * t * p2[1];
  const dx = 2 * mt * (p1[0] - p0[0]) + 2 * t * (p2[0] - p1[0]);
  const dy = 2 * mt * (p1[1] - p0[1]) + 2 * t * (p2[1] - p1[1]);
  return { x, y, ang: (Math.atan2(dy, dx) * 180) / Math.PI };
}

// A pointed leaf rooted at its stalk, with curved sides and a midrib.
function leaf(px, py, rot, L, tone) {
  const w = L * 0.42;
  const grad = tone ? "pvLeafB" : "pvLeafA";
  return `<g transform="translate(${px.toFixed(1)} ${py.toFixed(1)}) rotate(${rot.toFixed(1)})">
    <path d="M0 0 C ${L * 0.3} -${w}, ${L * 0.72} -${w * 0.7}, ${L} 0 C ${L * 0.72} ${w * 0.7}, ${L * 0.3} ${w}, 0 0 Z"
          fill="url(#${grad})" stroke="#3f6b22" stroke-width="0.5"/>
    <path d="M ${L * 0.08} 0 L ${L * 0.88} 0" stroke="#3f6b22" stroke-width="0.5" opacity="0.4" fill="none"/>
  </g>`;
}

// One short drooping vine; leaves grown from sampled points ON the stem curve.
function vine(x0, len, flip) {
  const s = flip ? -1 : 1;
  const p0 = [x0, -10];
  const p1 = [x0 + 26 * s, len * 0.5];
  const p2 = [x0 - 5 * s, len];
  const stem = `M${p0[0]} ${p0[1]} Q ${p1[0]} ${p1[1]} ${p2[0]} ${p2[1]}`;
  const n = Math.max(3, Math.round(len / 55));
  const leaves = [];
  for (let i = 1; i <= n; i++) {
    const t = i / (n + 1);
    const pt = quadAt(p0, p1, p2, t);
    const side = i % 2 === 0 ? 1 : -1;
    const size = 16 - t * 6;
    leaves.push(leaf(pt.x, pt.y, pt.ang + side * 52, size, i % 2));
  }
  return `<path d="${stem}" fill="none" stroke="url(#pvStem)" stroke-width="2.2" stroke-linecap="round"/>${leaves.join("")}`;
}

/** Subtle corner vines for any page. Returns a decorative element to append
 *  to the view container (behind content). */
export function pageVines() {
  const svg = `<svg viewBox="0 0 400 170" preserveAspectRatio="xMidYMin meet" aria-hidden="true">
    <defs>
      <linearGradient id="pvStem" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#6ba338"/><stop offset="1" stop-color="#3a6320"/></linearGradient>
      <linearGradient id="pvLeafA" x1="0" y1="0" x2="1" y2="0.4"><stop offset="0" stop-color="#9ad655"/><stop offset="1" stop-color="#5a8f2c"/></linearGradient>
      <linearGradient id="pvLeafB" x1="0" y1="0" x2="1" y2="0.4"><stop offset="0" stop-color="#7cbf3f"/><stop offset="1" stop-color="#47761f"/></linearGradient>
    </defs>
    <g class="vine-sway">
      ${vine(30, 140, false)}
      ${vine(62, 95, true)}
      ${vine(372, 150, true)}
      ${vine(342, 100, false)}
    </g>
  </svg>`;
  return h("div", { class: "vines-decor", "aria-hidden": "true", html: svg });
}

/* Study sketches — tiny line-art books/pencils tucked into page margins.
   Outline stroke = site accent, fill = page background, so they read as
   hand-sketched notebook doodles rather than solid icons. Scattered, low
   density, always behind content (see .study-sketch z-index rules). */
function openBook(x, y, s, rot) {
  return `<g transform="translate(${x} ${y}) rotate(${rot}) scale(${s})" class="sketch-mark">
    <path d="M-16 -6 C -10 -10, -3 -9, 0 -6 C 3 -9, 10 -10, 16 -6 L16 9 C 10 6, 3 7, 0 10 C -3 7, -10 6, -16 9 Z" fill="var(--sketch-fill)" stroke="var(--sketch-line)" stroke-width="1.4" stroke-linejoin="round"/>
    <path d="M0 -6 L0 10" stroke="var(--sketch-line)" stroke-width="1.1"/>
    <path d="M-11 -3 L-4 -2.4 M-11 0.5 L-4 1 M-11 4 L-4 4.4" stroke="var(--sketch-line)" stroke-width="0.9" opacity="0.55" fill="none" stroke-linecap="round"/>
    <path d="M11 -3 L4 -2.4 M11 0.5 L4 1 M11 4 L4 4.4" stroke="var(--sketch-line)" stroke-width="0.9" opacity="0.55" fill="none" stroke-linecap="round"/>
  </g>`;
}
function bookStack(x, y, s, rot) {
  return `<g transform="translate(${x} ${y}) rotate(${rot}) scale(${s})" class="sketch-mark">
    <rect x="-14" y="2" width="28" height="7" rx="1.6" fill="var(--sketch-fill)" stroke="var(--sketch-line)" stroke-width="1.3"/>
    <rect x="-11" y="-5.5" width="24" height="7" rx="1.6" fill="var(--sketch-fill)" stroke="var(--sketch-line)" stroke-width="1.3"/>
    <rect x="-8" y="-12.5" width="18" height="6.6" rx="1.6" fill="var(--sketch-fill)" stroke="var(--sketch-line)" stroke-width="1.3"/>
    <path d="M-5 -12 L-5 -6.2 M-2.5 -5.7 L-2.5 1.2 M-4 2.4 L-4 8.6" stroke="var(--sketch-line)" stroke-width="0.9" opacity="0.5"/>
  </g>`;
}
function pencil(x, y, s, rot) {
  return `<g transform="translate(${x} ${y}) rotate(${rot}) scale(${s})" class="sketch-mark">
    <path d="M-3.4 -20 L3.4 -20 L3.4 12 L0 19 L-3.4 12 Z" fill="var(--sketch-fill)" stroke="var(--sketch-line)" stroke-width="1.3" stroke-linejoin="round"/>
    <path d="M-3.4 -20 L3.4 -20 L3.4 -15 L-3.4 -15 Z" fill="var(--sketch-fill)" stroke="var(--sketch-line)" stroke-width="1.3" stroke-linejoin="round"/>
    <path d="M-1.6 12.4 L0 19 L1.6 12.4 Z" fill="var(--sketch-line)" opacity="0.85"/>
    <path d="M-3.4 -8 L3.4 -8 M-3.4 -1 L3.4 -1 M-3.4 6 L3.4 6" stroke="var(--sketch-line)" stroke-width="0.7" opacity="0.4"/>
  </g>`;
}
const MOTIFS = [openBook, bookStack, pencil];
// Scattered across a wide/tall virtual canvas (percent-based, so it spreads
// the full page rather than hugging one strip) — many small doodles, varied
// motif/scale/rotation, hand-picked to avoid clumping.
const SKETCH_SPOTS = [
  [6, 8, 0], [92, 6, 1], [4, 28, 2], [96, 24, 0],
  [8, 48, 1], [93, 46, 2], [3, 68, 0], [97, 66, 1],
  [6, 88, 2], [90, 90, 0], [50, 5, 1], [46, 95, 2],
];
let sketchSeed = 0;
function marksFor(seed) {
  return SKETCH_SPOTS.map(([xPct, yPct, motifIdx], i) => {
    const fn = MOTIFS[(motifIdx + seed) % MOTIFS.length];
    const rot = ((i * 37 + seed * 13) % 40) - 20;
    const s = 0.6 + ((i * 7 + seed * 5) % 5) * 0.08;
    return { fn, xPct, yPct, s, rot };
  });
}
/** Small book/pencil sketch doodles scattered across the whole page, mixed
 *  motifs at varied scale/rotation. Cycles through a few seeds so
 *  consecutive views don't look identical. Each mark is positioned with a
 *  plain CSS percent offset (not baked into an SVG viewBox) so the drawing
 *  itself never stretches, however wide or tall the page is. */
export function pageSketches() {
  const wrap = h("div", { class: "study-sketch", "aria-hidden": "true" });
  marksFor(sketchSeed++ % MOTIFS.length).forEach(({ fn, xPct, yPct, s, rot }) => {
    const svg = `<svg viewBox="-40 -40 80 80" aria-hidden="true">${fn(0, 0, s, rot)}</svg>`;
    wrap.append(h("div", { class: "sketch-spot", style: `left:${xPct}%;top:${yPct}%`, html: svg }));
  });
  return wrap;
}

/* ── grass strip along the bottom of a page ──
   A seamless, tileable SVG of grass blades that runs the full width behind
   content. One blade group is defined once, then repeated across a wide
   viewBox so it fills any screen. Blades gently sway. */
function grassBlade(x, h1, lean, tone) {
  // a single tapering blade curving to one side, rooted at the baseline (y=60)
  const tip = x + lean;
  const grad = tone ? "grA" : "grB";
  return `<path d="M${x} 60 Q ${x + lean * 0.5} ${60 - h1 * 0.55} ${tip} ${60 - h1}
    Q ${x + lean * 0.5 + 2} ${60 - h1 * 0.5} ${x + 3.2} 60 Z"
    fill="url(#${grad})"/>`;
}
function grassClump(cx) {
  // a tuft: a few blades of varied height/lean fanning out from cx
  const blades = [
    grassBlade(cx - 6, 34, -7, 0), grassBlade(cx - 2, 46, -3, 1),
    grassBlade(cx + 1, 52, 1, 0), grassBlade(cx + 4, 44, 5, 1),
    grassBlade(cx + 8, 30, 9, 0),
  ];
  return blades.join("");
}
export function pageGrass() {
  // tile width 80px; enough clumps to cover a very wide screen
  const W = 1600, clumps = [];
  for (let x = 12; x < W; x += 30) clumps.push(grassClump(x));
  const svg = `<svg viewBox="0 0 ${W} 60" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
    <defs>
      <linearGradient id="grA" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="#4a8b2a"/><stop offset="1" stop-color="#7ec24a"/></linearGradient>
      <linearGradient id="grB" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="#3d7522"/><stop offset="1" stop-color="#6aad3a"/></linearGradient>
    </defs>
    <g class="grass-sway">${clumps.join("")}</g>
  </svg>`;
  return h("div", { class: "page-grass", "aria-hidden": "true", html: svg });
}

/* Corner sky disc — a visible sun/moon pinned to the top-left of the screen,
   shifting with the time of day. Mounted once on <body>; updates itself every
   few minutes so it stays current across phase boundaries. */
const SKY_LABEL = { morning: "Morning", afternoon: "Afternoon", evening: "Evening", night: "Night" };
function skyPhaseNow() {
  const hr = new Date().getHours();
  return hr < 5 ? "night" : hr < 11 ? "morning" : hr < 17 ? "afternoon" : hr < 20 ? "evening" : "night";
}
const SKY_MIN_KEY = "aeven_sky_minimized";
export function mountCornerSky() {
  // Honor the Settings → Appearance toggle. If turned off, make sure any
  // existing corner sun is removed and bail.
  if (S.settings.showCornerSun === false) { document.getElementById("corner-sky")?.remove(); return; }
  if (document.getElementById("corner-sky")) return; // only once
  // Same three-layer build as the landing page's sun: rotating rays, a big
  // blurred glow, and a bright core — tinted per time of day via CSS.
  const el = h("div", { id: "corner-sky", class: "corner-sky", "aria-hidden": "false", role: "button", tabIndex: 0 },
    h("span", { class: "sky-rays" }),
    h("span", { class: "sky-glow" }),
    h("span", { class: "sky-core" }));
  const paint = () => { const p = skyPhaseNow(); el.dataset.phase = p; };
  const paintLabel = () => { el.title = `${SKY_LABEL[skyPhaseNow()]} — click to ${el.classList.contains("mini") ? "expand" : "minimize"}`; };
  const setMini = (mini) => {
    el.classList.toggle("mini", mini);
    localStorage.setItem(SKY_MIN_KEY, mini ? "1" : "0");
    paintLabel();
  };
  setMini(localStorage.getItem(SKY_MIN_KEY) === "1");
  const toggle = () => setMini(!el.classList.contains("mini"));
  el.addEventListener("click", toggle);
  el.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); } });
  paint(); paintLabel();
  document.body.appendChild(el);
  setInterval(() => { paint(); paintLabel(); }, 5 * 60 * 1000);
}

/* ── themed background scene ──
   Sky → drifting clouds. Space → stars, planets, a little rocket. Mounted on
   <body> behind everything; rebuilt whenever the theme changes (called from
   applyPrefs). Themes without a scene get nothing. */
function cloudSvg() {
  return `<svg viewBox="0 0 120 60" aria-hidden="true"><g fill="#ffffff">
    <ellipse cx="35" cy="38" rx="30" ry="16"/><ellipse cx="60" cy="30" rx="26" ry="20"/>
    <ellipse cx="82" cy="38" rx="28" ry="15"/><ellipse cx="55" cy="44" rx="40" ry="12"/>
  </g></svg>`;
}
function rocketSvg() {
  return `<svg viewBox="0 0 60 120" aria-hidden="true">
    <path d="M30 4 C 44 20, 46 52, 40 78 L20 78 C 14 52, 16 20, 30 4 Z" fill="#EAEFFF"/>
    <path d="M30 4 C 40 18, 44 46, 40 70 L30 70 Z" fill="#C4CEF5"/>
    <circle cx="30" cy="40" r="9" fill="#6C5CE7"/><circle cx="30" cy="40" r="5" fill="#8C7BFF"/>
    <path d="M20 70 L8 92 L20 84 Z" fill="#F0794C"/><path d="M40 70 L52 92 L40 84 Z" fill="#F0794C"/>
    <path d="M24 82 Q30 118 36 82 Q30 96 24 82 Z" fill="#FBBF3F" opacity="0.9"/>
  </g></svg>`;
}
export function mountThemeDecor(theme) {
  document.getElementById("theme-decor")?.remove();
  if (theme !== "sky" && theme !== "space") return;
  const el = h("div", { id: "theme-decor", class: `theme-decor td-${theme}`, "aria-hidden": "true" });

  if (theme === "sky") {
    // a few clouds at varied sizes/heights/speeds
    const spots = [[6, 12, 150, 42], [58, 22, 110, 60], [30, 60, 90, 50], [72, 70, 130, 38], [12, 82, 80, 66]];
    spots.forEach(([left, top, w, dur]) => {
      el.append(h("div", { class: "td-cloud", style: `left:${left}%;top:${top}%;width:${w}px;animation-duration:${dur}s`, html: cloudSvg() }));
    });
  } else {
    // stars (many small), a couple of planets, and a drifting rocket
    let stars = "";
    for (let i = 0; i < 60; i++) {
      const x = Math.random() * 100, y = Math.random() * 100, s = Math.random() * 2 + 1, d = Math.random() * 3 + 1.5;
      stars += `<i style="left:${x}%;top:${y}%;width:${s}px;height:${s}px;animation-duration:${d}s;animation-delay:${(Math.random() * 3).toFixed(1)}s"></i>`;
    }
    el.innerHTML = `<div class="td-stars">${stars}</div>`;
    el.append(
      h("div", { class: "td-planet p1" }),
      h("div", { class: "td-planet p2" }),
      h("div", { class: "td-rocket", html: rocketSvg() }));
  }
  document.body.appendChild(el);
}
