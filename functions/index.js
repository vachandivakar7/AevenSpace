/**
 * AevenSpace Cloud Functions — Google Classroom OAuth + assignment sync.
 *
 * FLOW:
 *   1. Browser calls startClassroomAuth() → returns Google's consent URL.
 *   2. User approves at Google → Google redirects to classroomCallback().
 *   3. classroomCallback() exchanges the code for tokens, stores the refresh
 *      token in Firestore under the signed-in user, and closes the popup.
 *   4. Browser calls syncClassroom() → this uses the stored refresh token to
 *      pull the user's coursework and returns normalized assignments.
 *
 * The OAuth CLIENT SECRET lives only here (as function config), never in the
 * browser. All callable functions require an authenticated Firebase user.
 *
 * ── SETUP (do these once; see functions/README.md for details) ──
 *   • Enable Google Classroom API in your Google Cloud project.
 *   • Create an OAuth 2.0 Client ID (type: Web application).
 *   • Add the redirect URI:
 *       https://<region>-aevenspace-76c30.cloudfunctions.net/classroomCallback
 *   • Set the secrets:
 *       firebase functions:secrets:set GOOGLE_OAUTH_CLIENT_ID
 *       firebase functions:secrets:set GOOGLE_OAUTH_CLIENT_SECRET
 */
import { onCall, onRequest, HttpsError } from "firebase-functions/v2/https";
import { beforeUserCreated } from "firebase-functions/v2/identity";
import { defineSecret } from "firebase-functions/params";
import { initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { getAuth } from "firebase-admin/auth";

initializeApp();
const db = getFirestore();

const CLIENT_ID = defineSecret("GOOGLE_OAUTH_CLIENT_ID");
const CLIENT_SECRET = defineSecret("GOOGLE_OAUTH_CLIENT_SECRET");

const REGION = "us-central1";
const REDIRECT_URI = `https://${REGION}-aevenspace-76c30.cloudfunctions.net/classroomCallback`;
const SCOPES = [
  "https://www.googleapis.com/auth/classroom.courses.readonly",
  "https://www.googleapis.com/auth/classroom.coursework.me.readonly",
  "https://www.googleapis.com/auth/classroom.student-submissions.me.readonly",
].join(" ");

/* ── 1. Start OAuth: return Google's consent URL ──
 * We pass the Firebase uid as `state` so the callback knows who's connecting. */
export const startClassroomAuth = onCall({ secrets: [CLIENT_ID] }, (req) => {
  if (!req.auth) throw new HttpsError("unauthenticated", "Sign in first.");
  const params = new URLSearchParams({
    client_id: CLIENT_ID.value(),
    redirect_uri: REDIRECT_URI,
    response_type: "code",
    scope: SCOPES,
    access_type: "offline",       // needed to get a refresh token
    prompt: "consent",            // force refresh-token issuance every time
    state: req.auth.uid,
  });
  return { url: `https://accounts.google.com/o/oauth2/v2/auth?${params}` };
});

/* ── 2. OAuth callback: exchange code → tokens, store refresh token ── */
export const classroomCallback = onRequest(
  { secrets: [CLIENT_ID, CLIENT_SECRET] },
  async (request, response) => {
    const { code, state: uid, error } = request.query;
    if (error) return response.send(closePopup(`Google returned: ${error}`));
    if (!code || !uid) return response.send(closePopup("Missing code or user."));

    try {
      const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          code: String(code),
          client_id: CLIENT_ID.value(),
          client_secret: CLIENT_SECRET.value(),
          redirect_uri: REDIRECT_URI,
          grant_type: "authorization_code",
        }),
      });
      const tokens = await tokenRes.json();
      if (!tokenRes.ok) throw new Error(tokens.error_description || tokens.error || "Token exchange failed");

      // Store the refresh token privately for this user (server-only doc).
      await db.doc(`users/${uid}/private/classroom`).set({
        refresh_token: tokens.refresh_token || null,
        connected_at: Date.now(),
      }, { merge: true });

      response.send(closePopup("Connected. You can close this window."));
    } catch (e) {
      response.send(closePopup(`Connection failed: ${e.message}`));
    }
  }
);

/* ── 3. Sync: use stored refresh token to fetch coursework ── */
export const syncClassroom = onCall(
  { secrets: [CLIENT_ID, CLIENT_SECRET] },
  async (req) => {
    if (!req.auth) throw new HttpsError("unauthenticated", "Sign in first.");
    const uid = req.auth.uid;

    const snap = await db.doc(`users/${uid}/private/classroom`).get();
    const refreshToken = snap.exists ? snap.data().refresh_token : null;
    if (!refreshToken) throw new HttpsError("failed-precondition", "Classroom not connected.");

    // refresh → access token
    const accessToken = await getAccessToken(refreshToken, CLIENT_ID.value(), CLIENT_SECRET.value());

    // list active courses
    const courses = await gapi(accessToken, "https://classroom.googleapis.com/v1/courses?courseStates=ACTIVE");
    const items = [];
    for (const course of courses.courses || []) {
      const work = await gapi(accessToken, `https://classroom.googleapis.com/v1/courses/${course.id}/courseWork`);
      for (const cw of work.courseWork || []) {
        items.push({
          title: cw.title,
          course: course.name,
          due: dueDateOf(cw),          // "YYYY-MM-DD" or null
          points: cw.maxPoints || null,
        });
      }
    }
    return { items };
  }
);

/* ── helpers ── */
async function getAccessToken(refreshToken, clientId, clientSecret) {
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      refresh_token: refreshToken,
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: "refresh_token",
    }),
  });
  const d = await r.json();
  if (!r.ok) throw new HttpsError("internal", d.error_description || "Token refresh failed");
  return d.access_token;
}

async function gapi(accessToken, url) {
  const r = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } });
  const d = await r.json();
  if (!r.ok) throw new HttpsError("internal", d.error?.message || "Classroom API error");
  return d;
}

function dueDateOf(cw) {
  if (!cw.dueDate) return null;
  const { year, month, day } = cw.dueDate;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function closePopup(msg) {
  return `<!doctype html><meta charset="utf-8"><body style="font-family:system-ui;padding:2rem;text-align:center;color:#23223A">
    <p>${msg}</p>
    <script>try{window.opener&&window.opener.postMessage({aeven:"classroom-auth-done"},"*")}catch(e){};setTimeout(()=>window.close(),1200)</script>
  </body>`;
}

/* ── user record sync: Auth account → Firestore data doc ───────────────────
 * The browser only writes a user's data doc after they load the app. A user
 * who signed up but bounced before that (or whose first debounced write was
 * lost) has an Auth account but NO users/{uid}/data/main doc — invisible to
 * the admin dashboard, which lists users by their data docs.
 *
 * These two functions guarantee a doc exists server-side:
 *   • createUserStub  — runs on every new signup (before the account is even
 *                       created), so a record exists from second one.
 *   • backfillUsers   — admin-only callable that walks every existing Auth
 *                       account and stubs any that are missing a doc (a
 *                       one-time repair for accounts created before this). */

/** Minimal, sync-safe stub of a student's store. updatedAt is 0 on purpose:
 * when the real user next loads the app, their local copy (with a real, newer
 * updatedAt) wins the client's timestamp reconciliation, so this stub can
 * NEVER overwrite real data — it only makes the account visible until then. */
function userStub({ uid, email = "", name = "" }) {
  const now = Date.now();
  return {
    profile: { name: name || "", email: email || "", onboarded: false, tourSeen: false },
    settings: {},
    courses: [], assignments: [], checkins: [], sessions: [],
    goals: [], activity: [], conversations: [], extracurriculars: [],
    meta: { createdAt: now, lastActive: now, stubbedByServer: true },
    updatedAt: 0, // ← keeps the client's real copy authoritative on next load
  };
}

/** Write a stub only if no data doc exists yet (never clobber real data). */
async function ensureUserDoc({ uid, email, name }) {
  const ref = db.doc(`users/${uid}/data/main`);
  const snap = await ref.get();
  if (snap.exists) return false;
  await ref.set(userStub({ uid, email, name }));
  return true;
}

/* Runs before each account is created — stubs the data doc immediately so a
 * brand-new signup is visible in the admin dashboard even if they never finish
 * loading the app. Blocking function; keep it fast and never throw on our own
 * bookkeeping (a thrown error would abort the signup). */
export const createUserStub = beforeUserCreated(async (event) => {
  const u = event.data;
  if (u?.uid) {
    try {
      await ensureUserDoc({ uid: u.uid, email: u.email || "", name: u.displayName || "" });
    } catch (e) {
      console.error("[createUserStub] failed for", u.uid, e);
      // swallow — never block a real signup over our own record-keeping
    }
  }
  return {}; // allow the signup to proceed
});

/* Admin-only one-time repair: stub a data doc for every existing Auth account
 * that doesn't have one yet. Call it from the admin dashboard (or once via the
 * console). Requires the caller to be an admin (admins/{uid} must exist). */
export const backfillUsers = onCall(async (req) => {
  if (!req.auth) throw new HttpsError("unauthenticated", "Sign in first.");
  const adminSnap = await db.doc(`admins/${req.auth.uid}`).get();
  if (!adminSnap.exists) throw new HttpsError("permission-denied", "Admins only.");

  const auth = getAuth();
  let created = 0, checked = 0, pageToken;
  do {
    const page = await auth.listUsers(1000, pageToken);
    for (const u of page.users) {
      checked++;
      try {
        if (await ensureUserDoc({ uid: u.uid, email: u.email || "", name: u.displayName || "" })) created++;
      } catch (e) {
        console.error("[backfillUsers] failed for", u.uid, e);
      }
    }
    pageToken = page.pageToken;
  } while (pageToken);

  return { checked, created };
});
