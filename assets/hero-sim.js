/* ============================================================================
   Aevenspace hero simulation
   A modular, dependency-free engine that renders the real app UI and drives a
   lifelike cursor through several randomised sequences. Composed of small
   components — AnimatedCursor, TimelineEngine, and per-screen builders —
   orchestrated by HeroSimulation. No React, no build step, 60fps transforms.
   ============================================================================ */
(function () {
  "use strict";
  var mount = document.getElementById("hero-sim");
  if (!mount) return;

  /* base.njk only requests this file on the full tier, so reaching here already
     means the device measured up. The guard is for the direct hit — a cached
     page, a hand-typed URL — where nothing gated the request: the static first
     frame in the markup is already correct, so the cheapest thing to do is
     leave it exactly where it is. */
  var perf = window.AevenPerf;
  if (perf && !perf.is("full")) return;

  var REDUCE = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var el = function (tag, cls, html) { var e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
  var rand = function (a, b) { return a + Math.random() * (b - a); };
  var wait = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };

  /* ── icons (feather-ish, stroke currentColor) ───────────────────────────── */
  var ICON = {
    home: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="5"/><path d="m8.5 12 2.5 2.5 4.5-5"/></svg>',
    book: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>',
    grid: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7.5" height="7.5" rx="2.5"/><rect x="13.5" y="3" width="7.5" height="7.5" rx="2.5"/><rect x="3" y="13.5" width="7.5" height="7.5" rx="2.5"/><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="2.5"/></svg>',
    cal: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4.5" width="18" height="17" rx="5"/><path d="M8 2.5v4M16 2.5v4M3 10h18"/></svg>',
    heart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 1 0-7.8 7.8L12 21.2l8.8-8.8a5.5 5.5 0 0 0 0-7.8z"/></svg>',
    spark: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="m12 3 2 5.6 5.6 2-5.6 2L12 18l-2-5.4-5.6-2 5.6-2z"/></svg>',
    search: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="rgba(32,30,29,.42)" stroke-width="2.6" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-4.3-4.3"/></svg>',
    khan: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M7 17 17 7"/><path d="M9 7h8v8"/></svg>',
    checkSm: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#f5ead8" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>',
    logo: '<svg width="30" height="30" viewBox="0 0 48 48"><defs><clipPath id="hslm"><circle cx="16.5" cy="24" r="15.5"/></clipPath></defs><circle cx="16.5" cy="24" r="15.5" fill="var(--color-accent)"/><circle cx="31.5" cy="24" r="15.5" fill="var(--color-accent-2)"/><g clip-path="url(#hslm)"><circle cx="31.5" cy="24" r="15.5" fill="var(--color-accent-2-800)"/></g></svg>'
  };

  /* course palette (Organic terracotta/sage) */
  var CO = {
    apush: "#d68f52", chem: "#7a8a5e", eng: "#8c491a", alg: "#c67139", span: "#a85f2c", bio: "#7a8a5e"
  };
  var tint = function (hex) { return "color-mix(in srgb, " + hex + " 15%, var(--color-bg))"; };
  /* Course colours are chosen for the tints they make, and several are too
     light to carry the cream grade label at WCAG AA. Deepening them toward
     the ink keeps the hue while clearing 4.5:1 on every course. */
  var deepen = function (hex) { return "color-mix(in srgb, " + hex + " 60%, var(--color-text))"; };

  /* ========================================================================
     AnimatedCursor — a lifelike pointer. Moves along eased curved paths,
     varies speed, pauses to "read", hovers before clicking, slight overshoot.
     ======================================================================== */
  function AnimatedCursor(host) {
    var node = el("div", "hs-cursor",
      '<span class="ring"></span>' +
      '<svg width="22" height="22" viewBox="0 0 24 24" fill="var(--color-bg)" stroke="var(--color-text)" stroke-width="1.4" stroke-linejoin="round"><path d="M5 3l14 7-6 2-2 6z"/></svg>');
    host.appendChild(node);
    var x = host.clientWidth * 0.5, y = host.clientHeight * 0.6;
    /* translate3d rather than translate: it forces the cursor onto its own
       compositor layer, so moving it never repaints the frame underneath.
       will-change is permanent here because this node moves for the whole
       simulation — it is one small layer, unlike the frame's. */
    node.style.willChange = "transform";
    var setT = function () { node.style.transform = "translate3d(" + x + "px," + y + "px,0)"; };
    setT();

    // ease with a gentle S-curve + a little speed variance per move
    function moveTo(tx, ty, opts) {
      opts = opts || {};
      if (REDUCE) { x = tx; y = ty; setT(); return Promise.resolve(); }
      var sx = x, sy = y;
      // control point offset perpendicular to the path → a curved arc
      var mx = (sx + tx) / 2, my = (sy + ty) / 2;
      var dx = tx - sx, dy = ty - sy;
      var dist = Math.hypot(dx, dy) || 1;
      var curve = Math.min(60, dist * 0.22) * (Math.random() < 0.5 ? -1 : 1);
      var cx = mx + (-dy / dist) * curve, cy = my + (dx / dist) * curve;
      var dur = opts.dur || Math.max(200, Math.min(560, dist * 0.85)) * rand(0.85, 1.1);
      var overshoot = opts.overshoot !== false && dist > 120;
      var start = 0, elapsed = 0;
      return new Promise(function (resolve) {
        function frame(now) {
          /* Anchor the clock to the FIRST real rAF timestamp rather than to a
             performance.now() taken before the frame was scheduled. Starting
             from the earlier stamp charges the move for the wait between
             scheduling and the first paint, which on a busy first second is
             long enough to skip visibly into the middle of the easing. */
          if (!start) start = now;
          /* Paused: hold position and keep the elapsed time frozen by pushing
             `start` forward, so the move RESUMES where it stopped. The previous
             form reset progress to zero on every paused frame, which replayed
             the whole move from its origin on resume. */
          if (host.__paused) { start = now - elapsed; requestAnimationFrame(frame); return; }
          elapsed = now - start;
          var p = Math.min(1, elapsed / dur);
          // easeInOutCubic for a natural accelerate/settle
          var e = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
          // slight overshoot near the end, then settle
          var oe = overshoot && p > 0.82 ? 1 + Math.sin((p - 0.82) / 0.18 * Math.PI) * 0.04 : 1;
          var q = 1 - e;
          x = (q * q * sx + 2 * q * e * cx + e * e * tx);
          y = (q * q * sy + 2 * q * e * cy + e * e * ty);
          x = sx + (x - sx) * oe; y = sy + (y - sy) * oe;
          setT();
          if (p < 1) requestAnimationFrame(frame); else { x = tx; y = ty; setT(); resolve(); }
        }
        // Scheduled, not called inline: invoking it synchronously burned a
        // frame writing the transform the node already had.
        requestAnimationFrame(frame);
      });
    }
    // move to an element's centre (with optional offset + read-pause after)
    function toEl(target, opts) {
      opts = opts || {};
      if (!target) return Promise.resolve();
      var r = target.getBoundingClientRect(), h = host.getBoundingClientRect();
      var tx = r.left - h.left + r.width / 2 + (opts.ox || 0);
      var ty = r.top - h.top + r.height / 2 + (opts.oy || 0);
      return moveTo(tx, ty, opts);
    }
    function press() {
      if (REDUCE) return Promise.resolve();
      node.classList.remove("press"); void node.offsetWidth; node.classList.add("press");
      return wait(260);
    }
    return { node: node, moveTo: moveTo, toEl: toEl, press: press, pos: function () { return { x: x, y: y }; } };
  }

  /* ========================================================================
     AISimulation — no-op stub.

     The Aeven rail deliberately renders header-only (see the panel markup
     below), so there is no stream or insight card to write into. The screen
     sequences still await ai.type()/ai.insight(); these keep the same async
     contract and resolve on a duration proportional to the text, so the rest
     of the simulation stays in sync. Restoring the panel body markup and the
     previous typing implementation is enough to bring the content back.
     ======================================================================== */
  function AISimulation() {
    function noop() {}
    function type(text) {
      // Approximate the old per-character cadence so downstream beats land
      // at the same moments they used to.
      return wait(REDUCE ? 0 : Math.min(2200, 280 + String(text).length * 18));
    }
    function insight() { return wait(REDUCE ? 0 : 280); }
    return { type: type, insight: insight, reset: noop, think: noop };
  }

  /* ========================================================================
     Screen builders — real app markup (Today / Calendar / Catalog + Lesson).
     Each returns its root element and any handles the sequences need.
     ======================================================================== */
  var host = mount; // shared closure ref used by cursor pause

  function railScreens(active) {
    var rail = el("div", "hs-rail");
    rail.appendChild(el("span", "hs-rail-logo", ICON.logo));
    [["today", "home"], ["checkin", "heart"], ["assignments", "check"], ["courses", "book"], ["catalog", "grid"], ["calendar", "cal"], ["aeven", "spark"]]
      .forEach(function (it) {
        var item = el("div", "hs-rail-item" + (it[0] === active ? " on" : ""), ICON[it[1]]);
        item.dataset.view = it[0];
        rail.appendChild(item);
      });
    return rail;
  }

  function buildToday() {
    var s = el("div", "hs-screen hs-today");
    s.innerHTML =
      '<p class="hs-eyebrow">Wednesday, 22 October · <span class="hs-clock">7:42 am</span></p>' +
      '<h2 class="hs-greet">Morning, Maya.</h2>' +
      '<p class="hs-lede">Three things matter today. The rest can wait — I\'ve moved it.</p>' +
      '<div class="hs-prios"></div>' +
      '<div class="hs-split">' +
        '<div class="hs-spine"><h3 class="hs-col-h">Your day</h3>' +
          '<div class="hs-slot past"><span class="time">8:15</span><span class="dot"></span><p class="st">Chemistry · Room 214</p></div>' +
          '<div class="hs-slot past"><span class="time">9:40</span><span class="dot"></span><p class="st">Algebra II · Room 108</p></div>' +
          '<div class="hs-aeven-slot"><span class="time">11:00</span><span class="k">Placed by Aeven · free period</span><p class="st">Finish the DBQ outline — 45 min</p></div>' +
        '</div>' +
        '<div class="hs-coming"><h3 class="hs-col-h">Coming up</h3>' +
          '<div class="hs-coming-row"><span class="d">Thu</span><span class="cd" style="background:' + CO.chem + '"></span><span class="ct">Titration lab write-up</span></div>' +
          '<div class="hs-coming-row"><span class="d">Fri</span><span class="cd" style="background:' + CO.span + '"></span><span class="ct">Spanish vocab quiz</span></div>' +
          '<div class="hs-coming-row"><span class="d">Oct 30</span><span class="cd" style="background:' + CO.apush + '"></span><span class="ct">APUSH unit 4 exam</span></div>' +
        '</div>' +
      '</div>';
    var prios = s.querySelector(".hs-prios");
    var DATA = [
      { t: "Finish the APUSH DBQ outline", m: "Due 11:59 pm · 2 of 4 steps done · about 45 minutes", tag: "Due today", cls: "acc", now: true },
      { t: "Titration lab write-up", m: "Chemistry · Aeven blocked 4:00 pm for this", tag: "Tomorrow", cls: "sage" },
      { t: "Read Ch. 12 — 20 pages, Spanish III", m: "Quiz Friday · fits your bus ride", tag: "Friday", cls: "neutral" }
    ];
    DATA.forEach(function (d, i) {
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

  function buildCalendar() {
    var s = el("div", "hs-screen hs-cal");
    var dows = ["Mon", "Tue", "Wed", "Thu", "Fri"];
    var cells = [
      { n: 20 }, { n: 21 }, { n: 22, today: true, chips: [{ t: "DBQ outline", c: CO.apush }] },
      { n: 23, chips: [{ t: "Titration lab", c: CO.chem, id: "drag" }] }, { n: 24, chips: [{ t: "Vocab quiz", c: CO.span }] },
      { n: 27 }, { n: 28, chips: [{ t: "Problem set 4", c: CO.alg }] }, { n: 29 }, { n: 30, chips: [{ t: "APUSH exam", c: CO.apush }] }, { n: 31 }
    ];
    s.innerHTML =
      '<div class="hs-cal-head"><h2 class="hs-cal-title">October 2026</h2>' +
        '<div class="hs-cal-seg"><button class="on">Month</button><button>Week</button><button>Day</button></div></div>' +
      '<div class="hs-cal-grid"><div class="hs-cal-dows">' + dows.map(function (d) { return "<span>" + d + "</span>"; }).join("") + '</div>' +
      '<div class="hs-cal-body"></div></div>';
    var body = s.querySelector(".hs-cal-body");
    cells.forEach(function (c) {
      var cell = el("div", "hs-cal-cell");
      cell.dataset.day = c.n;
      cell.innerHTML = '<span class="hs-cal-daynum' + (c.today ? " today" : "") + '">' + c.n + '</span>';
      (c.chips || []).forEach(function (ch) {
        var chip = el("div", "hs-cal-chip", ch.t);
        chip.style.background = tint(ch.c); chip.style.borderLeftColor = ch.c;
        if (ch.id) chip.dataset.chip = ch.id;
        cell.appendChild(chip);
      });
      body.appendChild(cell);
    });
    return s;
  }

  function buildCatalog() {
    var s = el("div", "hs-screen hs-catalog");
    var courses = [
      { n: "Algebra 2", c: CO.alg, g: "A2" }, { n: "AP Biology", c: CO.bio, g: "AB", ap: true },
      { n: "Chemistry", c: CO.chem, g: "CH" }, { n: "AP US History", c: CO.apush, g: "AU", ap: true },
      { n: "English 11", c: CO.eng, g: "E11" }, { n: "Spanish 3", c: CO.span, g: "S3" }
    ];
    s.innerHTML =
      '<h2 class="hs-cat-title">Every course you\'d actually take.</h2>' +
      '<p class="hs-cat-sub">72 courses, each wired to the closest Khan Academy course.</p>' +
      '<div class="hs-cat-search">' + ICON.search + '<input readonly placeholder="Search courses" value=""></div>' +
      '<div class="hs-cat-grid" style="position:relative"></div>' +
      '<div class="hs-lesson">' +
        '<div class="hs-lesson-frame"><div class="hs-lesson-video"><span class="hs-lesson-play"></span></div>' +
        '<div class="hs-lesson-bar"><i></i></div></div>' +
        '<h3 class="hs-lesson-title">AP Biology</h3>' +
        '<p class="hs-lesson-meta">Khan Academy · Unit 1 — Chemistry of life · loading lesson…</p>' +
      '</div>';
    var grid = s.querySelector(".hs-cat-grid");
    courses.forEach(function (c) {
      var card = el("div", "hs-cat-card");
      card.dataset.name = c.n.toLowerCase();
      card.innerHTML =
        '<div class="hs-cat-cover" style="background:' + tint(c.c) + '">' +
          '<span class="blob" style="right:-20px;top:-24px;width:80px;height:80px;background:' + c.c + ';opacity:.28"></span>' +
          '<span class="glyph" style="color:' + c.c + '">' + c.g + '</span></div>' +
        '<div class="hs-cat-body"><p class="hs-cat-name">' + c.n + '</p>' +
          '<div class="hs-cat-foot"><button class="hs-cat-add">+ Add to schedule</button>' +
          '<span class="hs-cat-khan">' + ICON.khan + '</span></div></div>';
      grid.appendChild(card);
    });
    return s;
  }


  /* Check-in — the daily mental-health pulse. Mirrors the real app: a
     five-point mood scale, then the day's plan responds to the answer. */
  function buildCheckin() {
    var s = el("div", "hs-screen hs-checkin");
    var MOODS = [["Rough", "#B98A6E"], ["Low", "#C6A583"], ["Okay", "#B4B08C"], ["Good", "#8FB566"], ["Great", "#6FA83B"]];
    s.innerHTML =
      '<p class="hs-eyebrow">Wednesday, 22 October · <span class="hs-clock">7:42 am</span></p>' +
      '<h2 class="hs-greet">How are you, really?</h2>' +
      '<p class="hs-lede">One tap. No streaks, no guilt — it just shapes today.</p>' +
      '<div class="hs-ci-moods">' +
        MOODS.map(function (m, i) {
          return '<div class="hs-ci-mood" data-i="' + i + '">' +
            '<span class="hs-ci-dot" style="background:' + m[1] + '"></span>' +
            '<span class="hs-ci-lab">' + m[0] + '</span></div>';
        }).join("") +
      '</div>' +
      '<div class="hs-ci-resp">' +
        '<span class="hs-ci-kicker">Aeven adjusted your day</span>' +
        '<p class="hs-ci-line">Lighter load today — I moved the Gatsby essay to Friday and kept your evening free.</p>' +
      '</div>';
    return s;
  }

  function buildAssignments() {
    var s = el("div", "hs-screen hs-asg");
    var rows = [
      { t: "APUSH DBQ outline", c: CO.apush, cn: "AP US History", due: "Today", tone: "acc", prio: "high" },
      { t: "Titration lab write-up", c: CO.chem, cn: "Chemistry", due: "Tomorrow", tone: "sage", prio: "high" },
      { t: "Problem set 4 — integrals", c: CO.alg, cn: "Algebra 2", due: "In 3d", tone: "sage", prio: "med" },
      { t: "Read Ch. 12 — Spanish III", c: CO.span, cn: "Spanish 3", due: "Friday", tone: "neutral", prio: "low" },
      { t: "Gatsby essay introduction", c: CO.eng, cn: "English 11", due: "In 5d", tone: "neutral", prio: "med" }
    ];
    s.innerHTML =
      '<p class="hs-eyebrow">Work</p><h2 class="hs-greet" style="font-size:38px">Assignments</h2>' +
      '<p class="hs-lede" style="margin-bottom:20px">Five open · sorted by what\'s next.</p>' +
      '<div class="hs-asg-rows"></div>';
    var wrap = s.querySelector(".hs-asg-rows");
    rows.forEach(function (r) {
      var row = el("div", "hs-asg-row");
      row.dataset.title = r.t;
      row.innerHTML =
        '<span class="hs-check"></span>' +
        '<span class="hs-asg-prio ' + r.prio + '"></span>' +
        '<div class="hs-asg-body"><p class="t">' + r.t + '</p>' +
          '<p class="m"><i class="cdot" style="background:' + r.c + '"></i>' + r.cn + '</p></div>' +
        '<span class="hs-tag ' + r.tone + '">' + r.due + '</span>';
      wrap.appendChild(row);
    });
    return s;
  }

  function buildCourses() {
    var s = el("div", "hs-screen hs-courses");
    var cs = [
      { n: "Algebra 2", c: CO.alg, code: "MATH 231 · Honors", g: "A-", pct: 91, done: 1, total: 2, next: "Problem set 4" },
      { n: "Chemistry", c: CO.chem, code: "SCI 220 · Standard", g: "A", pct: 93, done: 1, total: 3, next: "Titration lab" },
      { n: "AP US History", c: CO.apush, code: "HIST 405 · AP", g: "B", pct: 84, done: 0, total: 2, next: "DBQ outline" },
      { n: "English 11", c: CO.eng, code: "ENG 311 · Standard", g: "B+", pct: 88, done: 1, total: 2, next: "Gatsby essay" }
    ];
    s.innerHTML =
      '<div class="hs-crs-head"><div><p class="hs-eyebrow">The term so far</p>' +
        '<h2 class="hs-greet" style="font-size:38px;margin:0">Courses</h2></div>' +
        '<div class="hs-crs-gpa"><span class="n">3.63</span><span class="l">Weighted GPA</span></div></div>' +
      '<div class="hs-crs-grid"></div>';
    var grid = s.querySelector(".hs-crs-grid");
    cs.forEach(function (c) {
      var card = el("div", "hs-crs-card");
      card.innerHTML =
        '<span class="hs-crs-band" style="background:' + c.c + '"></span>' +
        '<div class="hs-crs-top"><div><p class="hs-crs-kicker">' + c.code + '</p>' +
          '<p class="hs-crs-name">' + c.n + '</p></div>' +
          '<span class="hs-crs-disc" style="background:' + deepen(c.c) + '">' + c.g + '</span></div>' +
        '<div class="hs-crs-prog"><div class="hs-crs-proghead"><span>' + c.done + ' of ' + c.total + ' done</span><span>' + c.pct + '%</span></div>' +
          '<div class="hs-crs-bar"><i style="width:' + Math.round(c.done / c.total * 100) + '%;background:' + c.c + '"></i></div></div>' +
        '<div class="hs-crs-foot"><p class="k">Next up</p><p class="nt">' + c.next + '</p></div>';
      grid.appendChild(card);
    });
    return s;
  }

  /* ========================================================================
     Build the whole frame once.
     ======================================================================== */
  var frame = el("div", "hs-frame");
  var rail = railScreens("today");
  var stage = el("div", "hs-stage");
  var today = buildToday(), checkin = buildCheckin(), assignments = buildAssignments(), courses = buildCourses(), catalog = buildCatalog(), calendar = buildCalendar();
  [today, checkin, assignments, courses, catalog, calendar].forEach(function (sc) { stage.appendChild(sc); });
  var toast = el("div", "hs-toast", '<span class="dot"></span><span class="msg"></span>');
  stage.appendChild(toast);

  var aeven = el("div", "hs-aeven");
  aeven.innerHTML =
    '<div class="hs-aeven-head"><span class="hs-aeven-orb" role="img" aria-label="Aeven AI">' +
      '<svg viewBox="0 0 48 48" aria-hidden="true"><circle cx="16.5" cy="24" r="14.5" fill="none" stroke="#c67139" stroke-width="2.5"/><circle cx="31.5" cy="24" r="14.5" fill="none" stroke="#7a8a5e" stroke-width="2.5"/></svg></span>' +
      '<span class="hs-aeven-name">Aeven</span><span class="hs-aeven-kbd">⌘J</span></div>';
  // Body intentionally left empty: the panel shows only its header. The
  // sequences below still call ai.type()/ai.insight() — AISimulation is a
  // no-op stub, so their timing is preserved and the content can be restored
  // by putting the stream/card/note markup back.

  frame.appendChild(rail); frame.appendChild(stage); frame.appendChild(aeven);
  /* Swap out the server-rendered first frame in one go. It carries the same
     Today screen this engine builds, so the handover is a replacement rather
     than a rebuild from blank. */
  mount.textContent = "";
  mount.appendChild(frame);
  if (!mount.parentNode.querySelector(".hs-fade")) {
    var fade = el("div", "hs-fade"); mount.parentNode.insertBefore(fade, mount.nextSibling);
  }

  var cursor = AnimatedCursor(mount);
  var ai = AISimulation(aeven);

  /* screen switching (cross-fade + rail active state) */
  var screens = { today: today, checkin: checkin, assignments: assignments, courses: courses, catalog: catalog, calendar: calendar };
  function show(name) {
    Object.keys(screens).forEach(function (k) { screens[k].classList.toggle("on", k === name); });
    rail.querySelectorAll(".hs-rail-item").forEach(function (it) { it.classList.toggle("on", it.dataset.view === name); });
  }
  function showToast(msg) {
    toast.querySelector(".msg").textContent = msg; toast.classList.add("show");
    return wait(REDUCE ? 0 : 200).then(function () { return wait(1500); }).then(function () { toast.classList.remove("show"); });
  }

  /* ========================================================================
     TimelineEngine — runs a sequence of async steps; pauses when the hero is
     offscreen or the tab is hidden; picks the next sequence at random.
     ======================================================================== */
  function TimelineEngine(scenes) {
    var running = false, visible = true, halted = false;
    // low threshold: keep running as long as any sliver of the hero is on screen
    var io = new IntersectionObserver(function (ents) {
      visible = ents[0].isIntersecting; host.__paused = !visible || document.hidden;
    }, { threshold: 0.02 });
    io.observe(mount);
    document.addEventListener("visibilitychange", function () { host.__paused = document.hidden || !visible; });

    function idle() { return new Promise(function (r) { (function c() { if (halted || !host.__paused) return r(); setTimeout(c, 150); })(); }); }

    // A fixed running order, not a random pick: the demo should read as one
    // student working through the product, so scene N always follows N-1 and
    // the cycle is identical every time.
    async function loop() {
      running = true;
      while (running) {
        for (var i = 0; i < scenes.length && running; i++) {
          await idle();
          if (!running) break;
          try { await scenes[i](); } catch (e) { /* keep the loop alive */ }
          await wait(340); // consistent beat between scenes — no dead air
        }
        // Full state reset at the seam so the next cycle starts from exactly
        // the same frame the first one did: no drift, nothing left checked.
        resetAll();
        await wait(260);
      }
    }
    /* Ends the walkthrough for good, wherever it had got to. Used when the
       frame probe decides mid-session that this device should not be running
       it; the frame is left on Today, which is where every cycle starts. */
    function stop() {
      running = false; halted = true;
      io.disconnect();
      resetAll(); show("today");
    }
    return { start: loop, stop: stop };
  }

  /* ── reset helpers so each sequence starts from a clean, believable state ─ */
  function resetAll() {
    resetToday(); resetCheckin(); resetAssignments(); resetCourses(); resetCatalog(); resetCalendar();
  }
  function resetCheckin() {
    checkin.querySelectorAll(".hs-ci-mood").forEach(function (m) { m.classList.remove("on", "hover"); });
    checkin.querySelector(".hs-ci-resp").classList.remove("show");
  }
  function resetToday() {
    today.querySelectorAll(".hs-prio").forEach(function (r, i) {
      r.classList.toggle("now", i === 0); r.classList.remove("done", "leaving");
      r.style.transform = ""; r.style.opacity = "";
      var c = r.querySelector(".hs-check"); c.classList.remove("checked");
    });
    today.querySelector(".hs-aeven-slot").classList.remove("show");
    ai.reset();
  }
  function resetCalendar() {
    var chip = calendar.querySelector('[data-chip="drag"]');
    if (chip && chip.__home) { chip.__home.appendChild(chip); chip.classList.remove("dragging", "drop-in"); chip.style.transform = ""; }
  }
  function resetCatalog() {
    catalog.querySelector(".hs-lesson").classList.remove("show");
    catalog.querySelector(".hs-cat-search input").value = "";
    catalog.querySelector(".hs-cat-search input").classList.remove("focus");
    catalog.querySelectorAll(".hs-cat-card").forEach(function (c) { c.classList.remove("filtered", "hover"); });
    catalog.querySelector(".hs-lesson-bar i").style.width = "0";
  }
  function resetAssignments() {
    assignments.querySelectorAll(".hs-asg-row").forEach(function (r) {
      r.classList.remove("done", "leaving"); r.style.transform = ""; r.style.opacity = "";
      r.querySelector(".hs-check").classList.remove("checked");
    });
  }
  function resetCourses() {
    courses.querySelectorAll(".hs-crs-card").forEach(function (c) { c.classList.remove("hover"); });
  }

  /* Move the cursor to a rail icon and switch to that page — makes navigation
     read as a deliberate click, not a teleport. */
  async function goToPage(name) {
    var item = rail.querySelector('.hs-rail-item[data-view="' + name + '"]');
    if (item) { await cursor.toEl(item, { dur: 340 }); await cursor.press(); }
    show(name);
    await wait(REDUCE ? 0 : 260);
  }

  /* Inertial scroll: eases out rather than snapping, so browsing the catalog
     reads like a real flick of the wheel. */
  function scrollTo(elm, to, dur) {
    if (REDUCE) { elm.scrollTop = to; return Promise.resolve(); }
    var from = elm.scrollTop, start = 0;
    dur = dur || 620;
    return new Promise(function (res) {
      function frame(now) {
        // Anchored to the first real frame, and scheduled rather than called
        // inline — same reasons as the cursor's easing loop above.
        if (!start) start = now;
        var p = Math.min(1, (now - start) / dur);
        var e = 1 - Math.pow(1 - p, 3); // easeOutCubic = inertia
        elm.scrollTop = from + (to - from) * e;
        if (p < 1) requestAnimationFrame(frame); else res();
      }
      requestAnimationFrame(frame);
    });
  }

  /* ========================================================================
     THE FIVE SEQUENCES
     ======================================================================== */

  // 1 — Morning Planning: check off task 1, it completes, list lifts, Aeven
  //     notices the freed time, calendar/day-spine updates.
  async function seqMorning() {
    await goToPage("today"); resetToday(); await wait(280);
    var rows = today.querySelectorAll(".hs-prio");
    var first = rows[0], check = first.querySelector(".hs-check");
    await cursor.toEl(first, { oy: 0 }); await wait(rand(420, 620)); // hover + read
    await cursor.toEl(check); await cursor.press();
    check.classList.add("checked"); await wait(220);
    first.classList.add("done");
    ai.type("Nice — that clears your morning.");
    await wait(340);
    // remaining tasks lift upward as #1 leaves
    first.classList.add("leaving"); await wait(320);
    rows[1].classList.add("now"); rows[1].querySelector(".hs-prio-n").textContent = "1";
    rows[2].querySelector(".hs-prio-n").textContent = "2";
    await ai.type("That frees your 11 o'clock block.");
    today.querySelector(".hs-aeven-slot").classList.add("show");
    await ai.insight("You're ahead of where you were yesterday.");
    await wait(1300);
  }

  // 2 — Aeven AI Planning: open the AI panel, it types about Thursday, moves a
  //     write-up, calendar + upcoming reorder.
  async function seqAeven() {
    await goToPage("today"); resetToday(); await wait(240);
    // The panel is header-only now, so the cursor targets the header itself
    // (the ask-box it used to click no longer exists).
    var target = aeven.querySelector(".hs-aeven-head");
    await cursor.toEl(target); await wait(rand(160, 300)); await cursor.press();
    await wait(200);
    await ai.type("I noticed Thursday is overloaded — three things land at once.");
    await wait(280);
    await ai.type("I moved your write-up to after Chemistry today.");
    today.querySelector(".hs-aeven-slot").classList.add("show");
    var coming = today.querySelector(".hs-coming");
    var r0 = coming.querySelectorAll(".hs-coming-row")[0];
    r0.style.opacity = "0"; r0.style.transform = "translateY(6px)";
    await wait(300); r0.style.opacity = ""; r0.style.transform = "";
    await ai.insight("This gives you a free study block before practice.");
    await wait(1300);
  }

  // 3 — Course Catalog: open catalog, search "AP Biology", results filter,
  //     click the Khan lesson, embedded lesson loads, return to dashboard.
  async function seqCatalog() {
    await goToPage("catalog"); resetCatalog(); await wait(240);
    var input = catalog.querySelector(".hs-cat-search input");
    await cursor.toEl(input); await cursor.press();
    input.classList.add("focus");
    var q = "AP Biology";
    for (var i = 1; i <= q.length; i++) { input.value = q.slice(0, i); await wait(rand(34, 72)); filterCatalog(q.slice(0, i)); }
    await wait(340);
    // browse: scroll the grid with inertia, hovering a couple of cards on the way
    var grid = catalog.querySelector(".hs-cat-grid");
    if (grid && grid.scrollHeight > grid.clientHeight) {
      await scrollTo(grid, Math.min(160, grid.scrollHeight - grid.clientHeight), 700);
      await wait(420);
      await scrollTo(grid, 0, 560);
      await wait(300);
    }
    var target = catalog.querySelector('.hs-cat-card:not(.filtered)');
    var khan = target && target.querySelector(".hs-cat-khan");
    await cursor.toEl(target); target.classList.add("hover"); await wait(rand(420, 620));
    await cursor.toEl(khan); await cursor.press();
    var lesson = catalog.querySelector(".hs-lesson");
    lesson.classList.add("show");
    await wait(180);
    lesson.querySelector(".hs-lesson-bar i").style.width = "100%"; // loading bar
    await wait(1200);
    lesson.querySelector(".hs-lesson-meta").textContent = "Khan Academy · Unit 1 — Chemistry of life · ready to play";
    await wait(900);
  }
  function filterCatalog(q) {
    q = q.toLowerCase();
    catalog.querySelectorAll(".hs-cat-card").forEach(function (c) {
      c.classList.toggle("filtered", !!q && c.dataset.name.indexOf(q) === -1);
    });
  }

  // 4 — Calendar Management: drag an assignment into a better free period.
  async function seqCalendar() {
    await goToPage("calendar"); resetCalendar(); await wait(280);
    var chip = calendar.querySelector('[data-chip="drag"]');
    if (!chip.__home) chip.__home = chip.parentNode;
    var destCell = calendar.querySelector('[data-day="27"]');
    /* A narrow frame shows three days of the week rather than five, and the
       Monday this normally moves to is one of the two it drops. Land on the
       first free day that is actually on screen instead, so the block never
       gets dragged into a cell the visitor cannot see. */
    if (!destCell || !destCell.clientWidth) {
      destCell = [].slice.call(calendar.querySelectorAll(".hs-cal-cell")).filter(function (c) {
        return c.clientWidth && !c.querySelector(".hs-cal-chip");
      })[0] || destCell;
    }
    if (!destCell) return;
    await cursor.toEl(chip); await wait(rand(180, 320));
    await cursor.press();
    chip.classList.add("dragging");
    var h = mount.getBoundingClientRect();
    var dr = destCell.getBoundingClientRect();
    var tx = dr.left - h.left + 10, ty = dr.top - h.top + 34;
    await cursor.moveTo(tx, ty, { dur: 620, overshoot: false });
    chip.classList.remove("dragging");
    destCell.appendChild(chip); chip.classList.add("drop-in");
    await wait(300);
    await ai.type("Now you'll have 45 minutes before practice.");
    await ai.insight("Thursday looks lighter already.");
    await wait(1200);
  }


  // Check-in — the daily pulse. Cursor reads the scale, picks a mood, and the
  // plan visibly reshapes itself in response. This is the point of the feature:
  // the answer changes the day rather than being logged and forgotten.
  async function seqCheckin() {
    await goToPage("checkin"); resetCheckin(); await wait(320);
    var moods = checkin.querySelectorAll(".hs-ci-mood");
    // considers a couple before settling — reads as a real decision
    await cursor.toEl(moods[4], { oy: -6 }); moods[4].classList.add("hover"); await wait(rand(300, 460));
    moods[4].classList.remove("hover");
    await cursor.toEl(moods[3], { oy: -6 }); moods[3].classList.add("hover"); await wait(rand(240, 380));
    moods[3].classList.remove("hover");
    await cursor.toEl(moods[2], { oy: -6 }); moods[2].classList.add("hover"); await wait(rand(420, 600));
    await cursor.press();
    moods[2].classList.remove("hover"); moods[2].classList.add("on");
    await wait(420);
    checkin.querySelector(".hs-ci-resp").classList.add("show");
    await ai.type("Okay is enough. I've trimmed today to what actually matters.");
    await wait(1600);
  }

  // 5 — Assignments: skim the list, tick one off, it completes and clears.
  async function seqAssignments() {
    await goToPage("assignments"); resetAssignments(); await wait(280);
    var rows = assignments.querySelectorAll(".hs-asg-row");
    await cursor.toEl(rows[1], { oy: 0 }); await wait(rand(420, 600));
    var check = rows[1].querySelector(".hs-check");
    await cursor.toEl(check); await cursor.press();
    check.classList.add("checked"); rows[1].classList.add("done");
    await showToast("Titration lab write-up — done");
    await wait(200); rows[1].classList.add("leaving"); await wait(320);
    ai.type("You're ahead of schedule today.");
    await ai.insight("Four left — all fit before dinner.");
    await wait(1200);
  }

  // 6 — Courses: glance across the course cards + GPA, hover one.
  async function seqCourses() {
    await goToPage("courses"); resetCourses(); await wait(300);
    var cards = courses.querySelectorAll(".hs-crs-card");
    await cursor.toEl(cards[0], { oy: -40 }); cards[0].classList.add("hover"); await wait(rand(300, 500));
    cards[0].classList.remove("hover");
    await cursor.toEl(cards[2], { oy: -40 }); cards[2].classList.add("hover"); await wait(rand(300, 500));
    ai.type("Chemistry's your steadiest course — nothing needs attention there.");
    await ai.insight("Weighted GPA is up 0.1 since the last unit.");
    await wait(1100);
  }

  // 7 — Grand tour: walk the cursor down the rail, visiting every page briefly.
  async function seqTour() {
    var pages = ["today", "checkin", "assignments", "courses", "catalog", "calendar"];
    resetAll();
    ai.type("Everything school throws at you — one quiet page.");
    for (var i = 0; i < pages.length; i++) {
      await goToPage(pages[i]);
      await wait(rand(760, 1050)); // let each page read for a beat
    }
    // Land back on Today and park the cursor where the first scene expects to
    // find it, so the hand-off into the next cycle has nothing to snap back.
    await goToPage("today");
    var firstRow = today.querySelector(".hs-prio");
    if (firstRow) await cursor.toEl(firstRow, { oy: 0, dur: 420 });
    await wait(900);
  }

  /* ── boot ────────────────────────────────────────────────────────────── */
  // seed initial state so it looks alive before the first sequence runs
  show("today");
  ai.type("I read your week last night. Thursday is heavy, so I pulled the write-up forward.");
  // the header clock ticks
  var clock = (function () {
    var mins = 7 * 60 + 42;
    return setInterval(function () {
      if (host.__paused || REDUCE) return;
      mins = (mins + 1) % (24 * 60);
      var hh = Math.floor(mins / 60), mm = mins % 60, ap = hh >= 12 ? "pm" : "am", h12 = (hh % 12) || 12;
      mount.querySelectorAll(".hs-clock").forEach(function (c) { c.textContent = h12 + ":" + String(mm).padStart(2, "0") + " " + ap; });
    }, 5000);
  })();

  // subtle cursor tilt of the whole frame toward the pointer (desktop only).
  // It repaints the entire frame on every mousemove, so it is the first thing
  // to go: full tier and a real pointer, or not at all.
  if (window.matchMedia("(hover:hover) and (pointer:fine)").matches && !REDUCE) {
    var tx2 = 0, ty2 = 0, cxA = 0, cyA = 0, rafA = 0, tilting = true;
    /* The frame holds hundreds of nodes, and a 3D transform on their container
       re-rasterizes the lot every frame — expensive enough to visibly stutter
       the cursor animation running at the same time. Promoting the frame to its
       own compositor layer means the rotation is applied to a texture that is
       already drawn, so a tilt frame costs a composite instead of a full paint.
       will-change is set once here rather than in CSS: held permanently it
       keeps a large layer alive for a frame nobody is pointing at. */
    mount.style.willChange = "transform";
    mount.style.backfaceVisibility = "hidden";

    /* The pointer position is read in the mousemove handler and used in the
       rAF frame, never measured inside it — reading layout mid-animation is
       what turns a smooth loop into a read/write thrash. The rect is cached and
       only refreshed when the geometry can actually have changed. */
    var mRect = null;
    var refreshRect = function () { mRect = mount.getBoundingClientRect(); };
    refreshRect();
    window.addEventListener("resize", refreshRect, { passive: true });
    window.addEventListener("scroll", refreshRect, { passive: true });

    function tiltFrame() {
      if (!tilting) { rafA = 0; return; }
      cxA += (tx2 - cxA) * 0.08; cyA += (ty2 - cyA) * 0.08;
      mount.style.transform = "perspective(1800px) rotateX(" + (-cyA * 2).toFixed(2) + "deg) rotateY(" + (cxA * 2.4).toFixed(2) + "deg)";
      if (Math.abs(tx2 - cxA) > 0.001 || Math.abs(ty2 - cyA) > 0.001) rafA = requestAnimationFrame(tiltFrame); else rafA = 0;
    }
    mount.addEventListener("mousemove", function (e) {
      if (!tilting) return;
      if (!mRect) refreshRect();
      tx2 = ((e.clientX - mRect.left) / mRect.width - 0.5) * 2;
      ty2 = ((e.clientY - mRect.top) / mRect.height - 0.5) * 2;
      if (!rafA) rafA = requestAnimationFrame(tiltFrame);
    }, { passive: true });
    mount.addEventListener("mouseleave", function () { tx2 = 0; ty2 = 0; if (!rafA) rafA = requestAnimationFrame(tiltFrame); }, { passive: true });
    if (perf) perf.on(function () {
      tilting = false;
      mount.style.transform = "";
      mount.style.willChange = "";       // release the layer with the effect
      window.removeEventListener("resize", refreshRect);
      window.removeEventListener("scroll", refreshRect);
    });
  }

  // The running order: one student's session, start to finish. Fixed, not
  // random — every visitor sees the same coherent walkthrough, and the last
  // scene hands back to the first from an identical reset state.
  var engine = TimelineEngine([
    seqMorning,      // Today — hover the day, tick a task, list settles
    seqCheckin,      // Check-in — pick a mood, the day reshapes around it
    seqAssignments,  // Assignments — skim, complete one, toast confirms
    seqCourses,      // Courses — compare cards, GPA reads
    seqCatalog,      // Catalog — browse with inertia, open a lesson
    seqCalendar,     // Calendar — drag work to a better slot
    seqTour          // Rail tour — ends back on Today, ready to loop
  ]);
  setTimeout(function () { engine.start(); }, REDUCE ? 999999 : 1400);

  /* The probe in perf-boot.njk measures real frames a second or two after this
     starts, and it can decide the device is not keeping up after all. Rather
     than let it stutter through the rest of the walkthrough, the frame parks on
     Today — the same screen the static tier serves — and stops costing anything. */
  if (perf) perf.on(function () {
    engine.stop();
    clearInterval(clock);
    cursor.node.remove();
  });
})();
