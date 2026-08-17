/** AevenSpace Admin — a read-mostly control panel over the same Firebase the
 *  student app uses. There is NO server: this is a static page whose real
 *  security boundary is firestore.rules (admins/{uid} must exist). Everything
 *  here also works against the rules — a non-admin who opens this page can't
 *  read anything, because the rules deny them.
 *
 *  Data model it reads:
 *    admins/{uid}            → role registry (existence = admin)
 *    users/{uid}/data/main   → each student's whole synced store (incl. S.meta
 *                              usage stamps written by app/js/appFlags.js)
 *    users/{uid}/admin/flags → suspension flags (admin-written)
 *    config/app              → maintenance, announcement, feature flags
 *    audit/{autoId}          → append-only log of admin actions
 */

const FB_APP = "https://www.gstatic.com/firebasejs/10.12.5/firebase-app.js";
const FB_AUTH = "https://www.gstatic.com/firebasejs/10.12.5/firebase-auth.js";
const FB_FS = "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";
const FB_FN = "https://www.gstatic.com/firebasejs/10.12.5/firebase-functions.js";

let fb = {}; // { app, auth, db, ...authFns, ...fsFns }
let ME = null; // { uid, email, role }
let USERS = []; // normalized user records (loaded once, cached)
let CONFIG = {}; // config/app
let loadedAt = 0;

const $ = (id) => document.getElementById(id);
const el = (t, a = {}, ...kids) => {
  const n = document.createElement(t);
  for (const k in a) {
    if (k === "class") n.className = a[k];
    else if (k === "html") n.innerHTML = a[k];
    else if (k.startsWith("on") && typeof a[k] === "function") n.addEventListener(k.slice(2).toLowerCase(), a[k]);
    else if (a[k] != null) n.setAttribute(k, a[k]);
  }
  for (const c of kids.flat()) if (c != null) n.append(c.nodeType ? c : document.createTextNode(c));
  return n;
};
/* Coerce anything that claims to be a timestamp into epoch milliseconds.
 *
 *  The app writes plain Date.now() numbers, but a value that has been through
 *  Firestore can come back as a Timestamp object ({seconds, nanoseconds} or a
 *  toDate()), and older/imported records can carry an ISO string. Every one of
 *  those is truthy, so the old code sailed past its `if (!ts)` guard and then
 *  did arithmetic on an object — which is how "last active" rendered as
 *  "NaNd ago" and why nobody could ever be online: (now - object) is NaN, and
 *  every comparison against NaN is false.
 *
 *  Returns null for anything it cannot make sense of, so callers get the
 *  honest "never" instead of a nonsense number. */
function ms(ts) {
  if (ts == null) return null;
  if (typeof ts === "number") return isFinite(ts) ? ts : null;
  if (ts instanceof Date) { const t = ts.getTime(); return isNaN(t) ? null : t; }
  if (typeof ts === "string") { const t = Date.parse(ts); return isNaN(t) ? null : t; }
  if (typeof ts === "object") {
    if (typeof ts.toMillis === "function") { try { return ts.toMillis(); } catch { return null; } }
    if (typeof ts.toDate === "function") { try { const d = ts.toDate(); return isNaN(d) ? null : d.getTime(); } catch { return null; } }
    if (typeof ts.seconds === "number") return ts.seconds * 1000 + Math.round((ts.nanoseconds || 0) / 1e6);
    if (typeof ts._seconds === "number") return ts._seconds * 1000 + Math.round((ts._nanoseconds || 0) / 1e6);
  }
  return null;
}

const fmt = {
  n: (x) => (x == null ? "—" : Number(x).toLocaleString()),
  pct: (x) => (x == null || isNaN(x) ? "—" : `${(x * 100).toFixed(1)}%`),
  date: (ts) => { const t = ms(ts); return t ? new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "—"; },
  dt: (ts) => { const t = ms(ts); return t ? new Date(t).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "—"; },
  ago: (ts) => {
    const t = ms(ts);
    if (!t) return "never";
    const s = (Date.now() - t) / 1000;
    if (s < 60) return "just now"; if (s < 3600) return `${Math.floor(s / 60)}m ago`;
    if (s < 86400) return `${Math.floor(s / 3600)}h ago`; return `${Math.floor(s / 86400)}d ago`;
  },
  mins: (m) => { if (m == null) return "—"; if (m >= 60) { const h = Math.floor(m / 60), r = Math.round(m % 60); return r ? `${h}h ${r}m` : `${h}h`; } return `${Math.round(m)}m`; },
};
const todayStr = () => new Date().toISOString().slice(0, 10);
const dayStr = (offset) => { const d = new Date(); d.setDate(d.getDate() + offset); return d.toISOString().slice(0, 10); };
function toast(msg) { let t = $("toast"); if (!t) { t = el("div", { id: "toast" }); document.body.append(t); } t.textContent = msg; t.classList.add("on"); clearTimeout(t._t); t._t = setTimeout(() => t.classList.remove("on"), 2200); }

/* ══════════════ AUTH + ROLE GATE ══════════════
 * Sign in with the one Google account that owns this app. No passwords, no
 * service accounts — the owner's real Google identity IS the admin key.
 * Firestore's security rules trust this the same way: they check
 * admins/{uid} exists, and we self-heal that doc for OWNER_EMAIL on first
 * successful sign-in (see the bootstrap rule in firestore.rules). */
const OWNER_EMAIL = "imaclaudecoder@gmail.com";

// Never let a stalled network call leave the gate stuck on "Checking access…"
// forever with no explanation.
function withTimeout(promise, ms, label) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(`${label} timed out after ${ms / 1000}s — check your network connection`)), ms)),
  ]);
}

async function boot() {
  // theme
  const savedTheme = localStorage.getItem("admin:theme");
  if (savedTheme) document.documentElement.dataset.theme = savedTheme;

  try {
    let cfg;
    try {
      cfg = await withTimeout(import("../auth/firebase-config.js"), 10000, "Loading Firebase config");
      if (!cfg.app) throw new Error("Firebase not configured");
    } catch (e) {
      return gateMessage("Firebase isn't configured — admin needs the same keys as the app.", (body) => {
        body.append(el("p", { style: "color:var(--red);font-size:0.78rem" }, e.message));
      });
    }
    const [{ getAuth, onAuthStateChanged, signOut }, fs, fn] = await withTimeout(
      Promise.all([import(FB_AUTH), import(FB_FS), import(FB_FN)]), 10000, "Loading Firebase SDK");
    fb = {
      app: cfg.app, auth: getAuth(cfg.app), db: fs.getFirestore(cfg.app), signOut, ...fs,
      functions: fn.getFunctions(cfg.app), httpsCallable: fn.httpsCallable,
    };

    gateMessage("Checking your session…");
    onAuthStateChanged(fb.auth, async (user) => {
      if (!user) return showGoogleGate();
      await handleSignedInUser(user);
    }, (err) => {
      console.error("[admin] auth listener error:", err);
      showGoogleGate(`Session check failed: ${err.message}`);
    });
  } catch (e) {
    // catches anything unexpected so the gate NEVER just sits there silently
    gateMessage("Something went wrong loading the admin page", (body) => {
      body.append(
        el("p", { style: "color:var(--red);font-size:0.78rem;word-break:break-word" }, e.message || String(e)),
        el("button", { class: "btn", style: "margin-top:0.8rem", onclick: () => location.reload() }, "Reload"));
    });
    console.error("[admin] boot failed:", e);
  }
}

function gateMessage(msg, bodyBuilder) {
  $("gate-msg").textContent = msg;
  const body = $("gate-body"); body.innerHTML = "";
  if (bodyBuilder) bodyBuilder(body);
}

function showGoogleGate(errText) {
  gateMessage("Sign in with the owner's Google account.", (body) => {
    const err = el("p", { style: "color:var(--red);font-size:0.78rem;min-height:1em" }, errText || "");
    const btn = el("button", { class: "btn primary", style: "justify-content:center;gap:0.5rem" },
      el("span", { html: '<svg width="16" height="16" viewBox="0 0 48 48"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.6 29.3 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34.5 6.2 29.5 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.5-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.6 15.9 18.9 13 24 13c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34.5 6.2 29.5 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.4 0 10.2-2.1 13.9-5.4l-6.4-5.4C29.5 34.9 26.9 36 24 36c-5.2 0-9.6-3.4-11.2-8.1l-6.6 5.1C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.3-2.3 4.3-4.2 5.7l6.4 5.4C40.5 36.6 44 30.8 44 24c0-1.3-.1-2.5-.4-3.5z"/></svg>' }),
      "Continue with Google");
    btn.addEventListener("click", async () => {
      err.textContent = ""; btn.setAttribute("disabled", "");
      try {
        const { GoogleAuthProvider, signInWithPopup } = await import(FB_AUTH);
        const cred = await withTimeout(signInWithPopup(fb.auth, new GoogleAuthProvider()), 60000, "Google sign-in");
        await handleSignedInUser(cred.user);
      } catch (e) {
        console.error("[admin] Google sign-in failed:", e);
        err.textContent = e.code === "auth/popup-closed-by-user" ? "Popup closed — try again." : `Couldn't sign in: ${e.message || e}`;
        btn.removeAttribute("disabled");
      }
    });
    body.append(err, btn);
  });
}

async function handleSignedInUser(user) {
  const step = (s) => { console.log("[admin] step:", s); gateMessage(s); };
  if (user.email !== OWNER_EMAIL) {
    gateMessage("Access denied", (body) => {
      body.append(
        el("p", { style: "font-size:0.82rem;color:var(--mut);line-height:1.6" },
          `Signed in as ${user.email}, but this isn't the owner account (${OWNER_EMAIL}).`),
        el("button", { class: "btn", style: "justify-content:center;margin-top:0.8rem", onclick: () => fb.signOut(fb.auth) }, "Sign out"));
    });
    return;
  }
  try {
    step(`Signed in as ${user.email}. Reading admin doc…`);
    let snap;
    try {
      snap = await withTimeout(fb.getDoc(fb.doc(fb.db, "admins", user.uid)), 10000, "Checking admin access");
    } catch (readErr) {
      // If the READ itself is denied, it's almost always because the rules
      // published in the Console don't match firestore.rules in this repo —
      // surface that distinction explicitly instead of a generic message.
      throw new Error(`Reading admins/${user.uid} was denied by Firestore rules: ${readErr.message}. Make sure the LATEST firestore.rules from this project has been pasted into Firebase Console → Firestore → Rules → Publish.`);
    }
    if (!snap.exists()) {
      step("First sign-in — creating your admin record…");
      try {
        await withTimeout(fb.setDoc(fb.doc(fb.db, "admins", user.uid), { role: "owner", email: user.email, createdAt: Date.now() }), 10000, "Creating admin record");
      } catch (writeErr) {
        throw new Error(`Creating admins/${user.uid} was denied: ${writeErr.message}. This means the rules' bootstrap check (request.auth.token.email == "${OWNER_EMAIL}") isn't matching — confirm the published rules in Firebase Console include this exact email, and that you signed in with that exact Google account.`);
      }
      snap = await withTimeout(fb.getDoc(fb.doc(fb.db, "admins", user.uid)), 10000, "Re-reading admin record");
    }
    ME = { uid: user.uid, email: user.email, role: snap.data()?.role || "owner" };
    step("Access confirmed. Loading dashboard…");
    await withTimeout(enterDashboard(), 20000, "Loading the dashboard");
  } catch (e) {
    console.error("[admin] access check failed:", e);
    gateMessage("Couldn't verify access", (body) => {
      body.append(
        el("p", { style: "color:var(--red);font-size:0.78rem;word-break:break-word;line-height:1.5" }, e.message || String(e)),
        el("div", { class: "gate-uid" }, `Your UID: ${user.uid}\nYour email: ${user.email}`),
        el("button", { class: "btn", style: "margin-top:0.8rem", onclick: () => fb.signOut(fb.auth).then(() => location.reload()) }, "Sign out & retry"));
    });
  }
}

/* ══════════════ DASHBOARD ══════════════ */
const PAGES = [
  { sep: "Insights" },
  { id: "overview", label: "Overview", icon: "◈" },
  { id: "analytics", label: "Analytics", icon: "◔" },
  { id: "engagement", label: "Engagement", icon: "◉" },
  { id: "ai", label: "AI Analytics", icon: "✦" },
  { id: "courses", label: "Courses", icon: "▤" },
  { id: "wellness", label: "Wellness", icon: "♡" },
  { sep: "Manage" },
  { id: "users", label: "Users", icon: "◉" },
  { id: "content", label: "Content & Flags", icon: "◧" },
  { id: "tools", label: "Admin Tools", icon: "⚙" },
  { sep: "Operate" },
  { id: "traffic", label: "Site Traffic", icon: "◇" },
  { id: "system", label: "System Health", icon: "◎" },
  { id: "audit", label: "Audit Log", icon: "▦" },
];
let currentPage = "overview";

async function enterDashboard() {
  $("gate").hidden = true;
  $("shell").hidden = false;
  $("who").textContent = "Admin";
  $("env-badge").textContent = location.hostname === "localhost" || location.hostname === "127.0.0.1" ? "dev" : "prod";

  // nav
  const nav = $("nav"); nav.innerHTML = "";
  PAGES.forEach((p) => {
    if (p.sep) { nav.append(el("div", { class: "nav-sep" }, p.sep)); return; }
    const b = el("button", { class: "nav-item" + (p.id === currentPage ? " on" : ""), "data-page": p.id },
      el("span", { class: "ni" }, p.icon), p.label);
    b.addEventListener("click", () => go(p.id));
    nav.append(b);
  });

  $("signout-btn").addEventListener("click", () => fb.signOut(fb.auth).then(() => location.reload()));
  $("theme-btn").addEventListener("click", toggleTheme);
  $("refresh-btn").addEventListener("click", () => loadData(true).then(() => go(currentPage)));

  /* Auto-refresh. "Online now" is a number that decays — five minutes after a
     load it is telling you who WAS online, which is worse than not showing it.
     Every 60s the whole store is re-read and the current page redrawn.
     Deliberately paused while the tab is hidden: this is a full
     collectionGroup read, and an admin tab left open on a second monitor
     should not bill for it all day. Coming back refreshes immediately, so the
     first thing you see is current rather than however old the tab is. */
  const AUTO_MS = 60000;
  let autoTimer = null;
  const tick = async () => {
    if (document.hidden) return;
    // never stack a refresh on top of a slow one
    if (tick._busy) return;
    tick._busy = true;
    try { await loadData(true); go(currentPage); } catch {} finally { tick._busy = false; }
  };
  const startAuto = () => { if (!autoTimer) autoTimer = setInterval(tick, AUTO_MS); };
  const stopAuto = () => { if (autoTimer) { clearInterval(autoTimer); autoTimer = null; } };
  startAuto();
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stopAuto();
    else { startAuto(); tick(); }
  });

  // Mobile: the sidebar is off-canvas below 760px with no other way to open
  // it, so wire the hamburger button + tap-outside-to-close.
  $("menu-btn").addEventListener("click", (e) => {
    e.stopPropagation();
    $("side").classList.toggle("open");
  });
  document.addEventListener("click", (e) => {
    const side = $("side");
    if (side.classList.contains("open") && !side.contains(e.target) && e.target !== $("menu-btn")) {
      side.classList.remove("open");
    }
  });
  // close the drawer automatically after picking a page on mobile
  $("nav").addEventListener("click", (e) => {
    if (e.target.closest(".nav-item") && window.innerWidth <= 760) $("side").classList.remove("open");
  });

  await loadData();
  go("overview");
}

function toggleTheme() {
  const cur = document.documentElement.dataset.theme;
  const next = cur === "dark" ? "light" : cur === "light" ? "dark" : (matchMedia("(prefers-color-scheme: dark)").matches ? "light" : "dark");
  document.documentElement.dataset.theme = next;
  localStorage.setItem("admin:theme", next);
}

function go(id) {
  currentPage = id;
  document.querySelectorAll(".nav-item").forEach((n) => n.classList.toggle("on", n.dataset.page === id));
  const meta = PAGES.find((p) => p.id === id);
  $("page-title").textContent = meta?.label || "Admin";
  $("refresh-note").textContent = loadedAt ? `Updated ${fmt.ago(loadedAt)}` : "";
  const page = $("page"); page.innerHTML = "";
  (RENDER[id] || (() => {}))(page);
}

/* ── data load: pull every user's store via collectionGroup("data") ── */
async function loadData(force) {
  if (USERS.length && !force) return;
  $("page")?.replaceChildren(el("div", { class: "skel", style: "height:400px" }));
  try {
    // config
    const cfgSnap = await withTimeout(fb.getDoc(fb.doc(fb.db, "config", "app")), 10000, "Loading config").catch(() => null);
    CONFIG = cfgSnap?.exists() ? cfgSnap.data() : {};

    // all user stores (rules restrict this to admins). collectionGroup
    // queries can silently stall if Firestore wants a composite index that
    // doesn't exist yet — never let that hang the whole dashboard forever.
    const q = fb.query(fb.collectionGroup(fb.db, "data"));
    const snap = await withTimeout(fb.getDocs(q), 15000, "Loading user data");
    const rows = [];
    snap.forEach((d) => {
      if (d.id !== "main") return; // we only want the primary store doc
      const uid = d.ref.parent.parent?.id;
      if (uid) rows.push(normalizeUser(uid, d.data()));
    });
    USERS = rows;
    loadedAt = Date.now();
  } catch (e) {
    console.error("[admin] load failed:", e);
    USERS = [];
    $("page")?.replaceChildren(el("div", { class: "empty-note", style: "text-align:left;padding:1.5rem" },
      el("p", { style: "color:var(--red);margin-bottom:0.5rem" }, `Couldn't load user data: ${e.message || e}`),
      el("p", null, "If this mentions an index, click the link Firestore's error message includes — it takes you straight to a one-click \"Create index\" page. If it's a permissions error, re-check that firestore.rules is published.")));
  }
}

/* turn a raw student store (S) into a flat admin record + derived metrics */
function normalizeUser(uid, S) {
  const p = S.profile || {};
  const meta = S.meta || {};
  const settings = S.settings || {};
  const assignments = S.assignments || [];
  const courses = S.courses || [];
  const sessions = S.sessions || [];
  const checkins = S.checkins || [];
  const convos = S.convos || [];
  const integrations = S.integrations || {};

  const today = todayStr();
  const activeDays = meta.activeDays ? Object.keys(meta.activeDays) : [];
  const doneCount = assignments.filter((a) => a.status === "done").length;
  const aiMsgs = convos.reduce((s, c) => s + (c.messages?.length || 0), 0);
  const studyMin = sessions.reduce((s, x) => s + (x.minutes || x.mins || 0), 0);

  // academic depth
  const byType = {};
  assignments.forEach((a) => { const t = a.type || "assignment"; byType[t] = (byType[t] || 0) + 1; });
  const overdue = assignments.filter((a) => a.status !== "done" && a.due && a.due < today).length;
  const dueUpcoming = assignments.filter((a) => a.status !== "done" && a.due && a.due >= today).length;
  const exams = assignments.filter((a) => a.type === "exam").length;
  const highPrio = assignments.filter((a) => a.priority === "high").length;

  // engagement funnel milestones (each is a boolean the user reached)
  const usedAI = convos.length > 0;
  const addedCourse = courses.length > 0;
  const usedFocus = sessions.length > 0;
  const checkedIn = checkins.length > 0;
  const hasIntegration = Object.keys(integrations).some((k) => integrations[k]?.connected);

  // days-to-first-action: from account creation to first recorded activity
  const firstActiveDay = activeDays.length ? activeDays.slice().sort()[0] : null;
  const daysToActive = (meta.createdAt && firstActiveDay)
    ? Math.max(0, Math.round((new Date(firstActiveDay + "T00:00:00").getTime() - meta.createdAt) / 86400e3))
    : null;

  // wellness aggregates from THIS user's checkins
  const ckAvg = (k) => checkins.length ? checkins.reduce((s, c) => s + (c[k] || 0), 0) / checkins.length : null;
  const avgMood = ckAvg("mood"), avgStress = ckAvg("stress"), avgEnergy = ckAvg("energy");
  // burnout risk heuristic: high stress + low mood + still grinding study time
  const burnoutRisk = (avgStress != null && avgStress >= 3.5 && avgMood != null && avgMood <= 2.5);

  // busiest hour (from assignment times + activity — rough signal from checkin/session dates isn't hour-precise; use assignment 'time')
  const hours = {};
  assignments.forEach((a) => { if (a.time) { const h = parseInt(a.time.split(":")[0], 10); if (!isNaN(h)) hours[h] = (hours[h] || 0) + 1; } });

  // an engagement/activity score for ranking power users
  const activityScore = doneCount * 3 + aiMsgs + sessions.length * 2 + checkins.length * 2 + courses.length;

  return {
    uid,
    name: p.name || "—",
    email: p.email || "",
    avatar: p.avatar || "",
    school: p.school || "",
    state: p.state || "",
    grade: p.grade || "",
    createdAt: ms(meta.createdAt) || ms(p.createdAt) || null,
    lastActive: ms(meta.lastActive) || null,
    /* Presence. The app beats meta.lastActive every ~2 minutes while a tab is
       visible AND being interacted with (see startPresence in appFlags.js), so
       a beat inside the last 5 minutes means someone is genuinely at the
       keyboard now. The window is deliberately wider than the 2-minute beat so
       one skipped write — a slow sync, a moment of stillness — does not flip
       somebody offline while they are sat there reading.

       "Idle" is the honest middle: seen within the hour, but not right now. A
       binary online/offline would have to call that either a lie or a miss. */
    /* How they sign in, as recorded by the app from Firebase providerData.
       Accounts that predate this being tracked have nothing stored, which is
       "unknown" rather than a guess — it fills in the next time they load. */
    authProviders: meta.authProviders || "",
    emailVerified: meta.emailVerified === true,
    online: !!ms(meta.lastActive) && (Date.now() - ms(meta.lastActive)) < 5 * 60e3,
    idle: !!ms(meta.lastActive) && (Date.now() - ms(meta.lastActive)) >= 5 * 60e3
      && (Date.now() - ms(meta.lastActive)) < 60 * 60e3,
    onboarded: !!p.onboarded,
    device: meta.device || {},
    lang: meta.lang || "",
    activeDays,
    activeDayCount: activeDays.length,
    daysToActive,
    // counts
    courses: courses.length,
    assignments: assignments.length,
    assignmentsDone: doneCount,
    completionRate: assignments.length ? doneCount / assignments.length : null,
    sessions: sessions.length,
    studyMin,
    aiConvos: convos.length,
    aiMsgs,
    checkins: checkins.length,
    streak: S.streak || streakOf(sessions),
    // academic depth
    byType, overdue, dueUpcoming, exams, highPrio,
    onTimeRate: (doneCount + overdue) > 0 ? doneCount / (doneCount + overdue) : null,
    hours,
    // funnel
    usedAI, addedCourse, usedFocus, checkedIn, hasIntegration,
    // wellness
    avgMood, avgStress, avgEnergy, burnoutRisk,
    // ranking
    activityScore,
    // integrations
    integrations: Object.keys(integrations).filter((k) => integrations[k]?.connected),
    // wellness snapshot
    lastCheckin: checkins[checkins.length - 1] || null,
    _raw: S,
  };
}

/* derive a simple current study streak from session dates (consecutive days
 * up to today), for stores that don't carry an explicit streak field. */
function streakOf(sessions) {
  if (!sessions?.length) return 0;
  const days = new Set(sessions.map((s) => s.date).filter(Boolean));
  let n = 0;
  for (let i = 0; i < 365; i++) { const d = dayStr(-i); if (days.has(d)) n++; else if (i > 0) break; }
  return n;
}

/* ══════════════ AGGREGATE STATS ══════════════ */
function stats() {
  const now = Date.now();
  const active = (days) => USERS.filter((u) => u.lastActive && now - u.lastActive < days * 86400e3).length;
  const signups = (days) => USERS.filter((u) => u.createdAt && now - u.createdAt < days * 86400e3).length;
  const withData = USERS.filter((u) => u.assignments || u.aiConvos || u.sessions);

  // retention: of users created 8-30 days ago, how many were active in last 7d
  const cohort = USERS.filter((u) => u.createdAt && now - u.createdAt > 8 * 86400e3 && now - u.createdAt < 30 * 86400e3);
  const retained = cohort.filter((u) => u.lastActive && now - u.lastActive < 7 * 86400e3).length;
  const retention = cohort.length ? retained / cohort.length : null;
  /* Carried alongside every rate so the tile can show what it was computed
     from. A bare "100%" off a single account reads as decoration; "100% ·
     1 of 1" reads as a measurement that happens to be early. */
  const retentionN = cohort.length;
  // churn: users idle >30d among all who ever had activity
  const everActive = USERS.filter((u) => u.lastActive);
  const churned = everActive.filter((u) => now - u.lastActive > 30 * 86400e3).length;
  const churnN = everActive.length;
  const churn = everActive.length ? churned / everActive.length : null;
  // returning: active in last 7d AND account >7d old
  const returning = USERS.filter((u) => u.lastActive && now - u.lastActive < 7 * 86400e3 && u.createdAt && now - u.createdAt > 7 * 86400e3).length;

  const sum = (f) => USERS.reduce((s, u) => s + (f(u) || 0), 0);
  const avg = (f, pool = withData) => (pool.length ? pool.reduce((s, u) => s + (f(u) || 0), 0) / pool.length : null);
  const completionPool = USERS.filter((u) => u.completionRate != null);

  return {
    total: USERS.length,
    online: USERS.filter((u) => u.online).length,
    authGoogle: USERS.filter((u) => u.authProviders.includes("google")).length,
    authPassword: USERS.filter((u) => u.authProviders.includes("password")).length,
    authUnknown: USERS.filter((u) => !u.authProviders).length,
    idle: USERS.filter((u) => u.idle).length,
    dau: active(1), wau: active(7), mau: active(30),
    /* Stickiness. DAU/MAU is the one ratio that says whether the product is a
       habit or an occasional visit — 1.0 is "every user, every day". */
    stickiness: active(30) ? active(1) / active(30) : null,
    signups7: signups(7), signups30: signups(30),
    returning, retention, churn, retentionN, churnN, retained, churned,
    courses: sum((u) => u.courses),
    assignments: sum((u) => u.assignments),
    aiConvos: sum((u) => u.aiConvos),
    aiMsgs: sum((u) => u.aiMsgs),
    sessions: sum((u) => u.sessions),
    checkins: sum((u) => u.checkins),
    canvas: USERS.filter((u) => u.integrations.includes("canvas")).length,
    classroom: USERS.filter((u) => u.integrations.includes("classroom")).length,
    ics: USERS.filter((u) => u.integrations.includes("ics")).length,
    todoist: USERS.filter((u) => u.integrations.includes("todoist")).length,
    avgStudy: avg((u) => u.studyMin),
    avgCompletion: completionPool.length ? completionPool.reduce((s, u) => s + u.completionRate, 0) / completionPool.length : null,
    avgCheckins: avg((u) => u.checkins),
    avgConvoLen: (() => { const pool = USERS.filter((u) => u.aiConvos); return pool.length ? pool.reduce((s, u) => s + u.aiMsgs, 0) / pool.reduce((s, u) => s + u.aiConvos, 0) : null; })(),
    // ── growth & engagement depth ──
    stickiness: active(30) ? active(1) / active(30) : null, // DAU/MAU
    signupsPrev7: USERS.filter((u) => u.createdAt && now - u.createdAt >= 7 * 86400e3 && now - u.createdAt < 14 * 86400e3).length,
    activeToday: active(1),
    // week-over-week growth of active users
    wowGrowth: (() => {
      const thisWk = active(7);
      const prevWk = USERS.filter((u) => u.lastActive && now - u.lastActive >= 7 * 86400e3 && now - u.lastActive < 14 * 86400e3).length;
      return prevWk ? (thisWk - prevWk) / prevWk : null;
    })(),
    // avg days from signup to first action
    avgDaysToActive: (() => { const pool = USERS.filter((u) => u.daysToActive != null); return pool.length ? pool.reduce((s, u) => s + u.daysToActive, 0) / pool.length : null; })(),
    // single-session / bounce: onboarded but only ever active 1 day
    singleSession: USERS.filter((u) => u.activeDayCount === 1).length,
    // at-risk: was active but now going quiet (last active 7–14d ago)
    atRisk: USERS.filter((u) => u.lastActive && now - u.lastActive >= 7 * 86400e3 && now - u.lastActive < 14 * 86400e3).length,
    // academic
    totalOverdue: sum((u) => u.overdue),
    totalExams: sum((u) => u.exams),
    onTimeRate: (() => { const pool = USERS.filter((u) => u.onTimeRate != null); return pool.length ? pool.reduce((s, u) => s + u.onTimeRate, 0) / pool.length : null; })(),
    // wellness
    burnoutRisk: USERS.filter((u) => u.burnoutRisk).length,
    avgMoodAll: (() => { const pool = USERS.filter((u) => u.avgMood != null); return pool.length ? pool.reduce((s, u) => s + u.avgMood, 0) / pool.length : null; })(),
    avgStressAll: (() => { const pool = USERS.filter((u) => u.avgStress != null); return pool.length ? pool.reduce((s, u) => s + u.avgStress, 0) / pool.length : null; })(),
  };
}

/* onboarding/adoption funnel — each step is a count of users who reached it */
function funnel() {
  const total = USERS.length || 1;
  const steps = [
    { label: "Signed up", n: USERS.length },
    { label: "Completed onboarding", n: USERS.filter((u) => u.onboarded).length },
    { label: "Added a course", n: USERS.filter((u) => u.addedCourse).length },
    { label: "Used Aeven AI", n: USERS.filter((u) => u.usedAI).length },
    { label: "Ran a focus session", n: USERS.filter((u) => u.usedFocus).length },
    { label: "Did a wellness check-in", n: USERS.filter((u) => u.checkedIn).length },
  ];
  return steps.map((s) => ({ ...s, pct: s.n / total }));
}

/* signups grouped by day-of-week (0=Sun) */
function signupsByDow() {
  const dow = [0, 0, 0, 0, 0, 0, 0];
  USERS.forEach((u) => { if (u.createdAt) dow[new Date(u.createdAt).getDay()]++; });
  const names = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  return dow.map((v, i) => ({ label: names[i], value: v }));
}

/* active-users-per-day for the last N days, from every user's activeDays map */
function activeSeries(days) {
  const out = [];
  for (let i = days - 1; i >= 0; i--) {
    const ds = dayStr(-i);
    const count = USERS.filter((u) => u.activeDays.includes(ds)).length;
    out.push({ day: ds, count });
  }
  return out;
}
function signupSeries(days) {
  const out = [];
  for (let i = days - 1; i >= 0; i--) {
    const ds = dayStr(-i);
    const count = USERS.filter((u) => u.createdAt && new Date(u.createdAt).toISOString().slice(0, 10) === ds).length;
    out.push({ day: ds, count });
  }
  return out;
}

/* ══════════════ REUSABLE UI ══════════════ */
function kpi(label, val, sub) {
  return el("div", { class: "card kpi" },
    el("span", { class: "k-label" }, label),
    el("span", { class: "k-val" }, val),
    sub ? el("span", { class: "k-sub", html: sub }) : null);
}
/* a "+12% vs prev wk" style delta string with up/down coloring */
function signed(ratio) {
  if (ratio == null || !isFinite(ratio)) return "—";
  const pct = (ratio * 100).toFixed(0);
  const cls = ratio >= 0 ? "up" : "down";
  return `<span class="${cls}">${ratio >= 0 ? "▲" : "▼"} ${Math.abs(pct)}%</span>`;
}
function trendSub(cur, prev, note) {
  if (prev == null || prev === 0) return `${fmt.n(cur)} this wk`;
  return `${signed((cur - prev) / prev)} ${note}`;
}
function panel(title, sub, ...body) {
  return el("div", { class: "card" },
    el("div", { class: "card-h" }, el("span", null, title), sub ? el("span", { class: "sub" }, sub) : null),
    el("div", { class: "card-b" }, ...body));
}
/* pure-SVG line chart */
function lineChart(series, { color = "var(--blue)", height = 150 } = {}) {
  const W = 560, H = height, pad = 24;
  const max = Math.max(1, ...series.map((s) => s.count));
  const n = series.length;
  const x = (i) => pad + (i / Math.max(1, n - 1)) * (W - pad * 2);
  const y = (v) => H - pad - (v / max) * (H - pad * 2);
  const pts = series.map((s, i) => `${x(i)},${y(s.count)}`).join(" ");
  const area = `${pad},${H - pad} ${pts} ${x(n - 1)},${H - pad}`;
  const gid = "g" + Math.random().toString(36).slice(2, 7);
  const gridlines = [0, 0.5, 1].map((f) => `<line class="grid-line" x1="${pad}" y1="${y(max * f)}" x2="${W - pad}" y2="${y(max * f)}"/><text x="4" y="${y(max * f) + 3}">${Math.round(max * f)}</text>`).join("");
  const labels = series.filter((_, i) => i % Math.ceil(n / 6) === 0).map((s, k, arr) => { const i = series.indexOf(s); return `<text x="${x(i)}" y="${H - 6}" text-anchor="middle">${s.day.slice(5)}</text>`; }).join("");
  const svg = `<svg viewBox="0 0 ${W} ${H}" class="chart" preserveAspectRatio="none" style="height:${H}px">
    <defs><linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${color}" stop-opacity="0.18"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>
    ${gridlines}<polygon points="${area}" fill="url(#${gid})"/>
    <polyline points="${pts}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
    ${labels}</svg>`;
  return el("div", { html: svg });
}
function barList(rows, { max, color = "var(--blue)" } = {}) {
  const mx = max || Math.max(1, ...rows.map((r) => r.value));
  const wrap = el("div");
  rows.forEach((r) => wrap.append(el("div", { class: "bar-row" },
    el("span", { class: "br-label", title: r.label }, r.label),
    el("span", { class: "br-track" }, el("span", { class: "br-fill", style: `width:${(r.value / mx) * 100}%;background:${r.color || color}` })),
    el("span", { class: "br-val" }, fmt.n(r.value)))));
  if (!rows.length) wrap.append(el("div", { class: "empty-note" }, "No data yet."));
  return wrap;
}
function distribution(field, { top = 8 } = {}) {
  const counts = {};
  USERS.forEach((u) => { const v = typeof field === "function" ? field(u) : u[field]; (Array.isArray(v) ? v : [v]).forEach((x) => { if (x) counts[x] = (counts[x] || 0) + 1; }); });
  return Object.entries(counts).map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value).slice(0, top);
}
/* funnel: each step a full-width bar sized by % of total, with drop-off note */
function funnelChart(steps) {
  const wrap = el("div", { class: "funnel" });
  steps.forEach((s, i) => {
    const dropFromPrev = i > 0 && steps[i - 1].n ? 1 - s.n / steps[i - 1].n : 0;
    wrap.append(el("div", { class: "funnel-step" },
      el("div", { class: "funnel-head" },
        el("span", { class: "funnel-label" }, s.label),
        el("span", { class: "funnel-val" }, `${fmt.n(s.n)} · ${fmt.pct(s.pct)}`)),
      el("div", { class: "funnel-track" }, el("div", { class: "funnel-fill", style: `width:${(s.pct * 100).toFixed(1)}%` })),
      i > 0 && dropFromPrev > 0.001
        ? el("div", { class: "funnel-drop" }, `↓ ${fmt.pct(dropFromPrev)} drop-off from previous step`)
        : null));
  });
  return wrap;
}
/* horizontal mini bar chart (SVG columns) for day-of-week / hour distributions */
function columnChart(rows, { color = "var(--blue)", height = 130 } = {}) {
  const W = 560, H = height, pad = 22, n = rows.length;
  const max = Math.max(1, ...rows.map((r) => r.value));
  const bw = (W - pad * 2) / n * 0.6;
  const gap = (W - pad * 2) / n;
  let bars = "", labels = "";
  rows.forEach((r, i) => {
    const bh = (r.value / max) * (H - pad * 2);
    const x = pad + i * gap + (gap - bw) / 2;
    const yy = H - pad - bh;
    bars += `<rect x="${x}" y="${yy}" width="${bw}" height="${bh}" rx="3" fill="${color}"/>`;
    bars += `<text x="${x + bw / 2}" y="${yy - 4}" text-anchor="middle" font-size="9">${r.value}</text>`;
    labels += `<text x="${x + bw / 2}" y="${H - 6}" text-anchor="middle">${r.label}</text>`;
  });
  return el("div", { html: `<svg viewBox="0 0 ${W} ${H}" class="chart" preserveAspectRatio="none" style="height:${H}px">${bars}${labels}</svg>` });
}

/* ══════════════ PAGES ══════════════ */
const RENDER = {};

RENDER.overview = (page) => {
  const s = stats();
  page.append(
    /* Provenance line. Every figure below is computed live from the real
       Firestore documents — there is no seeded or illustrative data anywhere
       in this dashboard — and saying so plainly is the difference between a
       number someone trusts and one they assume is decoration. It also names
       the read time, because a stale dashboard shown as current is its own
       kind of wrong. */
    el("p", { class: "src-note" },
      el("b", {}, "Live data."),
      " Computed from ", el("b", {}, fmt.n(USERS.length)),
      USERS.length === 1 ? " user record in Firestore" : " user records in Firestore",
      " — nothing here is sampled, seeded or estimated unless a tile says so.",
      el("span", { class: "src-when", id: "src-when" }, loadedAt ? ` Read ${fmt.ago(loadedAt)}.` : "")),
    el("div", { class: "section-t" }, "Users"),
    el("div", { class: "grid c4" },
      kpi("Total users", fmt.n(s.total), `${fmt.n(s.signups7)} new this week`),
      /* Live count first — it is the only number here that changes while you
         are looking at it, and the one the dashboard did not have before. */
      kpi("Online now", fmt.n(s.online), s.idle ? `${fmt.n(s.idle)} idle within the hour` : "at the keyboard"),
      kpi("Active today", fmt.n(s.dau), "DAU"),
      kpi("Active this week", fmt.n(s.wau), "WAU")),
    el("div", { class: "grid c4", style: "margin-top:0.9rem" },
      kpi("Active this month", fmt.n(s.mau), "MAU"),
      kpi("New signups · 30d", fmt.n(s.signups30), trendSub(s.signups7, s.signupsPrev7, "vs prev wk")),
      kpi("Returning users", fmt.n(s.returning)),
      kpi("Retention", fmt.pct(s.retention), s.retentionN ? `${s.retained} of ${s.retentionN} in the 8–30d cohort` : "no cohort yet")),
    el("div", { class: "grid c4", style: "margin-top:0.9rem" },
      kpi("Churn rate", fmt.pct(s.churn), s.churnN ? `${s.churned} of ${s.churnN} ever-active, idle >30d` : "nobody active yet"),
      kpi("Google sign-in", fmt.n(s.authGoogle), s.authUnknown ? `${fmt.n(s.authUnknown)} not yet recorded` : "of all accounts"),
      kpi("Password sign-in", fmt.n(s.authPassword), "email + password"),
      kpi("Email verified", fmt.n(USERS.filter((u) => u.emailVerified).length), "of all accounts")),
    el("div", { class: "grid c4", style: "margin-top:0.9rem" },
      kpi("Stickiness", fmt.pct(s.stickiness), "DAU / MAU"),
      kpi("WoW active growth", s.wowGrowth == null ? "—" : signed(s.wowGrowth), "vs previous week"),
      kpi("At-risk users", fmt.n(s.atRisk), "active, now going quiet"),
      kpi("Avg days to first use", s.avgDaysToActive == null ? "—" : s.avgDaysToActive.toFixed(1) + "d")),
    el("div", { class: "section-t" }, "Product"),
    el("div", { class: "grid c4" },
      kpi("Courses connected", fmt.n(s.courses)),
      kpi("Assignments imported", fmt.n(s.assignments)),
      kpi("AI conversations", fmt.n(s.aiConvos)),
      kpi("Study sessions", fmt.n(s.sessions))),
    el("div", { class: "grid c4", style: "margin-top:0.9rem" },
      kpi("Canvas connections", fmt.n(s.canvas)),
      kpi("Classroom connections", fmt.n(s.classroom)),
      kpi("Calendar (.ics) feeds", fmt.n(s.ics)),
      kpi("Wellness check-ins", fmt.n(s.checkins))),
    el("div", { class: "section-t" }, "Averages"),
    el("div", { class: "grid c4" },
      kpi("Avg daily study", fmt.mins(s.avgStudy)),
      kpi("Avg completion rate", fmt.pct(s.avgCompletion)),
      kpi("Avg AI convo length", s.avgConvoLen ? s.avgConvoLen.toFixed(1) + " msgs" : "—"),
      kpi("Avg check-ins / user", s.avgCheckins ? s.avgCheckins.toFixed(1) : "—")),
    el("div", { class: "grid c2", style: "margin-top:1.4rem" },
      panel("Active users", "last 30 days", lineChart(activeSeries(30), { color: "var(--blue)" })),
      panel("New signups", "last 30 days", lineChart(signupSeries(30), { color: "var(--green)" }))));
};

RENDER.analytics = (page) => {
  page.append(
    el("div", { class: "grid c2" },
      panel("Daily active users", "last 30 days", lineChart(activeSeries(30), { color: "var(--blue)" })),
      panel("Weekly signups", "last 14 days", lineChart(signupSeries(14), { color: "var(--green)" }))),
    el("div", { class: "grid c3", style: "margin-top:1.4rem" },
      panel("Devices", null, barList(distribution((u) => u.device.type), { color: "var(--violet)" })),
      panel("Operating systems", null, barList(distribution((u) => u.device.os))),
      panel("Browsers", null, barList(distribution((u) => u.device.browser), { color: "var(--amber)" }))),
    el("div", { class: "grid c2", style: "margin-top:1.4rem" },
      panel("Languages", null, barList(distribution((u) => (u.lang || "").split("-")[0]))),
      panel("Feature usage", "users who used each", barList([
        { label: "Assignments", value: USERS.filter((u) => u.assignments).length },
        { label: "AI chat", value: USERS.filter((u) => u.aiConvos).length },
        { label: "Focus sessions", value: USERS.filter((u) => u.sessions).length },
        { label: "Wellness check-ins", value: USERS.filter((u) => u.checkins).length },
        { label: "Integrations", value: USERS.filter((u) => u.integrations.length).length },
        { label: "Course catalog", value: USERS.filter((u) => u.courses).length },
      ].sort((a, b) => b.value - a.value), { color: "var(--green)" }))),
    el("p", { class: "empty-note", style: "text-align:left;padding-top:1rem" },
      "Traffic sources, bounce rate, and countries need a client-side analytics SDK (e.g. Plausible/GA) — this dashboard reports only first-party product data stored in Firestore."));
};

RENDER.engagement = (page) => {
  const s = stats();
  const now = Date.now();
  // power users: top 8 by activity score
  const power = USERS.slice().sort((a, b) => b.activityScore - a.activityScore).slice(0, 8)
    .filter((u) => u.activityScore > 0);
  // at-risk list: active 7–14d ago, sorted by how recently
  const atRisk = USERS.filter((u) => u.lastActive && now - u.lastActive >= 7 * 86400e3 && now - u.lastActive < 14 * 86400e3)
    .sort((a, b) => b.lastActive - a.lastActive).slice(0, 8);
  // streak leaderboard
  const streaks = USERS.filter((u) => u.streak > 0).sort((a, b) => b.streak - a.streak).slice(0, 8);

  page.append(
    el("div", { class: "grid c4" },
      kpi("Onboarding completion", fmt.pct(USERS.length ? USERS.filter((u) => u.onboarded).length / USERS.length : null)),
      kpi("Single-session users", fmt.n(s.singleSession), "active only 1 day"),
      kpi("At-risk", fmt.n(s.atRisk), "active, now quiet 7–14d"),
      kpi("Avg active days / user", (() => { const p = USERS.filter((u) => u.activeDayCount); return p.length ? (p.reduce((a, u) => a + u.activeDayCount, 0) / p.length).toFixed(1) : "—"; })())),
    el("div", { class: "section-t" }, "Adoption funnel"),
    panel("Onboarding & feature funnel", "share of all users who reached each step", funnelChart(funnel())),
    el("div", { class: "grid c2", style: "margin-top:1.4rem" },
      panel("Feature adoption", "% of all users", barList([
        { label: "Onboarded", value: USERS.filter((u) => u.onboarded).length },
        { label: "Added a course", value: USERS.filter((u) => u.addedCourse).length },
        { label: "Used Aeven AI", value: USERS.filter((u) => u.usedAI).length },
        { label: "Focus sessions", value: USERS.filter((u) => u.usedFocus).length },
        { label: "Wellness check-in", value: USERS.filter((u) => u.checkedIn).length },
        { label: "Connected an integration", value: USERS.filter((u) => u.hasIntegration).length },
      ].sort((a, b) => b.value - a.value), { color: "var(--green)" })),
      panel("Signups by day of week", "when people join", columnChart(signupsByDow(), { color: "var(--violet)" }))),
    el("div", { class: "grid c3", style: "margin-top:1.4rem" },
      panel("Power users", "top by activity", miniUserList(power, (u) => `${u.activityScore} pts`)),
      panel("Streak leaders", "current study streak", miniUserList(streaks, (u) => `${u.streak}d`)),
      panel("At-risk", "reach out?", miniUserList(atRisk, (u) => fmt.ago(u.lastActive)))));
};

/* compact ranked user list for the engagement panels */
function miniUserList(users, valueFn) {
  const wrap = el("div", { class: "mini-list" });
  if (!users.length) { wrap.append(el("div", { class: "empty-note" }, "No users yet.")); return wrap; }
  users.forEach((u, i) => {
    const row = el("div", { class: "mini-row" },
      el("span", { class: "mini-rank" }, `${i + 1}`),
      el("span", { class: "avatar-sm", style: u.avatar ? `background-image:url(${u.avatar})` : "" }, u.avatar ? "" : (u.name[0] || "?").toUpperCase()),
      el("span", { class: "mini-name" }, u.name),
      el("span", { class: "mini-val" }, valueFn(u)));
    row.addEventListener("click", () => openUser(u, () => {}));
    wrap.append(row);
  });
  return wrap;
}

RENDER.ai = (page) => {
  const s = stats();
  const est = s.aiMsgs * 700 / 1e6 * 0.6; // ~700 tok/msg, blended $0.60/M — rough
  // most-common first user prompt words (very rough intent signal)
  const words = {};
  USERS.forEach((u) => (u._raw.convos || []).forEach((c) => {
    const first = c.messages?.find((m) => m.role === "user");
    if (first?.text) first.text.toLowerCase().split(/\W+/).filter((w) => w.length > 3).slice(0, 6).forEach((w) => (words[w] = (words[w] || 0) + 1));
  }));
  const topWords = Object.entries(words).map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value).slice(0, 10);
  page.append(
    el("div", { class: "grid c4" },
      kpi("Total AI chats", fmt.n(s.aiConvos)),
      kpi("Messages sent", fmt.n(s.aiMsgs)),
      kpi("Avg conversation length", s.avgConvoLen ? s.avgConvoLen.toFixed(1) + " msgs" : "—"),
      kpi("Users who used AI", fmt.n(USERS.filter((u) => u.aiConvos).length))),
    el("div", { class: "grid c4", style: "margin-top:0.9rem" },
      kpi("Est. tokens", fmt.n(s.aiMsgs * 700), "~700 / message"),
      kpi("Est. API cost", "$" + est.toFixed(2), "rough — blended rate"),
      kpi("Provider", "Groq", "Llama 3.3 70B"),
      kpi("Fallback engine", "Local", "offline replies")),
    el("div", { class: "grid c2", style: "margin-top:1.4rem" },
      panel("Common prompt keywords", "from first message of each chat", barList(topWords, { color: "var(--violet)" })),
      panel("AI usage per user", "how heavily individuals use it", barList([
        { label: "Never used", value: USERS.filter((u) => !u.aiConvos).length },
        { label: "1–5 msgs", value: USERS.filter((u) => u.aiMsgs >= 1 && u.aiMsgs <= 5).length },
        { label: "6–20 msgs", value: USERS.filter((u) => u.aiMsgs > 5 && u.aiMsgs <= 20).length },
        { label: "21–50 msgs", value: USERS.filter((u) => u.aiMsgs > 20 && u.aiMsgs <= 50).length },
        { label: "50+ msgs", value: USERS.filter((u) => u.aiMsgs > 50).length },
      ], { color: "var(--blue)" }))),
    el("div", { class: "grid c2", style: "margin-top:1.4rem" },
      panel("Top AI users", "most messages sent", miniUserList(
        USERS.filter((u) => u.aiMsgs).sort((a, b) => b.aiMsgs - a.aiMsgs).slice(0, 8), (u) => `${fmt.n(u.aiMsgs)} msgs`)),
      panel("Notes", null,
        el("p", { style: "font-size:0.82rem;color:var(--mut);line-height:1.7" },
          "Response time, per-request token counts, error rates and live rate-limit headroom aren't stored client-side — surfacing them accurately needs a small logging proxy in front of Groq (also the right place to move the API key off the client). Cost above is a heuristic from message counts."))));
};

RENDER.courses = (page) => {
  const s = stats();
  // assignment type distribution across all users
  const typeCounts = {};
  USERS.forEach((u) => Object.entries(u.byType || {}).forEach(([t, n]) => { typeCounts[t] = (typeCounts[t] || 0) + n; }));
  const typeRows = Object.entries(typeCounts).map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value);
  const withAssign = USERS.filter((u) => u.assignments);
  page.append(
    el("div", { class: "grid c4" },
      kpi("Total courses", fmt.n(s.courses)),
      kpi("Total assignments", fmt.n(s.assignments)),
      kpi("Avg course load", withAssign.length ? (s.assignments / withAssign.length).toFixed(1) + " / user" : "—"),
      kpi("Total exams tracked", fmt.n(s.totalExams))),
    el("div", { class: "grid c4", style: "margin-top:0.9rem" },
      kpi("On-time completion", fmt.pct(s.onTimeRate), "done vs done+overdue"),
      kpi("Currently overdue", fmt.n(s.totalOverdue), "across all users"),
      kpi("Canvas users", fmt.n(s.canvas)),
      kpi("Classroom users", fmt.n(s.classroom))),
    el("div", { class: "grid c2", style: "margin-top:1.4rem" },
      panel("Assignment types", "across all students", barList(typeRows, { color: "var(--violet)" })),
      panel("Integrations", "connected accounts", barList([
        { label: "Canvas", value: s.canvas, color: "#E2373B" },
        { label: "Google Classroom", value: s.classroom, color: "#1A73E8" },
        { label: "Calendar (.ics)", value: s.ics, color: "var(--green)" },
        { label: "Todoist", value: s.todoist, color: "#E44332" },
      ].sort((a, b) => b.value - a.value)))),
    el("div", { class: "grid c2", style: "margin-top:1.4rem" },
      panel("Top schools", "by connected students", barList(distribution("school", { top: 10 }), { color: "var(--blue)" })),
      panel("Grades / years", null, barList(distribution("grade", { top: 8 })))),
    el("div", { class: "grid c2", style: "margin-top:1.4rem" },
      panel("Most common courses", "across all students", barList(distribution((u) => (u._raw.courses || []).map((c) => c.name), { top: 12 }), { color: "var(--amber)" })),
      panel("Completion distribution", "how much users finish", barList([
        { label: "0% done", value: USERS.filter((u) => u.completionRate === 0).length },
        { label: "1–49%", value: USERS.filter((u) => u.completionRate > 0 && u.completionRate < 0.5).length },
        { label: "50–99%", value: USERS.filter((u) => u.completionRate >= 0.5 && u.completionRate < 1).length },
        { label: "100% done", value: USERS.filter((u) => u.completionRate === 1).length },
      ], { color: "var(--green)" }))));
};

RENDER.wellness = (page) => {
  const withCk = USERS.filter((u) => u.lastCheckin);
  const avgOf = (k) => withCk.length ? withCk.reduce((s, u) => s + (u.lastCheckin[k] || 0), 0) / withCk.length : null;
  // 14-day mood/stress trend (averaged across all users' checkins by date)
  const byDay = {};
  USERS.forEach((u) => (u._raw.checkins || []).forEach((c) => {
    if (!c.date) return; (byDay[c.date] = byDay[c.date] || []).push(c);
  }));
  const trend = (k) => { const out = []; for (let i = 13; i >= 0; i--) { const ds = dayStr(-i); const arr = byDay[ds] || []; out.push({ day: ds, count: arr.length ? arr.reduce((s, c) => s + (c[k] || 0), 0) / arr.length : 0 }); } return out; };
  const s = stats();
  const burnout = USERS.filter((u) => u.burnoutRisk).sort((a, b) => (b.avgStress || 0) - (a.avgStress || 0));
  page.append(
    el("div", { class: "grid c4" },
      kpi("Users checking in", fmt.n(withCk.length)),
      kpi("Total check-ins", fmt.n(s.checkins)),
      kpi("Avg mood (all)", s.avgMoodAll ? s.avgMoodAll.toFixed(1) + " / 5" : "—"),
      kpi("Avg stress (all)", s.avgStressAll ? s.avgStressAll.toFixed(1) + " / 5" : "—")),
    el("div", { class: "grid c4", style: "margin-top:0.9rem" },
      kpi("Burnout-risk users", fmt.n(s.burnoutRisk), "high stress + low mood"),
      kpi("Avg energy", avgOf("energy") ? avgOf("energy").toFixed(1) + " / 5" : "—"),
      kpi("Check-in rate", fmt.pct(USERS.length ? withCk.length / USERS.length : null), "of all users"),
      kpi("Avg check-ins / user", s.avgCheckins ? s.avgCheckins.toFixed(1) : "—")),
    el("div", { class: "grid c2", style: "margin-top:1.4rem" },
      panel("Mood trend", "14-day average", lineChart(trend("mood"), { color: "var(--green)", height: 140 })),
      panel("Stress trend", "14-day average", lineChart(trend("stress"), { color: "var(--amber)", height: 140 }))),
    el("div", { class: "grid c2", style: "margin-top:1.4rem" },
      panel("Check-in engagement", "check-ins per user", barList([
        { label: "0 check-ins", value: USERS.filter((u) => !u.checkins).length },
        { label: "1–4", value: USERS.filter((u) => u.checkins >= 1 && u.checkins < 5).length },
        { label: "5–14", value: USERS.filter((u) => u.checkins >= 5 && u.checkins < 15).length },
        { label: "15+", value: USERS.filter((u) => u.checkins >= 15).length },
      ])),
      panel("Burnout watchlist", "high stress + low mood", miniUserList(burnout.slice(0, 8), (u) => `stress ${u.avgStress?.toFixed(1)} · mood ${u.avgMood?.toFixed(1)}`))));
};

/* ── USERS: searchable, filterable, paginated table + detail drawer ── */
let uState = { q: "", filter: "all", sort: "lastActive", page: 0, per: 25 };
RENDER.users = (page) => {
  const wrap = el("div", { class: "card" });
  const search = el("input", { class: "input", placeholder: "Search name, email, school…", value: uState.q });
  const filterSel = el("select", { class: "input" },
    ...[["all", "All users"], ["online", "Online now"], ["active", "Active ≤7d"], ["idle", "Idle >30d"], ["new", "New ≤7d"], ["suspended", "Suspended"], ["admin", "Admins"], ["integrated", "Has integration"], ["google", "Google sign-in"], ["password", "Password sign-in"]]
      .map(([v, l]) => el("option", { value: v, ...(uState.filter === v ? { selected: "" } : {}) }, l)));
  const sortSel = el("select", { class: "input" },
    ...[["lastActive", "Last active"], ["createdAt", "Newest"], ["assignments", "Most assignments"], ["aiMsgs", "Most AI msgs"], ["name", "Name A–Z"]]
      .map(([v, l]) => el("option", { value: v, ...(uState.sort === v ? { selected: "" } : {}) }, l)));
  const exportBtn = el("button", { class: "btn sm" }, "Export CSV");
  const syncBtn = el("button", { class: "btn sm", title: "Create a record for any signed-up account that has no data yet" }, "Sync from Auth");
  syncBtn.addEventListener("click", async () => {
    const prev = syncBtn.textContent;
    syncBtn.textContent = "Syncing…"; syncBtn.disabled = true;
    try {
      const backfill = fb.httpsCallable(fb.functions, "backfillUsers");
      const { data } = await backfill();
      await loadData(true);
      go("users");
      alert(`Synced. Checked ${data.checked} account(s), added ${data.created} missing record(s).`);
    } catch (e) {
      console.error("[admin] backfill failed:", e);
      alert(`Sync failed: ${e.message || e}`);
      syncBtn.textContent = prev; syncBtn.disabled = false;
    }
  });
  const tools = el("div", { class: "tbl-tools" }, search, filterSel, sortSel, el("div", { style: "flex:1" }), syncBtn, exportBtn);
  const body = el("div");
  wrap.append(tools, body);
  page.append(wrap);

  const draw = () => {
    let rows = USERS.slice();
    const now = Date.now();
    if (uState.q) { const q = uState.q.toLowerCase(); rows = rows.filter((u) => (u.name + u.email + u.school).toLowerCase().includes(q)); }
    if (uState.filter === "online") rows = rows.filter((u) => u.online);
    else if (uState.filter === "active") rows = rows.filter((u) => u.lastActive && now - u.lastActive < 7 * 86400e3);
    else if (uState.filter === "idle") rows = rows.filter((u) => u.lastActive && now - u.lastActive > 30 * 86400e3);
    else if (uState.filter === "new") rows = rows.filter((u) => u.createdAt && now - u.createdAt < 7 * 86400e3);
    else if (uState.filter === "suspended") rows = rows.filter((u) => u._suspended);
    else if (uState.filter === "admin") rows = rows.filter((u) => u._admin);
    else if (uState.filter === "integrated") rows = rows.filter((u) => u.integrations.length);
    else if (uState.filter === "google") rows = rows.filter((u) => u.authProviders.includes("google"));
    else if (uState.filter === "password") rows = rows.filter((u) => u.authProviders.includes("password"));
    rows.sort((a, b) => {
      if (uState.sort === "name") return (a.name || "").localeCompare(b.name || "");
      return (b[uState.sort] || 0) - (a[uState.sort] || 0);
    });
    const total = rows.length;
    const pages = Math.max(1, Math.ceil(total / uState.per));
    uState.page = Math.min(uState.page, pages - 1);
    const slice = rows.slice(uState.page * uState.per, uState.page * uState.per + uState.per);

    body.innerHTML = "";
    const table = el("table");
    table.append(el("thead", {}, el("tr", {},
      ...["User", "Sign-in", "School", "Joined", "Last active", "Assign.", "AI", "Status"].map((h) => el("th", {}, h)))));
    const tb = el("tbody");
    slice.forEach((u) => {
      const av = el("span", { class: "avatar-sm", style: u.avatar ? `background-image:url(${u.avatar})` : "" }, u.avatar ? "" : (u.name[0] || "?").toUpperCase());
      /* Presence first: whether someone is at the keyboard RIGHT NOW is the
         most perishable fact on this row, so it outranks the slower labels.
         Suspension still wins over everything — an account that cannot be used
         must never read as healthy just because a tab is open. */
      const status = u._suspended ? el("span", { class: "badge red" }, "Suspended")
        : u.online ? el("span", { class: "badge green live" }, "Online")
        : u.idle ? el("span", { class: "badge amber" }, "Idle")
        : u._admin ? el("span", { class: "badge violet" }, "Admin")
        : (u.lastActive && now - u.lastActive < 7 * 86400e3) ? el("span", { class: "badge green" }, "Active")
        : el("span", { class: "badge gray" }, "Away");
      // data-label drives the mobile card layout (see admin.css ≤620px) where
      // the table collapses to stacked labeled rows.
      const tr = el("tr", {},
        el("td", { "data-label": "User", class: "td-user" }, av, el("span", {}, el("b", {}, u.name), u.email ? el("div", { class: "t-mut", style: "font-size:0.72rem" }, u.email) : null)),
        el("td", { "data-label": "Sign-in" }, authBadge(u)),
        el("td", { "data-label": "School", class: "t-mut" }, u.school || "—"),
        el("td", { "data-label": "Joined", class: "t-mut" }, fmt.date(u.createdAt)),
        el("td", { "data-label": "Last active", class: "t-mut" }, fmt.ago(u.lastActive)),
        el("td", { "data-label": "Assign." }, fmt.n(u.assignments)),
        el("td", { "data-label": "AI" }, fmt.n(u.aiMsgs)),
        el("td", { "data-label": "Status" }, status));
      tr.addEventListener("click", () => openUser(u, draw));
      tb.append(tr);
    });
    table.append(tb);
    body.append(el("div", { class: "tbl-wrap" }, table));
    if (!slice.length) body.append(el("div", { class: "empty-note" }, "No users match."));
    body.append(el("div", { class: "pager" },
      el("span", {}, `${total ? uState.page * uState.per + 1 : 0}–${Math.min(total, (uState.page + 1) * uState.per)} of ${fmt.n(total)}`),
      el("button", { class: "btn sm", onclick: () => { if (uState.page > 0) { uState.page--; draw(); } } }, "‹ Prev"),
      el("button", { class: "btn sm", onclick: () => { if (uState.page < pages - 1) { uState.page++; draw(); } } }, "Next ›")));
  };
  let deb; search.addEventListener("input", () => { clearTimeout(deb); deb = setTimeout(() => { uState.q = search.value; uState.page = 0; draw(); }, 180); });
  filterSel.addEventListener("change", () => { uState.filter = filterSel.value; uState.page = 0; draw(); });
  sortSel.addEventListener("change", () => { uState.sort = sortSel.value; draw(); });
  exportBtn.addEventListener("click", () => exportUsersCSV());
  // enrich with admin/flags lazily (suspended/admin badges) — best effort
  enrichAdminFlags().then(draw);
  draw();
};

async function enrichAdminFlags() {
  // mark admins from the admins collection
  try {
    const snap = await fb.getDocs(fb.collection(fb.db, "admins"));
    const adminIds = new Set(); snap.forEach((d) => adminIds.add(d.id));
    USERS.forEach((u) => (u._admin = adminIds.has(u.uid)));
  } catch {}
  // mark suspended users from each user's admin/flags doc (collectionGroup)
  try {
    const snap = await fb.getDocs(fb.query(fb.collectionGroup(fb.db, "admin")));
    const suspended = new Set();
    snap.forEach((d) => { if (d.id === "flags" && d.data().suspended) { const uid = d.ref.parent.parent?.id; if (uid) suspended.add(uid); } });
    USERS.forEach((u) => (u._suspended = suspended.has(u.uid)));
  } catch {}
}

function openUser(u, refresh) {
  const veil = el("div", { class: "drawer-veil" });
  const drawer = el("div", { class: "drawer" });
  const close = () => { veil.classList.remove("on"); drawer.classList.remove("on"); setTimeout(() => { veil.remove(); drawer.remove(); }, 300); };
  veil.addEventListener("click", close);

  const kv = (k, v) => el("div", { class: "kv" }, el("b", {}, k), el("span", {}, v));
  const body = el("div", { class: "drawer-b" });
  body.append(
    el("div", { style: "display:flex;align-items:center;gap:0.7rem;margin-bottom:1rem" },
      el("span", { class: "avatar-sm", style: "width:44px;height:44px;font-size:0.95rem;" + (u.avatar ? `background-image:url(${u.avatar})` : "") }, u.avatar ? "" : (u.name[0] || "?").toUpperCase()),
      el("div", {}, el("b", { style: "font-size:1rem" }, u.name), el("div", { class: "t-mut", style: "font-size:0.78rem" }, u.email || "no email"))),
    kv("UID", el("span", { class: "t-mono" }, u.uid)),
    kv("School", u.school || "—"), kv("State", u.state || "—"), kv("Grade", u.grade || "—"),
    kv("Sign-in method", authBadge(u)),
    kv("Email verified", u.emailVerified ? "Yes" : "No"),
    kv("Presence", u.online ? el("span", { class: "badge green live" }, "Online now")
      : u.idle ? el("span", { class: "badge amber" }, "Idle · seen within the hour")
      : u.lastActive ? el("span", { class: "badge gray" }, `Away · ${fmt.ago(u.lastActive)}`)
      : el("span", { class: "badge gray" }, "Never active")),
    kv("Joined", fmt.dt(u.createdAt)), kv("Last active", `${fmt.dt(u.lastActive)} (${fmt.ago(u.lastActive)})`),
    kv("Onboarded", u.onboarded ? "Yes" : "No"),
    kv("Device", `${u.device.type || "?"} · ${u.device.os || "?"} · ${u.device.browser || "?"}`),
    kv("Active days (90d)", fmt.n(u.activeDays.length)),
    el("div", { class: "section-t" }, "Usage"),
    kv("Courses", fmt.n(u.courses)), kv("Assignments", `${fmt.n(u.assignments)} (${fmt.n(u.assignmentsDone)} done)`),
    kv("Completion", fmt.pct(u.completionRate)),
    kv("Study time", fmt.mins(u.studyMin)),
    kv("AI chats", `${fmt.n(u.aiConvos)} (${fmt.n(u.aiMsgs)} msgs)`),
    kv("Check-ins", fmt.n(u.checkins)),
    kv("Integrations", u.integrations.length ? u.integrations.join(", ") : "none"));

  const actions = el("div", { class: "drawer-actions" });
  const act = (label, cls, fn) => { const b = el("button", { class: "btn sm " + (cls || "") }, label); b.addEventListener("click", fn); return b; };
  actions.append(
    act(u._suspended ? "Unsuspend" : "Suspend", u._suspended ? "" : "danger", async () => { await setSuspended(u, !u._suspended); close(); refresh?.(); }),
    act(u._admin ? "Revoke admin" : "Grant admin", "", async () => { await setAdmin(u, !u._admin); close(); refresh?.(); }),
    act("Reset password", "", () => resetPassword(u)),
    act("Export data", "", () => exportUserJSON(u)),
    act("Delete data", "danger", async () => { if (confirm(`Delete ALL stored data for ${u.name}? This can't be undone. (The auth account itself must be removed in the Firebase Console.)`)) { await deleteUserData(u); close(); await loadData(true); go("users"); } }));
  body.append(el("div", { class: "section-t" }, "Actions"), actions);

  drawer.append(
    el("div", { class: "drawer-h" }, el("b", {}, "User detail"), el("button", { class: "btn sm ghost", onclick: close }, "✕")),
    body);
  document.body.append(veil, drawer);
  requestAnimationFrame(() => { veil.classList.add("on"); drawer.classList.add("on"); });
}

/* ── admin write actions (all audit-logged) ── */
async function audit(action, detail) {
  try {
    await fb.addDoc(fb.collection(fb.db, "audit"), {
      action, detail: detail || {}, by: ME.email, byUid: ME.uid, at: Date.now(),
    });
  } catch (e) { console.warn("audit failed", e); }
}
async function setSuspended(u, on) {
  try {
    await fb.setDoc(fb.doc(fb.db, "users", u.uid, "admin", "flags"), { suspended: on, at: Date.now(), by: ME.email }, { merge: true });
    u._suspended = on; await audit(on ? "suspend_user" : "unsuspend_user", { uid: u.uid, name: u.name });
    toast(on ? "User suspended" : "User unsuspended");
  } catch (e) { toast("Failed — check rules"); }
}
async function setAdmin(u, on) {
  try {
    if (on) await fb.setDoc(fb.doc(fb.db, "admins", u.uid), { role: "admin", grantedBy: ME.email, at: Date.now() });
    else await fb.deleteDoc(fb.doc(fb.db, "admins", u.uid));
    u._admin = on; await audit(on ? "grant_admin" : "revoke_admin", { uid: u.uid, name: u.name });
    toast(on ? "Admin granted" : "Admin revoked");
  } catch (e) { toast("Failed — check rules"); }
}
async function resetPassword(u) {
  if (!u.email) return toast("No email on file");
  try {
    const { sendPasswordResetEmail } = await import(FB_AUTH);
    await sendPasswordResetEmail(fb.auth, u.email);
    await audit("reset_password", { uid: u.uid, email: u.email });
    toast("Reset email sent");
  } catch (e) { toast("Couldn't send reset email"); }
}
async function deleteUserData(u) {
  try {
    await fb.deleteDoc(fb.doc(fb.db, "users", u.uid, "data", "main"));
    await audit("delete_user_data", { uid: u.uid, name: u.name });
    toast("User data deleted");
  } catch (e) { toast("Failed — check rules"); }
}

/* ── exports ── */
function download(name, content, type) {
  const blob = new Blob([content], { type }); const a = el("a");
  a.href = URL.createObjectURL(blob); a.download = name; a.click(); URL.revokeObjectURL(a.href);
}
/* Sign-in method as a badge. Google and password are visually distinct
   because they behave differently in support: a password account can be sent
   a reset, a Google one cannot. Both = the account has linked the two. */
function authBadge(u) {
  const a = u.authProviders || "";
  if (a.includes("google") && a.includes("password")) return el("span", { class: "badge violet" }, "Google + Password");
  if (a.includes("google")) return el("span", { class: "badge blue" }, "Google");
  if (a.includes("password")) return el("span", { class: "badge gray" }, "Password");
  return el("span", { class: "badge gray", title: "Not recorded yet — fills in next time this user opens the app" }, "Unknown");
}

function exportUsersCSV() {
  const cols = ["uid", "name", "email", "authProviders", "emailVerified", "presence", "school", "state", "grade", "createdAt", "lastActive", "courses", "assignments", "assignmentsDone", "sessions", "studyMin", "aiConvos", "aiMsgs", "checkins"];
  const head = cols.join(",");
  const rows = USERS.map((u) => cols.map((c) => {
    let v = u[c];
    // presence is derived, not stored — spell it out rather than exporting two booleans
    if (c === "presence") v = u.online ? "online" : u.idle ? "idle" : u.lastActive ? "away" : "never";
    if (c === "createdAt" || c === "lastActive") v = v ? new Date(v).toISOString() : "";
    return `"${String(v ?? "").replace(/"/g, '""')}"`;
  }).join(","));
  download(`aevenspace-users-${todayStr()}.csv`, [head, ...rows].join("\n"), "text/csv");
  audit("export_users_csv", { count: USERS.length });
  toast("Exported CSV");
}
function exportUserJSON(u) { download(`user-${u.uid}.json`, JSON.stringify(u._raw, null, 2), "application/json"); audit("export_user_json", { uid: u.uid }); }

/* ── CONTENT & FLAGS ── */
RENDER.content = (page) => {
  const c = CONFIG;
  const flags = c.flags || {};
  const ann = c.announcement || {};

  const mkSwitch = (on) => { const s = el("div", { class: "sw" + (on ? " on" : "") }); s.addEventListener("click", () => s.classList.toggle("on")); return s; };
  const maintSw = mkSwitch(c.maintenance);
  const maintMsg = el("input", { class: "input", value: c.maintenanceMessage || "", placeholder: "We'll be right back…" });
  const annSw = mkSwitch(ann.active);
  const annText = el("input", { class: "input", value: ann.text || "", placeholder: "Shown as a banner to every user" });
  const flagRows = [];
  const flagKeys = Object.keys(flags).length ? Object.keys(flags) : ["voiceMode", "newDashboard", "betaFeatures"];
  const flagWrap = el("div");
  flagKeys.forEach((k) => { const sw = mkSwitch(flags[k]); flagRows.push([k, sw]); flagWrap.append(el("div", { class: "cfg-row" }, el("div", { class: "cr-body" }, el("b", {}, k), el("span", {}, "feature flag")), sw)); });

  const save = el("button", { class: "btn primary" }, "Save config");
  save.addEventListener("click", async () => {
    const payload = {
      maintenance: maintSw.classList.contains("on"),
      maintenanceMessage: maintMsg.value,
      announcement: { active: annSw.classList.contains("on"), text: annText.value },
      flags: Object.fromEntries(flagRows.map(([k, sw]) => [k, sw.classList.contains("on")])),
      updatedAt: Date.now(), updatedBy: ME.email,
    };
    try {
      await fb.setDoc(fb.doc(fb.db, "config", "app"), payload, { merge: true });
      CONFIG = { ...CONFIG, ...payload };
      await audit("update_config", { maintenance: payload.maintenance, announcement: payload.announcement.active });
      toast("Config saved — live for all users");
    } catch (e) { toast("Failed — check rules"); }
  });

  page.append(
    el("div", { class: "grid c2" },
      panel("Maintenance mode", "blocks non-admins from the app",
        el("div", { class: "cfg-row" }, el("div", { class: "cr-body" }, el("b", {}, "Enable maintenance"), el("span", {}, "students see a 'back soon' screen")), maintSw),
        el("div", { style: "margin-top:0.8rem" }, el("label", { class: "k-label", style: "display:block;margin-bottom:0.3rem;color:var(--mut)" }, "Message"), maintMsg)),
      panel("Announcement banner", "a dismissible bar atop the app",
        el("div", { class: "cfg-row" }, el("div", { class: "cr-body" }, el("b", {}, "Show announcement"), el("span", {}, "shown once per unique message")), annSw),
        el("div", { style: "margin-top:0.8rem" }, el("label", { class: "k-label", style: "display:block;margin-bottom:0.3rem;color:var(--mut)" }, "Text"), annText))),
    el("div", { style: "margin-top:1.4rem" },
      panel("Feature flags", "gate features without a deploy (read via window.AEVEN_FLAGS)", flagWrap)),
    el("div", { style: "margin-top:1.4rem;display:flex;gap:0.6rem" }, save),
    el("p", { class: "empty-note", style: "text-align:left" },
      "Landing-page copy, FAQ, emails and AI prompts live in code/static files, not Firestore — editing those from here would need each moved into a config doc the app reads at runtime. Flags, maintenance and announcements above are fully wired."));
};

/* ── ADMIN TOOLS ── */
RENDER.tools = (page) => {
  const bcastText = el("textarea", { class: "input", placeholder: "Message shown to every user as an announcement banner" });
  const bcastBtn = el("button", { class: "btn primary" }, "Broadcast to all users");
  bcastBtn.addEventListener("click", async () => {
    if (!bcastText.value.trim()) return toast("Write a message first");
    try {
      await fb.setDoc(fb.doc(fb.db, "config", "app"), { announcement: { active: true, text: bcastText.value.trim() } }, { merge: true });
      await audit("broadcast", { text: bcastText.value.trim() });
      toast("Broadcast sent to all users"); bcastText.value = "";
    } catch { toast("Failed — check rules"); }
  });

  const backupBtn = el("button", { class: "btn" }, "Download full backup (JSON)");
  backupBtn.addEventListener("click", () => {
    download(`aevenspace-backup-${todayStr()}.json`, JSON.stringify({ exportedAt: new Date().toISOString(), users: USERS.map((u) => ({ uid: u.uid, data: u._raw })) }, null, 2), "application/json");
    audit("full_backup", { users: USERS.length }); toast("Backup downloaded");
  });
  const analyticsBtn = el("button", { class: "btn" }, "Export analytics (JSON)");
  analyticsBtn.addEventListener("click", () => { download(`aevenspace-analytics-${todayStr()}.json`, JSON.stringify(stats(), null, 2), "application/json"); toast("Analytics exported"); });

  page.append(
    el("div", { class: "grid c2" },
      panel("Broadcast notification", "posts an announcement to every user", bcastText, el("div", { style: "margin-top:0.7rem" }, bcastBtn)),
      panel("Data & backups", "everything the dashboard can see",
        el("div", { style: "display:flex;flex-direction:column;gap:0.6rem;align-items:flex-start" }, backupBtn, analyticsBtn, el("button", { class: "btn", onclick: () => exportUsersCSV() }, "Export users (CSV)")))),
    el("div", { style: "margin-top:1.4rem" },
      panel("Impersonation", "view the app as a user",
        el("p", { style: "font-size:0.82rem;color:var(--mut);line-height:1.7" },
          "Secure impersonation requires a server (a Cloud Function minting a custom token) — it can't be done safely from a static client without exposing credentials. Instead, use ", el("b", {}, "Export data"), " on a user to inspect their exact stored state."))));
};

/* ── SYSTEM HEALTH ── */
RENDER.system = async (pageEl) => {
  const page = pageEl;
  page.append(el("div", { class: "grid c4", id: "sys-kpis" },
    kpi("Firestore", el("span", { class: "badge gray" }, "checking…")),
    kpi("Auth", el("span", { class: "badge gray" }, "checking…")),
    kpi("Groq (AI)", el("span", { class: "badge gray" }, "checking…")),
    kpi("Deploy", "static", "no server")));
  const list = el("div");
  page.append(el("div", { style: "margin-top:1.4rem" }, panel("Service checks", "live probes from your browser", list)));
  page.append(el("div", { class: "grid c3", style: "margin-top:1.4rem" },
    kpi("Environment", location.hostname.includes("localhost") ? "development" : "production"),
    kpi("Firebase project", (await import("../auth/firebase-config.js")).app?.options?.projectId || "—"),
    kpi("Users loaded", fmt.n(USERS.length))));

  const check = async (name, fn) => {
    const t0 = performance.now();
    let ok = false; try { await fn(); ok = true; } catch { ok = false; }
    const ms = Math.round(performance.now() - t0);
    return { name, ok, ms };
  };
  const results = await Promise.all([
    check("Firestore read", () => fb.getDoc(fb.doc(fb.db, "config", "app"))),
    check("Auth session", async () => { if (!fb.auth.currentUser) throw 0; }),
    check("Groq API", () => fetch("https://api.groq.com/openai/v1/models", { method: "HEAD", mode: "no-cors" })),
    check("ElevenLabs", () => fetch("https://api.elevenlabs.io/v1/models", { method: "HEAD", mode: "no-cors" })),
  ]);
  list.innerHTML = "";
  results.forEach((r) => list.append(el("div", { class: "hstat" },
    el("span", { class: "badge " + (r.ok ? "green" : "red") }, r.ok ? "Operational" : "Error"),
    el("span", { class: "hs-name" }, r.name),
    el("span", { class: "hs-ms" }, r.ms + "ms"))));
  // update top KPIs
  const kchips = page.querySelectorAll("#sys-kpis .k-val");
  const setChip = (i, ok) => { kchips[i].innerHTML = ""; kchips[i].append(el("span", { class: "badge " + (ok ? "green" : "red") }, ok ? "Operational" : "Down")); };
  setChip(0, results[0].ok); setChip(1, results[1].ok); setChip(2, results[2].ok);
};

/* ── AUDIT LOG ── */
/* ── SITE TRAFFIC ──
   Visits to aevenspace.org, including everyone who never signs up. Written
   by api/hit.js as one aggregate document per day: no cookie, no stored
   identifier, no row per person — see that file for the reasoning.

   "Visitors" counts browser sessions rather than people, so two tabs read as
   two. That over-count is the deliberate cost of not tracking anyone. */
RENDER.traffic = async (page) => {
  page.append(el("div", { class: "skel", style: "height:300px" }));
  try {
    const days = [];
    for (let i = 29; i >= 0; i--) days.push(dayStr(-i));

    const snaps = await Promise.all(days.map((d) =>
      fb.getDoc(fb.doc(fb.db, "analytics", "daily", "days", d)).catch(() => null)));

    const rows = days.map((d, i) => {
      const data = snaps[i] && snaps[i].exists() ? snaps[i].data() : {};
      return {
        day: d,
        views: data.views || 0,
        visitors: data.visitors || 0,
        pages: data.pages || {},
        referrers: data.referrers || {},
        devices: data.devices || {},
      };
    });

    const sum = (f) => rows.reduce((a, r) => a + f(r), 0);
    const merge = (key) => {
      const out = {};
      rows.forEach((r) => Object.entries(r[key] || {}).forEach(([k, v]) => { out[k] = (out[k] || 0) + (v || 0); }));
      return Object.entries(out).sort((a, b) => b[1] - a[1]);
    };
    const today = rows[rows.length - 1];
    const last7 = rows.slice(-7), prev7 = rows.slice(-14, -7);
    const v7 = last7.reduce((a, r) => a + r.views, 0);
    const vPrev7 = prev7.reduce((a, r) => a + r.views, 0);

    page.innerHTML = "";
    page.append(
      el("div", { class: "grid c4" },
        kpi("Views today", fmt.n(today.views), `${fmt.n(today.visitors)} visitors`),
        kpi("Views · 7d", fmt.n(v7), trendSub(v7, vPrev7, "vs prev wk")),
        kpi("Views · 30d", fmt.n(sum((r) => r.views))),
        kpi("Visitors · 30d", fmt.n(sum((r) => r.visitors)), "browser sessions")),
      el("div", { class: "section-t" }, "Traffic"),
      panel("Views per day", "last 30 days", columnChart(
        rows.slice(-14).map((r) => ({ label: r.day.slice(5), value: r.views })), { color: "var(--blue)" })),
      el("div", { class: "grid c2", style: "margin-top:1.4rem" },
        panel("Top pages", "last 30 days", barList(
          merge("pages").slice(0, 10).map(([k, v]) => ({ label: k === "home" ? "/ (home)" : "/" + k.replace(/·/g, "/"), value: v })),
          { color: "var(--green)" })),
        panel("Where they came from", "referring host", barList(
          merge("referrers").slice(0, 10).map(([k, v]) => ({ label: k, value: v })),
          { color: "var(--amber)" }))),
      el("div", { class: "grid c2", style: "margin-top:1.4rem" },
        panel("Devices", "last 30 days", barList(
          merge("devices").map(([k, v]) => ({ label: k, value: v })), { color: "var(--violet)" })),
        panel("How this is counted", "", el("div", { class: "empty-note", style: "text-align:left;padding:1rem 1.2rem" },
          el("p", { style: "margin-bottom:.6rem" }, "First-party and cookieless. Each visit increments a daily counter — no identifier is stored and nobody is followed between visits or between sites."),
          el("p", { class: "t-mut" }, "“Visitors” counts browser sessions, so one person in two tabs reads as two. Obvious bots are dropped, and visits are not counted when the browser sends Do Not Track.")))));

    if (!sum((r) => r.views)) {
      page.append(el("div", { class: "empty-note", style: "margin-top:1.2rem" },
        "No visits recorded yet. This fills in once the site is deployed with /api/hit live."));
    }
  } catch (e) {
    console.error("[admin] traffic load failed:", e);
    page.innerHTML = "";
    page.append(el("div", { class: "empty-note" },
      `Couldn't load traffic: ${e.message || e}. If this mentions permissions, publish the analytics rules in firestore.rules.`));
  }
};

RENDER.audit = async (page) => {
  page.append(el("div", { class: "skel", style: "height:300px" }));
  try {
    const q = fb.query(fb.collection(fb.db, "audit"), fb.orderBy("at", "desc"), fb.limit(100));
    const snap = await fb.getDocs(q);
    const rows = []; snap.forEach((d) => rows.push(d.data()));
    page.innerHTML = "";
    const list = el("div");
    rows.forEach((r) => list.append(el("div", { class: "audit-row" },
      el("span", { class: "audit-when" }, fmt.dt(r.at)),
      el("div", { class: "audit-what" },
        el("b", {}, r.action.replace(/_/g, " ")),
        el("span", { class: "t-mut" }, `by ${r.by || "?"}${r.detail?.name ? " · " + r.detail.name : ""}${r.detail?.uid ? " · " + r.detail.uid : ""}`)))));
    if (!rows.length) list.append(el("div", { class: "empty-note" }, "No admin actions logged yet."));
    page.append(panel("Recent admin actions", "last 100 · append-only", list));
  } catch (e) {
    page.innerHTML = "";
    page.append(el("div", { class: "empty-note" }, "Couldn't load audit log (needs the audit rules deployed)."));
  }
};

boot();
