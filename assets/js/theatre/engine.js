/* ============================================================================
   Theatre — engine

   A dependency-free simulation of the real app UI, driven by a lifelike cursor.
   Was assets/hero-sim.js, hard-wired to a single #hero-sim div on the landing
   page. It is now a factory: any element can host a theatre, and which scenes
   play there is decided by the caller.

   The parts: AnimatedCursor (eased curved paths, click press), AISimulation,
   the screen builders that render each product surface, reset helpers so every
   scene starts from a clean state, and TimelineEngine, which runs a sequence
   and pauses whenever the host is off-screen or the tab is hidden.

   Scenes receive all of this as a context object and declare what happens —
   they never reach into the engine's internals.

   prefers-reduced-motion is honoured throughout: screens still render, the
   cursor never moves, and the timeline never starts.
   ============================================================================ */

export function createTheatre(mount, sceneFactory, options) {
  "use strict";
  if (!mount) return null;
  var opts = options || {};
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
    var setT = function () { node.style.transform = "translate(" + x + "px," + y + "px)"; };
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
      var start = performance.now();
      return new Promise(function (resolve) {
        (function frame(now) {
          if (host.__paused) { start = now - 0; }
          var p = Math.min(1, (now - start) / dur);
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
        })(start);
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
  mount.appendChild(frame);
  var fade = el("div", "hs-fade"); mount.parentNode.insertBefore(fade, mount.nextSibling);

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
    var running = false, visible = true;
    // low threshold: keep running as long as any sliver of the hero is on screen
    var io = new IntersectionObserver(function (ents) {
      visible = ents[0].isIntersecting; host.__paused = !visible || document.hidden;
    }, { threshold: 0.02 });
    io.observe(mount);
    document.addEventListener("visibilitychange", function () { host.__paused = document.hidden || !visible; });

    function idle() { return new Promise(function (r) { (function c() { if (!host.__paused) return r(); setTimeout(c, 150); })(); }); }

    // A fixed running order, not a random pick: the demo should read as one
    // student working through the product, so scene N always follows N-1 and
    // the cycle is identical every time.
    async function loop() {
      running = true;
      while (running) {
        for (var i = 0; i < scenes.length && running; i++) {
          await idle();
          try { await scenes[i](); } catch (e) { /* keep the loop alive */ }
          await wait(340); // consistent beat between scenes — no dead air
        }
        // Full state reset at the seam so the next cycle starts from exactly
        // the same frame the first one did: no drift, nothing left checked.
        resetAll();
        await wait(260);
      }
    }
    return { start: loop };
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
    var from = elm.scrollTop, start = performance.now();
    dur = dur || 620;
    return new Promise(function (res) {
      (function frame(now) {
        var p = Math.min(1, (now - start) / dur);
        var e = 1 - Math.pow(1 - p, 3); // easeOutCubic = inertia
        elm.scrollTop = from + (to - from) * e;
        if (p < 1) requestAnimationFrame(frame); else res();
      })(start);
    });
  }

  /* ── the context handed to scenes ─────────────────────────────────────────
     Everything a scene is allowed to touch, and nothing else. Scenes destructure
     what they need, so adding a binding here never breaks an existing scene. */
  var ctx = {
    mount: mount, host: host, REDUCE: REDUCE,
    el: el, wait: wait, rand: rand, ICON: ICON, CO: CO, tint: tint, deepen: deepen,
    rail: rail, aeven: aeven, cursor: cursor, ai: ai,
    today: today, calendar: calendar, catalog: catalog,
    checkin: checkin, assignments: assignments, courses: courses,
    show: show, showToast: showToast, goToPage: goToPage, scrollTo: scrollTo,
    resetAll: resetAll, resetToday: resetToday, resetCheckin: resetCheckin,
    resetCalendar: resetCalendar, resetCatalog: resetCatalog,
    resetAssignments: resetAssignments, resetCourses: resetCourses
  };

  /* ── boot ───────────────────────────────────────────────────────────────── */
  show(opts.initialScreen || "today");
  if (opts.greeting !== false) {
    ai.type(opts.greeting || "I read your week last night. Thursday is heavy, so I pulled the write-up forward.");
  }

  // the header clock ticks
  (function () {
    var mins = 7 * 60 + 42;
    setInterval(function () {
      if (host.__paused || REDUCE) return;
      mins = (mins + 1) % (24 * 60);
      var hh = Math.floor(mins / 60), mm = mins % 60, ap = hh >= 12 ? "pm" : "am", h12 = (hh % 12) || 12;
      mount.querySelectorAll(".hs-clock").forEach(function (c) { c.textContent = h12 + ":" + String(mm).padStart(2, "0") + " " + ap; });
    }, 5000);
  })();

  // subtle cursor tilt of the whole frame toward the pointer (desktop only)
  if (window.matchMedia("(hover:hover) and (pointer:fine)").matches && !REDUCE) {
    var tx2 = 0, ty2 = 0, cxA = 0, cyA = 0, rafA = 0;
    var tiltFrame = function () {
      cxA += (tx2 - cxA) * 0.08; cyA += (ty2 - cyA) * 0.08;
      mount.style.transform = "perspective(1800px) rotateX(" + (-cyA * 2).toFixed(2) + "deg) rotateY(" + (cxA * 2.4).toFixed(2) + "deg)";
      if (Math.abs(tx2 - cxA) > 0.001 || Math.abs(ty2 - cyA) > 0.001) rafA = requestAnimationFrame(tiltFrame); else rafA = 0;
    };
    mount.addEventListener("mousemove", function (e) {
      var r = mount.getBoundingClientRect();
      tx2 = ((e.clientX - r.left) / r.width - 0.5) * 2; ty2 = ((e.clientY - r.top) / r.height - 0.5) * 2;
      if (!rafA) rafA = requestAnimationFrame(tiltFrame);
    });
    mount.addEventListener("mouseleave", function () { tx2 = 0; ty2 = 0; if (!rafA) rafA = requestAnimationFrame(tiltFrame); });
  }

  // Under reduced motion the timeline never starts: the screens render, and
  // that static frame is what the visitor sees.
  var scenes = sceneFactory(ctx);
  var engine = TimelineEngine(scenes);
  if (!REDUCE) setTimeout(function () { engine.start(); }, opts.startDelay || 1400);

  return ctx;
}
