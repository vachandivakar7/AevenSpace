# AevenSpace — Google Classroom sync (Cloud Functions)

Real OAuth backend for pulling Google Classroom coursework into AevenSpace.
The OAuth client secret lives only in the functions (never in the browser).

## One-time setup

### 1. Upgrade Firebase to Blaze
Cloud Functions need outbound network access, which requires the **Blaze
(pay-as-you-go)** plan. Firebase console → your project → upgrade to Blaze.
A card is required, but the free tier covers small usage (likely $0/month).

### 2. Enable the Classroom API + create OAuth credentials
1. Go to [Google Cloud Console](https://console.cloud.google.com/) → select
   project **aevenspace-76c30**.
2. **APIs & Services → Library →** enable **Google Classroom API**.
3. **APIs & Services → OAuth consent screen:** configure it (External),
   add your email as a **test user**, and add these scopes:
   - `.../auth/classroom.courses.readonly`
   - `.../auth/classroom.coursework.me.readonly`
   - `.../auth/classroom.student-submissions.me.readonly`
4. **APIs & Services → Credentials → Create Credentials → OAuth client ID →
   Web application.** Under **Authorized redirect URIs**, add:
   ```
   https://us-central1-aevenspace-76c30.cloudfunctions.net/classroomCallback
   ```
   Copy the **Client ID** and **Client secret**.

### 3. Install tooling & set secrets
```bash
npm install -g firebase-tools
firebase login
cd /Users/vachu/AevenSpace

# store the OAuth credentials as function secrets (encrypted, never in code)
firebase functions:secrets:set GOOGLE_OAUTH_CLIENT_ID       # paste Client ID
firebase functions:secrets:set GOOGLE_OAUTH_CLIENT_SECRET   # paste Client secret

# install function deps
cd functions && npm install && cd ..
```

### 4. Deploy
```bash
firebase deploy --only functions,firestore:rules
```

After deploy you'll have these functions:
- `startClassroomAuth` (callable) — returns the Google consent URL
- `classroomCallback` (HTTP) — receives Google's redirect, stores the token
- `syncClassroom` (callable) — fetches coursework using the stored token
- `createUserStub` (Auth blocking) — stubs a Firestore data doc the moment a
  new account is created, so every signup is visible in the admin dashboard
- `backfillUsers` (callable, admin-only) — one-time repair that stubs a data
  doc for every existing Auth account that doesn't have one

The frontend (`app/js/views/integrations.js`) already calls the Classroom
functions — once deployed and secrets are set, the "Connect Google Classroom"
and "Sync now" buttons work end to end.

## User-record sync (admin visibility)

The browser only writes a user's `users/{uid}/data/main` doc after they load
the app. A user who signs up but bounces first has an Auth account with **no
data doc** — invisible to the admin dashboard, which lists users by their data
docs. Two functions close that gap:

- **`backfillUsers`** — the reliable one for fixing existing accounts. It uses
  the standard Admin SDK (`auth.listUsers`), so it needs **no** special setup
  beyond Blaze. Run it once from the admin dashboard: **Users tab → "Sync from
  Auth"**. It stubs any missing docs and reports how many it created. The stub
  has `updatedAt: 0`, so when the real user next loads the app their actual
  data always wins the client's timestamp reconciliation — the stub can never
  overwrite real data.

- **`createUserStub`** — a **blocking** `beforeUserCreated` trigger that stubs
  the doc at signup time (belt-and-suspenders on top of the client-side
  immediate-write fix). ⚠️ **Blocking Auth triggers require Identity Platform**
  to be enabled on the project (Firebase console → Authentication → Settings →
  "Upgrade to Firebase Authentication with Identity Platform" — still free at
  small scale). If you don't want to enable it, simply **don't deploy this
  function** — `backfillUsers` + the client fix already cover the problem.
  To deploy only the safe subset:
  ```bash
  firebase deploy --only functions:backfillUsers,functions:startClassroomAuth,functions:classroomCallback,functions:syncClassroom
  ```

## Security notes
- The refresh token is stored at `users/{uid}/private/classroom` and is
  **unreadable by any client** (see `firestore.rules`). Only the functions
  (Admin SDK) can access it.
- All callable functions require an authenticated Firebase user.
- If a token is ever compromised, revoke it at
  [myaccount.google.com/permissions](https://myaccount.google.com/permissions).
