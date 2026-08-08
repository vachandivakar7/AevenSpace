/** AevenSpace app shell — session guard, hash router, sidebar/topbar,
 *  ⌘K command palette, notifications, quick add, break reminders. */
import { S, save, setUserScope, subscribe, Assignments, Courses, Wellness, streak, todayStr } from "./store.js";
import { h, icon, iconEl, iconSolidEl, toast, popMenu, dismissMenu, fmt } from "./ui.js";
import { initSession, signOutUser } from "./session.js";
import { stampUsage, startPresence, enforceRemoteFlags } from "./appFlags.js";
import { pageVines, pageSketches, pageGrass, mountCornerSky } from "./decor.js";
import { mountAevenBubble, unmountAevenBubble } from "./aevenBubble.js";
import { showOnboarding, showAddCoursesPrompt } from "./onboarding.js";
import { showTour } from "./tour.js";
import { showDailyCheckin } from "./dailyCheckin.js";
import { onTick, toggle } from "./timer.js";
import { applyPrefs } from "./views/account.js";
import { openSettings } from "./settingsModal.js";
import { integrationsView, handleGoogleRedirect } from "./views/integrations.js";
import { openAssignmentModal } from "./views/assignments.js";
import { openQuickAdd } from "./quickAdd.js";
import courseDetail from "./views/courseDetail.js";
import courseEdit from "./views/courseEdit.js";
import learnView from "./views/learn.js";
import quizView from "./views/quiz.js";
import { SECTIONS, EXTRA_VIEWS, LEGACY_ROUTES, ROUTE_SECTION } from "./sections.js";
import { initInstallPrompt, registerServiceWorker } from "./installPrompt.js";

// Offline support and "add to home screen". Registered at import time so it
// starts alongside the app rather than waiting on the session check — the
// worker is useful even to a signed-out visitor.
registerServiceWorker();
initInstallPrompt();

// The 7 flat sections drive the rail. Extra views (deep pages, off-rail
// screens like wellness/projects) are reachable by hash only.
const VIEWS = {};
[...SECTIONS, ...EXTRA_VIEWS, integrationsView, courseDetail, courseEdit, learnView, quizView].forEach((v) => (VIEWS[v.id] = v));
const homeView = SECTIONS[0]; // fallback view (Today)

let currentCleanup = null;
let demoMode = false;

/* ── router ──
 * Routes are #/<section>[/<tab>][?params]. Legacy flat routes (#/courses …)
 * are redirected to their new section path. Deep pages (course detail/edit)
 * resolve their owning section for the sidebar highlight + topbar eyebrow. */
function route() {
  const rawPath = location.hash.replace(/^#\//, "").split("?")[0];
  const [seg0] = rawPath.split("/");

  // redirect legacy flat routes to their new section path, preserving ?params
  if (LEGACY_ROUTES[seg0] && !SECTIONS.some((s) => s.id === seg0)) {
    const params = location.hash.includes("?") ? "?" + location.hash.split("?")[1] : "";
    location.replace(`#/${LEGACY_ROUTES[seg0]}${params}`);
    return;
  }
  // Settings is a modal now, not a page — open it and keep the current view.
  // Profile lives inside settings as its own category.
  if (seg0 === "settings") { openSettings(); location.replace("#/today"); return; }
  if (seg0 === "profile") { openSettings("profile"); location.replace("#/today"); return; }

  const id = seg0 || "today";
  const view = VIEWS[id] || homeView;
  const sectionId = ROUTE_SECTION[id] || id;
  document.querySelectorAll(".sb-item").forEach((b) => b.classList.toggle("active", b.dataset.view === sectionId));
  const sectionView = VIEWS[sectionId] || view;
  document.getElementById("tb-eyebrow").textContent = "AevenSpace";
  document.getElementById("tb-title").textContent = sectionView.title || view.title;
  const viewEl = document.getElementById("view");
  // data-view scopes per-page CSS. For tabbed sections use the ACTIVE TAB's id
  // (e.g. "today", "aeven") so existing per-page styling still applies.
  const scopeId = view.isSection && view.tabs ? view.activeTab().id : view.id;
  viewEl.dataset.view = scopeId;
  const inner = h("div", { class: "view-inner view-enter" });
  // ambient decor respects the per-item toggles in Settings → Appearance.
  // Grass + vines are the leafy Forest look — only mount them on the Forest
  // theme (other themes, incl. light, stay clean).
  const isForest = S.settings.theme === "forest";
  const decor = [];
  if (isForest && S.settings.showVines !== false) decor.push(pageVines());
  if (S.settings.showSketches !== false) decor.push(pageSketches());
  if (isForest && S.settings.showGrass !== false) decor.push(pageGrass());
  viewEl.innerHTML = ""; viewEl.append(...decor, inner); viewEl.scrollTop = 0;
  beatOnSectionChange(sectionId, viewEl);
  if (typeof currentCleanup === "function") { try { currentCleanup(); } catch {} }
  currentCleanup = view.render(inner) || inner.querySelector("[data-cleanup]")?._cleanup || null;
  // any card that registered its own cleanup
  const tc = inner.querySelector(".pomo-wrap")?.closest(".card");
  if (tc && tc._cleanup) currentCleanup = tc._cleanup;
  document.getElementById("shell").classList.remove("sb-open");
  document.getElementById("scrim").classList.remove("on");
  // Floating Aeven bubble is superseded by Today's built-in Aeven rail.
  unmountAevenBubble();
  updateCounts();
}

/* ── the rail's beat ──
 * Moving between sections flashes the brand mark over the new screen for a
 * few hundred ms, beating once — the same mark and rhythm as the boot splash,
 * so arriving anywhere in the app feels like the same act.
 *
 * A caveat worth keeping in mind if this is ever tuned: views render in ~0ms
 * (synchronous, straight off localStorage), so this is NOT covering a wait —
 * it is pacing. That is why it is deliberately brief, non-blocking (the real
 * screen is already painted underneath and stays interactive), and fires only
 * when the SECTION changes: on every tab switch or deep-page return it would
 * read as lag rather than polish.
 *
 * Skipped entirely under reduced motion, where an unrequested flash is the
 * exact thing the setting is asking us not to do. */
let lastBeatSection = null;
function beatOnSectionChange(sectionId, viewEl) {
  const first = lastBeatSection === null;
  const changed = sectionId !== lastBeatSection;
  lastBeatSection = sectionId;
  // the boot splash already covers the first paint — don't beat twice over it
  if (first || !changed) return;
  if (S.settings.reduceMotion) return;
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;

  const prev = document.querySelector(".view-beat");
  if (prev) prev.remove();
  // Anchor the overlay to the rail's MEASURED width rather than --sidebar-w:
  // the root carries a --font-scale zoom, so the token resolves to a scaled
  // value here and the wash would sit inset from the rail by that difference.
  const railW = document.getElementById("sidebar")?.getBoundingClientRect().width || 0;
  const beat = h("div", {
    class: "view-beat", "aria-hidden": "true",
    style: `left:${Math.round(railW)}px`,
  }, h("span", { class: "view-beat-mark" }));
  // on #shell so it is a sibling of the rail, not a child of the scrolling view
  document.getElementById("shell").append(beat);
  // self-removing: animationend rather than a timer, so the node cannot
  // outlive its animation if the tab is backgrounded mid-transition
  beat.addEventListener("animationend", () => beat.remove(), { once: true });
}

/* ── sidebar ──
 * One button per SECTION. A tabbed section links to its first tab. The
 * per-section tint comes from the section definition. */
function buildSidebar() {
  const sb = document.getElementById("sidebar");
  const nav = h("nav", { class: "sb-nav" });
  SECTIONS.forEach((v) => {
    const target = v.tabs ? `#/${v.id}/${v.tabs[0].id}` : `#/${v.id}`;
    // Aeven keeps its own two-ring mark in the rail (owner's call) — outlined
    // where every other glyph is solid, which is what makes it read as the
    // brand rather than as one more section. The two rings keep the mark's
    // own two colors, but as CSS vars (not baked hexes) so they can re-pitch
    // per theme and invert on the filled active tile — see --aev-ring-* in
    // organic.css. Every other section paints its SOLID silhouette.
    const ic = v.id === "aeven"
      ? h("span", { class: "sb-aeven-mark", html: '<svg viewBox="0 0 48 48" fill="none" stroke-width="3.6"><circle cx="16.5" cy="24" r="14.5" stroke="var(--aev-ring-a)"/><circle cx="31.5" cy="24" r="14.5" stroke="var(--aev-ring-b)"/></svg>' })
      : iconSolidEl(v.navIcon, 22);
    nav.append(h("button", {
      // data-tip drives the custom bubbly tooltip (see .sb-item[data-tip] CSS);
      // aria-label keeps it accessible without a native title double-tooltip.
      class: "sb-item", dataset: { view: v.id, tip: v.title }, "aria-label": v.title,
      onClick: () => (location.hash = target),
      style: v.tint ? `--tint:${v.tint}` : "",
    },
      ic, h("span", { class: "sb-label" }, v.title),
      v.id === "academics" ? h("span", { class: "sb-count", id: "count-assignments" }, "0") : null));
  });
  const userBtn = h("button", { class: "sb-user", id: "sb-user" },
    h("span", { class: "avatar", id: "sb-avatar" }, "A"),
    h("span", { class: "sb-user-meta" },
      h("span", { class: "sb-user-name", id: "sb-name" }, "…"),
      h("span", { class: "sb-user-sub", id: "sb-sub" }, "")));
  userBtn.addEventListener("click", () => openProfileMenu(userBtn, "left"));
  // Expand / collapse toggle — remembers the choice across sessions.
  const startMin = document.getElementById("shell").classList.contains("sb-min");
  const collapseBtn = h("button", {
    class: "sb-collapse", id: "sb-collapse", "aria-label": "Expand or collapse sidebar",
    title: startMin ? "Expand sidebar" : "Collapse sidebar", html: icon("collapse", 16),
  });
  collapseBtn.addEventListener("click", () => {
    const shell = document.getElementById("shell");
    const nowMin = shell.classList.toggle("sb-min");
    localStorage.setItem("aeven:sidebar", nowMin ? "min" : "open");
    collapseBtn.title = nowMin ? "Expand sidebar" : "Collapse sidebar";
  });
  // The real Aeven home logo tops the dock (orbit mode) — clicks go home.
  // In classic side-rail / bottom modes it's hidden by CSS and the collapse
  // toggle shows instead.
  const homeLogo = h("button", {
    class: "sb-home", "aria-label": "AevenSpace home", title: "Home",
    onClick: () => (location.hash = "#/dashboard"),
  }, h("img", { src: "/assets/brand/mark.svg", alt: "", class: "sb-home-mark" }));
  // Bottom-anchored wordmark, stacked two lines like the brand lockup. Purely
  // decorative — the logo puck at the top is the real home link — so it's
  // hidden from the a11y tree rather than read out as a second "AevenSpace".
  const wordmark = h("div", { class: "sb-wordmark", "aria-hidden": "true" },
    h("span", {}, "Aeven"), h("span", {}, "Space"));
  sb.append(
    h("div", { class: "sb-head" }, homeLogo, collapseBtn),
    nav,
    h("div", { class: "sb-foot" }, userBtn, wordmark));
}

function paintUser() {
  const p = S.profile;
  const initials = (p.name || "A").trim().split(/\s+/).map((x) => x[0]).slice(0, 2).join("").toUpperCase();
  const av = document.getElementById("sb-avatar");
  av.textContent = p.avatar ? "" : initials;
  av.style.backgroundImage = p.avatar ? `url("${p.avatar}")` : "";
  const tbAv = document.getElementById("tb-avatar");
  if (tbAv) { tbAv.textContent = p.avatar ? "" : initials; tbAv.style.backgroundImage = p.avatar ? `url("${p.avatar}")` : ""; }
  document.getElementById("sb-name").textContent = p.name || "Student";
  const sub = document.getElementById("sb-sub");
  sub.innerHTML = "";
  if (demoMode) sub.append(h("span", { class: "demo-pill" }, "demo mode"));
  else sub.textContent = p.email || p.school || "";
}

function updateCounts() {
  const c = document.getElementById("count-assignments");
  if (c) c.textContent = String(Assignments.open().length);
}

/* Profile / Settings / Integrations / Sign-out menu. Shared by the sidebar
 * user button and (in bottom-nav mode) the topbar avatar. */
function openProfileMenu(anchor, align) {
  popMenu(anchor, [
    h("button", { class: "menu-item", onClick: () => { dismissMenu(); openSettings("profile"); } }, iconEl("user", 15), "Profile"),
    h("button", { class: "menu-item", onClick: () => { dismissMenu(); location.hash = "#/integrations"; } }, iconEl("grid", 15), "Integrations"),
    h("button", { class: "menu-item", onClick: () => { dismissMenu(); openSettings(); } }, iconEl("settings", 15), "Settings"),
    h("button", { class: "menu-item", onClick: () => { dismissMenu(); showTour(); } }, iconEl("play", 15), "Replay tour"),
    h("div", { class: "menu-sep" }),
    h("button", { class: "menu-item danger", onClick: signOutUser }, iconEl("logout", 15), "Sign out"),
  ], { align, width: 210 });
}

/* ── topbar ── */
function buildTopbar() {
  const tb = document.getElementById("topbar");
  const timerSlot = h("span", { id: "tb-timer" });
  // Avatar shown in the topbar only when nav is at the bottom (CSS-gated), so
  // profile/settings stay reachable once the sidebar footer is gone.
  const tbAvatar = h("button", { class: "tb-avatar", id: "tb-avatar", "aria-label": "Account menu" }, "A");
  tbAvatar.addEventListener("click", () => openProfileMenu(tbAvatar, "right"));
  tb.append(
    h("button", { class: "tb-btn tb-burger", html: icon("menu", 18), onClick: () => { document.getElementById("shell").classList.add("sb-open"); document.getElementById("scrim").classList.add("on"); } }),
    h("div", { class: "tb-title-wrap" }, h("div", { class: "tb-eyebrow", id: "tb-eyebrow" }, "Overview"), h("div", { class: "tb-title", id: "tb-title" }, "Dashboard")),
    timerSlot, tbAvatar);

  onTick((t) => {
    timerSlot.innerHTML = "";
    if (t.running || t.left !== t.total) {
      const pill = h("button", { class: "timer-pill", title: t.running ? "Pause focus session" : "Resume focus session", onClick: () => toggle() },
        t.running ? h("span", { class: "pulse" }) : iconEl("pause", 11), fmt.clock(t.left));
      timerSlot.append(pill);
    }
  });
}

/* ── command palette ── */
function paletteSources() {
  const src = [];
  // Each section, plus each sub-tab, is individually searchable.
  SECTIONS.forEach((v) => {
    if (v.tabs) {
      v.tabs.forEach((t) => src.push({ kind: v.title, label: t.label, icon: t.icon || v.icon, run: () => (location.hash = `#/${v.id}/${t.id}`) }));
    } else {
      src.push({ kind: "Section", label: v.title, icon: v.icon, run: () => (location.hash = `#/${v.id}`) });
    }
  });
  src.push(
    { kind: "Action", label: "New assignment", icon: "plus", run: () => openQuickAdd() },
    { kind: "Action", label: "New course", icon: "book", run: () => (location.hash = "#/course-edit") },
    { kind: "Action", label: "Daily check-in", icon: "heart", run: () => (location.hash = "#/wellness") },
    { kind: "Action", label: "Start focus session", icon: "zap", run: () => toggle() },
    { kind: "Action", label: "Ask Aeven to plan my week", icon: "spark", run: () => (location.hash = "#/aeven") },
    { kind: "Action", label: "Open settings", icon: "settings", run: () => openSettings() });
  Assignments.list().forEach((a) => src.push({ kind: "Assignment", label: a.title, icon: "checkSquare", run: () => { location.hash = "#/assignments"; setTimeout(() => openAssignmentModal(a), 150); } }));
  Courses.list().forEach((c) => src.push({ kind: "Course", label: `${c.name} (${c.code})`, icon: "book", run: () => (location.hash = `#/course?id=${c.id}`) }));
  return src;
}
function openPalette() {
  const root = document.getElementById("palette-root");
  if (root.childElementCount) return;
  const input = h("input", { placeholder: "Search pages, assignments, actions…" });
  const listEl = h("div", { class: "palette-list" });
  const overlay = h("div", { class: "palette-overlay" }, h("div", { class: "palette" }, input, listEl));
  const close = () => { overlay.remove(); document.removeEventListener("keydown", keys); };
  overlay.addEventListener("mousedown", (e) => { if (e.target === overlay) close(); });
  let sel = 0, results = [];
  const paint = () => {
    const q = input.value.toLowerCase();
    results = paletteSources().filter((s) => s.label.toLowerCase().includes(q)).slice(0, 9);
    sel = Math.min(sel, Math.max(results.length - 1, 0));
    listEl.innerHTML = "";
    results.forEach((r, i) => {
      const item = h("button", { class: "pal-item" + (i === sel ? " sel" : "") },
        h("span", { class: "p-ico", html: icon(r.icon, 14) }), h("span", null, r.label), h("span", { class: "p-kind" }, r.kind));
      item.addEventListener("click", () => { close(); r.run(); });
      listEl.append(item);
    });
    if (!results.length) listEl.append(h("p", { style: "padding:1rem;text-align:center;font-size:0.8rem;color:var(--slate-light)" }, "No matches"));
  };
  const keys = (e) => {
    if (e.key === "Escape") close();
    else if (e.key === "ArrowDown") { e.preventDefault(); sel = Math.min(sel + 1, results.length - 1); paint(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); sel = Math.max(sel - 1, 0); paint(); }
    else if (e.key === "Enter" && results[sel]) { close(); results[sel].run(); }
  };
  document.addEventListener("keydown", keys);
  input.addEventListener("input", () => { sel = 0; paint(); });
  root.append(overlay); paint(); input.focus();
}

/* ── global shortcuts ── */
document.addEventListener("keydown", (e) => {
  const typing = /input|textarea|select/i.test(document.activeElement?.tagName || "");
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); openPalette(); }
  else if (!typing && !e.metaKey && !e.ctrlKey && e.key.toLowerCase() === "n") { e.preventDefault(); openQuickAdd(); }
});

/* ── break reminders (only while the app is open — honest behavior) ── */
let breakIv = null;
function scheduleBreaks() {
  if (breakIv) clearInterval(breakIv);
  const every = S.settings.breakEvery;
  if (!every) return;
  breakIv = setInterval(() => {
    toast("Screen break — 20 seconds, 20 feet away.");
  }, every * 60000);
}

/* ── boot ── */
async function boot() {
  // Belt-and-suspenders: whatever happens below, the boot splash must never
  // stay stuck forever with no explanation — that leaves the user staring at
  // a blank "AevenSpace" screen with zero indication anything went wrong.
  const dismissBoot = () => {
    const bootEl = document.getElementById("boot");
    if (!bootEl) return;
    bootEl.classList.add("gone");
    setTimeout(() => bootEl.remove(), 600);
  };
  try {
    const sess = await initSession();
    if (sess.redirect) return;
    demoMode = sess.demo;
    await setUserScope(sess.user?.uid || null, { email: sess.user?.email || "", name: sess.user?.displayName || "" });
    // Brand-new sign-up (flagged by the auth pages): give them a random warm
    // starting theme — a 50/50 coin flip between Sky and Forest — instead of
    // plain light. One-shot: the flag is cleared so it never runs again, and we
    // only touch the default light theme so a returning session is untouched.
    if (localStorage.getItem("aeven:newSignup") === "1") {
      localStorage.removeItem("aeven:newSignup");
      if (!S.settings.theme || S.settings.theme === "light") {
        S.settings.theme = Math.random() < 0.5 ? "sky" : "forest";
        save();
      }
    }
    // Admin platform hooks: honor suspension/maintenance flags, then record
    // usage metadata (powers the admin dashboard's analytics). Demo mode skips.
    if (!demoMode) {
      const allowed = await enforceRemoteFlags(sess.user?.uid || null);
      if (!allowed) return; // account suspended or app in maintenance
      stampUsage(sess.user);
      startPresence();
    }
    applyPrefs();
    // Sidebar state: an explicit choice this device made wins; otherwise the
    // Settings → Appearance → default applies.
    const sbSaved = localStorage.getItem("aeven:sidebar");
    const sbOpen = sbSaved ? sbSaved === "open" : S.settings.sidebarDefault === "expanded";
    if (!sbOpen) document.getElementById("shell").classList.add("sb-min");
    buildSidebar();
    buildTopbar();
    mountCornerSky(); // time-of-day sun/moon in the top-left corner
    paintUser();
    subscribe(() => { paintUser(); updateCounts(); scheduleBreaks(); });
    scheduleBreaks();
    window.addEventListener("hashchange", route);
    window.addEventListener("aeven:refresh", route);
    document.getElementById("scrim").addEventListener("click", () => { document.getElementById("shell").classList.remove("sb-open"); document.getElementById("scrim").classList.remove("on"); });
    // Google OAuth: if we've just come back from Google's consent screen the
    // URL carries ?code=…, which has to be exchanged before routing (routing
    // reads the hash, and the exchange strips the query). Never fatal — a
    // failed connect must not stop the app from booting.
    try { await handleGoogleRedirect(); } catch (e) { console.warn("[aeven] google redirect:", e); }
    // Never let a view render error leave the app stuck on the boot splash.
    try { route(); } catch (e) { console.error("[aeven] initial route failed:", e); }
    const sk = streak();
    setTimeout(async () => {
      dismissBoot();
      if (sk >= 3 && S.settings.notifStreak) setTimeout(() => toast(`${sk}-day streak — keep it rolling`), 600);
      // First-run survey — only for real accounts (not demo mode, which has
      // nowhere persistent to save answers) that haven't completed it yet.
      // Shown after the boot splash clears so it's actually visible/clickable.
      if (!demoMode && sess.user && !S.profile.onboarded) {
        await showOnboarding();
        await showTour(); // product walkthrough right after the survey
        await showAddCoursesPrompt(); // nudge them to add their real classes
      }
      // Returning first-timers who saw onboarding but not the tour (e.g. it was
      // added later) still get it once.
      else if (!demoMode && sess.user && !S.profile.tourSeen) await showTour();
      // Daily wellness check-in — once per calendar day, on the FIRST open of
      // the day only (not on every login). Guarded three ways so it can never
      // re-nag: (1) a device-local date flag set the instant it's shown —
      // survives cloud-sync races and logging out/in; (2) the persisted
      // profile date; (3) whether a check-in already exists for today (e.g.
      // done from the Wellness page). Any one being "today" suppresses it.
      else {
        const today = todayStr();
        const shownLocally = localStorage.getItem("aeven:checkinShown") === today;
        const alreadyCheckedIn = !!Wellness.todayCheckin();
        if (!shownLocally && S.profile.lastCheckinPrompt !== today && !alreadyCheckedIn) {
          localStorage.setItem("aeven:checkinShown", today); // mark before showing
          await showDailyCheckin();
        }
      }
    }, 300);
  } catch (e) {
    console.error("[aeven] boot failed:", e);
    dismissBoot();
    const view = document.getElementById("view");
    if (view) {
      view.innerHTML = "";
      view.append(h("div", { style: "max-width:480px;margin:4rem auto;padding:1.5rem;text-align:center;font-family:var(--font-serif)" },
        h("p", { style: "font-weight:700;font-size:1.1rem;margin-bottom:0.5rem;color:var(--ink)" }, "Something went wrong loading AevenSpace"),
        h("p", { style: "color:var(--slate);font-size:0.9rem;margin-bottom:1rem" }, e?.message || String(e)),
        h("button", { class: "btn primary", onClick: () => location.reload() }, "Reload")));
    }
  }
}
boot();
