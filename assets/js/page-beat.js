/* Page-transition beat.
 *
 * The landing pages are separate documents, so moving between them is a real
 * browser navigation with a real gap — request, parse, paint. This covers that
 * gap with the brand mark beating once, the same mark and rhythm as the app's
 * boot splash and its rail transitions, so moving anywhere across AevenSpace
 * feels like one act.
 *
 * This does not contradict motion.js's "the landing pages hold still": that is
 * about content — no entrances, no scroll-linked drift, nothing moving while
 * you read. This only ever runs between pages, and never on the page you are
 * looking at.
 *
 * Two halves:
 *   OUT — intercept a same-origin link click, show the beat, then navigate.
 *   IN  — on arrival, fade the beat away over the loaded page.
 *
 * Deliberately conservative about what it intercepts. Anything that is not a
 * plain left-click navigation to another page of this site — new tab, download,
 * hash jump, mailto, modifier key — is left completely alone.
 *
 * The overlay is inert: aria-hidden, pointer-events:none, and it never blocks
 * the navigation it is decorating. If the page takes longer than the animation,
 * the beat simply holds until the browser swaps documents.
 */
(function () {
  "use strict";

  var root = document.documentElement;

  /* Honour reduced motion — a full-screen flash is exactly what that setting
     is asking us not to do. Bail before anything is wired up. */
  var mq = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)");
  if (mq && mq.matches) return;

  /* Back/forward restores from bfcache with the outgoing beat still painted.
     Clear it on show, or the page comes back under a stuck overlay. */
  window.addEventListener("pageshow", function (e) {
    if (e.persisted) removeBeat();
  });

  function removeBeat() {
    var el = document.getElementById("page-beat");
    if (el && el.parentNode) el.parentNode.removeChild(el);
    root.classList.remove("pb-out");
  }

  function buildBeat(mode) {
    var el = document.createElement("div");
    el.id = "page-beat";
    el.className = "page-beat pb-" + mode;
    el.setAttribute("aria-hidden", "true");
    var mark = document.createElement("span");
    mark.className = "page-beat-mark";
    el.appendChild(mark);
    document.body.appendChild(el);
    return el;
  }

  /* ── IN: fade the beat off the newly loaded page ── */
  function playIn() {
    var el = buildBeat("in");
    el.addEventListener("animationend", function () { removeBeat(); }, { once: true });
    // Fail-safe: if the animation never fires (backgrounded tab, animation
    // disabled downstream), the overlay must not become a permanent lid.
    setTimeout(removeBeat, 1200);
  }

  /* ── OUT: beat, then follow the link ── */
  function isPlainLeftClick(e) {
    return !e.defaultPrevented && e.button === 0 &&
      !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
  }

  function navigable(a) {
    if (!a || !a.href) return false;
    if (a.target && a.target !== "_self") return false;      // new tab/window
    if (a.hasAttribute("download")) return false;
    if (a.hasAttribute("data-legal")) return false;          // opens a modal
    if (a.getAttribute("href").charAt(0) === "#") return false;
    var url;
    try { url = new URL(a.href, location.href); } catch (err) { return false; }
    if (url.origin !== location.origin) return false;        // external
    if (url.protocol !== "http:" && url.protocol !== "https:") return false;
    // same page, or only a hash apart — nothing is loading, so nothing to cover
    if (url.pathname === location.pathname && url.search === location.search) return false;
    return url;
  }

  document.addEventListener("click", function (e) {
    if (!isPlainLeftClick(e)) return;
    var a = e.target.closest && e.target.closest("a[href]");
    if (!a) return;
    var url = navigable(a);
    if (!url) return;

    e.preventDefault();
    root.classList.add("pb-out");
    buildBeat("out");

    // Navigate almost immediately. The wash reaches full opacity in 160ms and
    // the mark is beating from frame one (it no longer fades in, which is what
    // previously hid the beat entirely at this delay), so 180ms is enough to
    // register the transition without adding real latency — the beat carries
    // on over the outgoing page while the browser fetches the next one, and
    // loops if that takes a while.
    //
    // Scheduled unconditionally rather than off animationend, so a dropped
    // animation frame can never strand the click.
    setTimeout(function () { location.href = url.href; }, 180);
  });

  // Paint the arrival beat as early as possible, before first paint where the
  // browser allows it, so the page does not flash bare then get covered.
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", playIn, { once: true });
  } else {
    playIn();
  }
})();
