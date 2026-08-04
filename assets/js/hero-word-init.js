/* Landing hero: mounts the rotating word in the headline.
   Was inlined at the foot of index.html.

   Boots on whichever comes first — the DOM being ready, or now. base.njk loads
   this file dynamically once the performance tier is known, which can land
   after DOMContentLoaded has already fired; waiting on an event that has been
   and gone would leave the headline on its first word forever. */
(function (boot) {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})(function () {
  if (!window.HeroWord) return;
  var word = HeroWord.mount(document.getElementById("hero-word"), {
    words: ["Productive", "Organized", "Curious", "Focused", "Prepared", "Confident"],
    // Alternates green → orange → brown so no two consecutive words read alike.
    // All chosen dark enough to stay legible on the cream ground.
    colors: [
      "#3d472b", // deep green   (--color-accent-2-800)
      "#b2622d", // orange       (--color-accent-600)
      "#5a3a22", // brown
      "#56633f", // olive green  (--color-accent-2-700)
      "#8c491a", // burnt orange (--color-accent-700)
      "#7a5137", // warm brown
    ],
    holdMs: 2000,
    // Starts erasing as soon as it mounts, so the headline is already moving
    // when the page appears rather than sitting on its first word.
    firstHoldMs: 0,
  });

  /* The tier is measured again a few seconds in, and a device can still fail
     that second look after this mounted. The word stops where it stands — a
     finished word in the headline, no timers left running. */
  if (window.AevenPerf && word) {
    window.AevenPerf.on(function (tier) { if (tier === "static") word.stop(); });
  }
});
