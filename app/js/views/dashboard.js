/** Dashboard — a deliberately simple overview: greeting, four key stats,
 *  and what's due next. Nothing more. */
import { S, Assignments, Courses, streak, completionsByDay, hoursByDay, todayStr } from "../store.js";
import { h, icon, iconEl, pageHead, countUp, relDue, fmt, emptyState, toast } from "../ui.js";
import { openAssignmentModal } from "./assignments.js";

function greeting() {
  const hr = new Date().getHours();
  const name = (S.profile.name || "there").split(" ")[0];
  const word = hr < 5 || hr >= 21 ? "Up late" : hr < 12 ? "Good morning" : hr < 17 ? "Good afternoon" : "Good evening";
  return `${word}, ${name}`;
}


function statCard(label, value, iconName, tint, suffix = "", trend) {
  const num = h("b", { class: "st-num" }, "0");
  const card = h("div", { class: "card stat hover" },
    h("span", { class: `st-ico ${tint || ""}`, html: icon(iconName, 15) }),
    num, h("span", { class: "st-label" }, label),
    trend ? h("span", { class: `st-trend ${trend.dir}`, html: `${icon(trend.dir === "up" ? "arrowUp" : trend.dir === "down" ? "arrowDn" : "arrowR", 10)} ${trend.text}` }) : null);
  requestAnimationFrame(() => countUp(num, value, { suffix }));
  return card;
}

const W = {
  stats() {
    const dueToday = Assignments.dueOn(todayStr()).filter((a) => a.status !== "done").length;
    const weekDone = completionsByDay(7).reduce((s, d) => s + d.count, 0);
    const focusMin = hoursByDay(7).reduce((s, d) => s + d.minutes, 0);
    const lastWeekMin = hoursByDay(14).slice(0, 7).reduce((s, d) => s + d.minutes, 0);
    const dir = focusMin > lastWeekMin ? "up" : focusMin < lastWeekMin ? "down" : "flat";
    return h("div", { class: "grid g4" },
      statCard("Due today", dueToday, "clock", dueToday ? "amber" : ""),
      statCard("Completed this week", weekDone, "checkSquare"),
      statCard("Focus hours · 7d", Math.round(focusMin / 60), "zap", "blue", "h", { dir, text: dir === "up" ? "vs last wk" : dir === "down" ? "vs last wk" : "steady" }),
      statCard("Day streak", streak(), "flame", "amber"));
  },

  today() {
    const t = todayStr();
    const items = [...Assignments.overdue(), ...Assignments.dueWithin(1)].slice(0, 5);
    const card = h("div", { class: "card pad" },
      h("div", { class: "sec-row" }, h("span", { class: "sec-title" }, iconEl("sun", 16), "Next up"), h("a", { class: "sec-link", href: "#/assignments" }, "All assignments →")));
    if (!items.length) card.append(emptyState("check", "Clear runway", "Nothing urgent in the next 24 hours.", { label: "Plan ahead", onClick: () => (location.hash = "#/calendar") }));
    else card.append(h("div", { class: "stack" }, items.map((a) => {
      const c = Courses.get(a.courseId); const r = relDue(a.due, t);
      return h("div", { class: "row-item" },
        h("span", { class: `prio ${a.priority}` }),
        h("button", { class: "checkbox", html: icon("check", 11, 3.4), onClick: (e) => { Assignments.toggle(a.id); e.currentTarget.closest(".row-item").style.opacity = "0.4"; toast("Marked done"); setTimeout(() => window.dispatchEvent(new Event("aeven:refresh")), 350); } }),
        h("div", { class: "ri-body" },
          h("div", { class: "ri-title" }, a.title),
          h("div", { class: "ri-meta" },
            c ? h("span", { class: "tag" }, h("i", { class: "course-dot", style: `background:${c.color}` }), c.code) : null,
            h("span", { class: `tag ${r.tone}` }, r.label),
            a.type === "deadline" ? h("span", { class: "tag" }, "Deadline") : h("span", { class: "tag" }, fmt.mins(a.duration)))));
    })));
    return card;
  },
};

export default {
  id: "dashboard", title: "Dashboard", icon: "home",
  render(el) {
    el.innerHTML = "";
    // A deliberately simple dashboard: a warm greeting, the four key
    // numbers, and what's due next. One primary action. Nothing else.
    el.append(
      pageHead("Overview", greeting(), fmt.date(todayStr()), [
        h("button", { class: "btn primary", onClick: () => openAssignmentModal() }, iconEl("plus", 15), "New assignment"),
      ], "greeting-head"),
      h("div", { class: "stack", style: "gap:1rem" },
        W.stats(),
        W.today()));
  },
};
