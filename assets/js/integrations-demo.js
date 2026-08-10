/* Demo 03 — integrations.
 *
 * Replays two sources connecting: Google Calendar goes through its consent
 * dialog, Canvas connects straight through, then a sync sweeps both while the
 * counter and the banner's progress bar follow along.
 *
 * Ported from a standalone prototype with the same three adaptations as demos
 * 01 and 02: gated on an IntersectionObserver so it never animates offscreen,
 * no click-to-restart (a stray tap should not reset what someone is reading),
 * and every await re-checks the run token so halting takes effect at once.
 */
(function () {
  "use strict";

  var stage = document.getElementById("integrations-demo");
  if (!stage) return;

  var MODAL_HOLD = 1500, HOLD_END = 1400;

  var q = function (s) { return stage.querySelector(s); };
  var qa = function (s) { return Array.prototype.slice.call(stage.querySelectorAll(s)); };

  var page = q(".ig-page"), scrim = q(".ig-scrim"),
      rows = qa(".ig-row"), count = q(".ig-count"), dot = q(".ig-dot"),
      bprog = q(".ig-bprog"), banner = q(".ig-banner"), syncall = q(".ig-syncall"),
      syncedNote = q(".ig-synced"), cont = q(".ig-primary");

  var intro = [q(".ig-title"), q(".ig-lede"), banner, q(".ig-eyebrow")];
  var CANVAS = rows[0], GCAL = rows[1];
  var TOTAL = 6; // the copy beside this lists six sources; only two are shown

  var REDUCE = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  var runId = 0;
  function wait(ms) {
    var id = runId;
    return new Promise(function (res, rej) {
      setTimeout(function () { id === runId ? res() : rej("abort"); }, ms);
    });
  }

  function setCount(n) {
    count.textContent = n;
    count.classList.remove("is-pop"); void count.offsetWidth; count.classList.add("is-pop");
    bprog.style.width = (n / TOTAL * 100) + "%";
    if (n > 0) dot.classList.add("is-live");
  }

  /* a press that settles rather than snapping, with a bloom from the centre */
  function tap(el) {
    el.classList.remove("is-tapped"); void el.offsetWidth; el.classList.add("is-tapped");
    var r = document.createElement("span");
    r.className = "ig-ripple";
    el.appendChild(r);
    setTimeout(function () { r.remove(); }, 640);
  }
  function press(el, ms) { tap(el); return wait(ms || 300); }

  /* labels blur out, swap, and ease back — no text popping mid-word */
  function setLabel(btn, html) {
    btn.classList.add("is-swapping");
    return wait(210).then(function () {
      btn.querySelector(".ig-lbl").innerHTML = html;
      btn.classList.remove("is-swapping");
      return wait(200);
    });
  }

  function connectRow(row, n) {
    var cta = row.querySelector(".ig-cta"),
        badge = row.querySelector(".ig-badge"),
        meta = row.querySelector(".ig-meta");
    return (async function () {
      row.classList.add("is-working");
      await setLabel(cta, '<span class="ig-spin"></span>Connecting');
      await wait(950);

      row.classList.remove("is-working");
      row.classList.add("is-done", "is-flash");
      badge.textContent = "CONNECTED";
      badge.classList.add("is-ok", "is-pop");
      cta.classList.add("is-done");
      await setLabel(cta, '<svg viewBox="0 0 24 24"><path d="M5 12.5 10 17.5 19 7"/></svg>Connected');
      setCount(n);
      await wait(320);
      if (meta) meta.classList.add("is-in");
      await wait(300);
      row.classList.remove("is-flash");
    })();
  }

  function reset() {
    intro.forEach(function (e) { e.classList.remove("is-in"); });
    rows.forEach(function (r) {
      r.classList.remove("is-in", "is-working", "is-done", "is-flash");
      var b = r.querySelector(".ig-badge"), c = r.querySelector(".ig-cta"), m = r.querySelector(".ig-meta");
      b.textContent = "NOT CONNECTED"; b.classList.remove("is-ok", "is-pop");
      c.className = "ig-btn ig-cta";
      c.querySelector(".ig-lbl").textContent = "Connect";
      if (m) m.classList.remove("is-in");
    });
    count.textContent = "0"; count.classList.remove("is-pop");
    dot.classList.remove("is-live"); bprog.style.width = "0";
    banner.classList.remove("is-full"); syncedNote.classList.remove("is-in");
    scrim.classList.remove("is-on"); page.classList.remove("is-dim");
    cont.classList.remove("is-tapped", "is-swapping");
    cont.querySelector(".ig-lbl").innerHTML = '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>Continue with Google';
    qa(".ig-ripple").forEach(function (r) { r.remove(); });
    void stage.offsetWidth;
  }

  function staticState() {
    reset();
    intro.forEach(function (e) { e.classList.add("is-in"); });
    rows.forEach(function (r) { r.classList.add("is-in"); });
    [GCAL, CANVAS].forEach(function (row) {
      var b = row.querySelector(".ig-badge"), c = row.querySelector(".ig-cta"), m = row.querySelector(".ig-meta");
      row.classList.add("is-done");
      b.textContent = "CONNECTED"; b.classList.add("is-ok");
      c.classList.add("is-done");
      c.querySelector(".ig-lbl").innerHTML = '<svg viewBox="0 0 24 24"><path d="M5 12.5 10 17.5 19 7"/></svg>Connected';
      if (m) m.classList.add("is-in");
    });
    count.textContent = "2"; dot.classList.add("is-live");
    bprog.style.width = (2 / TOTAL * 100) + "%";
    banner.classList.add("is-full"); syncedNote.classList.add("is-in");
  }

  function play() {
    var id = ++runId;
    var alive = function () { return id === runId; };
    reset();

    (async function () {
      try {
        await wait(240);
        if (!alive()) return;

        for (var i = 0; i < intro.length; i++) {
          intro[i].classList.add("is-in");
          await wait(90);
        }
        rows.forEach(function (r, k) {
          setTimeout(function () { if (alive()) r.classList.add("is-in"); }, k * 80);
        });
        await wait(rows.length * 80 + 420);

        /* Google Calendar goes through the consent dialog */
        await press(GCAL.querySelector(".ig-cta"));
        await wait(140);
        page.classList.add("is-dim");
        scrim.classList.add("is-on");
        await wait(MODAL_HOLD);

        await press(cont);
        await setLabel(cont, '<span class="ig-spin"></span>Signing in…');
        await wait(820);
        scrim.classList.remove("is-on");
        page.classList.remove("is-dim");
        await wait(380);

        await connectRow(GCAL, 1);
        await wait(500);

        /* Canvas connects straight through, no dialog */
        await press(CANVAS.querySelector(".ig-cta"));
        await wait(120);
        await connectRow(CANVAS, 2);
        await wait(520);

        /* a sync sweeps both connected sources */
        await press(syncall);
        [CANVAS, GCAL].forEach(function (r) {
          r.classList.remove("is-flash"); void r.offsetWidth; r.classList.add("is-flash");
        });
        banner.classList.add("is-full");
        await wait(700);
        syncedNote.classList.add("is-in");

        await wait(HOLD_END);
        if (alive()) play();
      } catch (e) {
        /* aborted — a newer run owns the stage, or it scrolled out of view */
      }
    })();
  }

  function halt() { runId++; }

  if (REDUCE) { staticState(); return; }

  if (!("IntersectionObserver" in window)) { play(); return; }
  var io = new IntersectionObserver(function (entries) {
    entries.forEach(function (e) {
      if (e.isIntersecting) play();
      else halt();
    });
  }, { threshold: 0.3 });
  io.observe(stage);
})();
