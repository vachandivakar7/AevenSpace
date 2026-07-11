/** Courses — a clean, premium grid of the student's classes. Each card is a
 *  quick summary; the full detail and the add/edit form now live on their
 *  own dedicated pages (courseDetail.js / courseEdit.js), not in modals. */
import { Courses, Assignments, gpa, weightedGpa, effectiveLetter, COURSE_LEVELS, todayStr } from "../store.js";
import { h, icon, iconEl, emptyState, pageHead, progressBar, relDue } from "../ui.js";

const LEVEL_LABEL = Object.fromEntries(COURSE_LEVELS.map((l) => [l.v, l.label]));

/* Kept for backwards compatibility with the quick-add menu / command palette
 * in main.js — now just routes to the dedicated new-course page. */
export function openCourseModal(existing = null) {
  location.hash = existing ? `#/course-edit?id=${existing.id}` : "#/course-edit";
}

function courseCard(c) {
  const st = Courses.stats(c.id);
  const next = Assignments.list()
    .filter((a) => a.courseId === c.id && a.status !== "done" && a.due >= todayStr())
    .sort((a, b) => a.due.localeCompare(b.due))[0];
  const letter = effectiveLetter(c);
  const hasPercent = c.percent !== "" && c.percent != null;

  const card = h("div", { class: "card hover course-card", style: `--course:${c.color}` },
    h("div", { class: "cc-band" }),
    h("div", { class: "cc-body" },
      h("div", { class: "cc-top" },
        h("div", { class: "cc-titles" },
          h("div", { class: "cc-name" }, c.name),
          h("div", { class: "cc-code" }, c.code)),
        h("div", { class: "cc-grade-wrap" },
          letter ? h("span", { class: "cc-grade" }, letter) : h("span", { class: "cc-grade muted" }, "—"),
          hasPercent ? h("span", { class: "cc-percent" }, `${c.percent}%`) : null,
          h("span", { class: "cc-level" }, LEVEL_LABEL[c.level] || "Standard"))),
      h("div", { class: "cc-meta" },
        c.teacher ? h("span", null, iconEl("user", 12), c.teacher) : null,
        c.room ? h("span", null, iconEl("home", 12), c.room) : null),
      h("div", { class: "cc-progress" },
        h("div", { class: "cc-progress-head" },
          h("span", null, `${st.done}/${st.total} done`),
          h("b", null, `${st.pct}%`)),
        progressBar(st.pct)),
      h("div", { class: "cc-next" },
        next
          ? h("span", { class: "cc-next-text", html: `${icon("clock", 12)} Next: <b>${next.title.length > 30 ? next.title.slice(0, 30) + "…" : next.title}</b> · ${relDue(next.due, todayStr()).label}` })
          : h("span", { class: "cc-next-clear" }, "No upcoming work"))));
  card.addEventListener("click", () => (location.hash = `#/course?id=${c.id}`));
  return card;
}

export default {
  id: "courses", title: "Courses", icon: "book",
  render(el) {
    const list = Courses.list();
    const g = gpa();
    const wg = weightedGpa();
    el.innerHTML = "";

    const head = pageHead("Work", "Courses", `${list.length} course${list.length === 1 ? "" : "s"}`, [
      h("button", { class: "btn primary", onClick: () => (location.hash = "#/course-edit") }, iconEl("plus", 15), "New course"),
    ]);

    el.append(head);

    // GPA summary banner — only meaningful once at least one course is graded
    if (g) {
      el.append(h("div", { class: "card pad gpa-banner" },
        h("div", { class: "gpa-figure" },
          h("b", null, g),
          h("span", null, "Unweighted GPA")),
        h("div", { class: "gpa-divider" }),
        h("div", { class: "gpa-figure" },
          h("b", { class: "gpa-weighted" }, wg),
          h("span", null, "Weighted GPA")),
        h("div", { class: "gpa-note" }, "Across all graded courses · Honors +0.5 · AP +1.0")));
    }

    el.append(
      list.length
        ? h("div", { class: "grid g3 course-grid" }, list.map((c) => courseCard(c)))
        : emptyState("book", "No courses yet", "Add your classes so assignments, colors and grades stay organized.", { label: "Add a course", onClick: () => (location.hash = "#/course-edit") }));
  },
};
