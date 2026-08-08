/** Install to the home screen, and the "update ready" nudge.
 *
 *  Two jobs, both small:
 *
 *  1. Offer "Add to home screen" when the browser says the app is installable.
 *     Chrome and Edge fire `beforeinstallprompt` and hand over a prompt we can
 *     trigger. Safari fires nothing and has no API — the user has to go through
 *     the Share sheet — so iOS gets a short instruction instead.
 *
 *  2. Tell the user when a new version is waiting, rather than swapping the
 *     JavaScript out from under a session they are in the middle of.
 *
 *  Everything here is self-contained: its own markup, its own styles, injected
 *  at runtime. It touches no existing stylesheet and no existing element, so it
 *  cannot disturb the rest of the app's layout.
 */

const DISMISSED_KEY = "aeven:install:dismissed";
// Long enough that a "not now" is respected, short enough that someone who
// keeps using the app is asked again next term.
const DISMISS_DAYS = 45;

let deferredPrompt = null;

/* ── helpers ─────────────────────────────────────────────────────────── */

const isStandalone = () =>
  window.matchMedia?.("(display-mode: standalone)").matches ||
  window.navigator.standalone === true; // iOS Safari's own flag

const isIOS = () =>
  /iphone|ipad|ipod/i.test(navigator.userAgent) ||
  // iPadOS 13+ reports as a Mac; the touch points give it away.
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

const isSafari = () =>
  /^((?!chrome|android|crios|fxios).)*safari/i.test(navigator.userAgent);

function recentlyDismissed() {
  try {
    const at = Number(localStorage.getItem(DISMISSED_KEY) || 0);
    return at > 0 && Date.now() - at < DISMISS_DAYS * 86400000;
  } catch {
    return false;
  }
}

function remember() {
  try {
    localStorage.setItem(DISMISSED_KEY, String(Date.now()));
  } catch {}
}

function styles() {
  if (document.getElementById("aeven-install-style")) return;
  const style = document.createElement("style");
  style.id = "aeven-install-style";
  style.textContent = `
    .aeven-install {
      position: fixed; left: 50%; transform: translateX(-50%);
      bottom: calc(1rem + env(safe-area-inset-bottom));
      z-index: 900; display: flex; align-items: center; gap: .5rem;
      /* An explicit width, not just a max: a flex row sized to its content
         hands the text whatever the buttons leave over, which on a 390px
         phone is about 170px — enough to wrap "Add AevenSpace to your home
         screen" onto five lines and turn the pill into a blob. */
      width: min(27rem, calc(100vw - 1.5rem));
      box-sizing: border-box;
      padding: .7rem .7rem .7rem 1rem;
      /* A rounded rectangle rather than a full pill: 999px on something two
         lines tall reads as an oval, not a bar. */
      border-radius: 14px;
      background: #2b2721; color: #f5ead8;
      box-shadow: 0 10px 30px rgba(0,0,0,.28);
      font: 500 14px/1.3 Figtree, system-ui, sans-serif;
      animation: aeven-install-in .35s cubic-bezier(.2,.8,.3,1);
    }
    @keyframes aeven-install-in {
      from { opacity: 0; transform: translate(-50%, 12px); }
      to   { opacity: 1; transform: translate(-50%, 0); }
    }
    @media (prefers-reduced-motion: reduce) {
      .aeven-install { animation: none; }
    }
    .aeven-install p { margin: 0; flex: 1 1 auto; min-width: 0; }
    .aeven-install button {
      font: inherit; border: 0; border-radius: 999px; cursor: pointer;
      padding: .45rem .85rem; white-space: nowrap; flex: 0 0 auto;
    }
    .aeven-install .go { background: #f5ead8; color: #2b2721; font-weight: 600; }
    .aeven-install .no {
      background: transparent; color: #f5ead8; opacity: .65; padding: .45rem .5rem;
    }
    .aeven-install .no:hover { opacity: 1; }
  `;
  document.head.appendChild(style);
}

/** A pill at the bottom of the screen. Returns a function that removes it. */
function pill(message, actionLabel, onAction) {
  styles();
  document.querySelector(".aeven-install")?.remove();

  const bar = document.createElement("div");
  bar.className = "aeven-install";
  bar.setAttribute("role", "dialog");
  bar.setAttribute("aria-live", "polite");

  const text = document.createElement("p");
  text.textContent = message;
  bar.appendChild(text);

  const close = () => bar.remove();

  if (actionLabel) {
    const go = document.createElement("button");
    go.className = "go";
    go.type = "button";
    go.textContent = actionLabel;
    go.addEventListener("click", () => onAction(close));
    bar.appendChild(go);
  }

  const dismiss = document.createElement("button");
  dismiss.className = "no";
  dismiss.type = "button";
  dismiss.textContent = "Not now";
  dismiss.setAttribute("aria-label", "Dismiss");
  dismiss.addEventListener("click", () => {
    remember();
    close();
  });
  bar.appendChild(dismiss);

  document.body.appendChild(bar);
  return close;
}

/* ── install ─────────────────────────────────────────────────────────── */

function offerInstall() {
  pill("Add to your home screen", "Add", async (close) => {
    if (!deferredPrompt) return close();
    close();
    deferredPrompt.prompt();
    try {
      const { outcome } = await deferredPrompt.userChoice;
      if (outcome === "dismissed") remember();
    } catch {
      /* the browser withdrew the prompt; nothing to do */
    }
    deferredPrompt = null;
  });
}

function offerIOSInstructions() {
  // Safari has no install API, so the best available move is telling the user
  // where the button is.
  pill("To install: tap Share, then “Add to Home Screen”.", null, () => {});
}

/* ── public ──────────────────────────────────────────────────────────── */

export function initInstallPrompt() {
  if (isStandalone()) return; // already installed

  window.addEventListener("beforeinstallprompt", (event) => {
    // Stop Chrome's own mini-infobar so the app can ask at a sensible moment
    // instead of the instant the page loads.
    event.preventDefault();
    deferredPrompt = event;
    if (!recentlyDismissed()) setTimeout(offerInstall, 20_000);
  });

  window.addEventListener("appinstalled", () => {
    deferredPrompt = null;
    document.querySelector(".aeven-install")?.remove();
  });

  // iOS never fires the event above, so it needs its own path.
  if (isIOS() && isSafari() && !recentlyDismissed()) {
    setTimeout(offerIOSInstructions, 25_000);
  }
}

/** Register the service worker and watch for updates.
 *
 *  Scope is `/app` explicitly. The script lives at /app/sw.js, whose default
 *  scope would be `/app/` — with the trailing slash — and would therefore not
 *  control the app itself, which is served at `/app`. The
 *  `Service-Worker-Allowed: /app` header in vercel.json is what permits the
 *  wider scope, and `/app` is as wide as it gets: the marketing site is out of
 *  reach by the browser's own rules.
 */
export function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  // Service workers need a secure context. isSecureContext is the browser's
  // own answer to that — true for https, and for localhost *and* 127.0.0.1,
  // which a hand-rolled hostname check quietly gets wrong.
  if (!window.isSecureContext) return;

  window.addEventListener("load", async () => {
    try {
      const registration = await navigator.serviceWorker.register("/app/sw.js", {
        scope: "/app",
      });

      registration.addEventListener("updatefound", () => {
        const incoming = registration.installing;
        if (!incoming) return;
        incoming.addEventListener("statechange", () => {
          // "installed" with an existing controller means a NEW version is
          // ready and the current one is still running. Offer the swap rather
          // than forcing it mid-session.
          if (incoming.state === "installed" && navigator.serviceWorker.controller) {
            pill("A new version of AevenSpace is ready.", "Reload", () => {
              incoming.postMessage("skip-waiting");
            });
          }
        });
      });

      let reloading = false;
      navigator.serviceWorker.addEventListener("controllerchange", () => {
        if (reloading) return; // guard against the reload loop this can cause
        reloading = true;
        location.reload();
      });
    } catch (error) {
      // An unavailable service worker costs offline support and nothing else.
      console.warn("[aeven] service worker not registered:", error?.message || error);
    }
  });
}
