/* ============================================================================
   Theatre — mount

   Finds every [data-theatre] element on the page and starts the scene it asks
   for. Scene modules are imported dynamically, so a page only downloads the
   scene it actually shows: the landing page never fetches the LMS scene, and a
   feature page never fetches the seven-part workspace walkthrough.

   Building a theatre is not cheap — it renders several full product screens —
   so construction waits until the element is near the viewport rather than
   happening on load. Once built, the engine's own observer pauses playback
   whenever it scrolls out of view.

   Markup:
     <div class="theatre" data-theatre data-scene="aeven"></div>
   ============================================================================ */

/* Absolute specifiers, not relative: the build content-hashes these filenames
   and rewrites references by path, which a "./scenes/x.js" would slip past. */
const SCENES = {
  workspace: () => import("/assets/js/theatre/scenes/workspace.js"),
  aeven: () => import("/assets/js/theatre/scenes/aeven.js"),
  checkin: () => import("/assets/js/theatre/scenes/checkin.js"),
  courses: () => import("/assets/js/theatre/scenes/courses.js"),
  lms: () => import("/assets/js/theatre/scenes/lms.js"),
};

async function build(host) {
  const name = host.dataset.scene || "workspace";
  const load = SCENES[name];
  if (!load) return;

  host.dataset.theatreState = "loading";
  try {
    const [{ createTheatre }, sceneModule] = await Promise.all([
      import("/assets/js/theatre/engine.js"),
      load(),
    ]);
    createTheatre(host, sceneModule.default, {
      initialScreen: host.dataset.screen || undefined,
      greeting: host.dataset.greeting || undefined,
    });
    host.dataset.theatreState = "ready";
  } catch (err) {
    // A theatre is an illustration. If it cannot load, the surrounding copy
    // still makes the point — leave the space empty rather than half-built.
    host.dataset.theatreState = "failed";
    host.hidden = true;
  }
}

const hosts = document.querySelectorAll("[data-theatre]");
if (hosts.length) {
  if (!("IntersectionObserver" in window)) {
    hosts.forEach(build);
  } else {
    // 400px of lead time: the screens are constructed just before they are
    // scrolled to, so the first frame a visitor sees is already composed.
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        io.unobserve(e.target);
        build(e.target);
      }
    }, { rootMargin: "400px 0px" });
    hosts.forEach((h) => io.observe(h));
  }
}
