/* Motion.
   Two behaviours, both optional: scroll-linked drift on decorative shapes, and
   a pointer-position custom property for anything that wants it.

   There is deliberately no entrance animation. Scroll reveals used to fade
   content in as it came into view; they were removed because they delay the
   thing a visitor came to read.

   Everything checks prefers-reduced-motion first and does nothing if set — the
   CSS also neutralises its own rules, so a visitor who asks for less motion
   gets none from either side. */
(function () {
  "use strict";

  var REDUCE = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* ── Scroll-linked drift ───────────────────────────────────────────────────
     Elements marked .parallax move a fraction of the scroll distance, set by
     data-depth. Positive drifts down, negative up. Reads on one rAF per frame
     and writes transform only, so it never triggers layout. */
  function parallax() {
    if (REDUCE) return;
    var items = [].slice.call(document.querySelectorAll(".parallax"));
    if (!items.length) return;

    var ticking = false;
    function frame() {
      var y = window.scrollY;
      for (var i = 0; i < items.length; i++) {
        var depth = parseFloat(items[i].getAttribute("data-depth")) || 0.06;
        items[i].style.transform = "translate3d(0," + (y * depth).toFixed(1) + "px,0)";
      }
      ticking = false;
    }
    window.addEventListener("scroll", function () {
      if (!ticking) { ticking = true; requestAnimationFrame(frame); }
    }, { passive: true });
    frame();
  }

  /* ── Pointer position ──────────────────────────────────────────────────────
     Publishes the pointer's position within an element as --px/--py (0-1), for
     effects that want to follow the cursor without each one wiring up its own
     listener. Desktop pointers only. */
  function pointerTracking() {
    if (REDUCE || !window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;
    var els = document.querySelectorAll("[data-pointer]");
    els.forEach(function (el) {
      var raf = 0, px = 0, py = 0;
      el.addEventListener("mousemove", function (e) {
        var r = el.getBoundingClientRect();
        px = (e.clientX - r.left) / r.width;
        py = (e.clientY - r.top) / r.height;
        if (!raf) raf = requestAnimationFrame(function () {
          el.style.setProperty("--px", px.toFixed(3));
          el.style.setProperty("--py", py.toFixed(3));
          raf = 0;
        });
      });
      el.addEventListener("mouseleave", function () {
        el.style.setProperty("--px", ".5");
        el.style.setProperty("--py", ".5");
      });
    });
  }

  parallax();
  pointerTracking();
})();
