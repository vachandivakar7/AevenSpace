/** Courses — the Organic "Aevenspace Courses" list: a header carrying the
 *  weighted / unweighted GPA, a "next seven days" stacked-bar load chart
 *  (hours of work per day, colored by course), and one generous card per
 *  course — colour band, big Times New Roman name, a circular grade disc, a
 *  progress bar and an overdue-aware "Next up" footer. Detail and edit live
 *  on their own routes (courseDetail.js / courseEdit.js). */
import { S, Courses, Assignments, gpa, weightedGpa, effectiveLetter, COURSE_LEVELS, todayStr, addDaysStr } from "../store.js";
import { h, iconEl, emptyState, relDue, fmt } from "../ui.js";

const LEVEL_LABEL = Object.fromEntries(COURSE_LEVELS.map((l) => [l.v, l.label]));
const DAY_ABBR = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/* Next open assignment for a course (soonest due, incl. overdue). */
function nextWork(courseId) {
  return Assignments.list()
    .filter((a) => a.courseId === courseId && a.status !== "done" && a.due)
    .sort((a, b) => a.due.localeCompare(b.due))[0];
}

/* ── the "next seven days" load chart ──
   For each of the next 7 days, sum the estimated hours of open work per
   course, stack them into one bar, and color each segment by its course. */
function loadChart(list) {
  const today = todayStr();
  const days = [...Array(7)].map((_, i) => addDaysStr(i));
  // hours[dayIdx] = Map(courseId -> hours)
  const perDay = days.map((ds) => {
    const m = new Map();
    Assignments.list().forEach((a) => {
      if (a.status === "done" || a.due !== ds) return;
      const hrs = (a.duration || 0) / 60;
      if (hrs <= 0) return;
      m.set(a.courseId, (m.get(a.courseId) || 0) + hrs);
    });
    return m;
  });
  const dayTotals = perDay.map((m) => [...m.values()].reduce((x, y) => x + y, 0));
  const peak = Math.max(...dayTotals, 1);
  const grandTotal = dayTotals.reduce((a, b) => a + b, 0);
  const busiestIdx = dayTotals.indexOf(Math.max(...dayTotals));

  const legend = h("div", { class: "ocl-legend" },
    list.map((c) => h("span", { class: "ocl-legend-item" },
      h("span", { class: "ocl-legend-dot", style: `background:${c.color}` }), c.name)));

  const bars = h("div", { class: "ocl-bars" }, days.map((ds, d) => {
    const total = dayTotals[d];
    const m = perDay[d];
    const stack = h("div", { class: "ocl-stack", style: `height:${Math.max(4, Math.round((total / peak) * 92))}px` },
      list.filter((c) => m.has(c.id)).map((c) =>
        h("span", { class: "ocl-block", style: `background:${c.color};flex:${m.get(c.id)}` })));
    const dow = new Date(`${ds}T00:00:00`).getDay();
    return h("div", { class: "ocl-day" },
      h("span", { class: "ocl-hours" }, total ? `${total % 1 ? total.toFixed(1) : total}h` : ""),
      stack,
      h("span", { class: "ocl-label" + (ds === today ? " today" : "") }, DAY_ABBR[dow]));
  }));

  const summary = grandTotal > 0
    ? `${grandTotal % 1 ? grandTotal.toFixed(1) : grandTotal} hours of work between now and ${DAY_ABBR[new Date(`${days[6]}T00:00:00`).getDay()]}. ${DAY_ABBR[new Date(`${days[busiestIdx]}T00:00:00`).getDay()]} is the heavy one.`
    : "Nothing scheduled in the next seven days.";

  return h("div", { class: "ocl-card" },
    h("div", { class: "ocl-head" },
      h("p", { class: "ocl-kicker" }, "The next seven days"),
      h("p", { class: "ocl-sub" }, "Hours of work, by day and course"),
      legend),
    bars,
    h("p", { class: "ocl-summary" }, summary));
}

function courseCard(c) {
  const st = Courses.stats(c.id);
  const next = nextWork(c.id);
  const letter = effectiveLetter(c);
  const hasPercent = c.percent !== "" && c.percent != null;
  const grade = letter || (hasPercent ? `${c.percent}%` : "—");
  const overdue = next && next.due < todayStr();
  const rel = next ? relDue(next.due, todayStr()) : null;

  const meta = [c.teacher, c.room, c.period].filter(Boolean).join(" · ") || "No details yet";

  return h("button", { class: "oc-card", onClick: () => (location.hash = `#/course?id=${c.id}`) },
    h("span", { class: "oc-band", style: `background:${c.color}` }),
    h("div", { class: "oc-top" },
      h("div", { class: "oc-top-body" },
        h("p", { class: "oc-kicker" }, `${c.code || "Course"} · ${LEVEL_LABEL[c.level] || "Standard"}`),
        h("p", { class: "oc-name" }, c.name),
        h("p", { class: "oc-meta" }, meta)),
      h("span", { class: "oc-disc", style: `background:${c.color}` }, grade)),
    h("div", { class: "oc-progress" },
      h("div", { class: "oc-progress-head" },
        h("span", { class: "oc-progress-label" }, st.total ? `${st.done} of ${st.total} done` : "No work yet"),
        h("span", { class: "oc-progress-pct" }, `${st.pct}%`)),
      h("div", { class: "oc-bar" }, h("span", { class: "oc-bar-fill", style: `width:${st.pct}%;background:${c.color}` }))),
    h("div", { class: "oc-foot" },
      h("div", { class: "oc-foot-body" },
        h("p", { class: "oc-foot-kicker" }, "Next up"),
        h("p", { class: "oc-next-title" }, next ? next.title : "Nothing open"),
        h("span", { class: "oc-next-chip" + (next ? (overdue ? " overdue" : " soon") : " clear") },
          next ? rel.label : "You're clear")),
      h("span", { class: "oc-go" }, "→")));
}

export default {
  id: "courses", title: "Courses", icon: "oBook",
  render(el) {
    const list = Courses.list();
    const g = gpa();
    const wg = weightedGpa();
    const open = Assignments.open().length;
    el.innerHTML = "";

    if (!list.length) {
      el.append(
        h("p", { class: "o-eyebrow" }, "The term so far"),
        h("h1", { class: "o-display" }, "Courses"),
        emptyState("book", "No courses yet", "Add your classes so assignments, grades and notes stay organized.",
          { label: "Add a course", onClick: () => (location.hash = "#/course-edit") }));
      return;
    }

    // total open hours over the next 7 days, for the summary line
    const summaryLine = `${open} thing${open === 1 ? "" : "s"} open across ${list.length} course${list.length === 1 ? "" : "s"} this term.`;

    /* ── header: title · summary · GPA readouts · New course ── */
    el.append(h("div", { class: "oc-header" },
      h("h1", { class: "oc-title" }, "Courses"),
      h("p", { class: "oc-summary-line" }, summaryLine),
      h("div", { class: "oc-header-stats" },
        h("div", { class: "oc-stat" },
          h("p", { class: "oc-stat-num accent" }, wg || "—"),
          h("p", { class: "oc-stat-label" }, "Weighted GPA")),
        h("div", { class: "oc-stat" },
          h("p", { class: "oc-stat-num" }, g || "—"),
          h("p", { class: "oc-stat-label" }, "Unweighted")),
        h("button", { class: "oc-new-btn", onClick: () => (location.hash = "#/course-edit") }, "＋ New course"))));

    /* ── seven-day load chart ── */
    el.append(loadChart(list));

    /* ── course cards ── */
    el.append(h("div", { class: "oc-grid" }, list.map((c) => courseCard(c))));
  },
};

/* Kept for backwards compatibility with the quick-add menu / command palette
 * in main.js — routes to the dedicated new-course page. */
export function openCourseModal(existing = null) {
  location.hash = existing ? `#/course-edit?id=${existing.id}` : "#/course-edit";
}
