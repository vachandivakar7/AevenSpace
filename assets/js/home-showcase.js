/* ============================================================================
   Home feature showcase — the four small demos below the hero.

   Same contract as the hero simulation, at a quarter of the size: no framework,
   no build step, transforms and opacity only. The difference is that these
   demos do not build their own DOM. The markup in index.njk is already the
   finished state; this file only replays how that state arrives — so the page
   is complete and legible before the script runs, or if it never does.

   Each demo is a { reset, run, settle } object:
     reset()  puts it back to the first frame
     run()    schedules the whole sequence and returns its length in ms
     settle() jumps straight to the end (reduced motion)

   A demo only animates while it is on screen and the tab is visible; leaving
   either cancels every pending timer and the next entrance replays from the
   top, so a scroll back up never lands mid-sentence.
   ========================================================================= */
(function () {
  "use strict";

  var nodes = [].slice.call(document.querySelectorAll("[data-demo]"));
  if (!nodes.length) return;

  /* Three tiers, one contract: every one of them ends with all four demos
     legible. `static` skips the replay entirely and shows the finished state —
     which is what the markup already says, so it costs nothing. `lite` keeps
     the choreography (class flips the compositor handles for free) but drops
     per-character typing, which is a timer per character and the single most
     expensive thing in this file. */
  var perf = window.AevenPerf || { tier: "full", is: function (t) { return t === "full"; }, on: function () {} };
  var REDUCE = window.matchMedia("(prefers-reduced-motion: reduce)").matches || perf.is("static");
  var LITE = function () { return !perf.is("full"); };
  var qs = function (root, sel) { return root.querySelector(sel); };
  var qa = function (root, sel) { return [].slice.call(root.querySelectorAll(sel)); };

  /* Text an element types. Cached on first read so a reset never re-measures a
     half-typed node: data-type carries it, or the element's own text does. */
  function fullText(el) {
    var cached = el.getAttribute("data-text");
    if (cached !== null) return cached;
    var t = el.getAttribute("data-type") || el.textContent.trim();
    el.setAttribute("data-text", t);
    return t;
  }

  /* ========================================================================
     Stage — timers, class flips and typing for one demo, all revocable.
     Every scheduled callback carries the generation it was queued in; bump()
     invalidates the lot, which is how "off screen" cancels cleanly.
     ======================================================================== */
  function Stage(node) {
    var gen = 0, timers = [];

    var stage = {
      node: node,

      bump: function () {
        gen++;
        for (var i = 0; i < timers.length; i++) clearTimeout(timers[i]);
        timers = [];
      },

      after: function (ms, fn) {
        var g = gen;
        timers.push(setTimeout(function () { if (g === gen) fn(); }, ms));
      },

      /* add/remove .is-in on everything matching sel */
      show: function (sel, yes) {
        qa(node, sel).forEach(function (el) { el.classList.toggle("is-in", yes !== false); });
      },

      /* the same, one after another — entrances that read as considered */
      stagger: function (sel, gap, at, each) {
        qa(node, sel).forEach(function (el, i) {
          stage.after((at || 0) + i * gap, function () {
            el.classList.add("is-in");
            if (each) each(el, i);
          });
        });
      },

      /* Per-character typing with a little cadence variance, so it reads as
         somebody writing rather than a progress bar filling.

         Below the full tier the sentence simply appears. One timer and one text
         write instead of ninety of each — and a device that cannot land those
         ninety frames was never showing the cadence anyway, only the stutter. */
      type: function (el, cps) {
        if (!el) return 0;
        var text = fullText(el);
        if (LITE()) { el.textContent = text; return stage.typeMs(el, cps); }
        var step = 1000 / (cps || 34), i = 0, g = gen;
        el.textContent = "";
        (function tick() {
          if (g !== gen) return;
          el.textContent = text.slice(0, ++i);
          if (i < text.length) timers.push(setTimeout(tick, step * (0.72 + Math.random() * 0.66)));
        })();
        return stage.typeMs(el, cps);
      },

      typeMs: function (el, cps) {
        if (!el) return 0;
        /* Held short on lite so the beat after the line lands stays a beat and
           not a wait for text that is already on screen. */
        if (LITE()) return 420;
        return Math.round(fullText(el).length * (1000 / (cps || 34)) * 1.05);
      },

      /* the resting state of every shared entrance */
      settleAnims: function () { stage.show(".fx-anim"); }
    };
    return stage;
  }

  /* ========================================================================
     01 · Aeven AI — a question typed into the composer, then a plan built
     from it. The Aeven rail in the real app answers the same way.
     ======================================================================== */
  function aiDemo(stage) {
    var n = stage.node;
    var composer = qs(n, ".fx-composer-t");
    var rest = composer ? composer.textContent.trim() : "";
    var reply = qs(n, ".fx-msg--ai:not(.fx-msg--greet) p");
    var btn = qs(n, ".fx-btn");
    var note = qs(n, ".fx-plan-note");
    /* the "add to my week" confirmation, swapped in place of each label */
    var labels = [btn, note].filter(Boolean).map(function (el) {
      return { el: el, before: el.textContent.trim(), after: el.getAttribute("data-done") };
    });
    function confirmed(yes) {
      labels.forEach(function (l) {
        l.el.textContent = yes ? l.after : l.before;
        l.el.classList.toggle("is-done", !!yes);
      });
    }

    return {
      reset: function () {
        n.classList.remove("is-writing", "is-typing");
        stage.show(".fx-anim", false);
        if (btn) btn.classList.remove("is-press");
        confirmed(false);
        if (composer) composer.textContent = rest;
        if (reply) reply.textContent = "";
      },

      run: function () {
        var t = 400;

        stage.after(t, function () {
          n.classList.add("is-writing");
          stage.type(composer, 34);
        });
        t += stage.typeMs(composer, 34) + 460;

        stage.after(t, function () {
          n.classList.remove("is-writing");
          if (composer) composer.textContent = rest;
          stage.show(".fx-msg--me");
        });
        t += 700;

        stage.after(t, function () { stage.show(".fx-dots"); });
        t += 1250;

        stage.after(t, function () {
          stage.show(".fx-dots", false);
          stage.show(".fx-msg--ai:not(.fx-msg--greet)");
          n.classList.add("is-typing");
          stage.type(reply, 42);
        });
        t += stage.typeMs(reply, 42) + 180;

        stage.after(t, function () { n.classList.remove("is-typing"); });
        t += 380;

        stage.after(t, function () { stage.show(".fx-plan"); });
        stage.stagger(".fx-plan-row", 110, t + 240);
        t += 240 + 4 * 110 + 900;

        stage.after(t, function () { if (btn) btn.classList.add("is-press"); });
        t += 220;
        stage.after(t, function () {
          if (btn) btn.classList.remove("is-press");
          confirmed(true);
        });

        return t + 3400;
      },

      settle: function () {
        stage.settleAnims();
        stage.show(".fx-dots", false);
        confirmed(false);
        if (composer) composer.textContent = rest;
        if (reply) reply.textContent = fullText(reply);
      }
    };
  }

  /* ========================================================================
     02 · Wellbeing — the daily check-in, then what the week actually looked
     like. The overloaded evening lightens as work moves off it.
     ======================================================================== */
  function wellDemo(stage) {
    var moods = qa(stage.node, ".fx-mood");
    var pick = qs(stage.node, ".fx-mood.is-pick") || moods[2];

    return {
      reset: function () {
        stage.show(".fx-anim", false);
        qa(stage.node, ".fx-bar").forEach(function (b) { b.classList.remove("is-in", "is-eased"); });
        moods.forEach(function (m) { m.classList.remove("is-on", "is-hover"); });
      },

      run: function () {
        var t = 420;

        stage.stagger(".fx-bar", 80, t);
        t += 80 * 7 + 620;

        stage.after(t, function () { if (pick) pick.classList.add("is-hover"); });
        t += 420;
        stage.after(t, function () {
          if (pick) { pick.classList.remove("is-hover"); pick.classList.add("is-on"); }
        });
        t += 620;

        stage.after(t, function () { stage.show(".fx-refl"); });
        t += 1500;

        stage.after(t, function () { stage.show(".fx-well-note"); });
        t += 620;

        stage.after(t, function () {
          qa(stage.node, ".fx-bar[style*='--h2']").forEach(function (b) { b.classList.add("is-eased"); });
        });

        return t + 4200;
      },

      settle: function () {
        stage.settleAnims();
        qa(stage.node, ".fx-bar").forEach(function (b) { b.classList.add("is-in"); });
        if (pick) pick.classList.add("is-on");
      }
    };
  }

  /* ========================================================================
     03 · LMS integration — one connection, then courses and due dates
     arriving on their own.
     ======================================================================== */
  function lmsDemo(stage) {
    var row = qs(stage.node, ".fx-prov-row.is-target");
    var lab = row ? qs(row, ".lab") : null;
    var count = qs(stage.node, ".fx-sync-count");
    var total = qa(stage.node, ".fx-course").length;

    function setLab(text) { if (lab) lab.textContent = text; }
    function setCount(n) { if (count) count.textContent = n + " of " + total; }

    return {
      reset: function () {
        stage.show(".fx-anim", false);
        if (row) row.classList.remove("is-busy", "is-done");
        setLab("Connect");
        setCount(0);
      },

      run: function () {
        var t = 760;

        stage.after(t, function () {
          if (row) row.classList.add("is-busy");
          setLab("Connecting…");
        });
        t += 1700;

        stage.after(t, function () {
          if (row) { row.classList.remove("is-busy"); row.classList.add("is-done"); }
          setLab("Connected");
        });
        t += 520;

        stage.after(t, function () { stage.show(".fx-sync"); });
        stage.stagger(".fx-course", 460, t + 420, function (el, i) { setCount(i + 1); });
        t += 420 + total * 460 + 500;

        stage.after(t, function () { stage.show(".fx-landed"); });
        stage.stagger(".fx-landed-row", 150, t + 260);

        return t + 260 + 3 * 150 + 3600;
      },

      settle: function () {
        stage.settleAnims();
        if (row) row.classList.add("is-done");
        setLab("Connected");
        setCount(total);
      }
    };
  }

  /* ========================================================================
     04 · Assignment workspace — the pile as it arrives, then sorted, then
     the two views students actually live in: Today and the week.
     ======================================================================== */
  function workDemo(stage) {
    var panels = qa(stage.node, ".fx-panel");
    var tabs = qa(stage.node, ".fx-seg b");

    function view(i) {
      panels.forEach(function (p, n) { p.classList.toggle("is-on", n === i); });
      tabs.forEach(function (b, n) { b.classList.toggle("is-on", n === i); });
    }

    return {
      reset: function () {
        view(0);
        if (panels[0]) panels[0].classList.add("is-raw");
      },

      run: function () {
        var t = 1400;
        stage.after(t, function () { if (panels[0]) panels[0].classList.remove("is-raw"); });
        t += 3600;
        stage.after(t, function () { view(1); });
        t += 3800;
        stage.after(t, function () { view(2); });
        return t + 3800;
      },

      settle: function () {
        view(0);
        if (panels[0]) panels[0].classList.remove("is-raw");
      }
    };
  }

  var BUILDERS = { ai: aiDemo, well: wellDemo, lms: lmsDemo, work: workDemo };

  /* ========================================================================
     Wiring — one player per demo, gated on visibility.
     ======================================================================== */
  var players = nodes.map(function (node) {
    var build = BUILDERS[node.getAttribute("data-demo")];
    if (!build) return null;

    // Cache every typed string before the first reset empties its element.
    qa(node, "[data-type]").forEach(fullText);

    var stage = Stage(node);
    var demo = build(stage);
    var playing = false, halted = false;

    function cycle() {
      stage.bump();          // every timer from the last pass has fired; drop the ids
      demo.reset();
      var total = demo.run();
      stage.after(total + 700, cycle);
    }

    return {
      node: node,
      start: function () {
        if (playing || halted || REDUCE) return;
        playing = true;
        stage.bump();
        cycle();
      },
      stop: function () {
        if (!playing) return;
        playing = false;
        stage.bump();
      },
      /* Terminal: the demo rests on its finished state and no later scroll
         starts it up again. */
      settle: function () { halted = true; playing = false; stage.bump(); demo.settle(); }
    };
  }).filter(Boolean);

  if (REDUCE || !("IntersectionObserver" in window)) {
    players.forEach(function (p) { p.settle(); });
    return;
  }

  /* If the frame probe demotes the device after these started, every demo stops
     where it is and jumps to its finished state — the same picture the loop was
     working towards, arrived at without the frames it could not afford. */
  perf.on(function (tier) {
    if (tier === "static") players.forEach(function (p) { p.stop(); p.settle(); });
  });

  var visible = [];
  var io = new IntersectionObserver(function (entries) {
    entries.forEach(function (e) {
      var p = players.filter(function (x) { return x.node === e.target; })[0];
      if (!p) return;
      var at = visible.indexOf(p);
      if (e.isIntersecting) {
        if (at < 0) visible.push(p);
        if (!document.hidden) p.start();
      } else {
        if (at >= 0) visible.splice(at, 1);
        p.stop();
      }
    });
    /* Starts a demo shortly BEFORE it reaches the viewport, so it is already
       running by the time it is on screen rather than sitting still for a beat
       while the scroll catches up. The old 0.22 threshold alone meant a tall
       demo had to be nearly a quarter past the top edge before anything moved,
       which read as the page being static exactly when it was being looked at.
       The low threshold keeps a demo that is only just peeking from starting a
       run nobody will see the beginning of. */
  }, { threshold: 0.01, rootMargin: "200px 0px 200px 0px" });

  players.forEach(function (p) { io.observe(p.node); });

  /* A backgrounded tab throttles timers into a pile-up; stopping and replaying
     on return is both cheaper and truer to the sequence. */
  document.addEventListener("visibilitychange", function () {
    visible.forEach(function (p) { if (document.hidden) p.stop(); else p.start(); });
  });
})();
