/* Demo 04 — your day.
 *
 * Replays a planned day being accepted and then re-tuned. Each block is kept
 * and cools from green to grey while the rail fills behind it; then "Lighter"
 * is chosen and the whole screen answers at once — dials soften, blocks
 * shorten, the third lifts out and lands in the moved-off list, and the
 * reasons, load and focus restate themselves.
 *
 * That simultaneous answer is the demo: it is the only one of the four that
 * shows the plan REACTING rather than simply existing.
 *
 * Ported from a standalone prototype with the same three adaptations as demos
 * 01-03: gated on an IntersectionObserver, no click-to-restart, and every
 * await re-checks the run token so a halt lands immediately.
 */
(function () {
  "use strict";

  var stage = document.getElementById("day-demo");
  if (!stage) return;

  var HOLD_END = 1500;

  var q = function (s) { return stage.querySelector(s); };
  var qa = function (s) { return Array.prototype.slice.call(stage.querySelectorAll(s)); };

  var risers = [q(".dy-top"), q(".dy-panel"), q(".dy-daycol"), q(".dy-sidecol")],
      slots = qa(".dy-slot"), slot3 = slots[2],
      rail = q(".dy-railfill"),
      thumb = q(".dy-segthumb"), segBtns = qa(".dy-seg button"),
      dials = qa(".dy-dial"), reasons = qa(".dy-reason"),
      focusEl = q(".dy-focus"), lbars = qa(".dy-lb"), loadnote = q(".dy-loadnote"),
      blockCount = q(".dy-blockcount"), movedNew = q(".dy-moved-new"),
      movedCount = q(".dy-movedcount");

  var REDUCE = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  var LIGHTER = {
    reasons: [
      "You said lighter, so the day drops to two blocks with more room around them.",
      "Blocks are 15 minutes — small enough to start when starting is the hard part.",
      "3 items moved to later this week. Every one still lands before its due date."
    ],
    focus: "30m of focus",
    loadnote: "A gentle day — enough to keep momentum without pushing.",
    dials: [["Low", 2], ["Moderate", 3], ["Patchy", 2]]
  };
  var BASE = {
    reasons: reasons.map(function (r) { return r.textContent; }),
    focus: focusEl.textContent,
    loadnote: loadnote.textContent,
    dials: [["Steady", 3], ["Moderate", 3], ["Present", 3]]
  };

  var runId = 0;
  function wait(ms) {
    var id = runId;
    return new Promise(function (res, rej) {
      setTimeout(function () { id === runId ? res() : rej("abort"); }, ms);
    });
  }

  function tap(el) {
    el.classList.remove("is-tapped"); void el.offsetWidth; el.classList.add("is-tapped");
    var r = document.createElement("span"); r.className = "dy-ripple"; el.appendChild(r);
    setTimeout(function () { r.remove(); }, 640);
  }

  function moveThumb(i) {
    var b = segBtns[i];
    thumb.style.left = b.offsetLeft + "px";
    thumb.style.width = b.offsetWidth + "px";
    segBtns.forEach(function (x, n) { x.classList.toggle("is-on", n === i); });
  }

  function setDial(dial, label, level) {
    var val = dial.querySelector(".dy-dval");
    var bars = Array.prototype.slice.call(dial.querySelectorAll(".dy-pb"));
    val.classList.add("is-swap");
    setTimeout(function () { val.textContent = label; val.classList.remove("is-swap"); }, 240);
    bars.forEach(function (b, i) {
      b.className = "dy-pb" + (i < level - 1 ? " is-soft" : "") + (i === level - 1 ? " is-strong" : "");
    });
  }

  function swapText(el, text, cls) {
    cls = cls || "is-swap";
    el.classList.add(cls);
    return wait(230).then(function () {
      el.textContent = text; el.classList.remove(cls);
      return wait(180);
    });
  }

  /* a kept block cools to grey and locks its slot on the rail */
  function keepBlock(slot) {
    var block = slot.querySelector(".dy-block"), btn = slot.querySelector(".dy-keep");
    return (async function () {
      tap(btn);
      await wait(210);
      block.classList.add("is-settling", "is-kept");
      // .dy-timeline is position:relative, so a slot's offsetParent IS the
      // timeline and offsetTop is already relative to it. Subtracting the
      // timeline's own offsetTop as well (as the prototype did, where the
      // timeline was not a positioning context) drove this negative and the
      // rail never grew past its 6px inset.
      rail.style.height = (slot.offsetTop + slot.offsetHeight - 8) + "px";
      await wait(700);
      block.classList.remove("is-settling");
    })();
  }

  function reset() {
    risers.forEach(function (e) { e.classList.remove("is-in"); });
    qa(".dy-block").forEach(function (b) { b.classList.remove("is-kept", "is-settling"); });
    slots.forEach(function (s) { s.classList.remove("is-out"); s.style.height = ""; s.style.marginTop = ""; });
    rail.style.height = "0";
    qa(".dy-dur").forEach(function (d) { d.textContent = "25"; d.classList.remove("is-swap"); });
    reasons.forEach(function (r, i) { r.textContent = BASE.reasons[i]; r.classList.remove("is-swap"); });
    focusEl.textContent = BASE.focus; focusEl.classList.remove("is-swap");
    loadnote.textContent = BASE.loadnote; loadnote.classList.remove("is-swap");
    lbars.forEach(function (b, i) { b.classList.toggle("is-on", i < 3); });
    blockCount.textContent = "3 STUDY BLOCKS"; blockCount.classList.remove("is-swap");
    movedCount.textContent = "2 items";
    movedNew.classList.add("is-hidden");
    dials.forEach(function (d, i) { setDial(d, BASE.dials[i][0], BASE.dials[i][1]); });
    moveThumb(1);
    qa(".dy-ripple").forEach(function (r) { r.remove(); });
    qa(".dy-btn").forEach(function (b) { b.classList.remove("is-tapped"); });
    void stage.offsetWidth;
  }

  function staticState() {
    reset();
    risers.forEach(function (e) { e.classList.add("is-in"); });
    qa(".dy-block").forEach(function (b) { b.classList.add("is-kept"); });
  }

  function play() {
    var id = ++runId;
    var alive = function () { return id === runId; };
    reset();

    (async function () {
      try {
        await wait(250);
        if (!alive()) return;

        for (var r = 0; r < risers.length; r++) {
          risers[r].classList.add("is-in");
          await wait(110);
        }
        await wait(500);

        /* keeping each block cools it and grows the rail */
        for (var i = 0; i < slots.length; i++) {
          await keepBlock(slots[i]);
          await wait(260);
        }
        await wait(700);

        /* the day goes lighter, and everything answers at once */
        tap(segBtns[0]);
        moveThumb(0);
        await wait(420);

        dials.forEach(function (d, k) { setDial(d, LIGHTER.dials[k][0], LIGHTER.dials[k][1]); });

        qa(".dy-dur").forEach(function (d, k) {
          setTimeout(function () {
            if (!alive()) return;
            d.classList.add("is-swap");
            setTimeout(function () { d.textContent = "15"; d.classList.remove("is-swap"); }, 230);
          }, k * 90);
        });
        await wait(500);

        /* the third block lifts out of the day */
        slot3.style.height = slot3.offsetHeight + "px";
        void slot3.offsetWidth;
        slot3.classList.add("is-out");
        await wait(180);
        slot3.style.height = "0"; slot3.style.marginTop = "0";
        rail.style.height = (slots[1].offsetTop + slots[1].offsetHeight - 8) + "px";

        /* and lands in the moved-off list */
        setTimeout(function () { if (alive()) movedNew.classList.remove("is-hidden"); }, 340);
        swapText(blockCount, "2 STUDY BLOCKS");
        setTimeout(function () { if (alive()) movedCount.textContent = "3 items"; }, 420);

        /* reasons, load and focus restate themselves */
        reasons.forEach(function (rr, k) {
          setTimeout(function () {
            if (!alive()) return;
            rr.classList.add("is-swap");
            setTimeout(function () { rr.textContent = LIGHTER.reasons[k]; rr.classList.remove("is-swap"); }, 240);
          }, k * 110);
        });
        setTimeout(function () { if (alive()) lbars[2].classList.remove("is-on"); }, 460);
        swapText(focusEl, LIGHTER.focus);
        setTimeout(function () {
          if (!alive()) return;
          loadnote.classList.add("is-swap");
          setTimeout(function () { loadnote.textContent = LIGHTER.loadnote; loadnote.classList.remove("is-swap"); }, 260);
        }, 300);

        await wait(1500);
        await wait(HOLD_END);
        if (alive()) play();
      } catch (e) {
        /* aborted — a newer run owns the stage, or it scrolled out of view */
      }
    })();
  }

  function halt() { runId++; }

  window.addEventListener("resize", function () {
    var i = segBtns.findIndex(function (b) { return b.classList.contains("is-on"); });
    if (i > -1) moveThumb(i);
  }, { passive: true });

  moveThumb(1);
  // the thumb is sized from a button's laid-out width, which is wrong until
  // the webfont lands — re-place it once it has
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(function () {
      var i = segBtns.findIndex(function (b) { return b.classList.contains("is-on"); });
      if (i > -1) moveThumb(i);
    });
  }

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
