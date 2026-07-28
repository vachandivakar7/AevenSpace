/** Courses — the Organic course screen: a term summary strip (GPA, roll-up)
 *  and one generous Caprasimo card per course. Detail/edit live on their own
 *  pages (courseDetail.js / courseEdit.js). */
import { Courses, Assignments, gpa, weightedGpa, effectiveLetter, COURSE_LEVELS, todayStr } from "../store.js";
import { h, iconEl, emptyState, relDue, fmt } from "../ui.js";

const LEVEL_LABEL = Object.fromEntries(COURSE_LEVELS.map((l) => [l.v, l.label]));

/* Kept for backwards compatibility with the quick-add menu / command palette
 * in main.js — routes to the dedicated new-course page. */
export function openCourseModal(existing = null) {
  location.hash = existing ? `#/course-edit?id=${existing.id}` : "#/course-edit";
}

function courseCard(c) {
  const st = Courses.stats(c.id);
  const next = Assignments.list()
    .filter((a) => a.courseId === c.id && a.status !== "done" && a.due && a.due >= todayStr())
    .sort((a, b) => a.due.localeCompare(b.due))[0];
  const letter = effectiveLetter(c);
  const hasPercent = c.percent !== "" && c.percent != null;
  const grade = letter || (hasPercent ? `${c.percent}%` : "—");

  return h("button", { class: "o-course-card", onClick: () => (location.hash = `#/course?id=${c.id}`) },
    h("span", { class: "occ-kicker" }, `${c.code || "Course"} · ${LEVEL_LABEL[c.level] || "Standard"}`),
    h("span", { class: "occ-name" }, c.name),
    h("span", { class: "occ-meta" },
      [c.teacher, c.room, st.total ? `${st.done}/${st.total} done` : null].filter(Boolean).join(" · ") || "No details yet"),
    h("span", { class: "occ-foot" },
      h("span", { class: "occ-next" },
        next ? `Next: ${next.title} · ${relDue(next.due, todayStr()).label}` : "No upcoming work"),
      h("span", { class: "occ-grade" }, grade)));
}

export default {
  id: "courses", title: "Courses", icon: "oBook",
  render(el) {
    const list = Courses.list();
    const g = gpa();
    const wg = weightedGpa();
    const open = Assignments.open().length;
    el.innerHTML = "";

    el.append(
      h("div", { class: "o-top" },
        h("span", { class: "o-context", style: "margin-left:0" }, `${list.length} course${list.length === 1 ? "" : "s"} this term`),
        h("button", { class: "o-btn p", style: "margin-left:auto", onClick: () => (location.hash = "#/course-edit") }, "＋ New course")),
      h("p", { class: "o-eyebrow" }, "The term so far"),
      h("h1", { class: "o-display" }, "Courses"));

    if (g) {
      el.append(h("div", { class: "o-gpa-strip" },
        h("div", null, h("span", { class: "g-num" }, g), h("span", { class: "g-label" }, "Unweighted GPA")),
        h("div", null, h("span", { class: "g-num" }, wg), h("span", { class: "g-label" }, "Weighted GPA")),
        h("div", null, h("span", { class: "g-num" }, String(open)), h("span", { class: "g-label" }, "Open work")),
        h("span", { class: "g-note" }, "Across all graded courses · Honors +0.5 · AP +1.0")));
    }

    el.append(
      list.length
        ? h("div", { class: "o-courses-grid" }, list.map((c) => courseCard(c)))
        : emptyState("book", "No courses yet", "Add your classes so assignments, grades and notes stay organized.", { label: "Add a course", onClick: () => (location.hash = "#/course-edit") }));
  },
};
