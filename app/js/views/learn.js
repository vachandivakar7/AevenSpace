/** Learn — a full Khan Academy course experience inside AevenSpace.
 *  Route: #/learn?c=<course name>
 *
 *  Layout follows the Organic "Aevenspace Lesson" template: a breadcrumb
 *  header with a course-wide progress bar, a large framed player with a
 *  Khan-unit strip, a title + blurb + action row, a two-column
 *  notes / "Aeven watched this with you" grid, and a right sidebar carrying
 *  unit tabs, a scrollable lesson list, and an "Up next" footer.
 *
 *  Real plumbing underneath: watch-progress tracking, one-tap "make it an
 *  assignment", AI unit quizzes, and per-lesson notes — all synced through
 *  the store. Videos stream through YouTube's privacy-enhanced embed; the
 *  official exercises and mastery live on khanacademy.org and link out. */
import { S, save, Courses, Assignments } from "../store.js";
import { h, icon, iconEl, toast, pageHead } from "../ui.js";
import { catalogForState } from "../catalog.js";
import { learnFor } from "../learnContent.js";

/* Open the full-page unit quiz (Canvas/Quizlet style). */
function goToQuiz(courseName, unitName, khanUrl, courseId) {
  const p = new URLSearchParams({ c: courseName, u: unitName });
  if (courseId) p.set("cid", courseId);
  if (khanUrl) p.set("k", khanUrl);
  location.hash = `#/quiz?${p.toString()}`;
}

function catalogEntry(name) {
  for (const g of catalogForState(S.profile.state || "")) {
    const c = g.courses.find((c) => c.name === name);
    if (c) return { ...c, group: g };
  }
  return null;
}

const mmss = (s) => (s ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}` : "");
/* Khan's raw YouTube titles end in "… | Algebra II | Khan Academy" — show just the lesson name */
const cleanTitle = (t) => (t || "").split(" | ")[0].trim() || t;
const embedVideo = (vid, pid) => `https://www.youtube-nocookie.com/embed/${vid}?list=${pid}&rel=0&color=white`;
const embedList = (pid) => `https://www.youtube-nocookie.com/embed/videoseries?list=${pid}&rel=0&color=white`;

/* watch progress lives in the store, synced like everything else */
function progress(courseName) {
  if (!S.learnProgress) S.learnProgress = {};
  if (!S.learnProgress[courseName]) S.learnProgress[courseName] = {};
  return S.learnProgress[courseName];
}

/* per-lesson notes live in the store too, keyed by "<course>::<videoId>" */
function noteStore() {
  if (!S.learnNotes) S.learnNotes = {};
  return S.learnNotes;
}
const noteKey = (courseName, vid) => `${courseName}::${vid}`;

const tomorrowISO = () => {
  const d = new Date(Date.now() + 864e5);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export default {
  id: "learn", title: "Learn", icon: "book",
  render(el) {
    const qs = new URLSearchParams(location.hash.split("?")[1] || "");
    const name = qs.get("c") || "";
    const units = learnFor(name);
    const entry = catalogEntry(name);
    const subject = entry?.group?.subject || "Course";
    el.innerHTML = "";

    if (!name || !units) {
      el.append(
        pageHead("Learning", name || "Course", "This course doesn't have an in-app Khan Academy course yet."),
        h("div", { class: "card pad", style: "text-align:center;padding:2.5rem 1.5rem" },
          h("p", { style: "font-family:var(--font-serif);color:var(--slate);margin-bottom:1rem" },
            entry ? "Khan Academy has no official video course for this subject — open it on their site instead." : "Course not found in the catalog."),
          entry ? h("a", { class: "btn primary", href: entry.khan, target: "_blank", rel: "noopener" }, iconEl("book", 14), "Open on Khan Academy") : null,
          h("div", { style: "margin-top:0.8rem" },
            h("button", { class: "btn sm", onClick: () => (location.hash = "#/learning/catalog") }, iconEl("chevL", 13), "Back to catalog"))));
      return;
    }

    const added = () => Courses.list().some((c) => c.name.toLowerCase() === name.toLowerCase());
    const myCourse = () => Courses.list().find((c) => c.name.toLowerCase() === name.toLowerCase());
    const watched = progress(name);

    /* ── mutable view state ── */
    let activeUnit = 0;
    let activeVid = null;      // currently-playing video id
    let LESSONS = null;        // lazy-loaded VIDEOS map
    const unitVids = () => LESSONS?.[units[activeUnit].p] || [];
    const totalLessons = () => (LESSONS ? units.reduce((n, u) => n + (LESSONS[u.p]?.length || 0), 0) : 0);
    const currentLesson = () => unitVids().find(([vid]) => vid === activeVid) || unitVids()[0] || null;

    /* ══════════ header: breadcrumb + course-wide progress ══════════ */
    const progFill = h("span", { class: "lsn-prog-fill" });
    const progLabel = h("span", { class: "lsn-prog-label" }, "");
    const refreshProgress = () => {
      const total = totalLessons();
      const done = Object.keys(watched).length;
      const pct = total ? Math.min(100, Math.round((done / total) * 100)) : 0;
      progFill.style.width = pct + "%";
      progLabel.textContent = total ? `${done} of ${total} lessons watched · ${pct}%` : "";
    };

    el.append(h("div", { class: "lsn-head" },
      h("button", { class: "lsn-crumb-back", onClick: () => (location.hash = "#/learning/catalog"), title: "Back to the catalog" }, iconEl("chevL", 15)),
      h("nav", { class: "lsn-crumbs" },
        h("a", { onClick: () => (location.hash = "#/learning/catalog") }, "Catalog"),
        h("span", { class: "lsn-crumb-sep" }, "/"),
        h("span", { class: "lsn-crumb-mid" }, subject),
        h("span", { class: "lsn-crumb-sep" }, "/"),
        h("span", { class: "lsn-crumb-now" }, name)),
      h("div", { class: "lsn-head-prog" },
        progLabel,
        h("div", { class: "lsn-prog-track" }, progFill))));

    /* ══════════ body: main column + right sidebar ══════════ */
    const player = h("iframe", {
      class: "lsn-player", src: embedList(units[0].p),
      title: `${name} — Khan Academy videos`,
      allow: "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share",
      allowfullscreen: "", loading: "lazy", referrerpolicy: "strict-origin-when-cross-origin",
    });
    const unitStripName = h("span", { class: "lsn-strip-unit" }, units[activeUnit].t);
    const unitStripPos = h("span", { class: "lsn-strip-pos" }, "");

    const stage = h("div", { class: "lsn-stage" },
      h("div", { class: "lsn-frame" }, player),
      h("div", { class: "lsn-strip" },
        h("span", { class: "lsn-strip-left" }, h("span", { class: "lsn-strip-dot" }), "Khan Academy · ", unitStripName),
        unitStripPos));

    /* — title + blurb — */
    const lessonTitle = h("h1", { class: "lsn-title" }, units.length > 1 ? units[activeUnit].t : name);
    const lessonBlurb = h("p", { class: "lsn-blurb" },
      "Tap a lesson to play it here — watched lessons are tracked automatically, and any note you write pins to this course.");

    /* — action row — */
    const markBtn = h("button", { class: "lsn-mark" }, "Mark watched");
    const noteBtn = h("button", { class: "lsn-act" }, iconEl("book", 14), "Add a note");
    const updateMarkBtn = () => {
      const l = currentLesson();
      const done = l && !!watched[l[0]];
      markBtn.classList.toggle("on", !!done);
      markBtn.textContent = done ? "✓ Watched" : "Mark watched";
    };
    markBtn.addEventListener("click", () => {
      const l = currentLesson(); if (!l) return;
      const vid = l[0];
      if (watched[vid]) delete watched[vid]; else watched[vid] = 1;
      save(); updateMarkBtn(); refreshProgress(); renderLessons(); renderNotes();
    });
    noteBtn.addEventListener("click", () => addNote());

    const actions = h("div", { class: "lsn-actions" },
      markBtn, noteBtn,
      h("button", { class: "lsn-act", onClick: () => (location.hash = "#/aeven") }, iconEl("spark", 14), "Ask Aeven"),
      h("button", { class: "lsn-act", onClick: () => goToQuiz(name, units.length > 1 ? units[activeUnit].t : name, entry?.khan, myCourse()?.id) },
        iconEl("checkSquare", 14), "Quiz me on this unit"),
      entry ? h("a", { class: "lsn-act", href: entry.khan, target: "_blank", rel: "noopener", title: "Exercises and mastery live on khanacademy.org" },
        iconEl("arrowUpRight", 14), "Official exercises") : null);

    /* — notes panel — */
    const notesList = h("div", { class: "lsn-notes-list" });
    const noteCount = h("span", { class: "lsn-notes-count" }, "");
    const notesForLesson = () => {
      const l = currentLesson(); if (!l) return [];
      return noteStore()[noteKey(name, l[0])] || [];
    };
    const addNote = (text) => {
      const l = currentLesson(); if (!l) return;
      const store = noteStore();
      const k = noteKey(name, l[0]);
      store[k] = (store[k] || []).concat([{ text: text || "New note — start typing…", ts: Date.now(), editing: !text }]);
      save(); renderNotes();
    };
    const renderNotes = () => {
      const items = notesForLesson();
      noteCount.textContent = `${items.length} ${items.length === 1 ? "note" : "notes"} · pinned to this lesson`;
      notesList.innerHTML = "";
      if (!items.length) {
        notesList.append(h("div", { class: "lsn-note empty" },
          h("div", { class: "lsn-note-body" },
            h("p", { class: "lsn-note-lead" }, "Nothing written down here yet."),
            h("p", { class: "lsn-note-hint" }, "Jot a line as you watch and it lands in this course's notes — not in a separate app."),
            h("button", { class: "lsn-act", onClick: () => addNote() }, "Start a note"))));
        return;
      }
      items.forEach((n, i) => {
        const store = noteStore();
        const k = () => noteKey(name, currentLesson()[0]);
        const ta = h("textarea", { class: "lsn-note-input", rows: "2" });
        ta.value = n.text;
        const view = h("p", { class: "lsn-note-text" }, n.text);
        const del = h("button", { class: "lsn-note-del", title: "Delete note", html: icon("x", 13) });
        del.addEventListener("click", () => {
          store[k()].splice(i, 1);
          if (!store[k()].length) delete store[k()];
          save(); renderNotes();
        });
        const commit = () => { n.text = ta.value.trim() || "(empty note)"; n.editing = false; save(); renderNotes(); };
        ta.addEventListener("blur", commit);
        ta.addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); ta.blur(); } });
        view.addEventListener("click", () => { n.editing = true; renderNotes(); });
        const row = h("div", { class: "lsn-note" },
          h("span", { class: "lsn-note-num" }, String(i + 1)),
          h("div", { class: "lsn-note-body" }, n.editing ? ta : view),
          del);
        notesList.append(row);
        if (n.editing) requestAnimationFrame(() => { ta.focus(); ta.select(); });
      });
    };

    const notesSection = h("section", { class: "lsn-col" },
      h("div", { class: "lsn-col-head" },
        h("h2", { class: "lsn-col-title" }, "Your notes"), noteCount),
      notesList);

    /* — Aeven panel — */
    const aevenSection = h("section", { class: "lsn-aeven" },
      h("div", { class: "lsn-aeven-head" },
        h("span", { class: "lsn-aeven-orb", html: icon("spark", 14) }),
        h("p", { class: "lsn-aeven-name" }, "Aeven watched this with you")),
      h("p", { class: "lsn-aeven-line" },
        "Stuck on a step, want it re-explained, or ready to practice? I can pick up right where this lesson leaves off."),
      h("div", { class: "lsn-aeven-suggs" },
        h("button", { class: "lsn-aeven-sugg", onClick: () => (location.hash = "#/aeven") }, "Explain the last step again"),
        h("button", { class: "lsn-aeven-sugg", onClick: () => (location.hash = "#/aeven") }, "Make me 5 practice questions"),
        h("button", { class: "lsn-aeven-sugg", onClick: () => goToQuiz(name, units.length > 1 ? units[activeUnit].t : name, entry?.khan, myCourse()?.id) }, "How does this show up on my quiz?")));

    const mainCol = h("main", { class: "lsn-main" },
      stage,
      h("div", { class: "lsn-lede" },
        h("div", { class: "lsn-lede-text" }, lessonTitle, lessonBlurb),
        actions),
      h("div", { class: "lsn-grid" }, notesSection, aevenSection));

    /* ══════════ right sidebar: unit tabs + lesson list + up-next ══════════ */
    const addCourseBtn = h("button", { class: "lsn-side-add" + (added() ? " on" : "") },
      added() ? iconEl("check", 13) : iconEl("plus", 13), added() ? "In my courses" : "Add to my courses");
    if (!added()) addCourseBtn.addEventListener("click", () => {
      Courses.add({ name, color: entry?.group?.tint || "#7a8a5e", level: entry?.level || "standard", khan: entry?.khan });
      toast(`Added “${name}” to your courses`);
      addCourseBtn.classList.add("on"); addCourseBtn.innerHTML = ""; addCourseBtn.append(iconEl("check", 13), "In my courses");
    });

    const sideCount = h("p", { class: "lsn-side-count" }, "");
    const unitTabsWrap = h("div", { class: "lsn-unittabs" });
    const lessonScroll = h("div", { class: "lsn-lessons lscroll" });
    const upNextTitle = h("p", { class: "lsn-upnext-title" }, "");
    const upNextBtn = h("button", { class: "lsn-upnext-play", title: "Play next lesson", html: icon("play", 14) });

    const unitTabs = units.map((u, i) =>
      h("button", { class: "lsn-unittab" + (i === 0 ? " on" : "") }, `${i + 1} · ${u.t}`));
    unitTabs.forEach((tab, i) => tab.addEventListener("click", () => {
      if (i === activeUnit) return;
      activeUnit = i; activeVid = null;
      unitTabs.forEach((t, j) => t.classList.toggle("on", j === i));
      player.src = embedList(units[i].p);
      unitStripName.textContent = units[i].t;
      lessonTitle.textContent = units.length > 1 ? units[i].t : name;
      renderLessons(); renderNotes(); updateMarkBtn();
    }));
    unitTabs.forEach((t) => unitTabsWrap.append(t));

    /* play a lesson by (unit,index) — the shared path for rows + up-next */
    const playLesson = (unitIdx, lessonIdx, { scroll = false } = {}) => {
      if (unitIdx !== activeUnit) {
        activeUnit = unitIdx;
        unitTabs.forEach((t, j) => t.classList.toggle("on", j === unitIdx));
        unitStripName.textContent = units[unitIdx].t;
        lessonTitle.textContent = units.length > 1 ? units[unitIdx].t : name;
      }
      const vids = unitVids();
      const l = vids[lessonIdx]; if (!l) return;
      activeVid = l[0];
      player.src = embedVideo(l[0], units[unitIdx].p);
      if (!watched[l[0]]) { watched[l[0]] = 1; save(); }
      renderLessons(); renderNotes(); updateMarkBtn(); refreshProgress();
      if (scroll && window.innerWidth < 900) stage.scrollIntoView({ behavior: "smooth", block: "center" });
    };

    /* the next lesson after the current one (wraps across units) */
    const nextOf = () => {
      const vids = unitVids();
      const curIdx = Math.max(0, vids.findIndex(([vid]) => vid === activeVid));
      if (curIdx + 1 < vids.length) return [activeUnit, curIdx + 1];
      const nu = (activeUnit + 1) % units.length;
      return [nu, 0];
    };
    upNextBtn.addEventListener("click", () => { const [u, i] = nextOf(); playLesson(u, i, { scroll: true }); });

    const renderLessons = () => {
      lessonScroll.innerHTML = "";
      const vids = unitVids();
      if (!vids.length) {
        lessonScroll.append(h("p", { class: "lsn-side-loading" }, LESSONS ? "No lessons listed for this unit — use the player's playlist button." : "Loading lessons…"));
        sideCount.textContent = "";
        return;
      }
      const active = activeVid || vids[0][0];
      vids.forEach(([vid, title, secs], idx) => {
        const done = !!watched[vid];
        const isActive = vid === active;
        const mark = h("span", { class: "lsn-lrow-mark" + (done ? " done" : isActive ? " now" : "") },
          done ? "✓" : String(idx + 1));
        const row = h("div", { class: "lsn-lrow" + (isActive ? " active" : "") },
          mark,
          h("div", { class: "lsn-lrow-body" },
            h("p", { class: "lsn-lrow-title" }, cleanTitle(title)),
            h("p", { class: "lsn-lrow-meta" }, (done ? "Watched · " : "") + (secs ? mmss(secs) : "Video"))));
        row.addEventListener("click", () => playLesson(activeUnit, idx, { scroll: true }));
        lessonScroll.append(row);
      });
      // the big heading carries the playing lesson's name (template behavior)
      const activeEntry = vids.find(([v]) => v === active);
      if (activeEntry) lessonTitle.textContent = cleanTitle(activeEntry[1]);
      sideCount.textContent = `${totalLessons()} lessons, ${units.length} unit${units.length > 1 ? "s" : ""}`;
      unitStripPos.textContent = `Lesson ${Math.max(0, vids.findIndex(([v]) => v === active)) + 1} of ${vids.length}`;
      const [nu, ni] = nextOf();
      upNextTitle.textContent = cleanTitle(LESSONS?.[units[nu].p]?.[ni]?.[1]) || "—";
    };

    const sidebar = h("aside", { class: "lsn-side" },
      h("div", { class: "lsn-side-top" },
        h("span", { class: "lsn-side-kicker" }, subject),
        sideCount,
        h("p", { class: "lsn-side-note" }, "Straight from Khan Academy's own playlists. Watch here, keep the notes here."),
        addCourseBtn),
      units.length > 1 ? unitTabsWrap : null,
      lessonScroll,
      h("div", { class: "lsn-upnext" },
        h("p", { class: "lsn-upnext-kicker" }, "Up next"),
        h("div", { class: "lsn-upnext-row" }, upNextTitle, upNextBtn)));

    el.append(h("div", { class: "lsn-body" }, mainCol, sidebar));

    /* ── attribution ── */
    el.append(h("p", { class: "lsn-credit" },
      "Videos © ", h("a", { href: "https://www.khanacademy.org", target: "_blank", rel: "noopener" }, "Khan Academy"),
      ", used under their terms. Your school still owns grades, submissions and attendance."));

    /* ── initial paint + lazy lesson load ── */
    renderNotes();
    updateMarkBtn();
    refreshProgress();
    lessonScroll.append(h("p", { class: "lsn-side-loading" }, "Loading lessons…"));
    import("../learnVideos.js").then((m) => {
      LESSONS = m.VIDEOS;
      renderLessons();
      renderNotes();
      updateMarkBtn();
      refreshProgress();
    }).catch(() => {
      lessonScroll.innerHTML = "";
      lessonScroll.append(h("p", { class: "lsn-side-loading" }, "Lesson list couldn't load — the player's playlist button still has every lesson."));
    });
  },
};
