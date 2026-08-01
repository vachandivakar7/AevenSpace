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
   and rewrites references by path, which a "./scenes/x.js" would slip past.

   Only scenes that exist are listed. An unregistered name is a no-op rather
   than a failed request, so adding a scene means adding its file and its line
   here together. */
const SCENES = {
  workspace: () => import("/assets/js/theatre/scenes/workspace.js"),
  aeven: () => import("/assets/js/theatre/scenes/aeven.js"),
};

async function build(host) {
  const name = host.dataset.scene || "workspace";
  const load = SCENES[name];
  if (!load) return;

  /* A theatre renders a mock product screen: invented names, invented
     assignments, a search box that does not search. Read aloud it sounds like
     real content, and its fake controls land in the tab order. It is an
     illustration of the copy beside it, so it is hidden from assistive
     technology and taken out of the tab order entirely. */
  host.setAttribute("aria-hidden", "true");
  host.inert = true;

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
