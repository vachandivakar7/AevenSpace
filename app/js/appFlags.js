/** App-side hooks for the admin platform (admin/index.html).
 *
 *  1. stampUsage()       — records lightweight usage metadata inside the
 *                          user's own store (S.meta): first-seen, last-active,
 *                          active-day map (pruned to 90 days), device info.
 *                          It syncs with the rest of S to Firestore, which is
 *                          what powers the admin dashboard's real analytics.
 *  2. enforceRemoteFlags() — honors admin-set account flags (suspension) and
 *                          app-wide config (maintenance mode, announcements).
 *
 *  Everything here is best-effort and time-boxed: if Firestore is slow or
 *  unreachable, the app boots normally. Demo mode skips the remote checks. */
import { S, save, todayStr } from "./store.js";
import { h } from "./ui.js";

const FB_FS = "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";
const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), ms))]);

/* crude-but-honest device parse — enough for an admin breakdown chart */
function deviceInfo() {
  const ua = navigator.userAgent;
  const browser =
    /Edg\//.test(ua) ? "Edge" : /OPR\//.test(ua) ? "Opera" :
    /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" :
    /Firefox\//.test(ua) ? "Firefox" : "Other";
  const os =
    /Windows/.test(ua) ? "Windows" : /Mac OS X/.test(ua) ? "macOS" :
    /Android/.test(ua) ? "Android" : /iPhone|iPad|iPod/.test(ua) ? "iOS" :
    /Linux/.test(ua) ? "Linux" : "Other";
  const mobile = /Mobi|Android|iPhone|iPad/.test(ua);
  return { browser, os, type: mobile ? "mobile" : "desktop" };
}

/** How this account signs in, from Firebase's own record of it.
 *
 *  providerData is the authoritative list — an account created with a password
 *  and later linked to Google carries both, so this returns every provider
 *  rather than picking one and quietly hiding the other. The admin cares about
 *  the real answer: "google", "password", or "google+password".
 *
 *  Falls back to providerId on the user object for the rare case where
 *  providerData is empty (some anonymous/custom-token flows). */
function authProviders(user) {
  if (!user) return "";
  const ids = (user.providerData || [])
    .map((p) => p && p.providerId)
    .filter(Boolean)
    .map((id) => (id === "google.com" ? "google" : id === "password" ? "password" : id));
  if (!ids.length && user.providerId) return user.providerId === "firebase" ? "" : user.providerId;
  return Array.from(new Set(ids)).sort().join("+");
}

/** Record usage metadata into S.meta (synced to Firestore with the store).
 *  `user` is the Firebase user (null in demo/offline mode). */
export function stampUsage(user) {
  const now = Date.now();
  const m = (S.meta = S.meta || {});
  if (!m.createdAt) m.createdAt = now;
  /* Sign-in method. Recorded on every boot rather than once at creation, so an
     account that later links Google (or drops it) corrects itself instead of
     showing whatever was true on the day it signed up. */
  const providers = authProviders(user);
  if (providers) m.authProviders = providers;
  // Firebase's own creation timestamp beats our first-boot guess when present.
  const created = user && user.metadata && user.metadata.creationTime;
  if (created) { const t = Date.parse(created); if (!isNaN(t)) m.createdAt = t; }
  if (user && typeof user.emailVerified === "boolean") m.emailVerified = user.emailVerified;
  m.lastActive = now;
  m.device = deviceInfo();
  m.lang = navigator.language || "";
  m.activeDays = m.activeDays || {};
  m.activeDays[todayStr()] = true;
  // prune to the last 90 days so the doc never grows unbounded
  const keys = Object.keys(m.activeDays).sort();
  while (keys.length > 90) delete m.activeDays[keys.shift()];
  save();
}

/** Keep `meta.lastActive` fresh while the tab is actually being used.
 *
 *  stampUsage() runs once at boot, so lastActive was really a session-START
 *  time: someone who opened the app two hours ago and never closed the tab
 *  looked identical to someone who left immediately. That is fine for "active
 *  today" but useless for "online now", which the admin dashboard needs.
 *
 *  Cost is the whole design here. Every write is a billed Firestore operation
 *  against the user's own store doc, so this is deliberately stingy:
 *
 *    · one write every 2 minutes at most, never on a timer alone
 *    · only while the tab is VISIBLE — a backgrounded tab is not a person
 *    · only after real interaction since the last beat, so a page left open
 *      on a second monitor stops writing rather than beating forever
 *
 *  Worst case is ~30 writes/hour for someone genuinely working the whole time,
 *  which is negligible next to the writes their actual edits produce. */
const BEAT_MS = 120000;      // 2 minutes between writes at most
let lastBeat = 0;
let interacted = false;

export function startPresence() {
  const mark = () => { interacted = true; };
  // passive: these must never delay a scroll or a keystroke
  ["pointerdown", "keydown", "scroll", "focus"].forEach((ev) =>
    window.addEventListener(ev, mark, { passive: true }));

  const beat = () => {
    if (document.hidden) return;            // not looking at it
    if (!interacted) return;                // open, but idle
    const now = Date.now();
    if (now - lastBeat < BEAT_MS) return;   // too soon
    lastBeat = now;
    interacted = false;                     // require fresh activity for the next one
    const m = (S.meta = S.meta || {});
    m.lastActive = now;
    m.activeDays = m.activeDays || {};
    m.activeDays[todayStr()] = true;
    save();
  };

  setInterval(beat, 30000);
  // Coming back to the tab is itself a signal; beat as soon as it is allowed.
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { interacted = true; beat(); } });
}

/* full-screen blocking notice (suspension / maintenance) */
function blockApp(title, message, { showSignOut = true } = {}) {
  document.getElementById("boot")?.remove();
  const shell = document.getElementById("shell");
  if (shell) shell.style.display = "none";
  document.body.append(
    h("div", { class: "app-blocked" },
      h("div", { class: "app-blocked-card" },
        h("span", { class: "logo-badge", style: "width:52px;height:52px" }),
        h("h1", null, title),
        h("p", null, message),
        showSignOut ? h("button", {
          class: "btn primary",
          onClick: async () => { const { signOutUser } = await import("./session.js"); signOutUser(); },
        }, "Sign out") : null)));
}

/** Check admin-set flags + app config. Returns true if the app may continue. */
export async function enforceRemoteFlags(uid) {
  let fs, db;
  try {
    const { app } = await import("../../auth/firebase-config.js");
    if (!app) return true;
    fs = await import(FB_FS);
    db = fs.getFirestore(app);
  } catch { return true; }

  // 1 — suspension flag on this account (admin-written, user-readable)
  if (uid) {
    try {
      const snap = await withTimeout(fs.getDoc(fs.doc(db, "users", uid, "admin", "flags")), 5000);
      if (snap.exists() && snap.data().suspended) {
        blockApp("Account suspended",
          snap.data().reason || "This account has been suspended. Contact support if you think this is a mistake.");
        return false;
      }
    } catch { /* unreadable/offline → don't lock anyone out */ }
  }

  // 2 — app-wide config: maintenance mode + announcement
  try {
    const snap = await withTimeout(fs.getDoc(fs.doc(db, "config", "app")), 5000);
    if (!snap.exists()) return true;
    const cfg = snap.data();
    window.AEVEN_FLAGS = cfg.flags || {}; // feature flags, for future gating

    if (cfg.maintenance) {
      // admins may pass through maintenance (their own admins/{uid} doc is readable)
      let isAdmin = false;
      if (uid) {
        try { isAdmin = (await withTimeout(fs.getDoc(fs.doc(db, "admins", uid)), 4000)).exists(); } catch {}
      }
      if (!isAdmin) {
        blockApp("Back soon", cfg.maintenanceMessage || "AevenSpace is down for a quick tune-up. Check back shortly!", { showSignOut: false });
        return false;
      }
    }

    // announcement banner — shown once per unique message
    const a = cfg.announcement;
    if (a?.active && a.text && localStorage.getItem("aeven:lastAnnouncement") !== a.text) {
      localStorage.setItem("aeven:lastAnnouncement", a.text);
      const bar = h("div", { class: "app-announce" },
        h("span", null, a.text),
        h("button", { class: "app-announce-x", "aria-label": "Dismiss", onClick: () => bar.remove() }, "✕"));
      document.body.prepend(bar);
    }
  } catch { /* config unreadable → continue normally */ }
  return true;
}
