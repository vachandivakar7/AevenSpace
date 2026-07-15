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

/* ── Auth actions ────────────────────────────────────────── */
function ensureReady() {
  if (!isConfigured || !auth) throw { code: "auth/not-configured" };
}

export function emailSignIn(email, password) {
  ensureReady();
  return signInWithEmailAndPassword(auth, email.trim(), password);
}

export async function emailSignUp(name, email, password) {
  ensureReady();
  const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
  if (name) await updateProfile(cred.user, { displayName: name.trim() });
  return cred;
}

const PROVIDER_FACTORIES = {
  google: () => new GoogleAuthProvider(),
};

export function providerSignIn(key) {
  ensureReady();
  const make = PROVIDER_FACTORIES[key];
  if (!make) throw { code: "auth/unknown-provider" };
  return signInWithPopup(auth, make());
}

export function resetPassword(email) {
  ensureReady();
  if (!isEmail(email)) throw { code: "auth/invalid-email" };
  return sendPasswordResetEmail(auth, email.trim());
}

/* ── Shared UI helpers ───────────────────────────────────── */
export function setLoading(el, loading) {
  if (!el) return;
  el.classList.toggle("is-loading", loading);
  if ("disabled" in el) el.disabled = loading;
}

export function showError(el, message, kind = "error") {
  if (!el) return;
  el.textContent = message;
  el.classList.remove("as-error", "as-success");
  el.classList.add(kind === "success" ? "as-success" : "as-error", "show");
}

export function clearError(el) {
  if (!el) return;
  el.textContent = "";
  el.classList.remove("show", "as-error", "as-success");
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
  buttons.forEach((btn) => {
    btn.addEventListener("click", async () => {
      clearError(errorEl);
      buttons.forEach((b) => (b.disabled = true));
      setLoading(btn, true);
      try {
        const cred = await providerSignIn(btn.dataset.provider);
        // Google sign-in doubles as sign-up — only flag genuinely new accounts.
        if (getAdditionalUserInfo(cred)?.isNewUser) markNewSignup();
        redirect();
      } catch (err) {
        showError(errorEl, friendlyError(err));
      } finally {
        setLoading(btn, false);
        buttons.forEach((b) => (b.disabled = false));
      }
    });
  });
}
