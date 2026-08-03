/** Course detail — the Organic "Aevenspace Courses" detail view: a dark,
 *  course-tinted hero (code · level kicker, giant Times New Roman name, teacher
 *  meta, three big stat readouts), then a two-column body — "Work" grouped
 *  into This week / Later / Done on the left, and a stack of cards on the
 *  right (Grade-so-far sparkline, Lessons for this course, Particulars with
 *  Edit / Delete). Reached at #/course?id=<id>. */
import { Courses, Assignments, weightedGradePoints, effectiveLetter, COURSE_LEVELS, todayStr } from "../store.js";
import { h, icon, confirmModal, toastUndo, relDue, fmt } from "../ui.js";
import { openAssignmentModal } from "./assignments.js";
import { openQuickAdd } from "../quickAdd.js";
import { khanLinkFor } from "../catalog.js";
import { learnFor } from "../learnContent.js";

const LEVEL_LABEL = Object.fromEntries(COURSE_LEVELS.map((l) => [l.v, l.label]));

function courseIdFromHash() {
  const qs = (location.hash.split("?")[1] || "");
  return new URLSearchParams(qs).get("id");
}

/* Darken a hex colour toward black by `amt` (0–1) — used for the hero ground
   so any course colour yields a deep, legible backdrop. */
function darkenHex(hex, amt = 0.72) {
  const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex || "");
  if (!m) return "#2e2b25";
  const [r, g, b] = [1, 2, 3].map((i) => Math.round(parseInt(m[i], 16) * (1 - amt)));
  return `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

/* One work row inside a group (This week / Later / Done). */
function workRow(a, courseColor, rerender) {
  const done = a.status === "done";
  const r = relDue(a.due, todayStr());
  const overdue = !done && a.due && a.due < todayStr();
  const box = h("button", {
    class: "cwd-box" + (done ? " done" : ""), "aria-label": "Toggle done",
    style: done ? `background:${courseColor};border-color:transparent` : "",
    html: done ? icon("check", 12, 3.5) : "",
  });
  box.addEventListener("click", (e) => {
    e.stopPropagation();
    const wasDone = a.status === "done";
    Assignments.toggle(a.id);
    if (!wasDone) toastUndo("Marked done", () => { Assignments.toggle(a.id); rerender(); });
    rerender();
  });
  const dueChip = h("span", { class: "cwd-due" + (done ? " done" : overdue ? " overdue" : " soon") },
    done ? "Done" : r.label + (a.time ? ` · ${fmt.time12(a.time)}` : ""));
  const lenChip = a.type === "deadline"
    ? h("span", { class: "cwd-len" }, "Deadline")
    : h("span", { class: "cwd-len" }, fmt.mins(a.duration));

  const row = h("div", { class: "cwd-row" + (done ? " done" : "") },
    box,
    h("div", { class: "cwd-body" },
      h("p", { class: "cwd-title" }, a.title),
      h("div", { class: "cwd-tags" }, dueChip, lenChip)),
    h("span", { class: "cwd-prio", style: `background:${done ? "rgba(32,30,29,.12)" : a.priority === "high" ? "var(--acc)" : a.priority === "med" ? "var(--sage-600)" : "rgba(32,30,29,.18)"}` }),
    h("div", { class: "cwd-acts" },
      h("button", { class: "o-mini", title: "Edit", html: icon("edit", 14), onClick: (e) => { e.stopPropagation(); openAssignmentModal(a, {}, rerender); } }),
      h("button", { class: "o-mini", title: "Delete", html: icon("trash", 14), onClick: async (e) => {
        e.stopPropagation();
        if (await confirmModal("Delete assignment?", `“${a.title}” will be removed permanently.`)) {
          const snap = { ...a }; Assignments.remove(a.id);
          toastUndo("Assignment deleted", () => { Assignments.restore(snap); rerender(); }); rerender();
        }
      } })));
  return row;
}

/* Illustrative grade-so-far sparkline. There's no stored grade history, so we
   synthesize a gentle six-point run that lands on the current percent — it's a
   visual read of "roughly where you are", not real historical data. */
function gradeSparkline(percent, color) {
  if (percent === "" || percent == null) return null;
  const end = +percent;
  const pts = [end - 6, end - 4, end - 5, end - 2, end - 1, end].map((v) => Math.max(0, Math.min(100, v)));
  const lo = Math.min(...pts) - 2, hi = Math.max(...pts) + 2;
  const coords = pts.map((v, i) => `${(4 + i * (252 / (pts.length - 1))).toFixed(1)},${(68 - ((v - lo) / (hi - lo || 1)) * 60).toFixed(1)}`).join(" ");
  const wrap = h("div", { class: "cds-card" },
    h("p", { class: "cds-kicker" }, "Grade so far"),
    h("div", { class: "cds-spark" }),
    h("div", { class: "cds-spark-labels" },
      h("span", null, "Six weeks ago"),
      h("span", null, `Now · ${end}%`)));
  wrap.querySelector(".cds-spark").innerHTML =
    `<svg width="100%" height="76" viewBox="0 0 260 76" preserveAspectRatio="none" aria-hidden="true"><polyline points="${coords}" fill="none" stroke="${color}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  return wrap;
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
    const letter = effectiveLetter(c);
    const hasPercent = c.percent !== "" && c.percent != null;
    const w = weightedGradePoints(letter, c.level);
    const khan = c.khan || khanLinkFor(c.name);
    const dark = darkenHex(c.color);

    const assignments = Assignments.list().filter((a) => a.courseId === c.id);
    const openCount = assignments.filter((a) => a.status !== "done").length;

    /* ── hero (dark, course-tinted) ── */
    const hero = h("div", { class: "cdo-hero", style: `background:${dark}` },
      h("span", { class: "cdo-hero-orb a" }),
      h("span", { class: "cdo-hero-orb b" }),
      h("div", { class: "cdo-hero-inner" },
        h("button", { class: "cdo-back", onClick: () => (location.hash = "#/courses") }, "‹ All courses"),
        h("div", { class: "cdo-hero-row" },
          h("div", { class: "cdo-hero-titles" },
            h("p", { class: "cdo-kicker" }, `${c.code || "Course"} · ${LEVEL_LABEL[c.level] || "Standard"}`),
            h("h1", { class: "cdo-name" }, c.name),
            h("p", { class: "cdo-meta" }, [c.teacher, c.room, c.period].filter(Boolean).join(" · ") || "No details yet")),
          h("div", { class: "cdo-stats" },
            h("div", { class: "cdo-stat" },
              h("p", { class: "cdo-stat-num" }, hasPercent ? `${c.percent}%` : (letter || "—")),
              h("p", { class: "cdo-stat-label" }, letter ? `Grade · ${letter}` : "Grade")),
            h("div", { class: "cdo-stat" },
              h("p", { class: "cdo-stat-num" }, letter ? w.toFixed(1) : "—"),
              h("p", { class: "cdo-stat-label" }, "Weighted points")),
            h("div", { class: "cdo-stat" },
              h("p", { class: "cdo-stat-num" }, `${st.pct}%`),
              h("p", { class: "cdo-stat-label" }, "Work complete"))))));

    /* ── left column: Work grouped ── */
    const soonRe = (a) => a.due && relDue(a.due, todayStr()).tone; // urgent/warn/"" ; treat non-empty tone or ≤7d as "this week"
    const isThisWeek = (a) => {
      if (!a.due) return false;
      const diff = Math.round((new Date(`${a.due}T00:00:00`) - new Date(`${todayStr()}T00:00:00`)) / 864e5);
      return diff <= 7; // incl. overdue
    };
    const open = assignments.filter((a) => a.status !== "done");
    const done = assignments.filter((a) => a.status === "done");
    const groups = [
      { label: "This week", items: open.filter((a) => isThisWeek(a)).sort((x, y) => (x.due || "9999").localeCompare(y.due || "9999")) },
      { label: "Later", items: open.filter((a) => !isThisWeek(a)).sort((x, y) => (x.due || "9999").localeCompare(y.due || "9999")) },
      { label: "Done", items: done.sort((x, y) => (y.completedAt || 0) - (x.completedAt || 0)) },
    ].filter((g) => g.items.length);

    const workCol = h("div", { class: "cdo-workcol" },
      h("div", { class: "cdo-work-head" },
        h("h2", { class: "cdo-work-title" }, "Work"),
        h("span", { class: "cdo-work-count" }, `${assignments.length} item${assignments.length === 1 ? "" : "s"} · ${openCount} open`),
        h("button", { class: "cbtn", onClick: () => openQuickAdd({ courseId: c.id }) }, "＋ Add")));
    if (groups.length) {
      groups.forEach((g) => {
        const section = h("section", { class: "cdo-work-group" },
          h("p", { class: "cdo-work-grouplabel" }, g.label));
        g.items.forEach((a) => section.append(workRow(a, c.color, rerender)));
        workCol.append(section);
      });
    } else {
      workCol.append(h("div", { class: "cdo-empty" }, "No work in this course yet. Add one to start tracking it here."));
    }

    /* ── right column: sparkline · lessons · particulars ── */
    const sideCol = h("div", { class: "cdo-sidecol" });

    const spark = gradeSparkline(c.percent, c.color);
    if (spark) sideCol.append(spark);

    const units = learnFor(c.name);
    if (units) {
      const lessonsCard = h("div", { class: "cds-card" },
        h("p", { class: "cds-kicker" }, "Lessons for this course"),
        h("div", { class: "cds-lessons" }, units.map((u) => {
          const row = h("a", { class: "cds-lesson", onClick: () => (location.hash = `#/learn?c=${encodeURIComponent(c.name)}`) },
            h("span", { class: "cds-lesson-dot", style: `background:${c.color}` }),
            h("span", { class: "cds-lesson-title" }, u.t));
          return row;
        })),
        khan ? h("a", { class: "cds-khan", href: khan, target: "_blank", rel: "noopener" }, "Official exercises on Khan →") : null);
      sideCol.append(lessonsCard);
    } else if (khan) {
      sideCol.append(h("div", { class: "cds-card" },
        h("p", { class: "cds-kicker" }, "Extra help"),
        h("a", { class: "cds-khan", href: khan, target: "_blank", rel: "noopener", style: "margin-top:0" }, "Study this on Khan Academy →")));
    }

    const rows = [
      ["Teacher", c.teacher], ["Room", c.room], ["Period", c.period],
      ["Level", LEVEL_LABEL[c.level] || "Standard"],
    ].filter(([, v]) => v);
    const particulars = h("div", { class: "cds-card" },
      h("p", { class: "cds-kicker" }, "Particulars"),
      h("div", { class: "cds-particulars" }, rows.map(([label, value]) =>
        h("div", { class: "cds-particular" },
          h("p", { class: "cds-particular-label" }, label),
          h("p", { class: "cds-particular-value" }, value)))),
      h("div", { class: "cds-actions" },
        h("button", { class: "cbtn", onClick: () => (location.hash = `#/course-edit?id=${c.id}`) }, "Edit course"),
        h("button", { class: "cbtn danger", onClick: async () => {
          if (await confirmModal("Delete course?", `“${c.name}” and its ${st.total} assignment${st.total === 1 ? "" : "s"} will be permanently removed.`)) {
            const snap = Courses.snapshot(c.id);
            Courses.remove(c.id); location.hash = "#/courses";
            toastUndo("Course deleted", () => { Courses.restore(snap); location.hash = `#/course?id=${c.id}`; });
          }
        } }, "Delete")));
    sideCol.append(particulars);

    el.append(hero, h("div", { class: "cdo-body" }, workCol, sideCol));
  },
};
