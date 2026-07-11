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

After deploy you'll have three functions:
- `startClassroomAuth` (callable) — returns the Google consent URL
- `classroomCallback` (HTTP) — receives Google's redirect, stores the token
- `syncClassroom` (callable) — fetches coursework using the stored token

The frontend (`app/js/views/integrations.js`) already calls these — once
deployed and secrets are set, the "Connect Google Classroom" and "Sync now"
buttons work end to end.

## Security notes
- The refresh token is stored at `users/{uid}/private/classroom` and is
  **unreadable by any client** (see `firestore.rules`). Only the functions
  (Admin SDK) can access it.
- All callable functions require an authenticated Firebase user.
- If a token is ever compromised, revoke it at
  [myaccount.google.com/permissions](https://myaccount.google.com/permissions).
