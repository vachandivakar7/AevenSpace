/* ============================================================================
   Scene — Workspace walkthrough  (landing page)

   One student's session, start to finish: plan the morning, check in, clear an
   assignment, glance at courses, browse the catalog, move a block, tour the
   rail. Fixed order rather than random, so every visitor sees the same coherent
   walkthrough and the last scene hands back to the first from an identical
   state.

   Bodies are unchanged from the original hero simulation; they now read what
   they need off the engine context instead of closing over module globals.
   ============================================================================ */

export default function workspaceScenes(ctx) {
  var wait = ctx.wait, rand = ctx.rand, mount = ctx.mount;
  var cursor = ctx.cursor, ai = ctx.ai;
  var today = ctx.today, calendar = ctx.calendar, catalog = ctx.catalog;
  var checkin = ctx.checkin, assignments = ctx.assignments, courses = ctx.courses;
  var show = ctx.show, showToast = ctx.showToast, goToPage = ctx.goToPage, scrollTo = ctx.scrollTo;
  var resetAll = ctx.resetAll, resetToday = ctx.resetToday, resetCheckin = ctx.resetCheckin;
  var resetCalendar = ctx.resetCalendar, resetCatalog = ctx.resetCatalog;
  var resetAssignments = ctx.resetAssignments, resetCourses = ctx.resetCourses;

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
  return [
    seqMorning,      // Today — hover the day, tick a task, list settles
    seqCheckin,      // Check-in — pick a mood, the day reshapes around it
    seqAssignments,  // Assignments — skim, complete one, toast confirms
    seqCourses,      // Courses — compare cards, GPA reads
    seqCatalog,      // Catalog — browse with inertia, open a lesson
    seqCalendar,     // Calendar — drag work to a better slot
    seqTour          // Rail tour — ends back on Today, ready to loop
  ];
}
