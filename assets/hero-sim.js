/* ============================================================================
   AevenSpace hero simulation — v2

   A dependency-free engine that renders the real app UI and drives a lifelike
   pointer through six self-contained stories. The point is not that things
   move; it is that a visitor believes a person is on the other end of the
   pointer, working, with the product responding the way the product does.

   Architecture
     Motion      — spring integrator + easing curves shared by everything.
     Pointer     — critically-damped follower. Direct paths, no arcs, no
                   overshoot; a settle tolerance so it lands on the target.
     Typist      — per-character cadence modelled on real typing (digraph
                   speed, word-boundary thinking pauses, occasional typo +
                   backspace repair).
     Stream      — token-at-a-time AI output with a blinking caret.
     Numeric     — counters, progress bars and rings interpolate on a spring
                   rather than snapping.
     Director    — runs scenes, pauses when offscreen, reseeds randomness so
                   no two cycles are timed alike, and hands each scene back to
                   a clean state so the loop has no visible seam.

   Everything animated is transform/opacity on its own layer. Layout is read
   once per scene into cached rects, never inside a rAF frame.
   ============================================================================ */
(function () {
  "use strict";
  var mount = document.getElementById("hero-sim");
  if (!mount) return;

  /* base.njk only requests this file on the full tier, so reaching here already
     means the device measured up. The guard is for the direct hit — a cached
     page, a hand-typed URL — where nothing gated the request: the static first
     frame in the markup is already correct, so leave it exactly where it is. */
  var perf = window.AevenPerf;
  if (perf && !perf.is("full")) return;

  var REDUCE = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* ══════════════════════════════════════════════════════════════════════════
     0 · Primitives
     ══════════════════════════════════════════════════════════════════════════ */

  function el(tag, cls, html) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html != null) e.innerHTML = html;
    return e;
  }
  var rand = function (a, b) { return a + Math.random() * (b - a); };
  var randInt = function (a, b) { return Math.floor(rand(a, b + 1)); };
  var pick = function (arr) { return arr[Math.floor(Math.random() * arr.length)]; };
  var clamp = function (v, a, b) { return v < a ? a : v > b ? b : v; };

  /* A single rAF clock drives every animator in the simulation. One loop
     writing many transforms beats twenty loops each waking the compositor:
     it guarantees all the motion in a frame is computed against the same
     timestamp, so nothing tears against anything else. */
  var Clock = (function () {
    var tasks = [], raf = 0, last = 0, paused = false;
    function frame(now) {
      raf = 0;
      var dt = last ? Math.min(0.064, (now - last) / 1000) : 0.016;
      last = now;
      /* Iterate a copy: a task that finishes removes itself, and splicing the
         live array mid-walk skips its neighbour. */
      var live = tasks.slice();
      for (var i = 0; i < live.length; i++) {
        if (live[i](dt, now) === false) {
          var k = tasks.indexOf(live[i]);
          if (k > -1) tasks.splice(k, 1);
        }
      }
      /* Only keep a frame scheduled while there is work AND we are running.
         Paused used to skip the loop body but still reschedule, so the rAF
         chain ran at 60fps forever behind a hero nobody was looking at —
         burning battery, and holding every task and its closures alive. */
      if (tasks.length && !paused) raf = requestAnimationFrame(frame);
      else last = 0;
    }
    return {
      add: function (fn) {
        tasks.push(fn);
        if (!raf && !paused) raf = requestAnimationFrame(frame);
      },
      remove: function (fn) { var i = tasks.indexOf(fn); if (i > -1) tasks.splice(i, 1); },
      setPaused: function (p) {
        if (paused === p) return;
        paused = p;
        /* Drop the accumulated timestamp so the first frame after a pause is
           charged 16ms, not the whole time the tab spent hidden. */
        if (p) {
          last = 0;
          if (raf) { cancelAnimationFrame(raf); raf = 0; }
        } else if (tasks.length && !raf) {
          raf = requestAnimationFrame(frame);
        }
      },
      isPaused: function () { return paused; },
      size: function () { return tasks.length; }
    };
  })();

  /* Sleep that respects the pause state and can be cancelled wholesale when
     the director stops. Built on the shared clock rather than setTimeout so a
     backgrounded tab does not silently run the whole script to completion. */
  var pending = [];
  /* Every sleep in the engine goes through here, including the ones inside
     fire-and-forget chains (toasts, aevenSay, the counters) that nothing
     awaits. There are around twenty such chains, and a streamed sentence is
     dozens of sequential waits on its own.

     That is why the tab still died after the Clock stopped leaking tasks:
     while the hero is scrolled out of view the Clock is paused and nothing
     ticks, but those chains keep resolving and queuing THE NEXT wait — so
     `pending` grew without limit behind a frame nobody was looking at. Pausing
     the loop properly made it worse, because before that the loop at least
     drained them.

     Two guards. A hard ceiling, so a runaway can never take the tab with it;
     and while paused a wait resolves immediately rather than enqueuing, which
     lets a stalled chain run itself out to its natural end instead of
     accumulating. The scenes are driven by the director's own loop, which
     stops at the pause, so nothing visually important is being skipped. */
  var WAIT_CEILING = 400;
  function wait(ms) {
    if (REDUCE) return Promise.resolve();
    if (Clock.isPaused() || pending.length >= WAIT_CEILING) return Promise.resolve();
    return new Promise(function (resolve) {
      var left = ms, rec = { resolve: resolve };
      pending.push(rec);
      rec.tick = function (dt) {
        left -= dt * 1000;
        if (left > 0) return;
        var i = pending.indexOf(rec); if (i > -1) pending.splice(i, 1);
        resolve();
        return false;
      };
      Clock.add(rec.tick);
    });
  }
  function flushPending() {
    pending.splice(0).forEach(function (rec) { Clock.remove(rec.tick); rec.resolve(); });
  }

  /* ── easing ──────────────────────────────────────────────────────────────
     Named after what they are for, so a call site reads as intent. The two
     workhorses are Apple's "standard" decelerate and a soft settle used for
     anything that comes to rest under a surface. */
  var Ease = {
    out: function (p) { return 1 - Math.pow(1 - p, 3); },
    outQuint: function (p) { return 1 - Math.pow(1 - p, 5); },
    inOut: function (p) { return p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2; },
    /* A gentle S with a longer tail than inOutCubic — the pointer's curve.
       It leaves the origin unhurriedly, spends its speed in the middle, and
       arrives asymptotically, which is what a hand on a mouse actually does. */
    glide: function (p) {
      return p < 0.5
        ? 4 * p * p * p
        : 1 - Math.pow(-2 * p + 2, 4) / 2;
    }
  };

  /* Drive a value from → to over a duration, on the shared clock. */
  function tween(from, to, dur, ease, onUpdate) {
    if (REDUCE) { onUpdate(to, 1); return Promise.resolve(); }
    ease = ease || Ease.out;
    return new Promise(function (resolve) {
      var t = 0;
      Clock.add(function (dt) {
        t += dt * 1000;
        var p = clamp(t / dur, 0, 1);
        onUpdate(from + (to - from) * ease(p), p);
        if (p >= 1) { resolve(); return false; }
      });
    });
  }

  /* ── spring ──────────────────────────────────────────────────────────────
     A semi-implicit Euler spring. Every "premium" transition in the frame goes
     through this rather than a CSS duration: the value is continuous, so a
     target that changes mid-flight is absorbed instead of restarting, and the
     arrival has real mass to it.

     stiffness/damping are expressed the way Framer Motion expresses them so
     the numbers at the call sites are recognisable. */
  function Spring(value, opts) {
    opts = opts || {};
    var k = opts.stiffness || 180,
        c = opts.damping || 22,
        m = opts.mass || 1,
        rest = opts.restDelta || 0.01;
    /* A list, not a single callback: a retargetable spring can be awaited by
       more than one caller before it comes to rest, and a lone slot meant the
       earlier waiter's promise was overwritten and never resolved — which
       stalls whichever scene was awaiting it, forever. */
    var v = value, target = value, vel = 0, running = false, resters = [], sink = opts.onUpdate;

    function step(dt) {
      /* Sub-step at a fixed 8ms: a long frame integrated in one go can push a
         stiff spring unstable, and a demo that explodes on a dropped frame is
         worse than one that is a hair behind. */
      var remaining = dt;
      while (remaining > 0) {
        var h = Math.min(0.008, remaining);
        remaining -= h;
        var f = -k * (v - target) - c * vel;
        vel += (f / m) * h;
        v += vel * h;
      }
      if (sink) sink(v);
      if (Math.abs(v - target) < rest && Math.abs(vel) < rest * 8) {
        v = target; vel = 0;
        if (sink) sink(v);
        running = false;
        resters.splice(0).forEach(function (r) { r(); });
        return false;
      }
    }
    return {
      set: function (t) {
        target = t;
        if (REDUCE) { v = t; vel = 0; if (sink) sink(v); return; }
        if (!running) { running = true; Clock.add(step); }
      },
      jump: function (t) { target = v = t; vel = 0; if (sink) sink(v); },
      get: function () { return v; },
      velocity: function () { return vel; },
      settled: function () {
        if (!running) return Promise.resolve();
        return new Promise(function (r) { resters.push(r); });
      }
    };
  }

  /* ══════════════════════════════════════════════════════════════════════════
     1 · Icons + palette
     ══════════════════════════════════════════════════════════════════════════ */

  var ICON = {
    home: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="5"/><path d="m8.5 12 2.5 2.5 4.5-5"/></svg>',
    book: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>',
    grid: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7.5" height="7.5" rx="2.5"/><rect x="13.5" y="3" width="7.5" height="7.5" rx="2.5"/><rect x="3" y="13.5" width="7.5" height="7.5" rx="2.5"/><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="2.5"/></svg>',
    cal: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4.5" width="18" height="17" rx="5"/><path d="M8 2.5v4M16 2.5v4M3 10h18"/></svg>',
    note: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4.5A2.5 2.5 0 0 1 6.5 2H16l4 4v13.5a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 19.5z"/><path d="M8 12h8M8 16h5"/></svg>',
    spark: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="m12 3 2 5.6 5.6 2-5.6 2L12 18l-2-5.4-5.6-2 5.6-2z"/></svg>',
    search: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="rgba(32,30,29,.42)" stroke-width="2.6" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-4.3-4.3"/></svg>',
    khan: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M7 17 17 7"/><path d="M9 7h8v8"/></svg>',
    checkSm: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#f5ead8" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>',
    play: '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="M7 4.5v15l13-7.5z"/></svg>',
    send: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12h14M12 5l7 7-7 7"/></svg>',
    bold: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M7 4h6.5a4 4 0 0 1 0 8H7zM7 12h7.5a4 4 0 0 1 0 8H7z"/></svg>',
    italic: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M15 4h-4M13 20H9M14.5 4 10 20"/></svg>',
    hilite: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m14.5 3.5 6 6-8 8H6.5v-6z"/><path d="M3 21h18"/></svg>',
    link: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1.5 1.5"/><path d="M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1.5-1.5"/></svg>',
    cloud: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>',
    flame: '<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2c1.5 3.2.6 5-1 6.6-1.7 1.7-3.5 3.2-3.5 6.1A6.5 6.5 0 0 0 18.5 15c0-3.4-2.2-5.3-3.3-7.6-.4 1-1.1 1.7-2 2.2.9-2.6.6-5.2-1.2-7.6z"/></svg>',
    logo: '<svg width="30" height="30" viewBox="0 0 48 48"><defs><clipPath id="hslm"><circle cx="16.5" cy="24" r="15.5"/></clipPath></defs><circle cx="16.5" cy="24" r="15.5" fill="var(--color-accent)"/><circle cx="31.5" cy="24" r="15.5" fill="var(--color-accent-2)"/><g clip-path="url(#hslm)"><circle cx="31.5" cy="24" r="15.5" fill="var(--color-accent-2-800)"/></g></svg>',
    aevenMark: '<svg viewBox="0 0 48 48" aria-hidden="true"><circle cx="16.5" cy="24" r="14.5" fill="none" stroke="#c67139" stroke-width="2.5"/><circle cx="31.5" cy="24" r="14.5" fill="none" stroke="#7a8a5e" stroke-width="2.5"/></svg>'
  };

  var CO = { apush: "#d68f52", chem: "#7a8a5e", eng: "#8c491a", alg: "#c67139", span: "#a85f2c", bio: "#7a8a5e" };
  var tint = function (hex) { return "color-mix(in srgb, " + hex + " 15%, var(--color-bg))"; };
  /* Course colours are chosen for the tints they make, and several are too
     light to carry the cream grade label at WCAG AA. Deepening them toward the
     ink keeps the hue while clearing 4.5:1 on every course. */
  var deepen = function (hex) { return "color-mix(in srgb, " + hex + " 60%, var(--color-text))"; };

  /* ══════════════════════════════════════════════════════════════════════════
     2 · Pointer

     A critically-damped follower. The target is a point; the pointer chases it
     with a spring tuned so it never crosses. That gives acceleration out of
     rest and a long deceleration into the target for free, along the straight
     line between them — no bezier control points, no arcs, no orbiting.

     Human imperfection is added as *micro-tremor*: a slow, tiny 2-D noise
     offset that is largest mid-flight and damped to nothing on approach, so it
     reads as an unsteady hand rather than a wandering path. The landing point
     itself is exact.
     ══════════════════════════════════════════════════════════════════════════ */

  function Pointer(host) {
    var node = el("div", "hs-cursor",
      '<span class="hs-cursor-ring"></span>' +
      '<span class="hs-cursor-drag"></span>' +
      '<svg width="22" height="22" viewBox="0 0 24 24" fill="var(--color-bg)" stroke="var(--color-text)" stroke-width="1.4" stroke-linejoin="round"><path d="M5 3l14 7-6 2-2 6z"/></svg>');
    host.appendChild(node);

    var x = host.clientWidth * 0.52, y = host.clientHeight * 0.42;
    var px = x, py = y;                 // painted position (x/y + tremor)
    var vx = 0, vy = 0;
    var tx = x, ty = y;                 // target
    var moving = false, arrive = null;
    var tremorPhase = rand(0, 6.28), tremorPhase2 = rand(0, 6.28), tremorAmp = 0;
    var pathLen = 1;

    /* Its own compositor layer for the whole session: this node moves more
       than anything else in the frame, and one small permanently-promoted
       layer is much cheaper than repainting whatever sits under it. */
    node.style.willChange = "transform";
    function paint() {
      node.style.transform = "translate3d(" + px.toFixed(2) + "px," + py.toFixed(2) + "px,0)";
    }
    paint();

    /* Tuned for confident travel: high stiffness so it commits immediately,
       damping at the critical ratio (2·√k) so there is zero overshoot. */
    var K = 92, C = 2 * Math.sqrt(K) * 1.02;

    function step(dt) {
      var remaining = dt, sub;
      while (remaining > 0) {
        sub = Math.min(0.008, remaining); remaining -= sub;
        vx += (-K * (x - tx) - C * vx) * sub;
        vy += (-K * (y - ty) - C * vy) * sub;
        x += vx * sub; y += vy * sub;
      }
      var dist = Math.hypot(tx - x, ty - y);
      var speed = Math.hypot(vx, vy);

      /* Tremor scales with how far there is still to go and dies out over the
         last fifth of the path — the hand steadies as it closes on a target. */
      var progress = 1 - clamp(dist / pathLen, 0, 1);
      var settleWindow = clamp((1 - progress) / 0.22, 0, 1);
      tremorPhase += dt * 5.2; tremorPhase2 += dt * 3.1;
      var jitter = tremorAmp * settleWindow * Math.min(1, speed / 260);
      px = x + Math.sin(tremorPhase) * jitter + Math.sin(tremorPhase2 * 1.7) * jitter * 0.4;
      py = y + Math.cos(tremorPhase * 0.8) * jitter * 0.85 + Math.cos(tremorPhase2) * jitter * 0.3;

      /* Motion blur, earned rather than decorative: only fast travel smears,
         and it is a class toggle so the filter is not re-parsed every frame. */
      if (speed > 900) node.classList.add("fast");
      else if (speed < 520) node.classList.remove("fast");

      paint();

      if (dist < 0.35 && speed < 6) {
        x = tx; y = ty; vx = vy = 0; px = x; py = y; paint();
        moving = false;
        if (arrive) { var f = arrive; arrive = null; f(); }
        return false;
      }
    }

    /* Move to a point. The promise resolves when the pointer has actually
       come to rest there — callers can click on the next line and be certain
       the click lands on the thing they aimed at. */
    function moveTo(nx, ny, opts) {
      opts = opts || {};
      if (REDUCE) { x = tx = px = nx; y = ty = py = ny; paint(); return Promise.resolve(); }
      tx = nx; ty = ny;
      pathLen = Math.max(40, Math.hypot(tx - x, ty - y));
      /* Longer hops get a slightly looser hand; short corrections between
         neighbouring controls are near-perfectly steady. */
      tremorAmp = opts.steady ? 0 : clamp(pathLen / 620, 0, 1) * rand(0.7, 1.9);
      if (!moving) { moving = true; Clock.add(step); }
      return new Promise(function (r) { arrive = r; });
    }

    /* Cached-rect targeting. getBoundingClientRect is a layout read; doing it
       here — between scenes, never inside a frame — is the whole reason the
       animation loop stays clear of read/write thrash. */
    function pointOf(target, opts) {
      opts = opts || {};
      var r = target.getBoundingClientRect(), h = host.getBoundingClientRect();
      /* Aim at a believable spot inside the element rather than its exact
         geometric centre — a real pointer lands a few pixels off-axis — but
         keep the offset well inside the bounds so it always reads as a hit. */
      var jx = opts.exact ? 0 : rand(-0.16, 0.16) * Math.min(r.width, 44);
      var jy = opts.exact ? 0 : rand(-0.16, 0.16) * Math.min(r.height, 22);
      return {
        x: r.left - h.left + r.width / 2 + (opts.ox || 0) + jx,
        y: r.top - h.top + r.height / 2 + (opts.oy || 0) + jy
      };
    }
    function toEl(target, opts) {
      if (!target) return Promise.resolve();
      var p = pointOf(target, opts);
      return moveTo(p.x, p.y, opts);
    }

    /* A click is press → release with the ripple keyed to the press, plus the
       ~70ms of dwell a hand actually spends on a button. */
    function click() {
      if (REDUCE) return Promise.resolve();
      node.classList.remove("press");
      void node.offsetWidth;
      node.classList.add("press");
      return wait(rand(120, 190)).then(function () { node.classList.remove("press"); });
    }
    function down() { node.classList.add("grab"); return wait(rand(90, 150)); }
    function up() { node.classList.remove("grab"); return wait(rand(70, 120)); }

    return {
      node: node, moveTo: moveTo, toEl: toEl, click: click, down: down, up: up,
      pointOf: pointOf,
      pos: function () { return { x: x, y: y }; },
      park: function (nx, ny) { x = tx = px = nx; y = ty = py = ny; vx = vy = 0; paint(); }
    };
  }

  /* ══════════════════════════════════════════════════════════════════════════
     3 · Typist — believable keystrokes

     Real typing is not a constant interval with noise on it. Speed depends on
     what was just typed: same-hand digraphs are slow, alternating hands are
     fast, and the gap before a word is where thinking happens. Every so often
     a character comes out wrong and gets repaired, which is the single detail
     that most convinces people a person is at the keyboard.
     ══════════════════════════════════════════════════════════════════════════ */

  var LEFT = "qwertasdfgzxcvb12345";
  var NEAR = { a: "s", s: "ad", d: "sf", f: "dg", g: "fh", h: "gj", j: "hk", k: "jl", l: "k",
               q: "w", w: "qe", e: "wr", r: "et", t: "ry", y: "tu", u: "yi", i: "uo", o: "ip", p: "o",
               n: "bm", m: "n", b: "vn", v: "cb", c: "xv", x: "zc", z: "x" };

  function Typist(opts) {
    opts = opts || {};
    /* Words-per-minute varies per run, so the same sentence never plays back
       with the same rhythm twice. */
    var base = opts.baseDelay || rand(52, 78);
    var typoRate = opts.typoRate == null ? 0.028 : opts.typoRate;

    function gapFor(prev, ch) {
      var d = base * rand(0.62, 1.42);
      if (prev) {
        var sameHand = (LEFT.indexOf(prev) > -1) === (LEFT.indexOf(ch) > -1);
        d *= sameHand ? 1.16 : 0.86;
        if (prev === ch) d *= 1.3;                  // double letters drag
      }
      if (ch === " ") d *= 1.25;
      if (".,?!;:".indexOf(ch) > -1) d *= 1.9;      // punctuation is deliberate
      return d;
    }

    /* write(text, onFrame) — onFrame(currentString) is called for every visual
       change, including the wrong characters and their removal. */
    async function write(text, onFrame) {
      if (REDUCE) { onFrame(text); return; }
      var out = "", prev = "";
      for (var i = 0; i < text.length; i++) {
        var ch = text[i];

        /* Thinking pause. Real writers stall before a clause, not uniformly:
           after punctuation, and occasionally at a word boundary. */
        if (i > 0) {
          if (".,?".indexOf(prev) > -1 && ch === " ") await wait(rand(180, 460));
          else if (ch === " " && Math.random() < 0.09) await wait(rand(140, 380));
        }

        /* A typo: strike a physical neighbour, notice it a beat later, repair
           it. Only on letters, and never on the last character — catching a
           mistake you have not finished making is the giveaway. */
        var lower = ch.toLowerCase();
        if (NEAR[lower] && i < text.length - 2 && Math.random() < typoRate) {
          var wrong = pick(NEAR[lower].split(""));
          out += wrong; onFrame(out);
          await wait(gapFor(prev, wrong));
          /* Type one or two more characters before noticing, sometimes. */
          if (Math.random() < 0.45 && text[i + 1]) {
            out += text[i + 1]; onFrame(out);
            await wait(gapFor(wrong, text[i + 1]));
            await wait(rand(150, 340));
            out = out.slice(0, -1); onFrame(out);
            await wait(rand(60, 110));
          } else {
            await wait(rand(160, 330));
          }
          out = out.slice(0, -1); onFrame(out);
          await wait(rand(90, 160));
        }

        out += ch; onFrame(out);
        await wait(gapFor(prev, ch));
        prev = ch;
      }
    }

    /* Backspace a trailing run — used when the student rewrites a phrase. */
    async function erase(current, count, onFrame) {
      if (REDUCE) { onFrame(current.slice(0, current.length - count)); return current.slice(0, current.length - count); }
      var out = current;
      for (var i = 0; i < count; i++) {
        out = out.slice(0, -1); onFrame(out);
        /* Held backspace accelerates, then the last few are deliberate. */
        await wait(i < 2 ? rand(120, 190) : Math.max(28, rand(34, 62)));
      }
      return out;
    }
    return { write: write, erase: erase };
  }

  /* ══════════════════════════════════════════════════════════════════════════
     4 · Stream — token-at-a-time AI output

     Chunked on word boundaries rather than characters, because that is what a
     real streamed completion looks like arriving: a burst of tokens, a pause
     while the next batch is generated, another burst.
     ══════════════════════════════════════════════════════════════════════════ */

  function streamInto(node, text, opts) {
    opts = opts || {};
    if (REDUCE) { node.textContent = text; return Promise.resolve(); }
    var tokens = text.match(/\S+\s*/g) || [];
    var speed = opts.speed || rand(0.85, 1.2);
    node.textContent = "";
    node.classList.add("streaming");
    var i = 0;
    return (async function () {
      while (i < tokens.length) {
        /* Bursts of 1–3 tokens: server chunks rarely arrive one word at a
           time, and the unevenness is what sells it. */
        var burst = randInt(1, 3);
        while (burst-- > 0 && i < tokens.length) {
          node.textContent += tokens[i++];
          await wait(rand(15, 34) * speed);
        }
        var last = tokens[i - 1] || "";
        /* Generation stalls a little longer after a sentence ends. */
        await wait((/[.!?]\s*$/.test(last) ? rand(120, 260) : rand(38, 96)) * speed);
      }
      node.classList.remove("streaming");
      if (opts.onDone) opts.onDone();
    })();
  }

  /* ══════════════════════════════════════════════════════════════════════════
     5 · Numeric animators — counters, bars, rings

     Nothing in the frame is allowed to jump to a new number. Each of these
     interpolates on a spring, so a value that changes twice in quick
     succession blends rather than restarting.
     ══════════════════════════════════════════════════════════════════════════ */

  function countTo(node, from, to, opts) {
    opts = opts || {};
    var fmt = opts.format || function (v) { return String(Math.round(v)); };
    if (REDUCE) { node.textContent = fmt(to); return Promise.resolve(); }
    /* Cached and retargeted for the same reason the bars are: a counter that
       is asked for a new value before it has settled should absorb it, not
       run a second spring over the top of the first. */
    if (!node.__spring) {
      node.__spring = Spring(from, {
        stiffness: opts.stiffness || 120, damping: opts.damping || 20, restDelta: opts.restDelta || 0.004,
        onUpdate: function (v) { node.textContent = fmt(v); }
      });
    }
    node.__spring.set(to);
    return node.__spring.settled();
  }

  /* One spring per node, cached on the node and RETARGETED rather than
     replaced. Building a fresh spring per call left two of them alive on the
     same element whenever a second call arrived before the first had settled
     — both writing the same transform every frame, which reads as jitter.
     Retargeting also gives the behaviour we actually want: a value that
     changes mid-flight is absorbed into the existing motion. */
  function barTo(node, to) {
    if (REDUCE) { node.__v = to; node.style.transform = "scaleX(" + to + ")"; return Promise.resolve(); }
    if (!node.__spring) {
      node.__spring = Spring(node.__v || 0, {
        stiffness: 150, damping: 24, restDelta: 0.0008,
        onUpdate: function (v) { node.__v = v; node.style.transform = "scaleX(" + v.toFixed(4) + ")"; }
      });
    }
    node.__spring.set(to);
    return node.__spring.settled();
  }

  /* An SVG ring whose stroke-dashoffset is sprung. Writing the attribute is a
     paint, not a layout, so this is safe to run alongside everything else. */
  function ringTo(circle, to) {
    var len = circle.__len || (circle.__len = circle.getTotalLength());
    if (REDUCE) { circle.__v = to; circle.style.strokeDashoffset = String(len * (1 - to)); return Promise.resolve(); }
    if (!circle.__spring) {
      circle.__spring = Spring(circle.__v || 0, {
        stiffness: 130, damping: 22, restDelta: 0.0008,
        onUpdate: function (v) {
          circle.__v = v;
          circle.style.strokeDashoffset = String(len * (1 - v));
        }
      });
    }
    circle.__spring.set(to);
    return circle.__spring.settled();
  }

  /* Return a sprung node to a value instantly, keeping the cached spring in
     step with it. Used by the scene resets, which have to leave the frame in a
     state the next play-through can animate away from cleanly. */
  function resetAnim(node, to) {
    node.__v = to;
    if (node.__spring) node.__spring.jump(to);
  }
  /* The counter equivalent: put the spring back to `value` and the text back
     to how that value is written, without running an animation to get there. */
  function countReset(node, value, text) {
    if (!node) return;
    if (node.__spring) node.__spring.jump(value);
    node.textContent = text;
  }

  /* ══════════════════════════════════════════════════════════════════════════
     6 · Inertial scrolling

     A flick, not a duration. The wheel imparts velocity; friction takes it
     away; the surface stops where the physics says it stops. Clamped at the
     ends so it never scrolls past its own content.
     ══════════════════════════════════════════════════════════════════════════ */

  function flick(node, velocity, opts) {
    opts = opts || {};
    if (REDUCE) return Promise.resolve();
    var max = node.scrollHeight - node.clientHeight;
    if (max <= 1) return Promise.resolve();
    var v = velocity, pos = node.scrollTop;
    var friction = opts.friction || 3.2;
    return new Promise(function (resolve) {
      Clock.add(function (dt) {
        v *= Math.exp(-friction * dt);
        pos += v * dt;
        if (pos < 0) { pos = 0; v = 0; }
        if (pos > max) { pos = max; v = 0; }
        node.scrollTop = pos;
        if (Math.abs(v) < 6) { resolve(); return false; }
      });
    });
  }

  /* Scroll to a specific offset with inertia — used when the story needs the
     surface to land somewhere in particular. */
  function glideScroll(node, to, dur) {
    if (REDUCE) { node.scrollTop = to; return Promise.resolve(); }
    var from = node.scrollTop;
    return tween(from, to, dur || 700, Ease.outQuint, function (v) { node.scrollTop = v; });
  }

  /* ══════════════════════════════════════════════════════════════════════════
     7 · Screens
     ══════════════════════════════════════════════════════════════════════════ */

  function buildRail(active) {
    var rail = el("div", "hs-rail");
    rail.appendChild(el("span", "hs-rail-logo", ICON.logo));
    [["today", "home"], ["planner", "cal"], ["aeven", "spark"], ["notes", "note"], ["catalog", "grid"], ["courses", "book"]]
      .forEach(function (it) {
        var item = el("div", "hs-rail-item" + (it[0] === active ? " on" : ""), ICON[it[1]]);
        item.dataset.view = it[0];
        rail.appendChild(item);
      });
    return rail;
  }

  /* ── Dashboard ───────────────────────────────────────────────────────────
     The story: complete a task → the ring fills, the streak ticks up, stats
     count, today lights up on the mini-calendar. */
  function buildToday() {
    var s = el("div", "hs-screen hs-today");
    s.innerHTML =
      '<div class="hs-today-head">' +
        '<div>' +
          '<p class="hs-eyebrow">Wednesday, 22 October · <span class="hs-clock">7:42 am</span></p>' +
          '<h2 class="hs-greet">Morning, Maya.</h2>' +
          '<p class="hs-lede">Three things matter today. The rest can wait — I\'ve moved it.</p>' +
        '</div>' +
        '<div class="hs-today-aside">' +
          '<div class="hs-ring-wrap">' +
            '<svg class="hs-ring" viewBox="0 0 96 96" aria-hidden="true">' +
              '<circle class="hs-ring-track" cx="48" cy="48" r="41"/>' +
              '<circle class="hs-ring-fill" cx="48" cy="48" r="41"/>' +
            '</svg>' +
            '<div class="hs-ring-mid"><span class="hs-ring-n">0</span><span class="hs-ring-l">of 3</span></div>' +
          '</div>' +
          '<div class="hs-mini-cal">' +
            ["M", "T", "W", "T", "F"].map(function (d, i) {
              return '<span class="hs-mini-day' + (i < 2 ? " hs-mini-past" : "") + (i === 2 ? " hs-mini-today" : "") + '">' + d + "</span>";
            }).join("") +
          '</div>' +
        '</div>' +
      '</div>' +
      '<div class="hs-prios"></div>' +
      '<div class="hs-stats">' +
        '<div class="hs-stat"><span class="hs-stat-n" data-stat="streak"><i class="hs-flame">' + ICON.flame + '</i><b>11</b></span><span class="hs-stat-l">day streak</span></div>' +
        '<div class="hs-stat"><span class="hs-stat-n"><b data-stat="done">6</b></span><span class="hs-stat-l">done this week</span></div>' +
        '<div class="hs-stat"><span class="hs-stat-n"><b data-stat="focus">3.4</b><em>h</em></span><span class="hs-stat-l">focused today</span></div>' +
      '</div>';

    var prios = s.querySelector(".hs-prios");
    [
      { t: "Finish the APUSH DBQ outline", m: "Due 11:59 pm · 2 of 4 steps done · about 45 minutes", tag: "Due today", cls: "acc", now: true },
      { t: "Titration lab write-up", m: "Chemistry · Aeven blocked 4:00 pm for this", tag: "Tomorrow", cls: "sage" },
      { t: "Read Ch. 12 — 20 pages, Spanish III", m: "Quiz Friday · fits your bus ride", tag: "Friday", cls: "neutral" }
    ].forEach(function (d, i) {
      var row = el("div", "hs-prio" + (d.now ? " now" : ""));
      row.innerHTML =
        '<span class="hs-check">' + ICON.checkSm + '</span>' +
        '<span class="hs-prio-n">' + (i + 1) + '</span>' +
        '<div class="hs-prio-body"><p class="t">' + d.t + '</p><p class="m">' + d.m + '</p></div>' +
        '<span class="hs-tag ' + d.cls + '">' + d.tag + '</span>';
      prios.appendChild(row);
    });
    return s;
  }

  /* ── Planner ─────────────────────────────────────────────────────────────
     The story: drag a block onto a fuller day, the week rebalances itself,
     the due-date pill re-reads, the timeline redraws. */
  function buildPlanner() {
    var s = el("div", "hs-screen hs-plan");
    var days = [
      { k: "mon", d: "Mon", n: 20 },
      { k: "tue", d: "Tue", n: 21 },
      { k: "wed", d: "Wed", n: 22, today: true },
      { k: "thu", d: "Thu", n: 23 },
      { k: "fri", d: "Fri", n: 24 }
    ];
    s.innerHTML =
      '<div class="hs-plan-head">' +
        '<div><p class="hs-eyebrow">Week of 20 October</p><h2 class="hs-plan-title">Planner</h2></div>' +
        '<div class="hs-plan-load"><span class="hs-plan-load-l">Thursday load</span>' +
          '<span class="hs-plan-load-bar"><i data-load></i></span>' +
          '<span class="hs-plan-load-v" data-loadv>Heavy</span></div>' +
      '</div>' +
      '<div class="hs-plan-grid">' +
        days.map(function (d) {
          return '<div class="hs-plan-col" data-day="' + d.k + '">' +
            '<div class="hs-plan-dh"><span class="dw">' + d.d + '</span>' +
            '<span class="dn' + (d.today ? " today" : "") + '">' + d.n + '</span></div>' +
            '<div class="hs-plan-drop" data-drop="' + d.k + '"></div></div>';
        }).join("") +
      '</div>' +
      '<div class="hs-plan-tl"><div class="hs-plan-tl-h"><span>Tonight</span><span class="hs-plan-tl-tot" data-tot>2h 15m</span></div>' +
        '<div class="hs-plan-tl-track">' +
          '<i class="hs-plan-seg" data-seg="a" style="--c:' + CO.apush + '"></i>' +
          '<i class="hs-plan-seg" data-seg="b" style="--c:' + CO.chem + '"></i>' +
          '<i class="hs-plan-seg" data-seg="c" style="--c:' + CO.span + '"></i>' +
        '</div>' +
        '<div class="hs-plan-tl-keys">' +
          '<span><i style="background:' + CO.apush + '"></i>DBQ outline</span>' +
          '<span><i style="background:' + CO.chem + '"></i>Titration lab</span>' +
          '<span data-key="c"><i style="background:' + CO.span + '"></i>Spanish reading</span>' +
        '</div></div>';

    var BLOCKS = {
      mon: [{ t: "Problem set 4", c: CO.alg, d: "40m" }],
      tue: [{ t: "Spanish reading", c: CO.span, d: "25m", id: "drag" }],
      wed: [{ t: "DBQ outline", c: CO.apush, d: "45m" }],
      thu: [{ t: "Titration lab", c: CO.chem, d: "50m" }, { t: "Gatsby essay", c: CO.eng, d: "35m" }],
      fri: [{ t: "Vocab quiz", c: CO.span, d: "20m" }]
    };
    Object.keys(BLOCKS).forEach(function (k) {
      var drop = s.querySelector('[data-drop="' + k + '"]');
      BLOCKS[k].forEach(function (b) {
        var block = el("div", "hs-plan-block");
        block.style.setProperty("--c", b.c);
        block.style.background = tint(b.c);
        block.innerHTML = '<span class="bt">' + b.t + '</span><span class="bd">' + b.d + '</span>';
        if (b.id) block.dataset.block = b.id;
        drop.appendChild(block);
      });
    });
    return s;
  }

  /* ── Aeven AI ────────────────────────────────────────────────────────────
     The story: type a real question, watch it think, watch the answer stream,
     sources resolve, follow-ups arrive, the thread scrolls itself. */
  function buildAeven() {
    var s = el("div", "hs-screen hs-ai");
    s.innerHTML =
      '<div class="hs-ai-head">' +
        '<span class="hs-ai-mark">' + ICON.aevenMark + '</span>' +
        '<div><p class="hs-ai-name">Aeven</p><p class="hs-ai-ctx">Reading your week · 6 courses · 4 deadlines</p></div>' +
      '</div>' +
      '<div class="hs-ai-thread">' +
        '<div class="hs-bubble hs-bubble--ai"><p>Morning, Maya. Chemistry\'s the one with a deadline attached — want to start there?</p></div>' +
      '</div>' +
      '<div class="hs-ai-composer">' +
        '<div class="hs-ai-input"><span class="hs-ai-text"></span><span class="hs-caret"></span></div>' +
        '<span class="hs-ai-send">' + ICON.send + '</span>' +
      '</div>';
    return s;
  }

  /* ── Workspace / Notes ───────────────────────────────────────────────────
     The story: open a document, type into it, select a phrase, the formatting
     bar floats up, apply a highlight, autosave confirms, the caret keeps
     blinking because the student is still there. */
  function buildNotes() {
    var s = el("div", "hs-screen hs-note");
    s.innerHTML =
      '<div class="hs-note-bar">' +
        '<div class="hs-note-crumbs"><span>Notes</span><i>/</i><span>Chemistry</span><i>/</i><b class="hs-note-file">Titration — lab write-up</b></div>' +
        '<span class="hs-save"><i class="hs-save-spin"></i><i class="hs-save-tick">' + ICON.cloud + '</i><span class="hs-save-l">Saved</span></span>' +
      '</div>' +
      '<div class="hs-note-sheet">' +
        '<div class="hs-note-open">' +
          '<div class="hs-sk hs-sk-t"></div><div class="hs-sk hs-sk-a"></div>' +
          '<div class="hs-sk hs-sk-b"></div><div class="hs-sk hs-sk-c"></div>' +
        '</div>' +
        '<div class="hs-note-doc">' +
          '<h3 class="hs-note-h">Titration — lab write-up</h3>' +
          '<p class="hs-note-meta">Chemistry · draft · last opened Monday</p>' +
          '<p class="hs-note-p">We titrated 25.0 mL of the unknown acid against 0.100 M NaOH, ' +
            'recording the volume at the point the indicator turned.</p>' +
          '<p class="hs-note-p hs-note-live"><span class="hs-note-typed"></span><span class="hs-caret hs-caret--doc"></span></p>' +
        '</div>' +
        '<div class="hs-fmt"><span class="hs-fmt-b" data-fmt="b">' + ICON.bold + '</span>' +
          '<span class="hs-fmt-b" data-fmt="i">' + ICON.italic + '</span>' +
          '<span class="hs-fmt-b" data-fmt="h">' + ICON.hilite + '</span>' +
          '<span class="hs-fmt-sep"></span>' +
          '<span class="hs-fmt-b" data-fmt="l">' + ICON.link + '</span></div>' +
      '</div>';
    return s;
  }

  /* ── Catalog ─────────────────────────────────────────────────────────────
     The story: scroll the shelf with momentum, hover previews wake up, a
     thumbnail resolves out of its skeleton, open a course, come back. */
  function buildCatalog() {
    var s = el("div", "hs-screen hs-catalog");
    var courses = [
      { n: "Algebra 2", c: CO.alg, g: "A2", u: "12 units · 84 lessons", p: 0.62 },
      { n: "AP Biology", c: CO.bio, g: "AB", u: "8 units · 61 lessons", p: 0.24, feat: true },
      { n: "Chemistry", c: CO.chem, g: "CH", u: "10 units · 72 lessons", p: 0.48 },
      { n: "AP US History", c: CO.apush, g: "AU", u: "9 units · 55 lessons", p: 0.71 },
      { n: "English 11", c: CO.eng, g: "E11", u: "6 units · 40 lessons", p: 0.35 },
      { n: "Spanish 3", c: CO.span, g: "S3", u: "11 units · 66 lessons", p: 0.19 },
      { n: "Physics 1", c: CO.alg, g: "P1", u: "9 units · 58 lessons", p: 0.08 },
      { n: "Statistics", c: CO.chem, g: "ST", u: "7 units · 44 lessons", p: 0.52 },
      { n: "World History", c: CO.apush, g: "WH", u: "10 units · 63 lessons", p: 0.41 }
    ];
    s.innerHTML =
      '<h2 class="hs-cat-title">Every course you\'d actually take.</h2>' +
      '<p class="hs-cat-sub">72 courses, each wired to the closest Khan Academy course.</p>' +
      '<div class="hs-cat-scroll"><div class="hs-cat-grid"></div></div>' +
      '<div class="hs-lesson">' +
        '<div class="hs-lesson-frame">' +
          '<div class="hs-lesson-video">' +
            '<div class="hs-lesson-shimmer"></div>' +
            '<span class="hs-lesson-play">' + ICON.play + '</span>' +
          '</div>' +
          '<div class="hs-lesson-bar"><i></i></div>' +
        '</div>' +
        '<h3 class="hs-lesson-title">AP Biology</h3>' +
        '<p class="hs-lesson-meta">Khan Academy · Unit 1 — Chemistry of life</p>' +
      '</div>';

    var grid = s.querySelector(".hs-cat-grid");
    courses.forEach(function (c) {
      var card = el("div", "hs-cat-card");
      card.dataset.name = c.n.toLowerCase();
      if (c.feat) card.dataset.feat = "1";
      card.innerHTML =
        '<div class="hs-cat-cover" style="background:' + tint(c.c) + '">' +
          '<span class="blob" style="right:-20px;top:-24px;width:80px;height:80px;background:' + c.c + ';opacity:.28"></span>' +
          '<span class="glyph" style="color:' + c.c + '">' + c.g + '</span>' +
          '<span class="hs-cat-peek">' + ICON.play + ' Preview</span>' +
        '</div>' +
        '<div class="hs-cat-body"><p class="hs-cat-name">' + c.n + '</p>' +
          '<p class="hs-cat-units">' + c.u + '</p>' +
          '<div class="hs-cat-prog"><i data-p="' + c.p + '" style="background:' + c.c + '"></i></div>' +
          '<div class="hs-cat-foot"><button class="hs-cat-add">+ Add to schedule</button>' +
            '<span class="hs-cat-khan">' + ICON.khan + '</span></div></div>';
      grid.appendChild(card);
    });
    return s;
  }

  /* ── Courses ─────────────────────────────────────────────────────────────
     A quieter beat between the loud ones: the term reads back at you, GPA
     counts up, grade bars fill from data. */
  function buildCourses() {
    var s = el("div", "hs-screen hs-courses");
    var cs = [
      { n: "Algebra 2", c: CO.alg, code: "MATH 231 · Honors", g: "A-", pct: 0.91, done: 1, total: 2, next: "Problem set 4" },
      { n: "Chemistry", c: CO.chem, code: "SCI 220 · Standard", g: "A", pct: 0.93, done: 1, total: 3, next: "Titration lab" },
      { n: "AP US History", c: CO.apush, code: "HIST 405 · AP", g: "B", pct: 0.84, done: 0, total: 2, next: "DBQ outline" },
      { n: "English 11", c: CO.eng, code: "ENG 311 · Standard", g: "B+", pct: 0.88, done: 1, total: 2, next: "Gatsby essay" }
    ];
    s.innerHTML =
      '<div class="hs-crs-head"><div><p class="hs-eyebrow">The term so far</p>' +
        '<h2 class="hs-crs-title">Courses</h2></div>' +
        '<div class="hs-crs-gpa"><span class="n" data-gpa>3.63</span><span class="l">Weighted GPA</span></div></div>' +
      '<div class="hs-crs-grid"></div>';
    var grid = s.querySelector(".hs-crs-grid");
    cs.forEach(function (c) {
      var card = el("div", "hs-crs-card");
      card.innerHTML =
        '<span class="hs-crs-band" style="background:' + c.c + '"></span>' +
        '<div class="hs-crs-top"><div><p class="hs-crs-kicker">' + c.code + '</p>' +
          '<p class="hs-crs-name">' + c.n + '</p></div>' +
          '<span class="hs-crs-disc" style="background:' + deepen(c.c) + '">' + c.g + '</span></div>' +
        '<div class="hs-crs-prog"><div class="hs-crs-proghead"><span>' + c.done + ' of ' + c.total + ' done</span>' +
          '<span data-pct>0%</span></div>' +
          '<div class="hs-crs-bar"><i data-fill="' + c.pct + '" style="background:' + c.c + '"></i></div></div>' +
        '<div class="hs-crs-foot"><p class="k">Next up</p><p class="nt">' + c.next + '</p></div>';
      grid.appendChild(card);
    });
    return s;
  }

  /* ══════════════════════════════════════════════════════════════════════════
     8 · Assemble the frame
     ══════════════════════════════════════════════════════════════════════════ */

  var frame = el("div", "hs-frame");
  var rail = buildRail("today");
  var stage = el("div", "hs-stage");

  var today = buildToday(), planner = buildPlanner(), aevenScreen = buildAeven(),
      notes = buildNotes(), catalog = buildCatalog(), courses = buildCourses();
  var screens = { today: today, planner: planner, aeven: aevenScreen, notes: notes, catalog: catalog, courses: courses };
  Object.keys(screens).forEach(function (k) { stage.appendChild(screens[k]); });

  /* Toast stack — notifications arrive, sit, and retire themselves. */
  var toasts = el("div", "hs-toasts");
  stage.appendChild(toasts);

  var side = el("div", "hs-aeven");
  side.innerHTML =
    '<div class="hs-aeven-head"><span class="hs-aeven-orb" role="img" aria-label="Aeven AI">' + ICON.aevenMark + '</span>' +
      '<span class="hs-aeven-name">Aeven</span><span class="hs-aeven-kbd">⌘J</span></div>' +
    '<p class="hs-aeven-stream"></p>' +
    '<div class="hs-aeven-card"><span class="hs-aeven-kicker">Noticed</span><p></p></div>' +
    '<div class="hs-aeven-note"><span>Ask Aeven anything</span><b>' + ICON.send + '</b></div>';

  frame.appendChild(rail); frame.appendChild(stage); frame.appendChild(side);

  /* Swap out the server-rendered first frame in one go. It carries the same
     Today screen this engine builds, so the handover is a replacement rather
     than a rebuild from blank. */
  mount.textContent = "";
  mount.appendChild(frame);
  /* Marks the frame as engine-driven. A handful of celebration animations —
     the check ring, the streak ring — are scoped to this, because the poster
     ships with a completed task in it and should not replay the reward for
     something the visitor did not just do. */
  mount.classList.add("hs-live");
  /* Diagnostic hook. The Clock's task count is the single number that tells
     you whether this engine is leaking: it should oscillate around a small
     figure forever, never trend upward. Left in deliberately — it costs
     nothing and it is how the runaway growth that crashed the tab was found. */
  window.__clockSize = Clock.size;
  if (!mount.parentNode.querySelector(".hs-fade")) {
    mount.parentNode.insertBefore(el("div", "hs-fade"), mount.nextSibling);
  }

  var cursor = Pointer(mount);

  /* ── screen switching ────────────────────────────────────────────────────
     Outgoing screen recedes and blurs a touch; incoming rises into focus.
     Depth, not a crossfade. */
  var currentScreen = "today";
  function show(name) {
    if (name === currentScreen) return Promise.resolve();
    var from = screens[currentScreen], to = screens[name];
    currentScreen = name;
    /* The AI screen IS Aeven, so the side rail retires while it is open —
       two Aeven panels side by side reads as a layout mistake rather than a
       product. It slides out rather than disappearing. */
    frame.classList.toggle("hs-no-side", name === "aeven");
    if (from) { from.classList.remove("on"); from.classList.add("out"); }
    to.classList.remove("out");
    /* Force a style flush between removing `out` and adding `on` so the
       incoming screen genuinely animates from its offset start state. */
    void to.offsetWidth;
    to.classList.add("on");
    rail.querySelectorAll(".hs-rail-item").forEach(function (it) {
      it.classList.toggle("on", it.dataset.view === name);
    });
    return wait(REDUCE ? 0 : 380).then(function () {
      if (from) from.classList.remove("out");
    });
  }

  /* ── the side rail's voice ───────────────────────────────────────────────
     Aeven narrates from the right-hand panel while the student works in the
     middle. Streamed, never pasted. */
  var streamNode = side.querySelector(".hs-aeven-stream");
  var cardNode = side.querySelector(".hs-aeven-card");
  var orb = side.querySelector(".hs-aeven-orb");

  async function aevenSay(text, opts) {
    opts = opts || {};
    if (opts.think !== false) {
      orb.classList.add("thinking");
      await wait(rand(320, 620));
      orb.classList.remove("thinking");
    }
    await streamInto(streamNode, text, opts);
  }
  async function aevenCard(text) {
    var p = cardNode.querySelector("p");
    p.textContent = "";
    cardNode.classList.add("show");
    await wait(240);
    await streamInto(p, text);
  }
  function aevenReset() {
    streamNode.textContent = "";
    streamNode.classList.remove("streaming");
    cardNode.classList.remove("show");
    cardNode.querySelector("p").textContent = "";
    orb.classList.remove("thinking");
  }

  /* ── toasts ──────────────────────────────────────────────────────────────
     Each one owns its own lifetime; the stack reflows on a spring as entries
     come and go. */
  function toast(msg, opts) {
    opts = opts || {};
    if (REDUCE) return Promise.resolve();
    var t = el("div", "hs-toast" + (opts.tone ? " " + opts.tone : ""),
      '<span class="hs-toast-dot"></span><span class="hs-toast-msg"></span>');
    t.querySelector(".hs-toast-msg").textContent = msg;
    toasts.appendChild(t);
    /* Hard ceiling. Each toast retires itself, so the stack is self-limiting
       in normal running — but if the clock is ever paused mid-dwell the
       pending removals stall while new ones keep arriving, and the stack is
       the one thing here that grows without a scene reset to clear it. */
    while (toasts.children.length > 4) toasts.removeChild(toasts.firstChild);
    void t.offsetWidth;
    t.classList.add("in");
    /* Dismiss itself after a dwell that varies — three notifications in a row
       with identical lifetimes is the tell that nobody is really there. */
    wait(opts.hold || rand(2100, 3000)).then(function () {
      t.classList.remove("in");
      t.classList.add("out");
      return wait(420);
    }).then(function () { t.remove(); });
    return wait(120);
  }

  /* ── navigation ──────────────────────────────────────────────────────────
     Always through the rail, always a real click. */
  async function goTo(name) {
    if (currentScreen === name) return;
    var item = rail.querySelector('.hs-rail-item[data-view="' + name + '"]');
    if (item) {
      await cursor.toEl(item);
      await cursor.click();
    }
    await show(name);
    await wait(rand(180, 300));
  }

  /* Move to a fractional position inside an element's box (0..1 on each axis).
     Safer than centre-plus-pixel-offset, which on a short element pushes the
     pointer clean off the thing it was aiming at. */
  function cursorToPoint(node, fx, fy) {
    if (!node) return Promise.resolve();
    var r = node.getBoundingClientRect(), h = mount.getBoundingClientRect();
    return cursor.moveTo(r.left - h.left + r.width * fx, r.top - h.top + r.height * fy);
  }

  /* Hover helper: move onto a thing, let it respond, hold for a human beat. */
  async function hover(node, ms, opts) {
    await cursor.toEl(node, opts);
    node.classList.add("hover");
    await wait(ms == null ? rand(280, 520) : ms);
  }
  function unhover(node) { node.classList.remove("hover"); }

  /* ══════════════════════════════════════════════════════════════════════════
     9 · Scenes

     Each scene is one complete story with a beginning, a turn and a result.
     They are written to be re-enterable: the reset for a scene runs before it
     plays, never after, so the frame at the seam is always a settled screen
     rather than a half-cleared one.
     ══════════════════════════════════════════════════════════════════════════ */

  /* ── Scene · Dashboard ─────────────────────────────────────────────────── */
  function resetToday() {
    today.querySelectorAll(".hs-prio").forEach(function (r, i) {
      r.classList.toggle("now", i === 0);
      r.classList.remove("done", "leaving", "hover");
      r.style.transform = ""; r.style.opacity = "";
      r.querySelector(".hs-check").classList.remove("checked");
      r.querySelector(".hs-prio-n").textContent = String(i + 1);
    });
    var ring = today.querySelector(".hs-ring-fill");
    var len = ring.__len || (ring.__len = ring.getTotalLength());
    ring.style.strokeDasharray = len;
    /* jump(), not a bare __v write: the spring is cached on the node now, and
       resetting the field behind its back leaves it interpolating from a value
       it no longer holds. */
    resetAnim(ring, 0);
    ring.style.strokeDashoffset = len;
    /* Counters keep a spring cached on the node, so a reset has to move the
       spring back too — writing only the text leaves the next countTo starting
       from wherever the last one finished. */
    countReset(today.querySelector(".hs-ring-n"), 0, "0");
    countReset(today.querySelector('[data-stat="streak"] b'), 11, "11");
    countReset(today.querySelector('[data-stat="done"]'), 6, "6");
    countReset(today.querySelector('[data-stat="focus"]'), 3.4, "3.4");
    today.querySelectorAll(".hs-mini-day").forEach(function (d) { d.classList.remove("hs-mini-hit"); });
    today.querySelector(".hs-stats").classList.remove("lit");
  }

  async function sceneDashboard() {
    resetToday();
    await goTo("today");
    await wait(rand(340, 560));

    var rows = today.querySelectorAll(".hs-prio");
    var first = rows[0], check = first.querySelector(".hs-check");

    /* Read the row before acting on it — the pause is where the demo earns
       the claim that somebody is deciding rather than executing. */
    await hover(first, rand(420, 700), { ox: 40 });
    await cursor.toEl(check, { exact: true });
    await cursor.click();
    unhover(first);

    check.classList.add("checked");
    first.classList.add("done");

    /* Everything downstream of the tick fires together, the way a real app
       settles after a write: ring, streak, counters, calendar. */
    var ring = today.querySelector(".hs-ring-fill");
    ringTo(ring, 1 / 3);
    countTo(today.querySelector(".hs-ring-n"), 0, 1);
    today.querySelector(".hs-stats").classList.add("lit");

    await wait(rand(220, 330));
    var flame = today.querySelector(".hs-flame");
    flame.classList.remove("pop"); void flame.offsetWidth; flame.classList.add("pop");
    countTo(today.querySelector('[data-stat="streak"] b'), 11, 12);
    countTo(today.querySelector('[data-stat="done"]'), 6, 7);
    countTo(today.querySelector('[data-stat="focus"]'), 3.4, 4.1, {
      format: function (v) { return v.toFixed(1); }
    });
    today.querySelector(".hs-mini-day.hs-mini-today").classList.add("hs-mini-hit");

    toast("Streak extended — 12 days", { tone: "good" });
    aevenSay("Nice — that clears your morning.");

    await wait(rand(420, 620));
    first.classList.add("leaving");
    await wait(rand(300, 400));
    rows[1].classList.add("now");
    rows[1].querySelector(".hs-prio-n").textContent = "1";
    rows[2].querySelector(".hs-prio-n").textContent = "2";

    await wait(rand(500, 800));
    await aevenCard("You're two days past your best streak.");
    await wait(rand(900, 1400));
  }

  /* ── Scene · Planner ───────────────────────────────────────────────────── */
  function resetPlanner() {
    var block = planner.querySelector('[data-block="drag"]');
    if (block) {
      var home = planner.querySelector('[data-drop="tue"]');
      if (block.parentNode !== home) home.appendChild(block);
      block.classList.remove("lift", "settling", "landed");
      block.style.transform = ""; block.style.width = "";
      block.style.position = ""; block.style.left = ""; block.style.top = ""; block.style.zIndex = "";
    }
    planner.querySelectorAll(".hs-plan-drop").forEach(function (d) { d.classList.remove("armed", "over"); });
    planner.querySelectorAll(".hs-plan-block").forEach(function (b) { b.classList.remove("shift", "hover"); });
    resetAnim(planner.querySelector("[data-load]"), 0.86);
    planner.querySelector("[data-load]").style.transform = "scaleX(.86)";
    planner.querySelector("[data-loadv]").textContent = "Heavy";
    planner.querySelector("[data-loadv]").className = "hs-plan-load-v heavy";
    countReset(planner.querySelector("[data-tot]"), 135, "2h 15m");
    planner.querySelector('[data-key="c"]').classList.remove("dim");
    ["a", "b", "c"].forEach(function (k, i) {
      var seg = planner.querySelector('[data-seg="' + k + '"]');
      /* Through resetAnim so the cached spring is moved with the value. Writing
         __v alone left the spring interpolating toward a target from a position
         it no longer held, so it never satisfied its rest test and never left
         the Clock. */
      resetAnim(seg, [0.42, 0.36, 0.22][i]);
      seg.style.flexGrow = seg.__v;
    });
  }

  /* The drag is done with the block detached into the stage's coordinate
     space and driven by the same spring the pointer uses, one step behind it.
     That lag is what makes a dragged object feel like it has weight. */
  async function scenePlanner() {
    resetPlanner();
    await goTo("planner");
    await wait(rand(300, 480));

    var block = planner.querySelector('[data-block="drag"]');
    var target = planner.querySelector('[data-drop="wed"]');
    if (!block || !target) return;

    await hover(block, rand(260, 420));

    /* Measure once, before anything moves. */
    var stageRect = stage.getBoundingClientRect();
    var bRect = block.getBoundingClientRect();
    var startX = bRect.left - stageRect.left, startY = bRect.top - stageRect.top;

    await cursor.down();
    /* Detach: fixed size, absolute in the stage, so the source column can
       close the gap behind it while the block travels. */
    block.style.width = bRect.width + "px";
    block.style.position = "absolute";
    block.style.left = startX + "px";
    block.style.top = startY + "px";
    block.style.zIndex = "30";
    stage.appendChild(block);
    block.classList.add("lift");
    planner.querySelectorAll(".hs-plan-drop").forEach(function (d) { d.classList.add("armed"); });

    /* Follow the pointer directly, with a small exponential lag.

       This used to drive the block through two Springs, which is why the drag
       visibly trailed the cursor: Spring.set() only schedules its integrator
       when the spring is at rest, but this callback retargets both springs on
       every single frame, so the integrator was always one frame behind the
       target it was chasing and never got to converge. The gap never closed —
       the block simply lagged for the whole drag.

       A held object does not need a spring anyway. It needs to be where your
       hand is, a hair late. One exponential smoothing term does that, is
       frame-rate independent, and cannot fall behind the way the spring did. */
    var grabOx = cursor.pos().x - (startX + bRect.width / 2);
    var grabOy = cursor.pos().y - (startY + bRect.height / 2);
    var curX = startX, curY = startY, tilt = 0;
    var follow = function (dt) {
      var wantX = cursor.pos().x - grabOx - bRect.width / 2;
      var wantY = cursor.pos().y - grabOy - bRect.height / 2;
      /* 1 - e^(-rate·dt) keeps the smoothing identical whether the frame took
         8ms or 40ms. A high rate means it reads as "held", not "dragged on a
         rubber band". */
      var a = 1 - Math.exp(-26 * dt);
      var prevX = curX;
      curX += (wantX - curX) * a;
      curY += (wantY - curY) * a;
      /* Tilt into the direction of travel, like a card held at a corner —
         eased separately so it does not snap on a fast flick. */
      var want = clamp((curX - prevX) * 0.55, -6, 6);
      tilt += (want - tilt) * (1 - Math.exp(-12 * dt));
      block.style.transform = "translate3d(" + (curX - startX).toFixed(2) + "px," +
        (curY - startY).toFixed(2) + "px,0) rotate(" + tilt.toFixed(2) + "deg) scale(1.04)";
    };
    Clock.add(follow);

    /* Carry it up and across in two moves — a person lifts clear of the
       column before crossing, they do not drag through their own list. */
    var tRect = target.getBoundingClientRect();
    var midX = cursor.pos().x + (tRect.left - stageRect.left - startX) * 0.45;
    await cursor.moveTo(midX, cursor.pos().y - rand(24, 44));
    target.classList.add("over");
    /* Existing blocks in the destination make room. */
    target.querySelectorAll(".hs-plan-block").forEach(function (b) { b.classList.add("shift"); });

    var dropX = tRect.left - stageRect.left + tRect.width / 2 + grabOx;
    var dropY = tRect.top - stageRect.top + rand(26, 40) + grabOy;
    await cursor.moveTo(dropX, dropY);
    await wait(rand(140, 240));

    await cursor.up();
    Clock.remove(follow);
    block.classList.remove("lift");
    block.classList.add("settling");

    /* Re-home it and let the spring carry the last few pixels: the block
       lands into the layout rather than teleporting into a slot. */
    var finalPre = block.getBoundingClientRect();
    block.style.position = ""; block.style.left = ""; block.style.top = "";
    block.style.width = ""; block.style.zIndex = "";
    block.style.transform = "";
    target.appendChild(block);
    target.classList.remove("over");
    target.querySelectorAll(".hs-plan-block").forEach(function (b) { b.classList.remove("shift"); });
    planner.querySelectorAll(".hs-plan-drop").forEach(function (d) { d.classList.remove("armed"); });

    var finalPost = block.getBoundingClientRect();
    var dx = finalPre.left - finalPost.left, dy = finalPre.top - finalPost.top;
    if (!REDUCE && (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5)) {
      var sx = Spring(dx, { stiffness: 240, damping: 21 });
      var sy = Spring(dy, { stiffness: 240, damping: 21 });
      var scl = Spring(1.04, { stiffness: 260, damping: 20 });
      var land = function () {
        block.style.transform = "translate3d(" + sx.get().toFixed(2) + "px," + sy.get().toFixed(2) + "px,0) scale(" + scl.get().toFixed(3) + ")";
        if (Math.abs(sx.get()) < 0.05 && Math.abs(sy.get()) < 0.05 && Math.abs(scl.get() - 1) < 0.002) {
          block.style.transform = "";
          block.classList.remove("settling");
          block.classList.add("landed");
          return false;
        }
      };
      /* Paint the starting offset NOW, in the same frame the block was
         re-homed. Without this the block renders once at its final slot
         position — transform was just cleared to measure finalPost — and only
         jumps back to dx/dy when the first land() frame runs, which reads as a
         flicker at the moment of the drop. */
      block.style.transform = "translate3d(" + dx.toFixed(2) + "px," + dy.toFixed(2) + "px,0) scale(1.04)";
      sx.set(0); sy.set(0); scl.set(1);
      Clock.add(land);
    } else {
      block.classList.remove("settling");
      block.classList.add("landed");
    }

    /* The week rebalances: Thursday's load drops, tonight's timeline grows a
       segment, the total re-reads. All interpolated, none of it a jump. */
    await wait(rand(200, 320));
    barTo(planner.querySelector("[data-load]"), 0.52);
    var loadV = planner.querySelector("[data-loadv]");
    loadV.className = "hs-plan-load-v ok";
    loadV.textContent = "Balanced";

    var segs = ["a", "b", "c"].map(function (k) { return planner.querySelector('[data-seg="' + k + '"]'); });
    [0.36, 0.31, 0.33].forEach(function (v, i) {
      /* Cached on the node. Building a fresh Spring per cycle pushed three new
         step closures onto the Clock every time the Planner played, and
         resetPlanner moved seg.__v behind their backs so they could not reach
         their rest condition and retire — three permanent tasks per loop,
         growing without limit. This is what was crashing the tab. */
      var s = segs[i].__spring || (segs[i].__spring = Spring(segs[i].__v, {
        stiffness: 140, damping: 22, restDelta: 0.001,
        onUpdate: function (val) { segs[i].__v = val; segs[i].style.flexGrow = val; }
      }));
      s.set(v);
    });
    planner.querySelector('[data-key="c"]').classList.add("dim");
    countTo(planner.querySelector("[data-tot]"), 135, 175, {
      format: function (v) {
        var m = Math.round(v);
        return Math.floor(m / 60) + "h " + String(m % 60).padStart(2, "0") + "m";
      }
    });

    toast("Spanish reading moved to today");
    await aevenSay("Thursday was carrying three things. Now it's carrying two.");
    await wait(rand(900, 1400));
  }

  /* ── Scene · Aeven AI ──────────────────────────────────────────────────── */
  /* Short, plain questions a student would actually type — and the ones this
     product is for. "How's my week?" is Aeven's whole job; a chemistry lecture
     is a different app's demo. Short question, short answer, quick exchange. */
  var AI_QUESTIONS = [
    {
      q: "how's my week looking?",
      a: "Busier Thursday than the rest. Three things land that day, and the titration write-up is the long one — I'd start it tonight while Wednesday is quiet. Everything else has room.",
      sources: [
        { t: "Your calendar · 20–24 Oct", m: "6 courses · 4 deadlines" },
        { t: "Chemistry · titration lab", m: "Due Thursday" }
      ],
      follow: ["Move something off Thursday", "What's due first?", "Block time tonight"]
    },
    {
      q: "what should I do first?",
      a: "The DBQ outline. It's due tonight, you're two steps in, and it needs about forty-five minutes — your free period at eleven covers it with room to spare.",
      sources: [
        { t: "APUSH · DBQ outline", m: "Due 11:59 pm · 2 of 4 steps" },
        { t: "Today's schedule", m: "Free period · 11:00" }
      ],
      follow: ["Add it to my day", "What comes after?", "How long will the rest take?"]
    },
    {
      q: "am I behind on anything?",
      a: "Nothing overdue. Spanish reading is the only thing that's slipped — it was meant for Tuesday and it's still open, but it's twenty minutes and the quiz isn't until Friday.",
      sources: [
        { t: "Spanish 3 · Ch. 12 reading", m: "Planned Tuesday · still open" },
        { t: "Assignments · 5 open", m: "None overdue" }
      ],
      follow: ["Reschedule the reading", "Show me this week", "What's at risk?"]
    }
  ];

  function resetAeven() {
    var thread = aevenScreen.querySelector(".hs-ai-thread");
    thread.innerHTML = '<div class="hs-bubble hs-bubble--ai"><p>Morning, Maya. Chemistry\'s the one with a deadline attached — want to start there?</p></div>';
    thread.scrollTop = 0;
    aevenScreen.querySelector(".hs-ai-text").textContent = "";
    aevenScreen.querySelector(".hs-ai-input").classList.remove("focus");
    aevenScreen.querySelector(".hs-ai-send").classList.remove("armed", "hover");
  }

  async function sceneAI() {
    resetAeven();
    await goTo("aeven");
    await wait(rand(280, 460));

    var story = pick(AI_QUESTIONS);
    var thread = aevenScreen.querySelector(".hs-ai-thread");
    var input = aevenScreen.querySelector(".hs-ai-input");
    var textNode = aevenScreen.querySelector(".hs-ai-text");
    var send = aevenScreen.querySelector(".hs-ai-send");

    /* Auto-scroll: the thread follows its own bottom on a spring, so new
       content pulls the view down rather than snapping it.

       Cached on the thread node. A fresh spring per cycle left the previous
       one on the Clock chasing a scrollTop that resetAeven had since zeroed —
       and because scrollTop clamps to the scrollable range, the value it read
       back could never satisfy the rest test, so it never retired. One more
       permanent task per visit to this scene. */
    var follow = thread.__spring || (thread.__spring = Spring(thread.scrollTop, {
      stiffness: 110, damping: 22, restDelta: 0.4,
      onUpdate: function (v) { thread.scrollTop = v; }
    }));
    follow.jump(thread.scrollTop);
    var stick = function () { follow.set(thread.scrollHeight - thread.clientHeight); };

    await cursor.toEl(input, { ox: -60 });
    await cursor.click();
    input.classList.add("focus");
    await wait(rand(240, 420));

    /* Quick, confident typing — someone who already knows what they want to
       ask. The realistic 52-78ms/char cadence took five seconds on a question
       this length, which is longer than the answer and reads as the demo
       stalling rather than a person thinking. Typos are rarer here too: at
       this speed a repair costs proportionally more of the scene. */
    var typist = Typist({ baseDelay: rand(30, 42), typoRate: 0.02 });
    await typist.write(story.q, function (v) {
      textNode.textContent = v;
      send.classList.toggle("armed", v.length > 2);
    });

    await wait(rand(170, 300));                 // read it back before sending
    await hover(send, rand(90, 150), { exact: true });
    await cursor.click();
    unhover(send);

    /* The question becomes a bubble; the composer empties. */
    var mine = el("div", "hs-bubble hs-bubble--me", "<p></p>");
    mine.querySelector("p").textContent = story.q;
    thread.appendChild(mine);
    void mine.offsetWidth; mine.classList.add("in");
    textNode.textContent = "";
    input.classList.remove("focus");
    send.classList.remove("armed");
    stick();

    /* Latency, not a loading screen. The dots need to be seen — they are what
       says a real model is working — but a second and a half of them after a
       send is the point most viewers decide nothing is happening. */
    await wait(rand(160, 280));
    var dots = el("div", "hs-dots", "<i></i><i></i><i></i>");
    thread.appendChild(dots);
    void dots.offsetWidth; dots.classList.add("in");
    stick();
    await wait(rand(380, 620));
    dots.remove();

    var reply = el("div", "hs-bubble hs-bubble--ai", "<p></p>");
    thread.appendChild(reply);
    void reply.offsetWidth; reply.classList.add("in");
    var body = reply.querySelector("p");

    /* Keep the view pinned to the bottom for as long as tokens are arriving. */
    var pin = function () { stick(); };
    Clock.add(pin);
    await streamInto(body, story.a);
    Clock.remove(pin);

    /* Sources resolve after the answer, the way a real citation pass does. */
    await wait(rand(200, 380));
    var src = el("div", "hs-src");
    src.innerHTML = '<span class="hs-src-k">Sources</span>' +
      story.sources.map(function (s, i) {
        return '<span class="hs-src-row" style="--i:' + i + '"><b>' + s.t + '</b><em>' + s.m + '</em></span>';
      }).join("");
    thread.appendChild(src);
    void src.offsetWidth; src.classList.add("in");
    stick();

    await wait(rand(420, 700));
    var fu = el("div", "hs-fu");
    fu.innerHTML = story.follow.map(function (f, i) {
      return '<span class="hs-fu-chip" style="--i:' + i + '">' + f + "</span>";
    }).join("");
    thread.appendChild(fu);
    void fu.offsetWidth; fu.classList.add("in");
    stick();

    /* Consider a follow-up without committing — the student is still reading. */
    await wait(rand(500, 800));
    var chips = fu.querySelectorAll(".hs-fu-chip");
    var chip = chips[randInt(0, chips.length - 1)];
    await hover(chip, rand(420, 760));
    unhover(chip);
    await wait(rand(600, 1000));
  }

  /* ── Scene · Workspace ─────────────────────────────────────────────────── */
  var NOTE_SENTENCES = [
    "The colour change was sharp, which suggests the indicator was well matched to the equivalence point.",
    "Averaging the three concordant titres gives a mean of 24.85 mL, well inside the 0.1 mL tolerance.",
    "The endpoint arrived a full millilitre later than the rough titration predicted, which is worth explaining."
  ];

  function resetNotes() {
    notes.querySelector(".hs-note-typed").textContent = "";
    notes.querySelector(".hs-note-open").classList.remove("gone");
    notes.querySelector(".hs-note-doc").classList.remove("in");
    notes.querySelector(".hs-fmt").classList.remove("show");
    notes.querySelectorAll(".hs-fmt-b").forEach(function (b) { b.classList.remove("on", "hover"); });
    notes.querySelector(".hs-save").className = "hs-save";
    notes.querySelector(".hs-save-l").textContent = "Saved";
    var live = notes.querySelector(".hs-note-live");
    live.classList.remove("sel", "hl");
  }

  async function sceneWorkspace() {
    resetNotes();
    await goTo("notes");
    await wait(rand(200, 340));

    /* Opening a document is a real load: skeleton first, then content, and
       the skeleton leaves rather than being switched off. */
    var open = notes.querySelector(".hs-note-open");
    var doc = notes.querySelector(".hs-note-doc");
    await wait(rand(380, 620));
    open.classList.add("gone");
    doc.classList.add("in");
    await wait(rand(420, 600));

    /* Click into the paragraph, then write. */
    var live = notes.querySelector(".hs-note-live");
    var typed = notes.querySelector(".hs-note-typed");
    /* Click at the end of the line, where the caret already is — aiming at an
       offset from the centre pushed the pointer off the sheet entirely on a
       short paragraph, and it landed on the rail. */
    await cursorToPoint(live, 0.94, 0.5);
    await cursor.click();
    await wait(rand(220, 400));

    var sentence = pick(NOTE_SENTENCES);
    var typist = Typist({ typoRate: 0.04 });
    var save = notes.querySelector(".hs-save");
    var saveL = notes.querySelector(".hs-save-l");
    var dirtyTimer = null;

    await typist.write(sentence, function (v) {
      typed.textContent = v;
      /* Autosave behaves like autosave: the indicator flips to unsaved on the
         first keystroke and only settles once typing actually stops. */
      if (save.className !== "hs-save dirty") { save.className = "hs-save dirty"; saveL.textContent = "Unsaved"; }
      if (dirtyTimer) { Clock.remove(dirtyTimer); }
      var left = 900;
      dirtyTimer = function (dt) {
        left -= dt * 1000;
        if (left > 0) return;
        save.className = "hs-save saving"; saveL.textContent = "Saving…";
        wait(rand(420, 700)).then(function () {
          save.className = "hs-save saved"; saveL.textContent = "Saved";
          return wait(1400);
        }).then(function () {
          if (save.className === "hs-save saved") save.className = "hs-save";
        });
        return false;
      };
      Clock.add(dirtyTimer);
    });

    await wait(rand(500, 800));

    /* Select a phrase by dragging across it, which is what brings the
       floating toolbar up. */
    var r = live.getBoundingClientRect();
    await cursorToPoint(live, 0.02, 0.5);
    await cursor.down();
    live.classList.add("sel");
    await cursorToPoint(live, rand(0.62, 0.9), 0.5);
    await cursor.up();

    var fmt = notes.querySelector(".hs-fmt");
    /* Park the toolbar above the selection, the way every editor does.
       Measured against the toolbar's own offset parent, NOT the mount: it is
       absolutely positioned inside the sheet, and mount-relative coordinates
       put it off by the rail width plus the screen's padding — far enough
       right that it never appeared on screen at all. */
    var pRect = (fmt.offsetParent || notes).getBoundingClientRect();
    fmt.style.left = Math.max(6, r.left - pRect.left + r.width * 0.18) + "px";
    fmt.style.top = Math.max(6, r.top - pRect.top - 52) + "px";
    fmt.classList.add("show");
    await wait(rand(340, 560));

    var hl = fmt.querySelector('[data-fmt="h"]');
    await hover(hl, rand(180, 300), { exact: true });
    await cursor.click();
    hl.classList.add("on");
    unhover(hl);
    live.classList.add("hl");
    live.classList.remove("sel");
    await wait(rand(320, 480));
    fmt.classList.remove("show");

    /* The edit is a change, so autosave runs again — and this time we watch
       it complete. */
    save.className = "hs-save saving"; saveL.textContent = "Saving…";
    await wait(rand(500, 800));
    save.className = "hs-save saved"; saveL.textContent = "Saved";
    toast("All changes saved", { tone: "good", hold: rand(1600, 2200) });

    aevenSay("Saved to Chemistry. I'll pull this into Friday's revision.");
    /* The caret goes on blinking: the student has not left. */
    await wait(rand(1100, 1700));
  }

  /* ── Scene · Catalog ───────────────────────────────────────────────────── */
  function resetCatalog() {
    var scroll = catalog.querySelector(".hs-cat-scroll");
    scroll.scrollTop = 0;
    catalog.querySelector(".hs-lesson").classList.remove("show");
    catalog.querySelector(".hs-lesson-video").classList.remove("loaded");
    resetAnim(catalog.querySelector(".hs-lesson-bar i"), 0);
    catalog.querySelector(".hs-lesson-bar i").style.transform = "scaleX(0)";
    catalog.querySelectorAll(".hs-cat-card").forEach(function (c) { c.classList.remove("hover", "opening"); });
    catalog.querySelectorAll(".hs-cat-prog i").forEach(function (i) { resetAnim(i, 0); i.style.transform = "scaleX(0)"; });
  }

  async function sceneCatalog() {
    resetCatalog();
    await goTo("catalog");
    await wait(rand(240, 400));

    var scroll = catalog.querySelector(".hs-cat-scroll");
    var cards = catalog.querySelectorAll(".hs-cat-card");

    /* Progress bars fill from their data as the shelf comes into view, on a
       stagger — this is the shelf reporting where she is, not a decoration. */
    cards.forEach(function (c, i) {
      var bar = c.querySelector(".hs-cat-prog i");
      wait(90 * i + rand(0, 60)).then(function () { barTo(bar, parseFloat(bar.dataset.p)); });
    });

    await wait(rand(500, 800));

    /* Browse: two flicks with different force, and a small correcting scroll
       back — nobody lands on the row they wanted first time. */
    await cursor.moveTo(rand(220, 380), rand(300, 380));
    await flick(scroll, rand(420, 700));
    await wait(rand(300, 520));
    await flick(scroll, rand(260, 480));
    await wait(rand(260, 420));
    if (Math.random() < 0.6) {
      await flick(scroll, -rand(120, 240));
      await wait(rand(200, 340));
    }

    /* Hover a couple of cards on the way past — a preview label wakes up. */
    var visible = [].slice.call(cards).filter(function (c) {
      var cr = c.getBoundingClientRect(), sr = scroll.getBoundingClientRect();
      return cr.top >= sr.top - 10 && cr.bottom <= sr.bottom + 10;
    });
    if (!visible.length) visible = [].slice.call(cards).slice(0, 3);

    var passing = visible[randInt(0, Math.max(0, visible.length - 2))];
    await hover(passing, rand(300, 520));
    unhover(passing);

    /* Land on the featured course. If the flicks left it off screen, glide
       to it first — the pointer is never asked to click something it cannot
       see. */
    var feat = catalog.querySelector('[data-feat="1"]') || visible[0];
    var fr = feat.getBoundingClientRect(), sr = scroll.getBoundingClientRect();
    if (fr.top < sr.top + 4 || fr.bottom > sr.bottom - 4) {
      await glideScroll(scroll, feat.offsetTop - 12, rand(520, 720));
      await wait(rand(160, 260));
    }
    await hover(feat, rand(380, 600));
    await cursor.click();
    feat.classList.add("opening");
    unhover(feat);

    /* Open the lesson. The thumbnail is genuinely absent, shimmers, and then
       resolves — the load is the point. */
    var lesson = catalog.querySelector(".hs-lesson");
    lesson.classList.add("show");
    aevenSay("AP Biology is wired to Khan's unit 1 — that's where you left off.");
    var bar = lesson.querySelector(".hs-lesson-bar i");
    await wait(rand(140, 240));
    barTo(bar, rand(0.28, 0.44));
    await wait(rand(400, 700));
    barTo(bar, rand(0.72, 0.86));
    await wait(rand(300, 520));
    await barTo(bar, 1);
    lesson.querySelector(".hs-lesson-video").classList.add("loaded");
    await wait(rand(900, 1500));

    /* Back to the shelf. The card it came from stays lit for a moment, the
       way a browser marks where you were. */
    lesson.classList.remove("show");
    await wait(rand(340, 520));
    feat.classList.remove("opening");
    await wait(rand(300, 500));
  }

  /* ── Scene · Courses ───────────────────────────────────────────────────── */
  function resetCourses() {
    courses.querySelectorAll(".hs-crs-card").forEach(function (c) { c.classList.remove("hover"); });
    courses.querySelectorAll(".hs-crs-bar i").forEach(function (i) { resetAnim(i, 0); i.style.transform = "scaleX(0)"; });
    courses.querySelectorAll("[data-pct]").forEach(function (p) { countReset(p, 0, "0%"); });
    countReset(courses.querySelector("[data-gpa]"), 3.41, "3.41");
  }

  async function sceneCourses() {
    resetCourses();
    await goTo("courses");
    await wait(rand(220, 360));

    /* Grades animate in from the data, staggered, each bar and its percentage
       moving on the same spring so the number always matches the fill. */
    courses.querySelectorAll(".hs-crs-card").forEach(function (card, i) {
      var bar = card.querySelector(".hs-crs-bar i");
      var pct = card.querySelector("[data-pct]");
      var to = parseFloat(bar.dataset.fill);
      wait(110 * i + rand(0, 80)).then(function () {
        barTo(bar, to);
        countTo(pct, 0, to * 100, { format: function (v) { return Math.round(v) + "%"; } });
      });
    });
    countTo(courses.querySelector("[data-gpa]"), 3.41, 3.63, {
      format: function (v) { return v.toFixed(2); }, stiffness: 90
    });

    await wait(rand(700, 1000));
    var cards = courses.querySelectorAll(".hs-crs-card");
    var a = cards[randInt(0, 1)], b = cards[randInt(2, 3)];
    await hover(a, rand(400, 640), { oy: -30 });
    unhover(a);
    await hover(b, rand(420, 700), { oy: -30 });
    aevenSay("Chemistry is your steadiest course — nothing there needs you today.");
    await wait(rand(400, 600));
    unhover(b);
    await aevenCard("Weighted GPA is up 0.22 since the last unit.");
    await wait(rand(900, 1300));
  }

  /* ══════════════════════════════════════════════════════════════════════════
     10 · Idle life

     A frame with nothing happening in it looks like a screenshot. These are
     the small involuntary movements that say the app is running: the clock,
     a breathing orb, an occasional ambient notification.
     ══════════════════════════════════════════════════════════════════════════ */

  var clockMins = 7 * 60 + 42;
  var clockAccum = 0;
  function idleTick(dt) {
    clockAccum += dt;
    if (clockAccum < 4.5) return;
    clockAccum = 0;
    clockMins = (clockMins + 1) % (24 * 60);
    var hh = Math.floor(clockMins / 60), mm = clockMins % 60;
    var ap = hh >= 12 ? "pm" : "am", h12 = (hh % 12) || 12;
    var s = h12 + ":" + String(mm).padStart(2, "0") + " " + ap;
    mount.querySelectorAll(".hs-clock").forEach(function (c) { c.textContent = s; });
  }
  if (!REDUCE) Clock.add(idleTick);

  var AMBIENT = [
    "Chemistry · new material posted",
    "Reminder — vocab quiz Friday",
    "Aeven kept your evening free",
    "APUSH · unit 4 study guide added",
    "Grades synced from your school"
  ];

  /* ══════════════════════════════════════════════════════════════════════════
     11 · Director
     ══════════════════════════════════════════════════════════════════════════ */

  function Director(scenes) {
    var running = false, halted = false, visible = true, ambientAt = rand(9000, 16000), ambientT = 0;

    var io = new IntersectionObserver(function (ents) {
      visible = ents[0].isIntersecting;
      Clock.setPaused(!visible || document.hidden);
    }, { threshold: 0.02 });
    io.observe(mount);
    document.addEventListener("visibilitychange", function () {
      Clock.setPaused(document.hidden || !visible);
    });

    /* Ambient notifications float in between scenes on their own schedule, so
       they never line up with a beat and never repeat at a fixed interval. */
    function ambientTick(dt) {
      ambientT += dt * 1000;
      if (ambientT < ambientAt) return;
      ambientT = 0; ambientAt = rand(11000, 22000);
      toast(pick(AMBIENT));
    }
    if (!REDUCE) Clock.add(ambientTick);

    /* Ordering is FIXED, and deliberately so: the six scenes are one student's
       session read start to finish — open the day, plan the week, ask Aeven,
       write the lab up, go looking for a course, check where the term stands.
       Scene N always follows N-1, so the demo argues something rather than
       showing six unrelated vignettes.

       Non-repetition is bought inside the scenes instead of by reordering
       them: every timing, pause, typing cadence, scroll distance, hover
       duration and cursor path is drawn fresh per run, and the AI question
       and the sentence typed into the note are picked from a set. Two loops
       tell the same story and are never timed alike. */
    /* Blocks the director while the hero is offscreen or the tab is hidden.

       This is load-bearing now that wait() resolves immediately when paused:
       without it the loop below would spin scene after scene at full CPU
       behind a frame nobody can see, which is a worse failure than the leak it
       replaced. setTimeout rather than the Clock, because the Clock is the
       thing that is stopped. */
    function idle() {
      return new Promise(function (resolve) {
        (function check() {
          if (halted || !Clock.isPaused()) return resolve();
          setTimeout(check, 200);
        })();
      });
    }

    async function loop() {
      running = true;
      while (running) {
        for (var i = 0; i < scenes.length && running; i++) {
          await idle();
          if (!running) break;
          try { await scenes[i](); } catch (e) { /* one bad scene must not end the session */ }
          if (!running) break;
          /* The gap between scenes varies, so the cycle has no metronome
             under it. This is the single most effective anti-"scripted" tell. */
          await wait(rand(260, 620));
        }
        /* A slightly longer breath at the seam than between scenes — a session
           ending and another beginning, rather than a list wrapping around. */
        if (running) await wait(rand(700, 1100));
      }
    }

    function stop() {
      running = false;
      /* Releases the idle() gate too — without it a director stopped while
         paused leaves a promise polling every 200ms for the life of the page. */
      halted = true;
      io.disconnect();
      Clock.remove(ambientTick);
      Clock.remove(idleTick);
      Clock.setPaused(true);
      flushPending();
      toasts.textContent = "";
      resetToday(); resetPlanner(); resetAeven(); resetNotes(); resetCatalog(); resetCourses();
      aevenReset();
      /* Park on Today — the same screen the static tier serves. */
      Object.keys(screens).forEach(function (k) { screens[k].classList.remove("on", "out"); });
      screens.today.classList.add("on");
      currentScreen = "today";
      rail.querySelectorAll(".hs-rail-item").forEach(function (it) {
        it.classList.toggle("on", it.dataset.view === "today");
      });
      /* Show the finished state of the Today screen so the parked frame is a
         complete picture rather than an empty one. */
      var ring = today.querySelector(".hs-ring-fill");
      var len = ring.__len || (ring.__len = ring.getTotalLength());
      ring.style.strokeDasharray = len;
      ring.style.strokeDashoffset = String(len * (2 / 3));
      today.querySelector(".hs-ring-n").textContent = "1";
    }
    return { start: loop, stop: stop };
  }

  /* ══════════════════════════════════════════════════════════════════════════
     12 · Parallax tilt

     The frame leans a few degrees toward a real pointer. Promoted to its own
     layer so a tilt frame costs a composite rather than repainting several
     hundred nodes; will-change is set here rather than in CSS so a frame
     nobody is pointing at does not hold a large layer alive.
     ══════════════════════════════════════════════════════════════════════════ */

  if (window.matchMedia("(hover:hover) and (pointer:fine)").matches && !REDUCE) {
    var tgX = 0, tgY = 0, tilting = true;
    var rx = Spring(0, { stiffness: 60, damping: 16 });
    var ry = Spring(0, { stiffness: 60, damping: 16 });
    mount.style.willChange = "transform";
    mount.style.backfaceVisibility = "hidden";

    var mRect = null;
    var refreshRect = function () { mRect = mount.getBoundingClientRect(); };
    refreshRect();
    window.addEventListener("resize", refreshRect, { passive: true });
    window.addEventListener("scroll", refreshRect, { passive: true });

    /* Retires itself once the frame has come to rest, and is re-armed by the
       next mousemove. Held permanently it kept the Clock's task list non-empty
       for the life of the page, which meant the rAF chain could never stop —
       a hero nobody is pointing at was still costing a frame every 16ms. */
    var tiltLive = false;
    var writeTilt = function () {
      if (!tilting) { tiltLive = false; return false; }
      mount.style.transform = "perspective(1800px) rotateX(" + rx.get().toFixed(3) +
        "deg) rotateY(" + ry.get().toFixed(3) + "deg)";
      if (Math.abs(rx.get()) < 0.004 && Math.abs(ry.get()) < 0.004 &&
          Math.abs(rx.velocity()) < 0.02 && Math.abs(ry.velocity()) < 0.02) {
        tiltLive = false; return false;
      }
    };
    var armTilt = function () {
      if (tiltLive || !tilting) return;
      tiltLive = true; Clock.add(writeTilt);
    };

    /* The pointer position is read in the handler and consumed by the frame
       loop — layout is never touched inside an animation frame. */
    mount.addEventListener("mousemove", function (e) {
      if (!tilting) return;
      if (!mRect) refreshRect();
      tgX = ((e.clientX - mRect.left) / mRect.width - 0.5) * 2;
      tgY = ((e.clientY - mRect.top) / mRect.height - 0.5) * 2;
      rx.set(-tgY * 1.8); ry.set(tgX * 2.2);
      armTilt();
    }, { passive: true });
    mount.addEventListener("mouseleave", function () { rx.set(0); ry.set(0); armTilt(); }, { passive: true });

    if (perf) perf.on(function () {
      tilting = false;
      mount.style.transform = "";
      mount.style.willChange = "";
      window.removeEventListener("resize", refreshRect);
      window.removeEventListener("scroll", refreshRect);
    });
  }

  /* ══════════════════════════════════════════════════════════════════════════
     13 · Boot
     ══════════════════════════════════════════════════════════════════════════ */

  resetToday();
  screens.today.classList.add("on");
  /* Seed the side panel so the frame is never blank on the right. The poster
     ships with this exact line, so the handover from HTML to engine does not
     empty a panel the visitor was already reading. */
  streamNode.textContent = "I read your week last night. Thursday was heavy, so I pulled the write-up forward.";
  cardNode.querySelector("p").textContent = "You're two days past your best streak.";
  cardNode.classList.add("show");

  /* One student's session, in the order it would actually happen. This
     sequence is load-bearing, not a list — each scene leaves the state the
     next one opens on, so reordering these breaks the story:

       1 Dashboard  she opens the day and clears the first thing on it
       2 Planner    with today underway, she rebalances the rest of the week
       3 Aeven      a question comes out of the work she just scheduled
       4 Workspace  she writes the lab up — the thing Aeven pointed her at
       5 Catalog    done for now, she goes looking for help on what's next
       6 Courses    a glance at where the term stands, and the day closes

     The loop then returns to the morning. */
  var director = Director([
    sceneDashboard,
    scenePlanner,
    sceneAI,
    sceneWorkspace,
    sceneCatalog,
    sceneCourses
  ]);

  if (!REDUCE) {
    /* A beat before anything moves: the visitor should register the frame as
       a screenshot for a moment, then notice it is live. */
    wait(rand(900, 1400)).then(function () { director.start(); });
  }

  /* The probe in perf-boot.njk measures real frames a second or two after this
     starts, and it can decide the device is not keeping up after all. Rather
     than let it stutter through the rest of the walkthrough, the frame parks on
     Today and stops costing anything. */
  if (perf) perf.on(function () {
    director.stop();
    cursor.node.remove();
  });
})();
