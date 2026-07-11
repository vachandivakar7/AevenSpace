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
