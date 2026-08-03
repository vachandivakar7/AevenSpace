/* Motion.
   Replaces the earlier reveal.js. Three behaviours, all optional: staggered
   entrances, scroll-linked drift on decorative shapes, and a pointer-position
   custom property for anything that wants it.

   Everything checks prefers-reduced-motion first and does nothing if set — the
   CSS also neutralises its own rules, so a visitor who asks for less motion
   gets none from either side. */
(function () {
  "use strict";

  var root = document.documentElement;
  var perf = window.AevenPerf;
  var REDUCE = window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
               (perf && perf.is("static"));

  /* Tells the stylesheet the entrances have an owner, which cancels the
     fail-safe timer that would otherwise reveal everything at 2s. Set first, so
     a throw further down leaves the page visible rather than blank. */
  root.classList.add("motion-ready");

  /* How late is late. If the fail-safe has already fired — a slow phone, a slow
     network, a script that took the long way round — the honest thing is to
     leave the page as the visitor already sees it rather than fade it back out
     to replay an entrance they have watched arrive. */
  var LATE = performance.now() > 1800;

  /* ── Staggered entrances ───────────────────────────────────────────────────
     Each .reveal fades up the first time it is seen. Inside a [data-stagger]
     container its children are given an increasing delay so they arrive in
     sequence. The delay is capped: past about half a second a stagger stops
     reading as choreography and starts reading as lag. */
  function entrances() {
    var els = document.querySelectorAll(".reveal");
    if (!els.length) return;

    if (REDUCE || LATE || !("IntersectionObserver" in window)) {
      for (var i = 0; i < els.length; i++) els[i].classList.add("in-view", "settled");
      return;
    }

    document.querySelectorAll("[data-stagger]").forEach(function (group) {
      var step = parseInt(group.getAttribute("data-stagger"), 10) || 70;
      var kids = group.querySelectorAll(":scope > .reveal, :scope > * > .reveal");
      kids.forEach(function (el, i) {
        el.style.setProperty("--reveal-delay", Math.min(i * step, 480) + "ms");
      });
    });

    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (!e.isIntersecting) return;
        e.target.classList.add("in-view");
        io.unobserve(e.target);
        // drop the compositor hint once the transition has finished
        setTimeout(function () { e.target.classList.add("settled"); }, 1200);
      });
    }, { threshold: 0.1, rootMargin: "0px 0px -60px 0px" });

    els.forEach(function (el) { io.observe(el); });
  }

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

  entrances();
  parallax();
  pointerTracking();

  /* The frame probe can drop the tier a second or two after boot. Anything
     still waiting to be revealed is handed over immediately rather than left
     to a scroll the device is already struggling with. */
  if (perf) perf.on(function (tier) {
    if (tier !== "static") return;
    document.querySelectorAll(".reveal:not(.in-view)").forEach(function (el) {
      el.classList.add("in-view", "settled");
    });
  });
})();
