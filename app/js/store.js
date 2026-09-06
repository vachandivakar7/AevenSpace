/**
 * AevenSpace — data layer
 * Signed-in users: synced to Firestore (users/{uid}/data/main), so the
 * same data follows them across devices. Local/demo mode falls back to
 * localStorage, exactly as before — the app never breaks without Firebase.
 *
 * Every mutation still funnels through save(); the rest of the app only
 * talks to the exported helpers (Assignments, Courses, …), never to
 * storage directly, so this file is the only thing that changed.
 */
const FB_FIRESTORE = "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";

let KEY = "aeven:data:local";
let listeners = [];
let currentUid = null;      // null = local/demo mode → localStorage only
let fsDb = null;            // Firestore instance, once loaded
let fsDocRef = null;        // reference to users/{uid}/data/main
let writeTimer = null;      // debounce handle for cloud writes
const WRITE_DEBOUNCE_MS = 600;

/* ── tiny utils ── */
export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
export const todayStr = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const addDaysStr = (n, from = new Date()) => { const d = new Date(from); d.setDate(d.getDate() + n); return todayStr(d); };
export const parseDate = (s) => new Date(s + "T00:00:00");
export const daysBetween = (a, b) => Math.round((parseDate(b) - parseDate(a)) / 86400000);

/* ── default state ── */
function defaults() {
  return {
    profile: {
      name: "Alex Johnson", username: "alex", email: "", school: "", state: "", grade: "", avatar: "",
      // onboarding survey — filled in by the first-run popup (see onboarding.js)
      onboarded: false, role: "", dob: "", heardFrom: "", goal: "",
      // whether the product tour (tour.js) has been shown
      tourSeen: false,
      // last date the daily check-in popup was shown (YYYY-MM-DD) — once/day
      lastCheckinPrompt: "",
    },
    settings: {
      // ── Appearance ──
      theme: "light", accent: "meadow", reduceMotion: false, largeText: false,
      // Aeven's rail on Today. false = dismissed; the column collapses and a
      // small button brings it back. Persisted so it stays gone across loads.
      aevenRail: true,
      // perfLite: null = auto-detect (weak device / low fps → lite mode);
      // true/false = explicit user override from Settings → Performance mode.
      // MUST be null, not undefined — Firestore's setDoc() throws on any
      // undefined field, which silently failed every cloud sync for every
      // user who hadn't touched this toggle (i.e. everyone by default).
      perfLite: null,
      fontScale: 100,          // 85–125 (%)
      density: "cozy",         // "compact" | "cozy" | "roomy"
      navPosition: "left",     // Organic redesign: the fixed 76px icon rail
      sidebarDefault: "collapsed", // "collapsed" | "expanded"
      showGrass: true, showVines: true, showSketches: true, showCornerSun: true,
      // ── Notifications ──
      notifDue: true, notifWellness: true, notifAI: true, notifStreak: true,
      breakEvery: 0,
      sounds: true,            // timer completion chime
      // ── Study & Focus ──
      dayStart: "08:30", dayEnd: "21:30",
      focusMin: 25, shortBreakMin: 5, longBreakMin: 15, autoStartBreaks: true,
      // ── Calendar ──
      weekStart: "sunday",     // "sunday" | "monday"
      timeFormat: "12",        // "12" | "24"
      defaultCalView: "month", // "month" | "week" | "day"
      // ── Aeven AI ──
      aiTone: "friendly",
      autoSpeak: false,        // read replies aloud by default
      aiContext: true,         // let Aeven use your real data as context
      // dashboard widgets
      widgets: [
        { id: "stats", on: true }, { id: "today", on: true }, { id: "week", on: true },
        { id: "wellbeing", on: true }, { id: "deadlines", on: true }, { id: "insights", on: true },
        { id: "courses", on: true }, { id: "activity", on: true },
      ],
    },
    courses: [], assignments: [], checkins: [], sessions: [],
    goals: [], activity: [], conversations: [], extracurriculars: [], notes: [],
    // Debriefs — a written brain-dump plus what Aeven made of it.
    // { id, at, text, summary, takeaways: [], cards: [{front, back}], source }
    debriefs: [],
    wellness: { waterByDate: {}, sleepByDate: {} },
    // district academic calendar — imported from an .ics file. Each event:
    // { id, title, start: "YYYY-MM-DD", end: "YYYY-MM-DD" (inclusive), allDay, kind }
    schoolEvents: [],
    schoolCalName: "",
    notifRead: {},
    seededAt: null,
  };
}

export let S = defaults();

/* ── persistence ──
 * Local path (no signed-in user, or Firestore unreachable): localStorage,
 * synchronous, unchanged from before.
 * Cloud path (signed-in user): Firestore, debounced so the 40+ save()
 * call sites across the app don't each trigger their own network write —
 * rapid edits (toggling a habit, typing) coalesce into one write. */
function persistLocal() { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch {} }
function loadLocal() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const d = JSON.parse(raw);
      S = Object.assign(defaults(), d);
      S.settings = Object.assign(defaults().settings, d.settings || {});
      S.wellness = Object.assign(defaults().wellness, d.wellness || {});
      S.profile = Object.assign(defaults().profile, d.profile || {});
    } else { S = defaults(); }
  } catch { S = defaults(); }
  migrateCourseColors();
}

async function writeCloudNow() {
  if (!fsDocRef) return;
  clearTimeout(writeTimer);
  writeTimer = null;
  try {
    const { setDoc } = await import(FB_FIRESTORE);
    await setDoc(fsDocRef, S);
  } catch (e) {
    console.warn("[aeven] cloud save failed, kept local copy:", e?.message || e);
  }
}

function scheduleCloudWrite() {
  if (!fsDocRef) return;
  clearTimeout(writeTimer);
  writeTimer = setTimeout(writeCloudNow, WRITE_DEBOUNCE_MS);
}

function persist() {
  // Stamp every save so loadCloud() can tell which copy is newer. This is the
  // authority for conflict resolution between the local copy (always current,
  // written synchronously) and the cloud copy (debounced, and can lag if the
  // tab is refreshed/closed before the write lands).
  S.updatedAt = Date.now();
  persistLocal(); // always keep a local copy too — instant, and a safety net if offline
  if (currentUid) scheduleCloudWrite();
}

// A debounced cloud write can still be pending when the user refreshes or
// closes the tab (e.g. flip a setting, then immediately refresh to check it
// "stuck"). Without this, the next load's loadCloud() would overlay S with
// the OLDER Firestore snapshot and silently revert the change. Flush as soon
// as the tab is hidden/backgrounded — fires reliably before unload, unlike
// beforeunload on mobile Safari/Chrome.
if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden" && writeTimer) writeCloudNow();
  });
  window.addEventListener("pagehide", () => { if (writeTimer) writeCloudNow(); });
}

/** Load this user's cloud data, if any. Falls back silently to whatever
 * loadLocal() already put in S if Firestore is unreachable.
 *
 * Conflict resolution: the local copy (already in S from loadLocal()) is
 * written synchronously on every change, but the cloud copy is debounced and
 * can be STALE if the last change didn't sync before the tab was refreshed or
 * closed — a real hazard on fast machines where a quick refresh outruns the
 * pending write. So we don't blindly trust the cloud: we keep whichever copy
 * has the newer updatedAt. If local is newer, we keep it AND push it up so the
 * cloud catches up. This is what makes a setting "stick" across a refresh even
 * when the flush-on-unload write never completed. */
async function loadCloud() {
  const localCopy = S;                        // set by loadLocal() just before this
  const localTs = Number(localCopy?.updatedAt) || 0;
  try {
    const { getFirestore, doc, getDoc } = await import(FB_FIRESTORE);
    const { app } = await import("../../auth/firebase-config.js");
    fsDb = getFirestore(app);
    fsDocRef = doc(fsDb, "users", currentUid, "data", "main");
    // Never block boot forever on an unreachable Firestore — time out and
    // fall back to the local copy already loaded by loadLocal().
    const snap = await Promise.race([
      getDoc(fsDocRef),
      new Promise((_, rej) => setTimeout(() => rej(new Error("Firestore load timed out")), 8000)),
    ]);
    if (snap.exists()) {
      const d = snap.data();
      const cloudTs = Number(d?.updatedAt) || 0;
      // Only adopt the cloud copy when it's at least as new as the local one.
      // If local is strictly newer (an un-synced change from last session),
      // keep local and let persist() at the end of setUserScope() push it up.
      if (cloudTs >= localTs) {
        S = Object.assign(defaults(), d);
        S.settings = Object.assign(defaults().settings, d.settings || {});
        S.wellness = Object.assign(defaults().wellness, d.wellness || {});
        S.profile = Object.assign(defaults().profile, d.profile || {});
        migrateCourseColors();
        return "cloud"; // cloud copy adopted as-is
      }
      console.info("[aeven] local copy is newer than cloud — keeping local, will re-sync");
      return "local"; // kept the newer local copy; caller should push it up
    }
    // else: brand-new user, S already holds loadLocal()'s (empty) result —
    // seedIfEmpty() in setUserScope will populate demo data as before.
    return "empty";
  } catch (e) {
    console.warn("[aeven] cloud load failed, using local data:", e?.message || e);
    fsDocRef = null; // don't attempt cloud writes this session if load failed
    return "error";
  }
}

export function save() { persist(); listeners.forEach((f) => { try { f(); } catch {} }); }
export function subscribe(fn) { listeners.push(fn); return () => { listeners = listeners.filter((f) => f !== fn); }; }

/** Scope storage per signed-in user (called by session bootstrap).
 * Async: awaits the Firestore load so callers see fully-loaded data,
 * matching the existing `await initSession()` pattern in main.js. */
/** The signed-in user's Firebase uid, or null in local/demo mode. Anything
 *  that has to address this account on the server (the calendar feed) needs
 *  it, and it is not on S.profile. */
export function currentUserId() { return currentUid; }

export async function setUserScope(uidOrNull, info = {}) {
  currentUid = uidOrNull || null;
  fsDocRef = null;
  KEY = `aeven:data:${currentUid || "local"}`;
  loadLocal(); // instant local copy first, so the UI never shows nothing
  const cloudResult = currentUid ? await loadCloud() : "local";

  // Track whether we actually changed anything during scope setup. If not (and
  // the cloud copy won cleanly), we must NOT bump updatedAt — otherwise every
  // page load would advance the timestamp and let a later-loading stale tab
  // clobber a newer change from another device.
  let mutated = false;
  if (info.email && S.profile.email !== info.email) { S.profile.email = info.email; mutated = true; }
  if (info.name && (!S.profile.name || S.profile.name === "Alex Johnson")) { S.profile.name = info.name; mutated = true; }
  // Only demo/local (no signed-in account) gets sample data to explore.
  // A real account — including a brand-new signup — starts at zero: no
  // courses, no assignments, nothing. The student adds everything themselves.
  if (!currentUid) { const before = S.seededAt; seedIfEmpty(); if (S.seededAt !== before) mutated = true; }

  // A signed-in user with NO cloud doc yet must get one written — whether
  // that's a brand-new signup or someone whose first write was lost last time
  // (offline, tab closed before the 600ms debounce fired). Without a doc they
  // are invisible to cross-device sync AND to the admin dashboard.
  const needsFirstCloudWrite = currentUid && cloudResult === "empty";

  if (mutated || cloudResult === "local" || needsFirstCloudWrite) {
    // Something changed, our local copy was newer than the cloud's, or the
    // cloud doc doesn't exist yet — save and push the reconciled copy up.
    persist();
    // For a first-ever cloud write, don't rely on the 600ms debounce: a new
    // user can bounce through signup → onboarding → close the tab faster than
    // that, losing the write. Flush NOW so the record exists from load one.
    if (needsFirstCloudWrite) { try { await writeCloudNow(); } catch {} }
  } else {
    // Nothing changed and we adopted the cloud copy: keep a local mirror
    // WITHOUT advancing updatedAt, so the timestamp still reflects the last
    // real change, not this load.
    persistLocal();
  }
}

/* ── seed (relative dates so demo always feels alive) — DEMO MODE ONLY.
 * Call sites: setUserScope() above (gated to !currentUid) and resetDemo(). */
export function seedIfEmpty() {
  if (S.seededAt || S.courses.length) return;
  const mk = (o) => ({ id: uid(), createdAt: Date.now(), ...o });
  const c1 = mk({ name: "English Literature", code: "ENG 401", color: "#d67f48", teacher: "Dr. Rivera", room: "H-204", percent: 91 });
  const c2 = mk({ name: "Calculus II", code: "MATH 302", color: "#728157", teacher: "Prof. Chen", room: "S-118", percent: 87, level: "honors" });
  const c3 = mk({ name: "World History", code: "HIST 210", color: "#8c491a", teacher: "Ms. Okafor", room: "H-310", grade: "A" });
  const c4 = mk({ name: "Biology", code: "BIO 150", color: "#aebf92", teacher: "Dr. Silva", room: "Lab 2", grade: "B" });
  S.courses = [c1, c2, c3, c4];

  const A = (title, courseId, dueOff, o = {}) => mk({
    title, courseId, type: o.type || "assignment", due: addDaysStr(dueOff),
    time: o.time || "", priority: o.priority || "med", duration: o.duration || 60,
    difficulty: o.difficulty || 2, notes: o.notes || "", status: o.status || "todo",
    completedAt: o.status === "done" ? Date.now() - Math.abs(dueOff) * 86400000 : null,
  });
  S.assignments = [
    A("Write thesis chapter 3 introduction", c1.id, 1, { priority: "high", duration: 90, difficulty: 3, time: "23:59" }),
    A("Problem set 4 — integrals", c2.id, 3, { priority: "med", duration: 75 }),
    A("Read chapters 7–9 and annotate", c3.id, 5, { priority: "low", duration: 45, difficulty: 1 }),
    A("Lab report: osmosis experiment", c4.id, 2, { priority: "high", duration: 80, status: "doing" }),
    A("Midterm exam", c2.id, 9, { type: "exam", priority: "high", duration: 120, difficulty: 3, time: "10:00" }),
    A("Essay outline: industrial revolution", c3.id, 7, { priority: "med", duration: 50 }),
    A("Vocabulary quiz prep", c1.id, -1, { status: "done", duration: 30, difficulty: 1 }),
    A("Problem set 3", c2.id, -3, { status: "done", duration: 70 }),
    A("Cell structure worksheet", c4.id, -2, { status: "done", duration: 40, difficulty: 1 }),
  ];

  // two weeks of focus sessions + a week of check-ins
  for (let i = 13; i >= 0; i--) {
    const mins = [0, 25, 50, 75, 30, 100, 60, 25, 0, 80, 55, 45, 90, 65][i] || 0;
    if (mins) S.sessions.push({ date: addDaysStr(-i), minutes: mins });
  }
  const moods = [3, 4, 3, 2, 4, 5, 4];
  for (let i = 6; i >= 0; i--) {
    S.checkins.push({ date: addDaysStr(-i), mood: moods[6 - i], energy: 2 + ((i * 7) % 3), stress: 1 + ((i * 5) % 3), motivation: 2 + ((i * 3) % 3), journal: "" });
  }

  S.goals = [
    mk({ title: "Finish thesis intro draft", scope: "daily", done: false }),
    mk({ title: "45 min of focused study", scope: "daily", done: false }),
    mk({ title: "Stay ahead on calculus", scope: "weekly", done: false }),
    mk({ title: "Raise Biology to a B+", scope: "monthly", done: false }),
    mk({ title: "Dean's list this semester", scope: "milestone", done: false }),
  ];
  S.activity = [
    { ts: Date.now() - 3600e3 * 3, type: "done", text: "Completed “Cell structure worksheet”" },
    { ts: Date.now() - 3600e3 * 20, type: "focus", text: "Focused for 65 minutes" },
    { ts: Date.now() - 3600e3 * 26, type: "checkin", text: "Daily check-in — feeling good" },
  ];
  S.seededAt = Date.now();
  persist();
}

export function resetDemo() { localStorage.removeItem(KEY); S = defaults(); seedIfEmpty(); save(); }
export function clearAllData() { localStorage.removeItem(KEY); S = defaults(); save(); }

/* ── activity log ── */
export function logActivity(type, text) {
  S.activity.unshift({ ts: Date.now(), type, text });
  S.activity = S.activity.slice(0, 60);
}

/* Organic course palette — terracotta + sage tints only (resolved from the
 * design system's --color-accent-* / --color-accent-2-* ramps). Course colour
 * is stored as a concrete hex because it's used both in CSS backgrounds and in
 * SVG strokes; these are the exact values behind the Organic tokens. */
export const COURSE_COLORS = [
  "#d67f48", // accent-500  (terracotta)
  "#728157", // accent-2-600 (sage)
  "#8c491a", // accent-700  (deep terracotta)
  "#aebf92", // accent-2-400 (light sage)
  "#b2622d", // accent-600  (mid terracotta)
  "#3d472b", // accent-2-800 (dark sage/brown)
  "#f6a06b", // accent-400  (soft terracotta)
  "#56633f", // accent-2-700 (deep sage)
];
/** Next course colour, cycling the Organic palette by current course count. */
export const nextCourseColor = () => COURSE_COLORS[S.courses.length % COURSE_COLORS.length];

/* Legacy rainbow course/activity colours → nearest Organic palette colour.
 * Runs once per load so accounts created before the Organic re-theme adopt the
 * terracotta/sage palette without the user re-picking every colour. */
const LEGACY_COLOR_MAP = {
  "#9bcb4b": "#728157", "#6fb7e8": "#d67f48", "#e8a33d": "#b2622d",
  "#b48ce0": "#aebf92", "#e57b9a": "#8c491a", "#5bc9b1": "#728157",
  "#e5744b": "#d67f48", "#8a9bb8": "#3d472b", "#7d9e4c": "#728157",
  "#3e9e9e": "#56633f",
};
function migrateCourseColors() {
  (S.courses || []).forEach((c) => {
    const mapped = c.color && LEGACY_COLOR_MAP[String(c.color).toLowerCase()];
    if (mapped) c.color = mapped;
  });
}

/* ── courses ── */
export const Courses = {
  list: () => S.courses,
  get: (id) => S.courses.find((c) => c.id === id),
  add(data) { const c = { id: uid(), createdAt: Date.now(), level: "standard", grade: "", percent: "", khan: "", ...data }; S.courses.push(c); logActivity("course", `Added course “${c.name}”`); save(); return c; },
  update(id, data) { const c = this.get(id); if (c) Object.assign(c, data); save(); return c; },
  remove(id) {
    S.courses = S.courses.filter((c) => c.id !== id);
    S.assignments = S.assignments.filter((a) => a.courseId !== id);
    save();
  },
  // Snapshot everything a remove() would cascade-delete, so Undo can put the
  // course AND its assignments back together.
  snapshot(id) { const c = this.get(id); return c ? { course: { ...c }, assignments: S.assignments.filter((a) => a.courseId === id).map((a) => ({ ...a })) } : null; },
  restore(snap) {
    if (!snap || !snap.course) return;
    if (!this.get(snap.course.id)) S.courses.push(snap.course);
    snap.assignments.forEach((a) => { if (!S.assignments.some((x) => x.id === a.id)) S.assignments.push(a); });
    save();
  },
  stats(id) {
    const as = S.assignments.filter((a) => a.courseId === id);
    const done = as.filter((a) => a.status === "done").length;
    return { total: as.length, done, open: as.length - done, pct: as.length ? Math.round((done / as.length) * 100) : 0 };
  },
};

// Unweighted (standard-track) grade points — plain A/B/C/D/F on the 4.0 scale.
const GRADE_PTS = { A: 4, B: 3, C: 2, D: 1, F: 0 };
// Weighted bump per course level, added on top of the unweighted points:
// Honors +0.5, AP +1.0 (so an A is 4.0 standard / 4.5 honors / 5.0 AP, a
// B is 3.0 / 3.5 / 4.0, etc. — same shift applied consistently across every letter).
const LEVEL_BUMP = { standard: 0, honors: 0.5, ap: 1 };
export const COURSE_LEVELS = [
  { v: "standard", label: "Standard" },
  { v: "honors", label: "Honors" },
  { v: "ap", label: "AP" },
];

// Simple 10-point scale: convert a number/percent grade to its letter.
// The letter is what drives GPA (per the fixed points above) — the
// percentage itself is only ever displayed, never averaged directly.
export function letterFromPercent(pct) {
  if (pct === "" || pct === null || pct === undefined || isNaN(pct)) return "";
  const n = Number(pct);
  if (n >= 90) return "A";
  if (n >= 80) return "B";
  if (n >= 70) return "C";
  if (n >= 60) return "D";
  return "F";
}
// The letter a course counts as: an explicit letter grade wins, otherwise
// derive it from the percent grade if one was entered.
export function effectiveLetter(course) {
  if (course.grade) return course.grade;
  if (course.percent !== "" && course.percent != null) return letterFromPercent(course.percent);
  return "";
}
export function gradePoints(grade, level = "standard") {
  const base = GRADE_PTS[grade];
  if (base === undefined) return undefined;
  return base;
}
export function weightedGradePoints(grade, level = "standard") {
  const base = GRADE_PTS[grade];
  if (base === undefined) return undefined;
  return base + (LEVEL_BUMP[level] || 0);
}
export function gpa() {
  const gs = S.courses.map((c) => gradePoints(effectiveLetter(c), c.level)).filter((v) => v !== undefined);
  return gs.length ? (gs.reduce((a, b) => a + b, 0) / gs.length).toFixed(2) : null;
}
export function weightedGpa() {
  const gs = S.courses.map((c) => weightedGradePoints(effectiveLetter(c), c.level)).filter((v) => v !== undefined);
  return gs.length ? (gs.reduce((a, b) => a + b, 0) / gs.length).toFixed(2) : null;
}

/* ── assignments ── */
export const Assignments = {
  list: () => S.assignments,
  get: (id) => S.assignments.find((a) => a.id === id),
  add(data) {
    const a = { id: uid(), createdAt: Date.now(), status: "todo", type: "assignment", priority: "med", duration: 60, difficulty: 2, notes: "", time: "", completedAt: null, ...data };
    S.assignments.push(a); logActivity("add", `Added “${a.title}”`); save(); return a;
  },
  update(id, data) { const a = this.get(id); if (a) Object.assign(a, data); save(); return a; },
  remove(id) { const a = this.get(id); S.assignments = S.assignments.filter((x) => x.id !== id); if (a) logActivity("delete", `Deleted “${a.title}”`); save(); },
  // Put a previously-removed assignment back exactly as it was (keeps its id,
  // status, timestamps). Used by Undo. No-op if it's somehow already present.
  restore(a) { if (a && !this.get(a.id)) { S.assignments.push(a); save(); } },
  setStatus(id, status) {
    const a = this.get(id); if (!a) return;
    a.status = status; a.completedAt = status === "done" ? Date.now() : null;
    if (status === "done") logActivity("done", `Completed “${a.title}”`);
    save();
  },
  toggle(id) { const a = this.get(id); if (a) this.setStatus(id, a.status === "done" ? "todo" : "done"); },
  /* Bulk edits — ONE save() for the whole batch.
   * Ticking eight things off used to mean eight setStatus() calls: eight
   * localStorage writes, eight listener sweeps, eight debounce resets on the
   * cloud write, and eight lines in the activity feed. These do the same work
   * once, which is what makes clearing a whole group feel instant. */
  setStatusMany(ids, status) {
    const hit = ids.map((id) => this.get(id)).filter(Boolean);
    if (!hit.length) return [];
    const at = status === "done" ? Date.now() : null;
    hit.forEach((a) => { a.status = status; a.completedAt = at; });
    if (status === "done") {
      logActivity("done", hit.length === 1 ? `Completed “${hit[0].title}”` : `Completed ${hit.length} items`);
    }
    save();
    return hit;
  },
  /* Put a batch back exactly as it was — the Undo half of setStatusMany().
   * `snaps` are {id, status, completedAt} taken before the change. */
  restoreStatuses(snaps) {
    (snaps || []).forEach((s) => { const a = this.get(s.id); if (a) { a.status = s.status; a.completedAt = s.completedAt ?? null; } });
    save();
  },
  /* Move a batch of due dates (Push to tomorrow / next week). Undone by
   * restoreDates() with the snapshot taken before the shift. */
  shiftDueMany(ids, days) {
    const hit = ids.map((id) => this.get(id)).filter(Boolean);
    if (!hit.length) return [];
    const t = todayStr();
    hit.forEach((a) => {
      // Undated work has no date to push, and overdue work should land
      // `days` from TODAY rather than `days` from the date it slipped.
      const from = !a.due || a.due < t ? t : a.due;
      a.due = addDaysStr(days, parseDate(from));
    });
    save();
    return hit;
  },
  restoreDates(snaps) {
    (snaps || []).forEach((s) => { const a = this.get(s.id); if (a) a.due = s.due; });
    save();
  },
  removeMany(ids) {
    const set = new Set(ids);
    const gone = S.assignments.filter((a) => set.has(a.id));
    if (!gone.length) return [];
    S.assignments = S.assignments.filter((a) => !set.has(a.id));
    logActivity("delete", gone.length === 1 ? `Deleted “${gone[0].title}”` : `Deleted ${gone.length} items`);
    save();
    return gone;
  },
  restoreMany(list) {
    (list || []).forEach((a) => { if (a && !this.get(a.id)) S.assignments.push(a); });
    save();
  },
  open: () => S.assignments.filter((a) => a.status !== "done"),
  // open items you actually WORK on — excludes bare deadlines (dates to
  // remember, no focus time), used by the schedulers/planners.
  workable: () => S.assignments.filter((a) => a.status !== "done" && a.type !== "deadline"),
  dueOn: (dateStr) => S.assignments.filter((a) => a.due === dateStr),
  overdue: () => S.assignments.filter((a) => a.status !== "done" && a.due && a.due < todayStr()),
  dueWithin(days) {
    const t = todayStr(), end = addDaysStr(days);
    return S.assignments.filter((a) => a.status !== "done" && a.due && a.due >= t && a.due <= end)
      .sort((a, b) => (a.due + (a.time || "99")).localeCompare(b.due + (b.time || "99")));
  },
  exams: () => S.assignments.filter((a) => a.type === "exam" && a.status !== "done" && a.due >= todayStr()).sort((a, b) => a.due.localeCompare(b.due)),
};

/* ── school academic calendar (imported from .ics) ── */
export const SchoolCal = {
  list: () => S.schoolEvents,
  name: () => S.schoolCalName,
  // Replace the whole imported calendar with a fresh set of events.
  import(events, calName = "") {
    // Keep only the calendar's own fields. The .ics parser also returns
    // to-do/provenance data (uid, url, description…) that the school calendar
    // has no use for, and every stored key rides every cloud write.
    S.schoolEvents = events.map((e) => ({
      id: uid(), title: e.title, start: e.start, end: e.end || e.start,
      allDay: !!e.allDay, kind: e.kind || "event",
    }));
    S.schoolCalName = calName || "Academic calendar";
    logActivity("course", `Imported ${events.length} school calendar events`);
    save();
  },
  clear() { S.schoolEvents = []; S.schoolCalName = ""; save(); },
  // All events covering a given YYYY-MM-DD (multi-day events span inclusively).
  on(dateStr) { return S.schoolEvents.filter((e) => dateStr >= e.start && dateStr <= (e.end || e.start)); },
};

/* ── wellness ── */
export const Wellness = {
  todayCheckin: () => S.checkins.find((c) => c.date === todayStr()),
  saveCheckin(data) {
    const ex = this.todayCheckin();
    if (ex) Object.assign(ex, data); else S.checkins.push({ date: todayStr(), ...data });
    logActivity("checkin", "Daily check-in saved");
    save();
  },
  lastCheckins: (n = 14) => S.checkins.slice(-n),
};

/* ── goals ── */
/* ── debriefs ──
 * A student's own words about a study session, a lesson, a hard day — and the
 * summary and review cards Aeven distilled out of them. Newest first: the one
 * you just wrote is the one you want to see.
 *
 * `list()` tolerates a missing array rather than assuming it: an account
 * created before debriefs existed loads without the key, and one undefined
 * read here would take the whole page down. */
export const Debriefs = {
  list: () => (Array.isArray(S.debriefs) ? S.debriefs : (S.debriefs = [])),
  get: (id) => Debriefs.list().find((d) => d.id === id),
  add(data) {
    const d = { id: uid(), at: Date.now(), text: "", summary: "", takeaways: [], cards: [], source: "local", ...data };
    Debriefs.list().unshift(d);
    logActivity("add", "Wrote a debrief");
    save();
    return d;
  },
  update(id, data) { const d = Debriefs.get(id); if (d) Object.assign(d, data); save(); return d; },
  remove(id) { S.debriefs = Debriefs.list().filter((d) => d.id !== id); save(); },
  // Put one back exactly as it was, for Undo. No-op if it is already there.
  restore(d, at = 0) { if (d && !Debriefs.get(d.id)) { Debriefs.list().splice(at, 0, d); save(); } },
};

export const Goals = {
  list: (scope) => (scope ? S.goals.filter((g) => g.scope === scope) : S.goals),
  add(title, scope) { S.goals.push({ id: uid(), title, scope, done: false, createdAt: Date.now(), doneAt: null }); save(); },
  toggle(id) {
    const g = S.goals.find((x) => x.id === id); if (!g) return;
    g.done = !g.done; g.doneAt = g.done ? Date.now() : null;
    if (g.done) logActivity("goal", `Goal reached: “${g.title}”`);
    save();
  },
  remove(id) { S.goals = S.goals.filter((g) => g.id !== id); save(); },
};

/* ── extracurriculars / ongoing projects ──
 * Recurring activities the student fits into their day — chess, swim, a
 * science-fair project, an instrument. Each reserves a daily time block that
 * the planner slots into Today's schedule.
 *   { id, name, about, minutesPerDay, days:[0..6] (empty = every day),
 *     color, createdAt } */
export const Extracurriculars = {
  list: () => S.extracurriculars,
  get: (id) => S.extracurriculars.find((e) => e.id === id),
  add(data) {
    const e = {
      id: uid(), createdAt: Date.now(),
      name: "", about: "", minutesPerDay: 45, days: [], // days: [] = every day
      // same Organic palette the courses cycle — the old EC_COLORS list was
      // a leftover rainbow (it could hand out a purple) from before the retheme
      color: COURSE_COLORS[S.extracurriculars.length % COURSE_COLORS.length],
      ...data,
    };
    S.extracurriculars.push(e);
    logActivity("add", `Added activity “${e.name}”`);
    save();
    return e;
  },
  update(id, data) { const e = this.get(id); if (e) Object.assign(e, data); save(); return e; },
  remove(id) { const e = this.get(id); S.extracurriculars = S.extracurriculars.filter((x) => x.id !== id); if (e) logActivity("delete", `Removed activity “${e.name}”`); save(); },
  restore(e) { if (e && !this.get(e.id)) { S.extracurriculars.push(e); save(); } },
  // Activities scheduled to happen on a given date (by weekday). Empty days[]
  // means it happens every day.
  onDate(dateStr) {
    const wd = parseDate(dateStr).getDay();
    return S.extracurriculars.filter((e) => !e.days || e.days.length === 0 || e.days.includes(wd));
  },
};

/* ── focus sessions ── */
export function logFocus(minutes) {
  if (minutes < 1) return;
  S.sessions.push({ date: todayStr(), minutes });
  logActivity("focus", `Focused for ${minutes} minutes`);
  save();
}
export function minutesOn(dateStr) { return S.sessions.filter((s) => s.date === dateStr).reduce((a, s) => a + s.minutes, 0); }
export function hoursByDay(n = 7) {
  const out = [];
  for (let i = n - 1; i >= 0; i--) { const d = addDaysStr(-i); out.push({ date: d, minutes: minutesOn(d) }); }
  return out;
}
export function completionsByDay(n = 7) {
  const out = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = addDaysStr(-i);
    const count = S.assignments.filter((a) => a.completedAt && todayStr(new Date(a.completedAt)) === d).length;
    out.push({ date: d, count });
  }
  return out;
}
export function completionRate(days = 7) {
  const cutoff = Date.now() - days * 86400000;
  const recent = S.assignments.filter((a) => a.createdAt >= cutoff || (a.due && daysBetween(todayStr(), a.due) <= days));
  if (!recent.length) return null;
  return Math.round((recent.filter((a) => a.status === "done").length / recent.length) * 100);
}

/* ── streak: any productive act (completion, focus, check-in) per day ── */
export function productiveOn(dateStr) {
  return minutesOn(dateStr) > 0 ||
    S.checkins.some((c) => c.date === dateStr) ||
    S.assignments.some((a) => a.completedAt && todayStr(new Date(a.completedAt)) === dateStr);
}
export function streak() {
  let n = 0, i = productiveOn(todayStr()) ? 0 : 1;
  for (; i < 400; i++) { if (productiveOn(addDaysStr(-i))) n++; else break; }
  return n;
}

/* ── conversations (Aeven) ── */
export const Convos = {
  list: () => S.conversations,
  get: (id) => S.conversations.find((c) => c.id === id),
  create(title = "New conversation") { const c = { id: uid(), title, ts: Date.now(), messages: [] }; S.conversations.unshift(c); save(); return c; },
  push(id, msg) { const c = this.get(id); if (!c) return; c.messages.push({ ts: Date.now(), ...msg }); c.ts = Date.now(); save(); },
  rename(id, title) { const c = this.get(id); if (c) c.title = title; save(); },
  remove(id) { S.conversations = S.conversations.filter((c) => c.id !== id); save(); },
};

/* ── notes (Organic redesign: first-class Notes screen) ──
 * A note: { id, title, body, courseId, ts (last edit) }. */
export const Notes = {
  list: () => [...(S.notes || [])].sort((a, b) => b.ts - a.ts),
  get: (id) => (S.notes || []).find((n) => n.id === id),
  create(data = {}) {
    if (!S.notes) S.notes = [];
    const n = { id: uid(), title: "Untitled note", body: "", courseId: "", ts: Date.now(), ...data };
    S.notes.unshift(n); save(); return n;
  },
  update(id, data) { const n = this.get(id); if (!n) return; Object.assign(n, data, { ts: Date.now() }); save(); },
  remove(id) { S.notes = (S.notes || []).filter((n) => n.id !== id); save(); },
};

/* ── notifications (generated from live data) ── */
export function buildNotifications() {
  const out = [], t = todayStr();
  const st = S.settings;
  if (st.notifDue) {
    Assignments.overdue().forEach((a) => out.push({ id: `over-${a.id}`, kind: "urgent", icon: "alert", text: `“${a.title}” is overdue`, route: "#/assignments", ts: parseDate(a.due).getTime() }));
    Assignments.dueWithin(1).forEach((a) => out.push({ id: `due-${a.id}-${a.due}`, kind: "warn", icon: "clock", text: `“${a.title}” is due ${a.due === t ? "today" : "tomorrow"}${a.time ? " at " + a.time : ""}`, route: "#/assignments", ts: Date.now() }));
    Assignments.exams().slice(0, 1).forEach((a) => { const d = daysBetween(t, a.due); if (d <= 7 && d > 1) out.push({ id: `exam-${a.id}-${a.due}`, kind: "warn", icon: "flag", text: `${d} days until “${a.title}”`, route: "#/calendar", ts: Date.now() }); });
  }
  if (st.notifWellness && !Wellness.todayCheckin()) out.push({ id: `checkin-${t}`, kind: "info", icon: "heart", text: "You haven't checked in today — how are you feeling?", route: "#/wellness", ts: Date.now() });
  if (st.notifAI) {
    const sk = streak();
    if (sk >= 3 && !productiveOn(t)) out.push({ id: `streak-${t}`, kind: "info", icon: "flame", text: `Your ${sk}-day streak is on the line — one small task keeps it alive.`, route: "#/dashboard", ts: Date.now() });
    const heavy = Assignments.dueWithin(7).length;
    if (heavy >= 5) out.push({ id: `heavy-${t}`, kind: "info", icon: "spark", text: `Heavy week ahead (${heavy} deadlines). Ask Aeven to spread the load.`, route: "#/aeven", ts: Date.now() });
  }
  return out.map((n) => ({ ...n, read: !!S.notifRead[n.id] })).sort((a, b) => Number(a.read) - Number(b.read));
}
export function markNotifRead(id) { S.notifRead[id] = true; save(); }
export function markAllNotifsRead() { buildNotifications().forEach((n) => (S.notifRead[n.id] = true)); save(); }

/* boot for module consumers that import before session resolves.
 * This is the synchronous local copy only — setUserScope() (awaited in
 * main.js's boot()) overlays the real Firestore data once the signed-in
 * user is known. */
loadLocal();
