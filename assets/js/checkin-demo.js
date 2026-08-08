/* Demo 02 — the daily check-in.
 *
 * Replays a whole check-in on a loop: the mood sweeps across and lands, the
 * three dials answer themselves, save resolves the card into the day it
 * produced, and the 14-day trend draws alongside.
 *
 * Ported from a standalone prototype. Same three adaptations as demo 01
 * (aeven-demo.js), for the same reasons:
 *
 *   · Gated on an IntersectionObserver — the prototype looped from load, but
 *     this sits below the fold and should not animate to nobody.
 *   · No click-to-restart: inside a page, a stray tap silently resets what
 *     someone is reading.
 *   · Every await re-checks the run token, so halting takes effect at once
 *     rather than after the current timeline drains.
 *
 * The card cross-fades between two faces of different heights, so both are
 * measured up front and the container animates between them. Measuring beats
 * hard-coding: the heights depend on the column width, which is fluid.
 */
(function () {
  "use strict";

  var stage = document.getElementById("checkin-demo");
  if (!stage) return;

  var HOLD_END = 1100;

  var q = function (s) { return stage.querySelector(s); };
  var qa = function (s) { return Array.prototype.slice.call(stage.querySelectorAll(s)); };

  var title = q(".ck-title"), cardMain = q(".ck-card-main"), cardMood = q(".ck-card-mood"),
      faces = q(".ck-faces"), formFace = q(".ck-form"), resultFace = q(".ck-result"),
      chips = qa(".ck-moods .ck-chip"), metrics = qa(".ck-metric"),
      save = q(".ck-save"), check = q(".ck-check"), rows = qa(".ck-row"),
      again = q(".ck-again"), area = q(".ck-area"), line = q(".ck-line"),
      pts = qa(".ck-pt"), tiles = qa(".ck-tile b");

  var REDUCE = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  var LEN = line.getTotalLength ? line.getTotalLength() : 0;
  line.style.strokeDasharray = LEN;

  var H_FORM = 0, H_RESULT = 0, docked = false;
  function measure() {
    resultFace.style.position = "static"; resultFace.style.opacity = "0";
    formFace.style.display = "none";
    H_RESULT = resultFace.offsetHeight;
    formFace.style.display = ""; resultFace.style.position = "absolute"; resultFace.style.opacity = "";
    H_FORM = formFace.offsetHeight;
    faces.style.height = (docked ? H_RESULT : H_FORM) + "px";
  }

  var rt;
  window.addEventListener("resize", function () {
    clearTimeout(rt); rt = setTimeout(measure, 140);
  }, { passive: true });

  var runId = 0;
  function wait(ms) {
    var id = runId;
    return new Promise(function (res, rej) {
      setTimeout(function () { id === runId ? res() : rej("abort"); }, ms);
    });
  }
  function stagger(els, cls, gap, id) {
    els.forEach(function (el, i) {
      setTimeout(function () { if (runId === id) el.classList.add(cls); }, i * gap);
    });
  }
  function countUp(el, to, ms, id) {
    var t0 = performance.now();
    (function tick(now) {
      if (runId !== id) return;
      var p = Math.min(1, (now - t0) / ms);
      var e = 1 - Math.pow(1 - p, 3);
      el.textContent = (to * e).toFixed(1);
      if (p < 1) requestAnimationFrame(tick);
    })(t0);
  }

  function reset() {
    docked = false;
    [title, cardMain, cardMood].forEach(function (e) { e.classList.remove("is-in"); });
    chips.forEach(function (c) { c.classList.remove("is-scan", "is-sel"); });
    qa(".ck-bar").forEach(function (b) { b.classList.remove("is-on", "is-edge"); });
    qa(".ck-mval").forEach(function (v) { v.classList.remove("is-in"); });
    save.classList.remove("is-pressed");
    formFace.classList.remove("is-gone");
    resultFace.classList.remove("is-on");
    check.classList.remove("is-in");
    rows.forEach(function (r) { r.classList.remove("is-in"); });
    again.classList.remove("is-in");
    area.classList.remove("is-in");
    pts.forEach(function (p) { p.classList.remove("is-in"); });
    line.style.transition = "none";
    line.style.strokeDashoffset = LEN;
    tiles.forEach(function (b) { b.textContent = b.dataset.to ? "0.0" : "—"; });
    faces.style.height = H_FORM + "px";
    void stage.offsetWidth;
  }

  function fillMetric(metric, id) {
    var bars = Array.prototype.slice.call(metric.querySelectorAll(".ck-bar"));
    return (async function () {
      for (var i = 0; i < 3; i++) {
        bars[i].classList.add("is-on");
        if (i === 2) bars[i].classList.add("is-edge");
        await wait(115);
      }
      await wait(140);
      if (runId === id) metric.querySelector(".ck-mval").classList.add("is-in");
    })();
  }

  function staticState() {
    reset();
    [title, cardMain, cardMood].forEach(function (e) { e.classList.add("is-in"); });
    chips[3].classList.add("is-sel");
    metrics.forEach(function (m) {
      var bars = Array.prototype.slice.call(m.querySelectorAll(".ck-bar"));
      bars.slice(0, 3).forEach(function (b) { b.classList.add("is-on"); });
      bars[2].classList.add("is-edge");
      m.querySelector(".ck-mval").classList.add("is-in");
    });
    line.style.strokeDashoffset = 0;
    area.classList.add("is-in");
    pts.forEach(function (p) { p.classList.add("is-in"); });
    tiles.forEach(function (b) { b.textContent = b.dataset.to || b.dataset.text; });
    formFace.classList.add("is-gone");
    resultFace.classList.add("is-on");
    faces.style.height = H_RESULT + "px";
    check.classList.add("is-in");
    rows.forEach(function (r) { r.classList.add("is-in"); });
    again.classList.add("is-in");
  }

  function play() {
    var id = ++runId;
    var alive = function () { return id === runId; };
    reset();

    (async function () {
      try {
        await wait(260);
        if (!alive()) return;

        title.classList.add("is-in");
        await wait(110);
        cardMain.classList.add("is-in");
        await wait(110);
        cardMood.classList.add("is-in");
        await wait(340);

        /* the 14-day trend draws itself */
        line.style.transition = "stroke-dashoffset 1.15s cubic-bezier(.4,0,.2,1)";
        line.style.strokeDashoffset = 0;
        setTimeout(function () { if (alive()) area.classList.add("is-in"); }, 380);
        stagger(pts, "is-in", 150, id);
        tiles.forEach(function (b) {
          if (b.dataset.to) countUp(b, parseFloat(b.dataset.to), 900, id);
          else setTimeout(function () { if (alive()) b.textContent = b.dataset.text; }, 500);
        });
        await wait(1000);

        /* mood sweeps and lands */
        for (var i = 0; i < chips.length; i++) {
          chips[i].classList.add("is-scan");
          await wait(120);
          chips[i].classList.remove("is-scan");
        }
        await wait(60);
        chips[3].classList.add("is-sel");
        await wait(520);

        /* the three dials answer themselves */
        for (var m = 0; m < metrics.length; m++) {
          await fillMetric(metrics[m], id);
          await wait(180);
        }
        await wait(420);

        save.classList.add("is-pressed");
        await wait(150);
        save.classList.remove("is-pressed");
        await wait(200);

        /* the card resolves into the plan it produced */
        formFace.classList.add("is-gone");
        docked = true;
        faces.style.height = H_RESULT + "px";
        await wait(280);
        resultFace.classList.add("is-on");
        check.classList.add("is-in");
        await wait(320);
        stagger(rows, "is-in", 120, id);
        await wait(rows.length * 120 + 240);
        again.classList.add("is-in");

        await wait(HOLD_END);
        if (alive()) play();
      } catch (e) {
        /* aborted — a newer run owns the stage, or it scrolled out of view */
      }
    })();
  }

  function halt() { runId++; }

  if (REDUCE) { measure(); staticState(); return; }

  measure();
  // re-measure once webfonts settle: both face heights depend on their line boxes
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(measure);

  if (!("IntersectionObserver" in window)) { play(); return; }
  var io = new IntersectionObserver(function (entries) {
    entries.forEach(function (e) {
      if (e.isIntersecting) { measure(); play(); }
      else halt();
    });
  }, { threshold: 0.3 });
  io.observe(stage);
})();
