/* Page-view beacon.
 *
 * Sends one small POST per page view to /api/hit, which counts it into a
 * daily aggregate. There is no cookie, no stored identifier and no attempt to
 * recognise anyone across visits — see api/hit.js for what is actually kept.
 *
 * `first` is the only per-person signal, and it is deliberately the weakest
 * one available: a sessionStorage flag that dies with the tab. It is sent as a
 * boolean, never as an id, so the server can count "sessions today" without
 * ever holding something that points back at a person.
 *
 * sendBeacon is used where available because it survives the page being
 * closed, which is exactly when a bounce would otherwise go unrecorded. It
 * also never blocks navigation. fetch with keepalive is the fallback.
 *
 * Everything here is wrapped so a failure is silent: a page must not break
 * because a counter did not increment.
 */
(function () {
  "use strict";
  try {
    // Respect the browser's own do-not-track signal, even though this
    // collects nothing personal. It costs one number and it is the honest
    // reading of the request.
    var dnt = navigator.doNotTrack || window.doNotTrack;
    if (dnt === "1" || dnt === "yes") return;

    // Never count the author browsing their own site locally.
    if (location.hostname === "localhost" || location.hostname === "127.0.0.1") return;

    var KEY = "aeven:seen";
    var first = false;
    try {
      if (!sessionStorage.getItem(KEY)) { sessionStorage.setItem(KEY, "1"); first = true; }
    } catch (e) {
      /* private mode: no flag, so this hit simply is not counted as a new
         session. Views still count. */
    }

    var payload = JSON.stringify({
      p: location.pathname,
      r: document.referrer || "",
      first: first
    });

    var sent = false;
    if (navigator.sendBeacon) {
      // Blob rather than a bare string so the Content-Type is right; without
      // it the body arrives as text/plain and the function cannot parse it.
      try {
        sent = navigator.sendBeacon("/api/hit", new Blob([payload], { type: "application/json" }));
      } catch (e) { sent = false; }
    }
    if (!sent) {
      fetch("/api/hit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: payload,
        keepalive: true
      }).catch(function () {});
    }
  } catch (e) { /* analytics must never surface an error to a visitor */ }
})();
