/* Legal documents — loaded on demand.
 *
 * legal.js carries the full text of the privacy policy, terms, data promise and
 * accessibility statement: 22KB that every visitor was downloading for four
 * footer links most of them never click. This stub is a few hundred bytes and
 * fetches the real thing the first time someone actually asks for a document.
 *
 * The listener runs in the capture phase so it sees the click before legal.js
 * exists. Once loaded, the click is replayed: legal.js installs its own
 * delegated handler, which then opens the requested document as usual. */
(function () {
  "use strict";
  var SRC = "/assets/legal.js";
  var state = "idle"; // idle -> loading -> ready

  document.addEventListener("click", function (e) {
    if (state === "ready") return; // legal.js owns it from here
    var link = e.target.closest && e.target.closest("[data-legal]");
    if (!link) return;

    e.preventDefault();
    if (state === "loading") return;
    state = "loading";

    var s = document.createElement("script");
    s.src = SRC;
    s.onload = function () {
      state = "ready";
      link.click(); // replay, now that the handler is installed
    };
    s.onerror = function () {
      // Nothing to show, so fall back to the page behind the link rather than
      // leaving the click dead. Only privacy and terms have one.
      state = "idle";
      var href = link.getAttribute("href");
      if (href && href !== "#") window.location.href = href;
    };
    document.head.appendChild(s);
  }, true);
})();
