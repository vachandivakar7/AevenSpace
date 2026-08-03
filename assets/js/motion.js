/* Motion.
   The landing pages hold still: no entrances, no scroll-linked drift, no
   pointer tracking. What is left is the bookkeeping the rest of the page
   depends on.

   Two things still have to happen even though nothing animates:

     • .motion-ready is set on <html>, which cancels the stylesheet's fail-safe
       timer. Without it the CSS assumes this script never ran.
     • .reveal elements are marked .in-view and .settled immediately, because
       styles and scripts key off those classes.

   Scroll-linked drift (.parallax) and pointer tracking ([data-pointer]) were
   removed rather than disabled — both wrote inline styles every frame, which
   no stylesheet can suppress. The hero simulation is unaffected; it runs its
   own engine in assets/hero-sim.js. */
(function () {
  "use strict";

  var root = document.documentElement;

  /* Set first, so a throw further down still leaves the page visible rather
     than blank. */
  root.classList.add("motion-ready");

  function revealAll() {
    var els = document.querySelectorAll(".reveal:not(.in-view)");
    for (var i = 0; i < els.length; i++) els[i].classList.add("in-view", "settled");
  }

  revealAll();

  /* The performance probe can re-render parts of the page after boot (see
     partials/perf-boot.njk). Anything mounted late is handed over too, so a
     .reveal added after this ran is never left hidden. */
  var perf = window.AevenPerf;
  if (perf && perf.on) perf.on(revealAll);
})();
