/* Landing hero: pointer-driven parallax on the decorative orbs.
   Was inlined at the foot of index.html. */
document.addEventListener("DOMContentLoaded", function () {
  if (!window.HeroWord) return;
  HeroWord.mount(document.getElementById("hero-word"), {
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
  });
});
