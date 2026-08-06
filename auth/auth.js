/**
 * AevenSpace — shared authentication logic
 * One place for every auth action, validation rule, error message and
 * small UI helper, so signin.html and signup.html stay thin and DRY.
 */
import {
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  updateProfile,
  sendPasswordResetEmail,
  signInWithPopup,
  GoogleAuthProvider,
  getAdditionalUserInfo,
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-auth.js";
import { auth, isConfigured } from "./firebase-config.js";
import * as attempts from "./rate-limit.js";

/* Where to send the user after a successful sign-in / sign-up. */
export const REDIRECT_AFTER_AUTH = "/app";

/* Flag a brand-new account so the app can run first-sign-up-only setup (e.g.
 * pick a random starting theme) on its next boot. Read + cleared in main.js. */
export function markNewSignup() {
  try { localStorage.setItem("aeven:newSignup", "1"); } catch {}
}

/* ── Friendly error messages ─────────────────────────────── */
const ERROR_MESSAGES = {
  "auth/not-configured":
    "Authentication isn't connected yet — add your Firebase keys in auth/firebase-config.js.",
  "auth/invalid-email": "That email address doesn't look right.",
  "auth/user-disabled": "This account has been disabled.",
  "auth/user-not-found": "No account found with that email.",
  "auth/wrong-password": "Incorrect email or password.",
  "auth/invalid-credential": "Incorrect email or password.",
  "auth/email-already-in-use": "An account with this email already exists.",
  "auth/weak-password": "Please choose a stronger password (at least 6 characters).",
  "auth/missing-password": "Please enter your password.",
  "auth/too-many-requests": "Too many attempts. Please wait a moment and try again.",
  "auth/network-request-failed": "Network error — check your connection and try again.",
  "auth/popup-closed-by-user": "Sign-in was cancelled.",
  "auth/cancelled-popup-request": "Sign-in was cancelled.",
  "auth/popup-blocked": "Your browser blocked the popup — allow popups and try again.",
  "auth/account-exists-with-different-credential":
    "You already have an account using a different sign-in method.",
  "auth/operation-not-allowed": "This sign-in method isn't enabled for the project yet.",
  "auth/unknown-provider": "That sign-in provider isn't available.",
};

export function friendlyError(err) {
  const code = err && err.code ? err.code : "";
  // Already written for a human, and carries the wait — don't rewrite it.
  if (code === "auth/rate-limited") return err.message;
  if (ERROR_MESSAGES[code]) return ERROR_MESSAGES[code];
  const raw = (err && err.message) || "";
  return raw.replace(/^Firebase:\s*/, "").replace(/\s*\(auth\/[^)]+\)\.?$/, "") ||
    "Something went wrong. Please try again.";
}

/* ── Validation ──────────────────────────────────────────── */
export const isEmail = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v).trim());

export function validateSignIn({ email, password }) {
  if (!email || !password) return "Please fill in all fields.";
  if (!isEmail(email)) return "Please enter a valid email address.";
  return null;
}

export function validateSignUp({ name, email, password, confirm }) {
  if (!name || !email || !password || !confirm) return "Please fill in all fields.";
  if (name.trim().length < 2) return "Please enter your full name.";
  if (!isEmail(email)) return "Please enter a valid email address.";
  if (password.length < 6) return "Password must be at least 6 characters.";
  if (password !== confirm) return "Passwords don't match.";
  return null;
}

/* ── Attempt limiting ────────────────────────────────────────
 * Every action below is metered before it reaches Firebase. rate-limit.js holds
 * the ceilings and is candid about what a browser-side limiter can and cannot
 * promise; the short version is that Firebase enforces the real ceiling and
 * this stops the ordinary runaway before it gets there. */
const LIMIT_HEADLINE = {
  signin: "Too many sign-in attempts.",
  signup: "Too many sign-up attempts.",
  reset: "Too many reset emails requested.",
  provider: "Too many sign-in attempts.",
};

/* Popup outcomes that never became a request — the user closed the window or
   the browser refused to open it. Neither is an attempt at anything. */
const POPUP_ABORTS = new Set([
  "auth/popup-closed-by-user",
  "auth/cancelled-popup-request",
  "auth/popup-blocked",
  "auth/user-cancelled",
]);

function rateLimitError(action, hit) {
  const err = new Error(
    `${LIMIT_HEADLINE[action] || "Too many attempts."} Try again in ${formatWait(hit.retryAfter)}.`
  );
  err.code = "auth/rate-limited";
  err.action = action;
  err.resetAt = hit.resetAt;
  return err;
}

/* Throws if the allowance is spent; otherwise books this try and returns. */
function meter(action, id) {
  const hit = attempts.check(action, id);
  if (hit) throw rateLimitError(action, hit);
  attempts.record(action, id);
}

/* Firebase throttled us server-side. Spend the local allowance to match, so the
   next tap doesn't burn another request finding out, and hand back the same
   counting-down error a local limit would have produced. */
function adopt(action, id, err) {
  if (err && err.code === "auth/too-many-requests") {
    attempts.penalize(action, id);
    const hit = attempts.check(action, id);
    if (hit) return rateLimitError(action, hit);
  }
  return err;
}

/* ── Auth actions ────────────────────────────────────────── */
function ensureReady() {
  if (!isConfigured || !auth) throw { code: "auth/not-configured" };
}

export async function emailSignIn(email, password) {
  ensureReady();
  const id = email.trim();
  meter("signin", id);
  try {
    const cred = await signInWithEmailAndPassword(auth, id, password);
    attempts.clear("signin", id);
    return cred;
  } catch (err) {
    throw adopt("signin", id, err);
  }
}

export async function emailSignUp(name, email, password) {
  ensureReady();
  const id = email.trim();
  meter("signup", id);
  let cred;
  try {
    cred = await createUserWithEmailAndPassword(auth, id, password);
  } catch (err) {
    throw adopt("signup", id, err);
  }
  attempts.clear("signup", id);
  if (name) await updateProfile(cred.user, { displayName: name.trim() });
  return cred;
}

const PROVIDER_FACTORIES = {
  google: () => new GoogleAuthProvider(),
};

export async function providerSignIn(key) {
  ensureReady();
  const make = PROVIDER_FACTORIES[key];
  if (!make) throw { code: "auth/unknown-provider" };
  meter("provider", key);
  try {
    return await signInWithPopup(auth, make());
  } catch (err) {
    if (POPUP_ABORTS.has(err && err.code)) attempts.refund("provider", key);
    throw adopt("provider", key, err);
  }
}

export async function resetPassword(email) {
  ensureReady();
  if (!isEmail(email)) throw { code: "auth/invalid-email" };
  const id = email.trim();
  meter("reset", id);
  try {
    // No clear() on success: each mail sent is the thing being limited.
    return await sendPasswordResetEmail(auth, id);
  } catch (err) {
    throw adopt("reset", id, err);
  }
}

/* ── Shared UI helpers ───────────────────────────────────── */
export function setLoading(el, loading) {
  if (!el) return;
  el.classList.toggle("is-loading", loading);
  if ("disabled" in el) el.disabled = loading;
}

export function showError(el, message, kind = "error") {
  if (!el) return;
  // Anything worth saying outranks a ticking countdown, so hand the banner over
  // — the control it locked stays locked until the clock actually runs out.
  releaseBanner(el);
  paintBanner(el, message, kind);
}

function paintBanner(el, message, kind = "error") {
  el.textContent = message;
  el.classList.remove("as-error", "as-success");
  el.classList.add(kind === "success" ? "as-success" : "as-error", "show");
}

export function clearError(el) {
  // A running countdown owns the banner — typing in the form shouldn't wipe the
  // one message that explains why the button is disabled.
  if (!el || el.hasAttribute("data-locked")) return;
  el.textContent = "";
  el.classList.remove("show", "as-error", "as-success");
}

/* ── Rate-limit UI ───────────────────────────────────────────
 * "Try again later" goes stale while the user sits there reading it, so the
 * banner counts down and whatever it locked comes back on its own.
 *
 * Owning the banner and holding the lock are separate: a password-reset
 * confirmation can take the text while the sign-in button stays disabled for
 * the rest of its wait. */
let countdown = null; // { timer, banner, targets, owns }

function formatWait(seconds) {
  const s = Math.max(0, Math.ceil(seconds));
  if (s < 60) return `${s} second${s === 1 ? "" : "s"}`;
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/* Elements, a NodeList, or nothing — callers lock one button or a row of them. */
function toList(t) {
  if (!t) return [];
  return typeof t.length === "number" && !t.tagName ? Array.from(t) : [t];
}

/* Give up the banner text (but not the lock) when another message arrives. */
function releaseBanner(el) {
  if (!countdown || !countdown.owns || countdown.banner !== el) return;
  countdown.owns = false;
  el.removeAttribute("data-locked");
}

function stopCountdown() {
  if (!countdown) return;
  clearInterval(countdown.timer);
  if (countdown.banner) countdown.banner.removeAttribute("data-locked");
  countdown.targets.forEach((el) => { if ("disabled" in el) el.disabled = false; });
  countdown = null;
}

function startCountdown(banner, targets, headline, resetAt) {
  stopCountdown();
  const els = toList(targets).filter(Boolean);
  els.forEach((el) => { if ("disabled" in el) el.disabled = true; });
  if (banner) banner.setAttribute("data-locked", "");

  const paint = () => {
    const owns = countdown && countdown.owns;
    const left = (resetAt - Date.now()) / 1000;
    if (left <= 0) {
      stopCountdown(); // drops the lock first, so clearError can do its job
      if (owns) clearError(banner);
      return;
    }
    // paintBanner, not showError: writing our own tick shouldn't release us.
    if (owns && banner) paintBanner(banner, `${headline} Try again in ${formatWait(left)}.`);
  };

  countdown = { timer: setInterval(paint, 1000), banner, targets: els, owns: !!banner };
  paint();
}

/**
 * Show an auth failure. Ordinary errors land in the banner as before; a
 * rate-limit rejection additionally disables `lockTargets` and counts the wait
 * down in place, releasing them when it expires.
 *
 * Call it AFTER any setLoading(el, false), which would otherwise re-enable the
 * very control this just locked.
 *
 * @param {HTMLElement} banner       banner element for messages
 * @param {*} err                    the thrown error
 * @param {HTMLElement|NodeList} [lockTargets]  control(s) to hold until it lifts
 */
export function reportAuthError(banner, err, lockTargets) {
  if (err && err.code === "auth/rate-limited" && err.resetAt > Date.now()) {
    startCountdown(banner, lockTargets, LIMIT_HEADLINE[err.action] || "Too many attempts.", err.resetAt);
    return;
  }
  // Deliberately not cancelling a running countdown: a failure over here (a
  // blocked popup, say) is no reason to hand back an allowance over there.
  showError(banner, friendlyError(err));
}

export function redirect() {
  window.location.href = REDIRECT_AFTER_AUTH;
}

/* Password show/hide toggles — wires every [data-pw-toggle] button. */
export function initPasswordToggles() {
  document.querySelectorAll("[data-pw-toggle]").forEach((btn) => {
    const input = document.getElementById(btn.dataset.pwToggle);
    if (!input) return;
    btn.addEventListener("click", () => {
      const show = input.type === "password";
      input.type = show ? "text" : "password";
      btn.classList.toggle("revealed", show);
      btn.setAttribute("aria-label", show ? "Hide password" : "Show password");
    });
  });
}

/**
 * Wire the shared social sign-in buttons ([data-provider]).
 * @param {HTMLElement} errorEl  banner element for messages
 */
export function initSocialButtons(errorEl) {
  const buttons = document.querySelectorAll("[data-provider]");
  const setBusy = (btn, busy) => {
    buttons.forEach((b) => (b.disabled = busy));
    setLoading(btn, busy);
  };
  buttons.forEach((btn) => {
    btn.addEventListener("click", async () => {
      clearError(errorEl);
      setBusy(btn, true);
      try {
        const cred = await providerSignIn(btn.dataset.provider);
        // Google sign-in doubles as sign-up — only flag genuinely new accounts.
        if (getAdditionalUserInfo(cred)?.isNewUser) markNewSignup();
        redirect(); // leave them busy: the page is already on its way out
      } catch (err) {
        // Clear busy before reporting — a rate-limited error re-locks them, and
        // the old `finally` would have undone that a moment later.
        setBusy(btn, false);
        reportAuthError(errorEl, err, buttons);
      }
    });
  });
}
