# Google Calendar setup — one time, ~10 minutes

The integration is already built. It needs one thing: a **Client ID**, which
only you can create because it has to be made from your own Google account.

There is **no client secret** to copy anywhere. AevenSpace uses OAuth 2.0 with
PKCE, which is designed for apps that run in a browser and can't keep secrets.
That means nothing here is confidential, nothing can leak, and there are no
environment variables to configure.

Everything below is free. The Google Calendar API has no cost at any volume a
student app will reach.

---

## 1. Make a project

1. Go to <https://console.cloud.google.com>
2. Click the project dropdown at the top → **New Project**
3. Name it `AevenSpace` → **Create**
4. Wait for the notification, then make sure it's the selected project

## 2. Turn on the Calendar API

1. Left menu → **APIs & Services** → **Library**
2. Search for **Google Calendar API**
3. Click it → **Enable**

## 3. Set up the consent screen

1. **APIs & Services** → **OAuth consent screen**
2. User type: **External** → **Create**
   (*Internal* only exists for Google Workspace orgs, and would limit sign-in
   to your own school's accounts.)
3. Fill in the required fields:
   - App name: `AevenSpace`
   - User support email: your email
   - Developer contact email: your email
4. **Save and continue**
5. On the **Scopes** step, click **Save and continue** — the app requests its
   scopes at sign-in time, so nothing needs listing here
6. On the **Test users** step, click **Add users** and add **your own Gmail
   address**, then **Save and continue**

> **Why test users matter:** while the app is unverified, only addresses listed
> here can sign in — up to 100 of them. Everyone else is blocked. You'll also
> see a *"Google hasn't verified this app"* warning; click **Advanced** →
> **Go to AevenSpace (unsafe)** to continue. That's expected for an unverified
> app, and it's fine for personal use. Publishing to real users means submitting
> for verification, which is free but takes a few days.

## 4. Create the Client ID

1. **APIs & Services** → **Credentials**
2. **Create credentials** → **OAuth client ID**
3. Application type: **Web application**
4. Name: `AevenSpace web`
5. Under **Authorised JavaScript origins**, click **Add URI** for each:
   ```
   https://aevenspace.org
   https://www.aevenspace.org
   http://localhost:8000
   ```
6. Under **Authorised redirect URIs**, click **Add URI** for each:
   ```
   https://aevenspace.org/app
   https://aevenspace.org/app/
   https://www.aevenspace.org/app
   http://localhost:8000/app/index.html
   ```
7. **Create**

Both `/app` and `/app/` are listed on purpose — Google treats a trailing slash
as a different URI, and which one the browser is on depends on how the host
resolves the URL. Registering both removes a whole class of confusing failure.
Drop the `www` entries if the domain doesn't resolve that way; keep the
localhost one to test before deploying. Extra URIs are harmless — Google
matches whichever one the request actually came from — and you can add more
later without breaking anything.

> **The redirect URI must match exactly** — scheme, host, port and path. This is
> the single most common thing to get wrong; a mismatch produces
> `Error 400: redirect_uri_mismatch` at sign-in. AevenSpace sends
> `location.origin + location.pathname`, so:
> - visiting `http://localhost:8000/app/index.html` → register exactly that
> - visiting `https://yoursite.com/app` → register exactly that (no trailing slash)
>
> If you hit the mismatch error, the error page itself shows the URI that was
> sent — copy that string and add it verbatim.

## 5. Paste the Client ID into the code

Copy the Client ID (it looks like
`123456789012-abc...xyz.apps.googleusercontent.com`) and put it in
[`app/js/googleAuth.js`](../app/js/googleAuth.js):

```js
export const CLIENT_ID = "123456789012-abc...xyz.apps.googleusercontent.com";
```

Ignore the client secret Google also shows you. PKCE doesn't use it, and it
should not go in this repo.

That's it. Reload the app → **Integrations** → **Google Calendar** → **Connect**.

---

## What it does once connected

**In.** Pick which calendars to read. Events become assignments, with the
course pulled out of titles like `Essay draft (English 11)`. Google Classroom
publishes each class's coursework to its own calendar, so connecting here
covers Classroom without pasting any secret iCal links.

**Out.** *Push blocks to Google Calendar* writes your study blocks to a separate
calendar named **AevenSpace** in your account, so today's plan shows up on your
phone. Pushing again updates the same events rather than duplicating them, and
*Clear today's* removes them. Turning on *Push blocks to Google Calendar* under
Sync behaviour makes it happen automatically after each sync.

Nothing is ever written to your other calendars.

## Troubleshooting

| What you see | What it means |
|---|---|
| `redirect_uri_mismatch` | Step 4.6 doesn't match the URL you're visiting. The error page shows the exact URI sent — add it verbatim. |
| "Google hasn't verified this app" | Expected while unverified. **Advanced** → **Go to AevenSpace (unsafe)**. |
| `access_denied` | Your account isn't in **Test users** (step 3.6), or you declined at the consent screen. |
| "Google Calendar isn't set up yet" | `CLIENT_ID` in `app/js/googleAuth.js` is still empty. |
| Sign-in works, but no events import | The calendars you ticked may have nothing in the next 120 days. Try **Reconfigure** and tick more. |
| "Google sign-in expired — connect again" | Normal for PKCE apps; refresh tokens for browser clients expire, and an unverified app's expire in 7 days. Reconnect. |
