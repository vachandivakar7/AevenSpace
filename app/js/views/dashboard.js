/** Dashboard — calm but complete: greeting, the key numbers in one quiet
 *  strip, what's due next, the week's focus rhythm, courses at a glance,
 *  and recent activity. One primary action. */
import { S, Assignments, Courses, streak, completionsByDay, hoursByDay, todayStr } from "../store.js";
import { h, icon, iconEl, pageHead, countUp, relDue, fmt, emptyState, toast, toastUndo, barChart } from "../ui.js";
import { openAssignmentModal } from "./assignments.js";

function greeting() {
  const hr = new Date().getHours();
  const name = (S.profile.name || "there").split(" ")[0];
  const word = hr < 5 || hr >= 21 ? "Up late" : hr < 12 ? "Good morning" : hr < 17 ? "Good afternoon" : "Good evening";
  return `${word}, ${name}`;
}

/* one cell of the segmented stat strip */
function statCell(label, value, iconName, tint, suffix = "", trend) {
  const num = h("b", { class: "sc-num" }, "0");
  const cell = h("div", { class: "stat-cell" },
    h("div", { class: "sc-top" },
      h("span", { class: `sc-ico ${tint || ""}`, html: icon(iconName, 13) }),
      h("span", { class: "sc-label" }, label)),
    num,
    trend ? h("span", { class: `st-trend ${trend.dir}`, html: `${icon(trend.dir === "up" ? "arrowUp" : trend.dir === "down" ? "arrowDn" : "arrowR", 10)} ${trend.text}` }) : null);
  requestAnimationFrame(() => countUp(num, value, { suffix }));
  return cell;
}

const W = {
  stats() {
    const dueToday = Assignments.dueOn(todayStr()).filter((a) => a.status !== "done").length;
    const weekDone = completionsByDay(7).reduce((s, d) => s + d.count, 0);
    const focusMin = hoursByDay(7).reduce((s, d) => s + d.minutes, 0);
    const lastWeekMin = hoursByDay(14).slice(0, 7).reduce((s, d) => s + d.minutes, 0);
    const dir = focusMin > lastWeekMin ? "up" : focusMin < lastWeekMin ? "down" : "flat";
    return h("div", { class: "stat-strip" },
      statCell("Due today", dueToday, "clock", dueToday ? "amber" : ""),
      statCell("Done this week", weekDone, "checkSquare"),
      statCell("Focus hours · 7d", Math.round(focusMin / 60), "zap", "blue", "h", { dir, text: dir === "flat" ? "steady" : "vs last wk" }),
      statCell("Day streak", streak(), "flame", "amber"));
  },

  today() {
    const t = todayStr();
    const items = [...Assignments.overdue(), ...Assignments.dueWithin(1)].slice(0, 6);
    const card = h("div", { class: "card pad" },
      h("div", { class: "sec-row" }, h("span", { class: "sec-title" }, iconEl("sun", 16), "Next up"), h("a", { class: "sec-link", href: "#/assignments" }, "All assignments →")));
    if (!items.length) card.append(emptyState("check", "Clear runway", "Nothing urgent in the next 24 hours.", { label: "Plan ahead", onClick: () => (location.hash = "#/calendar") }));
    else card.append(h("div", { class: "stack" }, items.map((a) => {
      const c = Courses.get(a.courseId); const r = relDue(a.due, t);
      return h("div", { class: "row-item" },
        h("span", { class: `prio ${a.priority}` }),
        h("button", { class: "checkbox", html: icon("check", 11, 3.4), onClick: (e) => { Assignments.toggle(a.id); e.currentTarget.closest(".row-item").style.opacity = "0.4"; toastUndo("Marked done", () => { Assignments.toggle(a.id); window.dispatchEvent(new Event("aeven:refresh")); }); setTimeout(() => window.dispatchEvent(new Event("aeven:refresh")), 350); } }),
        h("div", { class: "ri-body" },
          h("div", { class: "ri-title" }, a.title),
          h("div", { class: "ri-meta" },
            c ? h("span", { class: "tag" }, h("i", { class: "course-dot", style: `background:${c.color}` }), c.code) : null,
            h("span", { class: `tag ${r.tone}` }, r.label),
            a.type === "deadline" ? h("span", { class: "tag" }, "Deadline") : h("span", { class: "tag" }, fmt.mins(a.duration)))));
    })));
    return card;
  },

  week() {
    const days = hoursByDay(14);
    const weekTotal = days.slice(7).reduce((s, d) => s + d.minutes, 0);
    return h("div", { class: "card pad" },
      h("div", { class: "sec-row" },
        h("span", { class: "sec-title" }, iconEl("chart", 16), "Focus rhythm"),
        h("span", { class: "sec-side" }, weekTotal ? `${fmt.mins(weekTotal)} this week` : "No focus time yet")),
      barChart(days.map((d) => d.minutes), {
        height: 128,
        // label every other day so the axis stays quiet
        labels: days.map((d, i) => (i % 2 ? undefined : "SMTWTFS"[new Date(d.date + "T00:00:00").getDay()])),
        color: "var(--acc)",
      }));
  },

  courses() {
    const list = Courses.list().slice(0, 5);
    const card = h("div", { class: "card pad" },
      h("div", { class: "sec-row" }, h("span", { class: "sec-title" }, iconEl("book", 16), "Courses"), h("a", { class: "sec-link", href: "#/academics/courses" }, "All courses →")));
    if (!list.length) { card.append(emptyState("book", "No courses yet", "Add your classes to see them here.", { label: "Browse catalog", onClick: () => (location.hash = "#/learning/catalog") })); return card; }
    card.append(h("div", { class: "stack", style: "gap:0.1rem" }, list.map((c) => {
      const grade = c.grade || (c.percent !== "" && c.percent != null ? `${c.percent}%` : "");
      return h("button", { class: "dash-course", onClick: () => (location.hash = `#/course?id=${c.id}`) },
        h("i", { class: "course-dot", style: `background:${c.color}` }),
        h("span", { class: "dc-name" }, c.name),
        grade ? h("span", { class: "dc-grade" }, grade) : h("span", { class: "dc-grade dim" }, "—"));
    })));
    return card;
  },

  activity() {
    const items = (S.activity || []).slice(0, 5);
    const card = h("div", { class: "card pad" },
      h("div", { class: "sec-row" }, h("span", { class: "sec-title" }, iconEl("clock", 16), "Recent activity")));
    if (!items.length) { card.append(h("p", { class: "dash-quiet" }, "Your recent wins will show up here.")); return card; }
    card.append(h("div", { class: "stack", style: "gap:0.3rem" }, items.map((a) =>
      h("div", { class: "dash-act" },
        h("span", { class: `da-ico ${a.type || ""}`, html: icon(a.type === "done" ? "check" : a.type === "focus" ? "zap" : a.type === "checkin" ? "heart" : a.type === "course" ? "book" : "spark", 12) }),
        h("span", { class: "da-text" }, a.text),
        h("span", { class: "da-time" }, fmt.ago(a.ts))))));
    return card;
  },
};

export default {
  id: "dashboard", title: "Dashboard", icon: "home",
  render(el) {
    el.innerHTML = "";
    el.append(
      pageHead("Overview", greeting(), fmt.date(todayStr()), [
        h("button", { class: "btn primary", onClick: () => openAssignmentModal() }, iconEl("plus", 15), "New assignment"),
      ], "greeting-head"),
      h("div", { class: "stack", style: "gap:1rem" },
        W.stats(),
        h("div", { class: "dash-grid" },
          h("div", { class: "stack", style: "gap:1rem" }, W.today(), W.week()),
          h("div", { class: "stack", style: "gap:1rem" }, W.courses(), W.activity()))));
  },
};
