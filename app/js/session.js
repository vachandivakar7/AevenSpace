/**
 * AevenSpace — session guard
 * All Firebase access is via dynamic import inside try/catch, so the app
 * still boots in demo mode when offline or when keys aren't configured.
 */

const FB_AUTH = "https://www.gstatic.com/firebasejs/10.12.5/firebase-auth.js";

export async function initSession() {
  // explicit demo mode: /app/index.html?demo — everything runs on local data
  if (new URLSearchParams(location.search).has("demo")) return { demo: true, user: null };
  try {
    const { isConfigured, auth } = await import("../../auth/firebase-config.js");
    if (!isConfigured || !auth) return { demo: true, user: null };
    const { onAuthStateChanged } = await import(FB_AUTH);
    // Never block boot forever on a slow/unreachable Firebase — fall back to
    // demo mode after 8s instead of leaving the page blank indefinitely.
    const user = await Promise.race([
      new Promise((res) => { const off = onAuthStateChanged(auth, (u) => { off(); res(u); }); }),
      new Promise((_, rej) => setTimeout(() => rej(new Error("Firebase auth check timed out")), 8000)),
    ]);
    if (!user) { location.replace("../auth/signin.html"); return { redirect: true }; }
    return { demo: false, user };
  } catch (e) {
    console.warn("[aeven] running in demo mode:", e?.message || e);
    return { demo: true, user: null, offline: true };
  }
}

export async function signOutUser() {
  try {
    const { auth } = await import("../../auth/firebase-config.js");
    const { signOut } = await import(FB_AUTH);
    if (auth) await signOut(auth);
  } catch {}
  location.href = "../auth/signin.html";
}

export async function saveDisplayName(name) {
  try {
    const { auth } = await import("../../auth/firebase-config.js");
    if (!auth?.currentUser) return false;
    const { updateProfile } = await import(FB_AUTH);
    await updateProfile(auth.currentUser, { displayName: name });
    return true;
  } catch { return false; }
}

/** Change password with reauthentication. Throws friendly Error on failure. */
export async function changePassword(currentPw, newPw) {
  const { auth } = await import("../../auth/firebase-config.js");
  if (!auth?.currentUser) throw new Error("Password change needs a signed-in account (demo mode is local only).");
  const { EmailAuthProvider, reauthenticateWithCredential, updatePassword } = await import(FB_AUTH);
  const { friendlyError } = await import("../../auth/auth.js");
  try {
    const cred = EmailAuthProvider.credential(auth.currentUser.email, currentPw);
    await reauthenticateWithCredential(auth.currentUser, cred);
    await updatePassword(auth.currentUser, newPw);
  } catch (e) { throw new Error(friendlyError(e)); }
}
