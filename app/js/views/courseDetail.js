/** Course detail — a full, dedicated page for a single course (not a modal).
 *  Color hero, weighted/unweighted GPA, a progress ring, the course's
 *  particulars, and its full assignment list. Reached at #/course?id=<id>;
 *  reads the id straight from the hash. */
import { Courses, Assignments, gradePoints, weightedGradePoints, effectiveLetter, COURSE_LEVELS, todayStr } from "../store.js";
import { h, icon, iconEl, confirmModal, toast, toastUndo, ringChart, relDue, fmt } from "../ui.js";
import { openAssignmentModal } from "./assignments.js";
import { openQuickAdd } from "../quickAdd.js";
import { khanLinkFor } from "../catalog.js";

const LEVEL_LABEL = Object.fromEntries(COURSE_LEVELS.map((l) => [l.v, l.label]));

function courseIdFromHash() {
  const qs = (location.hash.split("?")[1] || "");
  return new URLSearchParams(qs).get("id");
}

function detailRow(iconName, label, value) {
  if (!value) return null;
  return h("div", { class: "cd-detail" },
    h("span", { class: "cd-detail-ico" }, iconEl(iconName, 15)),
    h("div", { class: "cd-detail-text" },
      h("span", { class: "cd-detail-label" }, label),
      h("span", { class: "cd-detail-value" }, value)));
}

function assignmentRow(a, rerender) {
  const done = a.status === "done";
  const r = relDue(a.due, todayStr());
  return h("div", { class: "row-item" + (done ? " done" : "") },
    h("span", { class: `prio ${a.priority}` }),
    h("button", { class: "checkbox" + (done ? " checked" : ""), "aria-label": "toggle done", html: icon("check", 11, 3.4), onClick: () => { Assignments.toggle(a.id); rerender(); } }),
    h("div", { class: "ri-body" },
      h("div", { class: "ri-title" }, a.title),
      h("div", { class: "ri-meta" },
        h("span", { class: `tag ${done ? "" : r.tone}` }, r.label + (a.time ? ` · ${fmt.time12(a.time)}` : "")),
        a.type === "deadline" ? h("span", { class: "tag" }, "Deadline") : h("span", { class: "tag" }, fmt.mins(a.duration)),
        a.status === "doing" ? h("span", { class: "tag warn" }, "In progress") : null)),
    h("div", { class: "ri-actions" },
      h("button", { class: "mini-btn", title: "Edit", html: icon("edit", 14), onClick: () => openAssignmentModal(a, {}, rerender) }),
      h("button", { class: "mini-btn danger", title: "Delete", html: icon("trash", 14), onClick: async () => { if (await confirmModal("Delete assignment?", `“${a.title}” will be removed permanently.`)) { const snap = { ...a }; Assignments.remove(a.id); toastUndo("Assignment deleted", () => { Assignments.restore(snap); rerender(); }); rerender(); } } })));
}

export default {
  id: "course", title: "Course", icon: "book",
  render(el) {
    const rerender = () => this.render(el);
    const id = courseIdFromHash();
    const c = Courses.get(id);
    el.innerHTML = "";

    if (!c) {
      el.append(h("div", { class: "cd-missing" },
        h("p", { style: "color:var(--slate)" }, "That course no longer exists."),
        h("button", { class: "btn primary", onClick: () => (location.hash = "#/courses") }, "Back to courses")));
      return;
    }

    const st = Courses.stats(c.id);
    const letter = effectiveLetter(c);          // typed letter, or derived from %
    const hasPercent = c.percent !== "" && c.percent != null;
    const uw = gradePoints(letter, c.level);
    const w = weightedGradePoints(letter, c.level);
    // How the grade reads in the UI: "94% (A)", or just "A", or nothing.
    const gradeLabel = hasPercent ? `${c.percent}% · ${letter}` : letter;
    // Khan Academy help: the link saved when added from the catalog, or a
    // best-effort match against the catalog by course name.
    const khan = c.khan || khanLinkFor(c.name);
    const assignments = Assignments.list()
      .filter((a) => a.courseId === c.id)
      .sort((x, y) => (x.status === "done") - (y.status === "done") || (x.due || "9999").localeCompare(y.due || "9999"));
    const openCount = assignments.filter((a) => a.status !== "done").length;

    /* ── hero header ── */
    const back = h("button", { class: "cd-back", onClick: () => (location.hash = "#/courses") }, iconEl("chevL", 15), "Courses");

    const hero = h("div", { class: "card cd-hero", style: `--course:${c.color}` },
      h("div", { class: "cd-hero-band" }),
      h("div", { class: "cd-hero-body" },
        h("div", { class: "cd-hero-main" },
          h("div", { class: "cd-hero-titles" },
            h("div", { class: "cd-code" }, c.code || ""),
            h("h1", { class: "cd-name" }, c.name),
            h("div", { class: "cd-badges" },
              h("span", { class: "chip cd-level" }, LEVEL_LABEL[c.level] || "Standard"),
              letter ? h("span", { class: "chip cd-grade" }, `Grade ${gradeLabel}`) : h("span", { class: "chip cd-grade muted" }, "No grade yet"))),
          h("div", { class: "cd-hero-actions" },
            khan ? h("a", { class: "btn sm cd-khan-btn", href: khan, target: "_blank", rel: "noopener", title: "Study this on Khan Academy" }, iconEl("book", 13), "Khan help") : null,
            h("button", { class: "btn sm", onClick: () => (location.hash = `#/course-edit?id=${c.id}`) }, iconEl("edit", 13), "Edit"),
            h("button", { class: "btn sm danger", onClick: async () => {
              if (await confirmModal("Delete course?", `“${c.name}” and its ${st.total} assignment${st.total === 1 ? "" : "s"} will be permanently removed.`)) {
                const snap = Courses.snapshot(c.id);
                Courses.remove(c.id); location.hash = "#/courses";
                toastUndo("Course deleted", () => { Courses.restore(snap); location.hash = `#/course?id=${c.id}`; });
              }
            } }, iconEl("trash", 13), "Delete")))));

    /* ── stat cards ── */
    const gradeCard = h("div", { class: "card pad cd-stat" },
      h("div", { class: "cd-stat-label" }, "Grade points"),
      letter
        ? h("div", { class: "cd-gpa-pair" },
            h("div", { class: "cd-gpa" }, h("b", null, uw.toFixed(1)), h("span", null, "Unweighted")),
            h("div", { class: "cd-gpa" }, h("b", { style: `color:${c.color}` }, w.toFixed(1)), h("span", null, "Weighted")))
        : h("p", { class: "cd-stat-empty" }, "Add a grade to see your points."));

    const progCard = h("div", { class: "card pad cd-stat cd-stat-center" },
      ringChart(st.pct, { size: 96, color: c.color, sub: "Complete" }),
      h("div", { class: "cd-stat-sub" }, `${st.done} of ${st.total} done`));

    const detailsCard = h("div", { class: "card pad cd-stat" },
      h("div", { class: "cd-stat-label" }, "Details"),
      h("div", { class: "cd-details" },
        detailRow("user", "Teacher", c.teacher) || h("span"),
        detailRow("home", "Room", c.room) || h("span"),
        detailRow("checkSquare", "Open work", `${openCount} open`),
        detailRow("book", "Level", LEVEL_LABEL[c.level] || "Standard")));

    const stats = h("div", { class: "grid g3 cd-stats" }, gradeCard, progCard, detailsCard);

    /* ── assignments section ── */
    const list = h("div", { class: "stack" });
    if (assignments.length) assignments.forEach((a) => list.append(assignmentRow(a, rerender)));
    else list.append(h("div", { class: "cd-empty" }, "No assignments in this course yet. Add one to start tracking your work here."));

    const section = h("div", { class: "cd-section" },
      h("div", { class: "cd-section-head" },
        h("h2", { class: "cd-section-title" }, "Assignments", h("span", { class: "cd-section-count" }, String(assignments.length))),
        h("button", { class: "btn sm primary", onClick: () => openQuickAdd({ courseId: c.id }) }, iconEl("plus", 13), "Add assignment")),
      list);

    el.append(back, hero, stats, section);
  },
};
