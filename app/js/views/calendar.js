/** Calendar — the Organic "Aevenspace Calendar": a two-pane layout with a
 *  Month / Week / Day main area and a right sidebar showing the selected
 *  day's agenda. Month cells carry course-tinted chips and school badges;
 *  Week and Day are true time-grid views with hour lines and positioned
 *  event blocks. Your own assignments plus an imported district academic
 *  calendar (tints whole days). Click a day to add, drag a chip to
 *  reschedule; the .ics upload lives in the sidebar. */
import { S, Assignments, Courses, SchoolCal, todayStr } from "../store.js";
import { h, icon, iconEl, toast, fmt, relDue, confirmModal } from "../ui.js";
import { openAssignmentModal } from "./assignments.js";
import { openQuickAdd } from "../quickAdd.js";
import { parseICS } from "../ics.js";

let mode = null;                 // "month" | "week" | "day"
let cursor = new Date();         // drives the visible period
let selected = todayStr();       // the day the sidebar describes

const DOWS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const HOURS = [8, 10, 12, 14, 16, 18, 20, 22];
const DAY_START = 8, DAY_END = 23;

const dstr = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const fmtLen = (m) => (m < 60 ? `${m}m` : `${(m % 60 ? (m / 60).toFixed(1).replace(".0", "") : m / 60)}h`);
const courseColor = (a) => Courses.get(a.courseId)?.color || "#8c491a";
const courseName = (a) => Courses.get(a.courseId)?.name || "";
const tintOf = (hex) => `color-mix(in srgb, ${hex} 15%, var(--paper))`;

/* School kind → tint + badge classes (existing sch-* CSS carries the colours). */
const SCHOOL_KIND = {
  off: { cls: "sch-off", label: "No school" },
  exam: { cls: "sch-exam", label: "Exams" },
  early: { cls: "sch-early", label: "Early out" },
  term: { cls: "sch-term", label: "Term" },
  event: { cls: "sch-event", label: "School" },
};
const KIND_RANK = { off: 4, exam: 3, early: 2, term: 1, event: 0 };
function topSchoolEvent(ds) {
  const evs = SchoolCal.on(ds);
  if (!evs.length) return null;
  return evs.slice().sort((a, b) => (KIND_RANK[b.kind] || 0) - (KIND_RANK[a.kind] || 0))[0];
}

/* start hour (float) for time-grid placement; untimed items get a default. */
const startHour = (a) => {
  if (!a.time) return null;
  const [H, M] = a.time.split(":").map(Number);
  return H + (M || 0) / 60;
};

/* ── time-grid event block (week compact / day full) ── */
function eventBlock(a, { compact = false } = {}) {
  const sh = startHour(a) ?? 17; // untimed → late-afternoon default slot
  const len = a.type === "deadline" ? 30 : Math.max(20, a.duration || 45);
  const top = ((sh - DAY_START) / (DAY_END - DAY_START)) * 100;
  const height = Math.max(compact ? 5 : 6, ((len / 60) / (DAY_END - DAY_START)) * 100);
  const col = courseColor(a);
  const block = h("div", {
    class: "calg-ev", draggable: "true",
    style: `top:${top.toFixed(2)}%;height:${height.toFixed(2)}%;background:${tintOf(col)};border-left-color:${col}`,
    title: `${a.title}${a.time ? " · " + fmt.time12(a.time) : ""}`,
  },
    h("span", { class: "calg-ev-title" }, a.title),
    h("span", { class: "calg-ev-time" }, (a.time ? fmt.time12(a.time) : "Anytime") + (compact ? "" : ` · ${courseName(a)}`)));
  block.addEventListener("dragstart", (e) => { e.dataTransfer.setData("text/plain", a.id); e.stopPropagation(); });
  block.addEventListener("click", (e) => { e.stopPropagation(); openAssignmentModal(a, {}, rerenderRef); });
  return block;
}

const hourLines = () => HOURS.map((hh) =>
  h("span", { class: "calg-line", style: `top:${(((hh - DAY_START) / (DAY_END - DAY_START)) * 100).toFixed(2)}%` }));
const hourLabels = () => HOURS.map((hh) =>
  h("span", { class: "calg-hourlabel", style: `top:${(((hh - DAY_START) / (DAY_END - DAY_START)) * 100).toFixed(2)}%` },
    fmt.time12(`${String(hh).padStart(2, "0")}:00`)));

/* drag-to-reschedule target (month cells + week columns) */
function makeDroppable(node, dateStr) {
  node.addEventListener("dragover", (e) => { e.preventDefault(); node.classList.add("drag-over"); });
  node.addEventListener("dragleave", () => node.classList.remove("drag-over"));
  node.addEventListener("drop", (e) => {
    e.preventDefault(); node.classList.remove("drag-over");
    const id = e.dataTransfer.getData("text/plain");
    const a = id && Assignments.get(id);
    if (a) { Assignments.update(id, { due: dateStr }); toast(`“${a.title.slice(0, 26)}${a.title.length > 26 ? "…" : ""}” moved to ${fmt.short(dateStr)}`); rerenderRef(); }
  });
}

/* ── month grid ── */
function monthView() {
  const ws = S.settings.weekStart === "monday" ? 1 : 0;
  const first = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
  const gridStart = new Date(first); gridStart.setDate(1 - ((first.getDay() - ws + 7) % 7));
  const t = todayStr();

  const wrap = h("div", { class: "calg-month" });
  const head = h("div", { class: "calg-month-head" });
  for (let i = 0; i < 7; i++) head.append(h("span", { class: "calg-dow" }, DOWS[(i + ws) % 7]));
  wrap.append(head);

  const grid = h("div", { class: "calg-month-grid" });
  for (let i = 0; i < 42; i++) {
    const d = addDays(gridStart, i);
    const ds = dstr(d);
    const inMonth = d.getMonth() === cursor.getMonth();
    const items = Assignments.dueOn(ds).sort((a, b) => (a.time || "99").localeCompare(b.time || "99"));
    const sch = topSchoolEvent(ds);
    const meta = sch ? SCHOOL_KIND[sch.kind] || SCHOOL_KIND.event : null;
    const max = sch ? 2 : 3;

    const cell = h("button", {
      class: "calg-cell" + (inMonth ? "" : " dim") + (ds === selected ? " sel" : "") + (meta ? ` ${meta.cls}` : ""),
    },
      h("span", { class: "calg-cell-top" },
        h("span", { class: "calg-daynum" + (ds === t ? " today" : "") }, String(d.getDate())),
        sch ? h("span", { class: `calg-schbadge ${meta.cls}` }, sch.title) : null),
      ...items.slice(0, max).map((a) => {
        const col = courseColor(a);
        const ch = h("span", { class: "calg-chip" + (a.status === "done" ? " done" : ""), draggable: "true",
          style: `background:${tintOf(col)};border-left-color:${col}`, title: a.title },
          (a.type === "exam" ? "◆ " : "") + a.title);
        ch.addEventListener("dragstart", (e) => { e.dataTransfer.setData("text/plain", a.id); e.stopPropagation(); });
        ch.addEventListener("click", (e) => { e.stopPropagation(); openAssignmentModal(a, {}, rerenderRef); });
        return ch;
      }),
      items.length > max ? h("span", { class: "calg-more" }, `+${items.length - max} more`) : null);
    cell.addEventListener("click", () => { selected = ds; rerenderRef(); });
    makeDroppable(cell, ds);
    grid.append(cell);
  }
  wrap.append(grid);
  return wrap;
}

/* ── week time-grid ── */
function weekView() {
  const ws = S.settings.weekStart === "monday" ? 1 : 0;
  const start = new Date(cursor); start.setDate(cursor.getDate() - ((cursor.getDay() - ws + 7) % 7));
  const days = [...Array(7)].map((_, i) => addDays(start, i));
  const t = todayStr();

  const wrap = h("div", { class: "calg-week" });
  const head = h("div", { class: "calg-week-head" }, h("span"));
  days.forEach((d) => {
    const ds = dstr(d);
    const btn = h("button", { class: "calg-week-daybtn" + (ds === selected ? " sel" : "") },
      h("span", { class: "calg-week-dow" }, DOWS[d.getDay()]),
      h("span", { class: "calg-week-num" + (ds === t ? " today" : "") }, String(d.getDate())));
    btn.addEventListener("click", () => { selected = ds; rerenderRef(); });
    head.append(btn);
  });
  wrap.append(head);

  const body = h("div", { class: "calg-week-body" });
  const gutter = h("div", { class: "calg-gutter" }, hourLabels());
  body.append(gutter);
  days.forEach((d) => {
    const ds = dstr(d);
    const sch = topSchoolEvent(ds);
    const meta = sch ? SCHOOL_KIND[sch.kind] || SCHOOL_KIND.event : null;
    const col = h("div", { class: "calg-col" + (meta ? ` ${meta.cls}` : "") },
      ...hourLines(),
      ...Assignments.dueOn(ds).map((a) => eventBlock(a, { compact: true })));
    col.addEventListener("click", (e) => { if (e.target === col) { selected = ds; openQuickAdd({ due: ds }); } });
    makeDroppable(col, ds);
    body.append(col);
  });
  wrap.append(body);
  return wrap;
}

/* ── day time-grid ── */
function dayView() {
  const ds = dstr(cursor);
  selected = ds;
  const wrap = h("div", { class: "calg-day" });
  const gutter = h("div", { class: "calg-gutter" }, hourLabels());
  const col = h("div", { class: "calg-col calg-daycol" },
    ...hourLines(),
    ...Assignments.dueOn(ds).map((a) => eventBlock(a, { compact: false })));
  col.addEventListener("click", (e) => { if (e.target === col) openQuickAdd({ due: ds }); });
  makeDroppable(col, ds);
  wrap.append(gutter, col);
  return wrap;
}

/* ── right sidebar: the selected day's agenda ── */
function sidebar() {
  const ds = selected;
  const sel = new Date(`${ds}T00:00:00`);
  const items = Assignments.dueOn(ds).slice().sort((a, b) => (a.time || "99").localeCompare(b.time || "99"));
  const totalMin = items.reduce((n, a) => n + (a.type === "deadline" ? 0 : (a.duration || 0)), 0);
  const sch = topSchoolEvent(ds);

  const list = h("div", { class: "cals-list" });
  if (items.length) {
    items.forEach((a) => {
      const col = courseColor(a);
      const typeLabel = a.type === "exam" ? "Exam" : a.type === "deadline" ? "Deadline" : a.type === "project" ? "Project" : a.type === "todo" ? "To-do" : "Task";
      const card = h("div", { class: "cals-item", style: `border-left-color:${col}` },
        h("div", { class: "cals-item-head" },
          h("span", { class: "cals-dot", style: `background:${col}` }),
          h("span", { class: "cals-time" }, a.time ? fmt.time12(a.time) : "Anytime"),
          h("span", { class: "cals-type " + (a.type === "exam" ? "t-exam" : a.type === "deadline" ? "t-deadline" : "t-task") }, typeLabel)),
        h("p", { class: "cals-title" }, a.title),
        h("p", { class: "cals-meta" }, [courseName(a), a.type === "deadline" ? null : fmtLen(a.duration || 0)].filter(Boolean).join(" · ")));
      card.addEventListener("click", () => openAssignmentModal(a, {}, rerenderRef));
      list.append(card);
    });
  } else {
    list.append(h("div", { class: "cals-empty" },
      h("p", { class: "cals-empty-title" }, "Nothing due this day."),
      h("p", { class: "cals-empty-sub" }, "A good one to pull work forward into."),
      h("button", { class: "calbtn", onClick: () => openQuickAdd({ due: ds }) }, "＋ Add something")));
  }

  const aevenLine = totalMin > 150
    ? "That's over two hours on one day. I can move the shortest thing to another evening."
    : items.length ? "Comfortable day — nothing here should run long."
    : "Nothing here. A good day to start something early.";

  return h("aside", { class: "cals" },
    h("div", { class: "cals-hero" },
      h("p", { class: "cals-dow" }, sel.toLocaleDateString(undefined, { weekday: "long" })),
      h("p", { class: "cals-date" }, sel.toLocaleDateString(undefined, { month: "long", day: "numeric" })),
      h("p", { class: "cals-summary" }, items.length
        ? `${items.length} thing${items.length === 1 ? "" : "s"} · ${fmtLen(totalMin)} of work`
        : "Clear — nothing scheduled.")),
    sch ? h("div", { class: `cals-school ${(SCHOOL_KIND[sch.kind] || SCHOOL_KIND.event).cls}` },
      h("p", { class: "cals-school-title" }, sch.title),
      h("p", { class: "cals-school-sub" }, "From your school's calendar feed — read only.")) : null,
    list,
    h("div", { class: "cals-aeven" },
      h("span", { class: "cals-aeven-orb", html: icon("spark", 13) }),
      h("p", { class: "cals-aeven-line" }, aevenLine)));
}

let rerenderRef = () => {};

export default {
  id: "calendar", title: "Calendar", icon: "calendar",
  render(el) {
    rerenderRef = () => this.render(el);
    if (!mode) {
      // A 7-column month grid can't fit a phone screen usefully — start
      // narrow viewports on Day view instead (user's saved preference still
      // wins on larger screens, and they can switch views any time).
      const isPhone = window.matchMedia("(max-width: 640px)").matches;
      mode = ["month", "week", "day"].includes(S.settings.defaultCalView) ? S.settings.defaultCalView : (isPhone ? "day" : "month");
    }

    const step = (dir) => {
      if (mode === "month") cursor.setMonth(cursor.getMonth() + dir);
      else if (mode === "week") cursor.setDate(cursor.getDate() + dir * 7);
      else cursor.setDate(cursor.getDate() + dir);
      rerenderRef();
    };

    const ws = S.settings.weekStart === "monday" ? 1 : 0;
    const wkStart = new Date(cursor); wkStart.setDate(cursor.getDate() - ((cursor.getDay() - ws + 7) % 7));
    const wkEnd = addDays(wkStart, 6);
    const periodLabel = mode === "month" ? fmt.monthYear(cursor)
      : mode === "week" ? `${fmt.short(dstr(wkStart))} – ${fmt.short(dstr(wkEnd))}`
      : new Date(`${dstr(cursor)}T00:00:00`).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });

    // .ics upload (hidden input; button lives in the header)
    const fileInput = h("input", { type: "file", accept: ".ics,text/calendar", style: "display:none" });
    fileInput.addEventListener("change", () => {
      const f = fileInput.files[0]; if (!f) return;
      const reader = new FileReader();
      reader.onload = () => {
        const { events, calName } = parseICS(String(reader.result || ""));
        if (!events.length) { toast("Couldn't read any events from that file — make sure it's an .ics calendar", "error"); return; }
        SchoolCal.import(events, calName || f.name.replace(/\.ics$/i, ""));
        toast(`Imported ${events.length} events from your school calendar`);
        rerenderRef();
      };
      reader.readAsText(f);
    });

    /* mode segmented control */
    const modeSeg = h("div", { class: "calg-seg" }, ["month", "week", "day"].map((mv) => {
      const b = h("button", { class: "calg-segbtn" + (mv === mode ? " on" : "") }, mv[0].toUpperCase() + mv.slice(1));
      b.addEventListener("click", () => { mode = mv; if (mv === "day") { cursor = new Date(`${selected}T00:00:00`); } rerenderRef(); });
      return b;
    }));

    const header = h("div", { class: "calg-header" },
      h("div", { class: "calg-header-titles" },
        h("span", { class: "calg-eyebrow" }, SchoolCal.name() || "This term"),
        h("h1", { class: "calg-period" }, periodLabel)),
      h("div", { class: "calg-nav" },
        h("button", { class: "calbtn calbtn-icon", onClick: () => step(-1) }, "‹"),
        h("button", { class: "calbtn", onClick: () => { cursor = new Date(); selected = todayStr(); rerenderRef(); } }, "Today"),
        h("button", { class: "calbtn calbtn-icon", onClick: () => step(1) }, "›")),
      h("div", { class: "calg-header-right" },
        modeSeg,
        h("button", { class: "calbtn", onClick: () => fileInput.click(), title: "Upload a school .ics calendar", html: `${icon("calendar", 14)}` }),
        h("button", { class: "calbtn calbtn-add", onClick: () => openQuickAdd({ due: selected }) }, "＋ Add")));

    const main = h("main", { class: "calg-main" },
      header,
      mode === "month" ? monthView() : mode === "week" ? weekView() : dayView());

    el.innerHTML = "";
    el.append(h("div", { class: "calg-shell" }, main, sidebar()), fileInput);

    // if a school calendar is loaded, offer removal from the sidebar's context
    if (SchoolCal.list().length) {
      main.querySelector(".calg-header-right").append(
        h("button", { class: "calbtn calbtn-icon", title: `Remove ${SchoolCal.name() || "school calendar"}`, onClick: async () => {
          if (await confirmModal("Remove school calendar?", "This removes the imported academic calendar. Your own assignments stay.", "Remove")) {
            SchoolCal.clear(); toast("School calendar removed"); rerenderRef();
          }
        }, html: icon("trash", 13) }));
    }
  },
};
