/** Learn — a full Khan Academy course experience inside AevenSpace.
 *  Route: #/learn?c=<course name>
 *
 *  Every lesson of every unit is listed in-app (see learnVideos.js — pulled
 *  from Khan Academy's official YouTube playlists) with watch-progress
 *  tracking, one-tap "make it an assignment", and AI-generated unit quizzes.
 *  Videos stream through YouTube's privacy-enhanced embed. Official
 *  exercises and mastery live on khanacademy.org (they can't be embedded),
 *  so practice links out with full credit. */
import { S, save, Courses, Assignments } from "../store.js";
import { h, icon, iconEl, toast, pageHead, openModal, closeModal } from "../ui.js";
import { catalogForState } from "../catalog.js";
import { learnFor } from "../learnContent.js";
import { generateUnitQuiz } from "../ai.js";

function catalogEntry(name) {
  for (const g of catalogForState(S.profile.state || "")) {
    const c = g.courses.find((c) => c.name === name);
    if (c) return { ...c, group: g };
  }
  return null;
}

const mmss = (s) => (s ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}` : "");
const embedVideo = (vid, pid) => `https://www.youtube-nocookie.com/embed/${vid}?list=${pid}&rel=0&color=white`;
const embedList = (pid) => `https://www.youtube-nocookie.com/embed/videoseries?list=${pid}&rel=0&color=white`;

/* watch progress lives in the store, synced like everything else */
function progress(courseName) {
  if (!S.learnProgress) S.learnProgress = {};
  if (!S.learnProgress[courseName]) S.learnProgress[courseName] = {};
  return S.learnProgress[courseName];
}

const tomorrowISO = () => {
  const d = new Date(Date.now() + 864e5);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/* ── AI quiz modal ── */
function openQuiz(courseName, unitName, khanUrl, courseId) {
  const body = h("div", { class: "quiz-body" },
    h("div", { class: "quiz-loading" },
      h("span", { class: "typing", html: "<i></i><i></i><i></i>" }),
      h("p", null, `Aeven is writing a ${unitName} quiz…`)));
  openModal({
    title: `Quiz · ${unitName}`,
    body,
    footer: [h("button", { class: "btn", onClick: () => closeModal() }, "Close")],
  });

  generateUnitQuiz(courseName, unitName).then((questions) => {
    let i = 0, score = 0;
    const render = () => {
      body.innerHTML = "";
      if (i >= questions.length) {
        const pct = Math.round((score / questions.length) * 100);
        const good = pct >= 80;
        body.append(
          h("div", { class: "quiz-done" },
            h("div", { class: "quiz-score" + (good ? " good" : "") }, `${score}/${questions.length}`),
            h("p", { class: "quiz-verdict" }, good
              ? "Strong — you're ready for the real thing."
              : "Good start — a review session will lock it in."),
            h("div", { class: "quiz-done-actions" },
              !good ? h("button", {
                class: "btn primary sm", onClick: () => {
                  Assignments.add({ title: `Review: ${unitName} (${courseName})`, courseId: courseId || null, due: tomorrowISO(), type: "assignment", notes: `Scored ${score}/${questions.length} on the Aeven quiz — rewatch the unit, then practice on Khan Academy` });
                  toast("Review assignment added for tomorrow");
                },
              }, iconEl("plus", 13), "Add review assignment") : null,
              khanUrl ? h("a", { class: "btn sm", href: khanUrl, target: "_blank", rel: "noopener" }, iconEl("edit", 13), "Official practice on Khan Academy") : null,
              h("button", { class: "btn sm", onClick: () => { i = 0; score = 0; render(); } }, iconEl("reset", 13), "Retry")),
            h("p", { class: "quiz-credit" }, "Quiz written by Aeven AI, aligned to this Khan Academy unit. Mastery exercises are free on khanacademy.org.")));
        return;
      }
      const q = questions[i];
      let answered = false;
      const why = h("p", { class: "quiz-why" }, q.why || "");
      const next = h("button", { class: "btn primary sm quiz-next", hidden: "" }, i === questions.length - 1 ? "See my score" : "Next question");
      next.addEventListener("click", () => { i++; render(); });
      const opts = q.options.map((opt, j) => {
        const b = h("button", { class: "quiz-opt" }, h("span", { class: "quiz-opt-key" }, "ABCD"[j] || String(j + 1)), opt);
        b.addEventListener("click", () => {
          if (answered) return;
          answered = true;
          if (j === q.correct) { b.classList.add("right"); score++; }
          else { b.classList.add("wrong"); opts[q.correct].classList.add("right"); }
          why.classList.add("show");
          next.hidden = false;
        });
        return b;
      });
      body.append(
        h("div", { class: "quiz-progress" }, `Question ${i + 1} of ${questions.length}`),
        h("p", { class: "quiz-q" }, q.q),
        h("div", { class: "quiz-opts" }, opts),
        why, next);
    };
    render();
  }).catch(() => {
    body.innerHTML = "";
    body.append(h("div", { class: "quiz-done" },
      h("p", { class: "quiz-verdict" }, "Aeven couldn't build a quiz right now — the official exercises are always there:"),
      khanUrl ? h("a", { class: "btn primary sm", href: khanUrl, target: "_blank", rel: "noopener" }, iconEl("edit", 13), "Practice on Khan Academy") : null));
  });
}

export default {
  id: "learn", title: "Learn", icon: "book",
  render(el) {
    const qs = new URLSearchParams(location.hash.split("?")[1] || "");
    const name = qs.get("c") || "";
    const units = learnFor(name);
    const entry = catalogEntry(name);
    const tint = entry?.group?.tint || "#5B8A2E";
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

    const added = Courses.list().some((c) => c.name.toLowerCase() === name.toLowerCase());
    const myCourse = () => Courses.list().find((c) => c.name.toLowerCase() === name.toLowerCase());
    const watched = progress(name);
    const totalLessons = () => LESSONS ? units.reduce((n, u) => n + (LESSONS[u.p]?.length || 0), 0) : 0;

    /* ── hero ── */
    const addBtn = h("button", { class: "btn sm" + (added ? "" : " primary"), disabled: added ? "" : null },
      iconEl(added ? "check" : "plus", 13), added ? "In my courses" : "Add to my courses");
    if (!added) addBtn.addEventListener("click", () => {
      Courses.add({ name, color: tint, level: entry?.level || "standard", khan: entry?.khan });
      toast(`Added “${name}” to your courses`);
      addBtn.disabled = true; addBtn.classList.remove("primary");
      addBtn.innerHTML = ""; addBtn.append(iconEl("check", 13), "In my courses");
    });

    const progressBar = h("div", { class: "learn-progress" }, h("i"));
    const progressLabel = h("span", { class: "learn-progress-label" }, "");
    const refreshProgress = () => {
      const total = totalLessons();
      const done = Object.keys(watched).length;
      const pct = total ? Math.min(100, Math.round((done / total) * 100)) : 0;
      progressBar.firstChild.style.width = pct + "%";
      progressLabel.textContent = total ? `${done} of ${total} lessons watched · ${pct}%` : "";
    };

    el.append(h("div", { class: "learn-hero", style: `--tint:${tint}` },
      h("div", { class: "learn-hero-top" },
        h("button", { class: "learn-back", onClick: () => (location.hash = "#/learning/catalog") }, iconEl("chevL", 14), "Catalog"),
        h("span", { class: "learn-ka-chip" }, iconEl("book", 12), "Content by Khan Academy")),
      h("div", { class: "learn-hero-main" },
        h("span", { class: "learn-subject" }, entry?.group?.subject || "Course"),
        h("h1", { class: "learn-title" }, name),
        h("p", { class: "learn-sub" },
          "Every lesson of this course, right here — created by ", h("b", null, "Khan Academy"),
          " and streamed from their official channel. Tap a lesson to play it; it's marked watched automatically.")),
      h("div", { class: "learn-progress-row" }, progressBar, progressLabel),
      h("div", { class: "learn-hero-actions" }, addBtn,
        h("button", { class: "btn sm", onClick: () => openQuiz(name, units.length > 1 ? units[activeUnit].t : name, entry?.khan, myCourse()?.id) }, iconEl("spark", 13), "Quiz me on this unit"),
        entry ? h("a", { class: "btn sm", href: entry.khan, target: "_blank", rel: "noopener", title: "Exercises and mastery on khanacademy.org" }, iconEl("edit", 13), "Official exercises") : null)));

    /* ── unit tabs ── */
    let activeUnit = 0;
    let activeVid = null;
    const player = h("iframe", {
      class: "learn-player", src: embedList(units[0].p),
      title: `${name} — Khan Academy videos`,
      allow: "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share",
      allowfullscreen: "", loading: "lazy", referrerpolicy: "strict-origin-when-cross-origin",
    });
    const lessonPanel = h("div", { class: "learn-lessons" });

    const unitTabs = units.length > 1 ? units.map((u, i) =>
      h("button", { class: "learn-unit" + (i === 0 ? " on" : ""), style: `--tint:${tint}` },
        h("span", { class: "learn-unit-n" }, String(i + 1)), u.t)) : [];
    unitTabs.forEach((tab, i) => tab.addEventListener("click", () => {
      if (i === activeUnit) return;
      activeUnit = i;
      activeVid = null;
      unitTabs.forEach((t, j) => t.classList.toggle("on", j === i));
      player.src = embedList(units[i].p);
      renderLessons();
    }));
    if (unitTabs.length) el.append(h("div", { class: "learn-units" }, unitTabs));

    el.append(h("div", { class: "learn-body" },
      h("div", { class: "learn-stage" }, player),
      lessonPanel));

    /* ── study tools + attribution ── */
    const studyBtn = h("button", { class: "btn sm" }, iconEl("plus", 13), "Assignment: study this unit");
    studyBtn.addEventListener("click", () => {
      const due = new Date(Date.now() + 3 * 864e5);
      const dueISO = `${due.getFullYear()}-${String(due.getMonth() + 1).padStart(2, "0")}-${String(due.getDate()).padStart(2, "0")}`;
      Assignments.add({
        title: `Study: ${name}${units.length > 1 ? ` — ${units[activeUnit].t}` : ""}`,
        courseId: myCourse()?.id || null, due: dueISO, type: "assignment",
        notes: "Khan Academy unit — watch in Learning → Course Catalog",
      });
      toast("Study assignment added — due in 3 days");
    });
    el.append(h("div", { class: "learn-foot" },
      h("div", { class: "learn-tools" },
        studyBtn,
        h("button", { class: "btn sm", onClick: () => (location.hash = "#/aeven") }, iconEl("spark", 13), "Ask Aeven about this")),
      h("p", { class: "learn-credit" },
        "All videos and course structure © ", h("a", { href: "https://www.khanacademy.org", target: "_blank", rel: "noopener" }, "Khan Academy"),
        " — a nonprofit with the mission of a free, world-class education for anyone, anywhere. Streamed from their official YouTube channel; exercises, quizzes and mastery tracking are free on khanacademy.org.")));

    /* ── lesson list (lazy-loaded data) ── */
    let LESSONS = null;
    const renderLessons = () => {
      lessonPanel.innerHTML = "";
      const pid = units[activeUnit].p;
      const vids = LESSONS?.[pid] || [];
      lessonPanel.append(h("div", { class: "learn-lessons-head" },
        h("b", null, units.length > 1 ? units[activeUnit].t : "Lessons"),
        h("span", null, `${vids.length} lessons · Khan Academy`)));
      const list = h("div", { class: "learn-lessons-list" });
      vids.forEach(([vid, title, secs], idx) => {
        const done = !!watched[vid];
        const check = h("span", { class: "ll-check" + (done ? " done" : ""), title: done ? "Watched — tap to unmark" : "Mark watched", html: icon("check", 11) });
        const asg = h("span", { class: "ll-add", title: "Add as assignment", html: icon("plus", 11) });
        const row = h("button", { class: "ll-row" + (activeVid === vid ? " playing" : "") },
          h("span", { class: "ll-n" }, String(idx + 1)),
          h("span", { class: "ll-title" }, title),
          secs ? h("span", { class: "ll-dur" }, mmss(secs)) : null,
          asg, check);
        row.addEventListener("click", () => {
          activeVid = vid;
          player.src = embedVideo(vid, pid);
          if (!watched[vid]) { watched[vid] = 1; save(); check.classList.add("done"); refreshProgress(); }
          list.querySelectorAll(".ll-row.playing").forEach((r) => r.classList.remove("playing"));
          row.classList.add("playing");
          if (window.innerWidth < 900) player.scrollIntoView({ behavior: "smooth", block: "center" });
        });
        check.addEventListener("click", (e) => {
          e.stopPropagation();
          if (watched[vid]) { delete watched[vid]; check.classList.remove("done"); }
          else { watched[vid] = 1; check.classList.add("done"); }
          save(); refreshProgress();
        });
        asg.addEventListener("click", (e) => {
          e.stopPropagation();
          Assignments.add({ title: `Watch: ${title}`, courseId: myCourse()?.id || null, due: tomorrowISO(), type: "assignment", notes: `Khan Academy lesson — ${name}` });
          toast("Added as an assignment for tomorrow");
        });
        list.append(row);
      });
      lessonPanel.append(list);
    };

    lessonPanel.append(h("div", { class: "learn-lessons-head" }, h("b", null, "Lessons"), h("span", null, "loading…")));
    import("../learnVideos.js").then((m) => {
      LESSONS = m.VIDEOS;
      renderLessons();
      refreshProgress();
    }).catch(() => {
      lessonPanel.innerHTML = "";
      lessonPanel.append(h("p", { class: "learn-credit", style: "padding:1rem" },
        "Lesson list couldn't load — the player's playlist button still has every lesson."));
    });
    refreshProgress();
  },
};
