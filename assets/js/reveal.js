/* Scroll reveal.
   Ported from site.js when the faqs/contact/impact pages moved onto the shared
   shell, so those pages keep the entrance animation they always had. Elements
   marked .reveal fade up once when they first enter the viewport; the observer
   releases each element after firing, so this costs nothing after first paint.
   Motion itself is suppressed in CSS under prefers-reduced-motion. */
(function () {
  "use strict";
  var els = document.querySelectorAll(".reveal");
  if (!els.length) return;

  if (!("IntersectionObserver" in window)) {
    // No observer support: show everything rather than leaving it invisible.
    for (var i = 0; i < els.length; i++) els[i].classList.add("in-view");
    return;
  }

  var io = new IntersectionObserver(function (entries) {
    entries.forEach(function (e) {
      if (!e.isIntersecting) return;
      e.target.classList.add("in-view");
      io.unobserve(e.target);
    });
  }, { threshold: 0.1, rootMargin: "0px 0px -60px 0px" });

  els.forEach(function (el) { io.observe(el); });
})();
