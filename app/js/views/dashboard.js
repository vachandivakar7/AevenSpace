/** Dashboard — a denser, engineered "workspace" view. Linear/Vercel precision
 *  on the warm identity: a mono status rail, KPI cells with sparklines + deltas,
 *  a momentum ring, the up-next queue, focus rhythm, course data rows, and a
 *  live activity feed. Same data layer as before — richer presentation. */
import { S, Assignments, Courses, streak, completionsByDay, hoursByDay, todayStr } from "../store.js";
import { h, icon, iconEl, countUp, relDue, fmt, emptyState, toastUndo, barChart, ringChart, sparkline } from "../ui.js";
import { openAssignmentModal } from "./assignments.js";
import { openQuickAdd } from "../quickAdd.js";

function greeting() {
  const hr = new Date().getHours();
  const name = (S.profile.name || "there").split(" ")[0];
  const word = hr < 5 || hr >= 21 ? "Up late" : hr < 12 ? "Good morning" : hr < 17 ? "Good afternoon" : "Good evening";
  return `${word}, ${name}`;
}

/* one KPI cell: mono label, big tabular number, delta chip, inline sparkline */
function kpiCell(label, value, { suffix = "", tint = "", series = [], delta } = {}) {
  const num = h("b", { class: "kpi-num" }, "0");
  const cell = h("div", { class: "kpi-cell" },
    h("div", { class: "kpi-head" },
      h("span", { class: "kpi-label" }, label),
      delta ? h("span", { class: `kpi-delta ${delta.dir}` },
        h("span", { class: "kpi-delta-ic", html: icon(delta.dir === "up" ? "arrowUp" : delta.dir === "down" ? "arrowDn" : "arrowR", 9) }),
        delta.text) : null),
    h("div", { class: "kpi-body" },
      num,
      series.length ? sparkline(series, { color: `var(--k-${tint || "acc"})`, fill: `var(--k-${tint || "acc"}-glow)` }) : null));
  requestAnimationFrame(() => countUp(num, value, { suffix }));
  return cell;
}

const W = {
  /* ── KPI rail ── */
  kpis() {
    const focus = hoursByDay(14);
    const focusWk = focus.slice(7).reduce((s, d) => s + d.minutes, 0);
    const focusPrev = focus.slice(0, 7).reduce((s, d) => s + d.minutes, 0);
    const fdir = focusWk > focusPrev ? "up" : focusWk < focusPrev ? "down" : "flat";
    const comp = completionsByDay(7);
    const weekDone = comp.reduce((s, d) => s + d.count, 0);
    const dueToday = Assignments.dueOn(todayStr()).filter((a) => a.status !== "done").length;

    return h("div", { class: "kpi-rail" },
      kpiCell("DUE TODAY", dueToday, { tint: dueToday ? "amber" : "slate", series: [] }),
      kpiCell("DONE · 7D", weekDone, { tint: "green", series: comp.map((d) => d.count) }),
      kpiCell("FOCUS · 7D", Math.round(focusWk / 60), { suffix: "h", tint: "blue",
        series: focus.slice(7).map((d) => d.minutes),
        delta: { dir: fdir, text: fdir === "flat" ? "steady" : `${Math.round(Math.abs(focusWk - focusPrev) / 60)}h` } }),
      kpiCell("STREAK", streak(), { suffix: "d", tint: "amber", series: [] }));
  },

  /* ── momentum ring: % of this week's assignments completed ── */
  momentum() {
    const wk = [...Assignments.list()].filter((a) => a.due && Math.abs((new Date(a.due) - new Date(todayStr())) / 86400000) <= 7);
    const done = wk.filter((a) => a.status === "done").length;
    const pct = wk.length ? Math.round((done / wk.length) * 100) : 0;
    return h("div", { class: "card pad momentum-card" },
      h("div", { class: "sec-row" }, h("span", { class: "sec-title" }, iconEl("target", 15), "Momentum"),
        h("span", { class: "mono-tag" }, `${done}/${wk.length} wk`)),
      ringChart(pct, { size: 132, stroke: 11, label: `${pct}%`, sub: "this week" }),
      h("p", { class: "momentum-note" },
        pct >= 80 ? "Ahead of the curve — keep the cadence." :
        pct >= 40 ? "On track. A couple more closes it out." :
        wk.length ? "Early in the week — plenty of runway." : "No graded work due this week."));
  },

  /* ── up-next queue ── */
  queue() {
    const t = todayStr();
    const items = [...Assignments.overdue(), ...Assignments.dueWithin(2)].slice(0, 6);
    const card = h("div", { class: "card pad" },
      h("div", { class: "sec-row" },
        h("span", { class: "sec-title" }, iconEl("zap", 15), "Up next"),
        h("span", { class: "sec-side" }, h("span", { class: "mono-tag" }, `${items.length} queued`), h("a", { class: "sec-link", href: "#/assignments" }, "Queue →"))));
    if (!items.length) { card.append(emptyState("check", "Clear runway", "Nothing urgent in the next 48 hours.", { label: "Plan ahead", onClick: () => (location.hash = "#/calendar") })); return card; }
    card.append(h("div", { class: "q-list" }, items.map((a, i) => {
      const c = Courses.get(a.courseId); const r = relDue(a.due, t);
      return h("div", { class: "q-row" },
        h("span", { class: "q-idx" }, String(i + 1).padStart(2, "0")),
        h("span", { class: `prio ${a.priority}` }),
        h("button", { class: "checkbox", "aria-label": "Mark done", html: icon("check", 11, 3.4), onClick: (e) => { Assignments.toggle(a.id); e.currentTarget.closest(".q-row").style.opacity = "0.4"; toastUndo("Marked done", () => { Assignments.toggle(a.id); window.dispatchEvent(new Event("aeven:refresh")); }); setTimeout(() => window.dispatchEvent(new Event("aeven:refresh")), 350); } }),
        h("div", { class: "q-body" },
          h("div", { class: "q-title" }, a.title),
          h("div", { class: "q-meta" },
            c ? h("span", { class: "chip-c" }, h("i", { class: "course-dot", style: `background:${c.color}` }), c.code) : null,
            a.type === "deadline" ? h("span", { class: "chip-m" }, "deadline") : h("span", { class: "chip-m" }, fmt.mins(a.duration)))),
        h("span", { class: `q-due ${r.tone}` }, r.label));
    })));
    return card;
  },

  /* ── focus rhythm ── */
  rhythm() {
    const days = hoursByDay(14);
    const weekTotal = days.slice(7).reduce((s, d) => s + d.minutes, 0);
    const peak = Math.max(...days.map((d) => d.minutes), 0);
    return h("div", { class: "card pad" },
      h("div", { class: "sec-row" },
        h("span", { class: "sec-title" }, iconEl("chart", 15), "Focus rhythm"),
        h("span", { class: "sec-side" },
          h("span", { class: "mono-tag" }, weekTotal ? fmt.mins(weekTotal) : "0m"),
          h("span", { class: "mono-tag dim" }, `peak ${fmt.mins(peak)}`))),
      barChart(days.map((d) => d.minutes), {
        height: 132,
        labels: days.map((d, i) => (i % 2 ? undefined : "SMTWTFS"[new Date(d.date + "T00:00:00").getDay()])),
        color: "var(--acc)",
      }));
  },

  /* ── courses as compact data rows ── */
  courses() {
    const list = Courses.list().slice(0, 5);
    const card = h("div", { class: "card pad" },
      h("div", { class: "sec-row" },
        h("span", { class: "sec-title" }, iconEl("book", 15), "Courses"),
        h("span", { class: "sec-side" }, h("span", { class: "mono-tag" }, `${Courses.list().length} active`), h("a", { class: "sec-link", href: "#/academics/courses" }, "All →"))));
    if (!list.length) { card.append(emptyState("book", "No courses yet", "Add your classes to see them here.", { label: "Browse catalog", onClick: () => (location.hash = "#/learning/catalog") })); return card; }
    card.append(h("div", { class: "dcr-list" }, list.map((c) => {
      const grade = c.grade || (c.percent !== "" && c.percent != null ? `${c.percent}%` : "—");
      const pct = c.percent !== "" && c.percent != null ? Number(c.percent) : null;
      return h("button", { class: "dcr-row", onClick: () => (location.hash = `#/course?id=${c.id}`) },
        h("i", { class: "dcr-dot", style: `background:${c.color}` }),
        h("span", { class: "dcr-name" }, c.name),
        pct != null ? h("span", { class: "dcr-meter" }, h("i", { style: `width:${Math.min(pct, 100)}%;background:${c.color}` })) : h("span", { class: "dcr-meter empty" }),
        h("span", { class: "dcr-grade", style: `color:${c.color}` }, grade));
    })));
    return card;
  },

  /* ── live activity feed ── */
  activity() {
    const items = (S.activity || []).slice(0, 6);
    const card = h("div", { class: "card pad" },
      h("div", { class: "sec-row" }, h("span", { class: "sec-title" }, h("span", { class: "live-dot" }), "Activity")));
    if (!items.length) { card.append(h("p", { class: "dash-quiet" }, "Your recent wins will show up here.")); return card; }
    card.append(h("div", { class: "feed" }, items.map((a) =>
      h("div", { class: "feed-row" },
        h("span", { class: `feed-ico ${a.type || ""}`, html: icon(a.type === "done" ? "check" : a.type === "focus" ? "zap" : a.type === "checkin" ? "heart" : a.type === "course" ? "book" : "spark", 11) }),
        h("span", { class: "feed-text" }, a.text),
        h("span", { class: "feed-time" }, fmt.ago(a.ts))))));
    return card;
  },
};

export default {
  id: "dashboard", title: "Dashboard", icon: "home",
  render(el) {
    el.innerHTML = "";
    const now = new Date();
    const clock = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
    el.append(
      // engineered header: mono workspace readout + greeting + primary action
      h("div", { class: "dash-head" },
        h("div", { class: "dh-left" },
          h("div", { class: "dh-eyebrow" },
            h("span", { class: "live-dot" }),
            h("span", null, "WORKSPACE"),
            h("span", { class: "dh-sep" }, "/"),
            h("span", { class: "dh-date" }, fmt.date(todayStr()).toUpperCase()),
            h("span", { class: "dh-sep" }, "·"),
            h("span", { class: "dh-clock" }, clock)),
          h("h1", { class: "dh-title" }, greeting())),
        h("div", { class: "dh-actions" },
          h("button", { class: "btn ghost mono", onClick: () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: true })) }, iconEl("search", 14), "Search", h("kbd", null, "⌘K")),
          h("button", { class: "btn primary", onClick: () => openQuickAdd() }, iconEl("plus", 15), "New assignment"))),
      h("div", { class: "stack", style: "gap:0.85rem" },
        W.kpis(),
        h("div", { class: "dash-grid-3" },
          h("div", { class: "stack", style: "gap:0.85rem" }, W.queue(), W.rhythm()),
          h("div", { class: "stack", style: "gap:0.85rem" }, W.momentum(), W.courses(), W.activity()))));
  },
};
