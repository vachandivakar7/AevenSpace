/* Demo 03 — integrations.
 *
 * Replays connecting a source end to end: Google Calendar goes through the
 * Google consent dialog, Canvas connects straight through without one, and a
 * sync then sweeps both. The count in the banner and the progress rule under
 * it move with the rows, so the "2 of 6" is something you watched happen
 * rather than a number printed on a picture.
 *
 * Ported from a standalone prototype. Same three adaptations as demos 01 and
 * 02 (aeven-demo.js, checkin-demo.js), for the same reasons:
 *
 *   · Gated on an IntersectionObserver — the prototype looped from load, but
 *     this sits far below the fold and should not animate to nobody.
 *   · No click-to-restart: inside a page, a stray tap silently resets what
 *     someone is reading.
 *   · Every await re-checks the run token, so halting takes effect at once
 *     rather than after the current timeline drains.
 *
 * The markup in index.njk is the first frame — six sources, none connected —
 * so the section is legible before this runs, or if it never does.
 */
(function () {
  "use strict";

  var stage = document.getElementById("integrations-demo");
  if (!stage) return;

  var TOTAL = 6;        // sources listed; the banner counts against it
  var MODAL_HOLD = 1500;
  var HOLD_END = 1400;

  var q = function (s) { return stage.querySelector(s); };
  var qa = function (s) { return Array.prototype.slice.call(stage.querySelectorAll(s)); };

  var page = q(".ig-page"), scrim = q(".ig-scrim"),
      rows = qa(".ig-row"), intro = qa(".ig-intro"),
      count = q(".ig-count"), dot = q(".ig-dot"), bprog = q(".ig-bprog"),
      banner = q(".ig-banner"), syncall = q(".ig-syncall"), synced = q(".ig-synced"),
      cont = q(".ig-primary");

  var GCAL = q('[data-ig="gcal"]'), CANVAS = q('[data-ig="canvas"]');
  if (!GCAL || !CANVAS) return;

  var REDUCE = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  var TICK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5 10 17.5 19 7"/></svg>';
  var PLUS = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';
  var CONTINUE = PLUS + "<span>Continue with Google</span>";

  var runId = 0;
  function wait(ms) {
    var id = runId;
    return new Promise(function (res, rej) {
      setTimeout(function () { id === runId ? res() : rej("abort"); }, ms);
    });
  }

  /* A press, then release. Long enough to read as a click at 60fps. */
  function press(el) {
    el.classList.add("is-pressed");
    return wait(150).then(function () { el.classList.remove("is-pressed"); });
  }

  function setCount(n) {
    count.textContent = n;
    count.classList.remove("is-pop");
    void count.offsetWidth;   // restart the pop rather than letting it no-op
    count.classList.add("is-pop");
    bprog.style.width = (n / TOTAL * 100) + "%";
    if (n > 0) dot.classList.add("is-live");
  }

  /* The connect moment itself, shared by both sources: spinner, then the row
     resolves — badge, outlined button, ringed logo, and the line of provenance
     underneath. */
  function connectRow(row, n) {
    var cta = row.querySelector(".ig-cta"),
        badge = row.querySelector(".ig-badge"),
        meta = row.querySelector(".ig-meta");

    row.classList.add("is-working");
    cta.innerHTML = '<span class="ig-spin"></span>Connecting';

    return wait(1100).then(function () {
      row.classList.remove("is-working");
      row.classList.add("is-done", "is-flash");
      badge.textContent = "CONNECTED";
      badge.classList.add("is-ok", "is-pop");
      cta.classList.add("is-done");
      cta.innerHTML = TICK + "Connected";
      setCount(n);
      return wait(320);
    }).then(function () {
      if (meta) meta.classList.add("is-in");
      return wait(300);
    }).then(function () {
      row.classList.remove("is-flash");
    });
  }

  function reset() {
    stage.classList.remove("is-out");
    page.classList.remove("is-dim");
    scrim.classList.remove("is-on");
    intro.forEach(function (e) { e.classList.remove("is-in"); });

    rows.forEach(function (r) {
      r.classList.remove("is-in", "is-working", "is-done", "is-flash");
      var b = r.querySelector(".ig-badge"),
          c = r.querySelector(".ig-cta"),
          m = r.querySelector(".ig-meta");
      b.textContent = "NOT CONNECTED";
      b.classList.remove("is-ok", "is-pop");
      c.classList.remove("is-done", "is-pressed");
      c.textContent = "Connect";
      if (m) m.classList.remove("is-in");
    });

    count.textContent = "0";
    count.classList.remove("is-pop");
    dot.classList.remove("is-live");
    bprog.style.width = "0";
    banner.classList.remove("is-full");
    synced.classList.remove("is-in");
    syncall.classList.remove("is-pressed");
    cont.classList.remove("is-pressed");
    cont.innerHTML = CONTINUE;
    void stage.offsetWidth;
  }

  /* Reduced motion: the finished state, with no path taken to reach it. */
  function staticState() {
    reset();
    intro.forEach(function (e) { e.classList.add("is-in"); });
    rows.forEach(function (r) { r.classList.add("is-in"); });
    [GCAL, CANVAS].forEach(function (row) {
      var b = row.querySelector(".ig-badge"),
          c = row.querySelector(".ig-cta"),
          m = row.querySelector(".ig-meta");
      row.classList.add("is-done");
      b.textContent = "CONNECTED";
      b.classList.add("is-ok");
      c.classList.add("is-done");
      c.innerHTML = TICK + "Connected";
      if (m) m.classList.add("is-in");
    });
    count.textContent = "2";
    dot.classList.add("is-live");
    bprog.style.width = (2 / TOTAL * 100) + "%";
    banner.classList.add("is-full");
    synced.classList.add("is-in");
  }

  function play() {
    var id = ++runId;
    var alive = function () { return id === runId; };
    reset();

    (function () {
      var chain = wait(240);
      var step = function (fn) { chain = chain.then(fn); };

      /* 1 — the page settles */
      intro.forEach(function (el) {
        step(function () { el.classList.add("is-in"); return wait(90); });
      });
      step(function () {
        rows.forEach(function (r, i) {
          setTimeout(function () { if (alive()) r.classList.add("is-in"); }, i * 80);
        });
        return wait(rows.length * 80 + 420);
      });

      /* 2 — Google Calendar, through the consent dialog */
      step(function () { return press(GCAL.querySelector(".ig-cta")); });
      step(function () { return wait(140); });
      step(function () {
        page.classList.add("is-dim");
        scrim.classList.add("is-on");
        return wait(MODAL_HOLD);
      });
      step(function () { return press(cont); });
      step(function () {
        cont.innerHTML = '<span class="ig-spin"></span><span>Signing in…</span>';
        return wait(900);
      });
      step(function () {
        scrim.classList.remove("is-on");
        page.classList.remove("is-dim");
        return wait(380);
      });
      step(function () { return connectRow(GCAL, 1); });
      step(function () { return wait(500); });

      /* 3 — Canvas connects straight through, no dialog */
      step(function () { return press(CANVAS.querySelector(".ig-cta")); });
      step(function () { return wait(120); });
      step(function () { return connectRow(CANVAS, 2); });
      step(function () { return wait(520); });

      /* 4 — a sync sweeps both connected sources */
      step(function () { return press(syncall); });
      step(function () {
        [CANVAS, GCAL].forEach(function (r) {
          r.classList.remove("is-flash");
          void r.offsetWidth;
          r.classList.add("is-flash");
        });
        banner.classList.add("is-full");
        return wait(700);
      });
      step(function () {
        synced.classList.add("is-in");
        return wait(HOLD_END);
      });

      /* 5 — cross-fade rather than snapping six rows back to disconnected */
      step(function () { stage.classList.add("is-out"); return wait(430); });
      step(function () { if (alive()) play(); });

      chain["catch"](function () {
        /* aborted — a newer run owns the stage, or it scrolled out of view */
      });
    })();
  }

  function halt() { runId++; stage.classList.remove("is-out"); }

  if (REDUCE) { staticState(); return; }

  if (!("IntersectionObserver" in window)) { play(); return; }
  var io = new IntersectionObserver(function (entries) {
    entries.forEach(function (e) {
      if (e.isIntersecting) play();
      else halt();
    });
  }, { threshold: 0.25 });
  io.observe(stage);
})();
