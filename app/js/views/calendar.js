/** Calendar — month/week/day views, course-colored chips for your own
 *  assignments, plus an imported district academic calendar (holidays,
 *  breaks, no-school days, exam weeks) that tints whole days. Click-to-add,
 *  drag a chip to another day to reschedule. */
import { S, Assignments, Courses, SchoolCal, todayStr } from "../store.js";
import { h, icon, iconEl, pageHead, seg, toast, fmt, relDue, emptyState, confirmModal } from "../ui.js";
import { openAssignmentModal } from "./assignments.js";
import { openQuickAdd } from "../quickAdd.js";
import { parseICS } from "../ics.js";

let mode = null; // resolved from Settings → Calendar → default view on first render
let cursor = new Date();

const dstr = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

// School-event kind → the cell tint class + short badge label.
const SCHOOL_KIND = {
  off: { cls: "sch-off", label: "No school" },
  exam: { cls: "sch-exam", label: "Exams" },
  early: { cls: "sch-early", label: "Early out" },
  term: { cls: "sch-term", label: "Term" },
  event: { cls: "sch-event", label: "School" },
};
// Pick the most important school event on a day (off > exam > early > term > event).
const KIND_RANK = { off: 4, exam: 3, early: 2, term: 1, event: 0 };
function topSchoolEvent(ds) {
  const evs = SchoolCal.on(ds);
  if (!evs.length) return null;
  return evs.slice().sort((a, b) => (KIND_RANK[b.kind] || 0) - (KIND_RANK[a.kind] || 0))[0];
}

function chip(a, rerender) {
  const c = Courses.get(a.courseId);
  const el = h("div", {
    class: "cal-chip" + (a.status === "done" ? " done" : "") + (a.type === "exam" ? " exam" : ""), draggable: "true",
    style: `background:color-mix(in srgb, ${c?.color || "#8A9BB8"} 16%, var(--surface));border-left-color:${c?.color || "#8A9BB8"}`,
    title: `${a.title}${a.time ? " · " + fmt.time12(a.time) : ""}`,
  }, a.title);
  el.addEventListener("dragstart", (e) => { e.dataTransfer.setData("text/plain", a.id); e.stopPropagation(); });
  el.addEventListener("click", (e) => { e.stopPropagation(); openAssignmentModal(a); });
  return el;
}

function makeDroppable(cell, dateStr, rerender) {
  cell.addEventListener("dragover", (e) => { e.preventDefault(); cell.classList.add("drag-over"); });
  cell.addEventListener("dragleave", () => cell.classList.remove("drag-over"));
  cell.addEventListener("drop", (e) => {
    e.preventDefault(); cell.classList.remove("drag-over");
    const id = e.dataTransfer.getData("text/plain");
    if (!id) return;
    const a = Assignments.get(id);
    if (a) { Assignments.update(id, { due: dateStr }); toast(`“${a.title.slice(0, 26)}${a.title.length > 26 ? "…" : ""}” moved to ${fmt.short(dateStr)}`); rerender(); }
  });
}

function monthView(rerender) {
  const y = cursor.getFullYear(), m = cursor.getMonth();
  const first = new Date(y, m, 1);
  const ws = S.settings.weekStart === "monday" ? 1 : 0; // Settings → Calendar
  const start = new Date(first); start.setDate(1 - ((first.getDay() - ws + 7) % 7));
  const t = todayStr();
  const grid = h("div", { class: "cal-grid" });
  const dows = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  for (let i = 0; i < 7; i++) grid.append(h("div", { class: "cal-dow" }, dows[(i + ws) % 7]));
  for (let i = 0; i < 42; i++) {
    const d = new Date(start); d.setDate(start.getDate() + i);
    const ds = dstr(d);
    const inMonth = d.getMonth() === m;
    const items = Assignments.dueOn(ds);
    const sch = topSchoolEvent(ds);
    const meta = sch ? SCHOOL_KIND[sch.kind] || SCHOOL_KIND.event : null;
    const cell = h("div", { class: "cal-cell" + (inMonth ? "" : " dim") + (ds === t ? " today" : "") + (meta ? ` ${meta.cls}` : "") },
      h("span", { class: "cal-daynum" }, String(d.getDate())),
      sch ? h("span", { class: "cal-sch", title: SchoolCal.on(ds).map((e) => e.title).join(" · ") }, sch.title) : null,
      items.slice(0, sch ? 2 : 3).map((a) => chip(a, rerender)),
      items.length > (sch ? 2 : 3) ? h("span", { class: "cal-more" }, `+${items.length - (sch ? 2 : 3)} more`) : null);
    cell.addEventListener("click", () => openQuickAdd({ due: ds }));
    makeDroppable(cell, ds, rerender);
    grid.append(cell);
  }
  return grid;
}

function weekView(rerender) {
  const ws = S.settings.weekStart === "monday" ? 1 : 0;
  const start = new Date(cursor); start.setDate(cursor.getDate() - ((cursor.getDay() - ws + 7) % 7));
  const t = todayStr();
  const grid = h("div", { class: "calw-grid" });
  for (let i = 0; i < 7; i++) {
    const d = new Date(start); d.setDate(start.getDate() + i);
    const ds = dstr(d);
    const items = Assignments.dueOn(ds).sort((a, b) => (a.time || "99").localeCompare(b.time || "99"));
    const sch = topSchoolEvent(ds);
    const meta = sch ? SCHOOL_KIND[sch.kind] || SCHOOL_KIND.event : null;
    const col = h("div", { class: "calw-col" + (meta ? ` ${meta.cls}` : "") },
      h("div", { class: "calw-head" + (ds === t ? " today" : "") },
        h("div", { class: "calw-dow" }, fmt.dow(d.getDay())),
        h("div", { class: "calw-num" }, String(d.getDate()))),
      h("div", { class: "stack", style: "gap:0.35rem" },
        sch ? h("span", { class: "cal-sch", title: SchoolCal.on(ds).map((e) => e.title).join(" · ") }, sch.title) : null,
        items.map((a) => h("div", null, a.time ? h("div", { style: "font-family:var(--font-mono);font-size:0.6rem;color:var(--slate-light);margin:2px 0 1px" }, fmt.time12(a.time)) : null, chip(a, rerender)))));
    col.addEventListener("click", (e) => { if (e.target === col || e.target.closest(".calw-head")) openQuickAdd({ due: ds }); });
    makeDroppable(col, ds, rerender);
    grid.append(col);
  }
  return grid;
}

function dayView(rerender) {
  const ds = dstr(cursor);
  const items = Assignments.dueOn(ds).sort((a, b) => (a.time || "99").localeCompare(b.time || "99"));
  const wrap = h("div", { class: "card pad" });
  wrap.append(h("div", { class: "sec-row" },
    h("span", { class: "sec-title" }, fmt.date(ds)),
    h("button", { class: "btn sm primary", onClick: () => openQuickAdd({ due: ds }) }, iconEl("plus", 12), "Add here")));
  const schEvents = SchoolCal.on(ds);
  schEvents.forEach((e) => {
    const meta = SCHOOL_KIND[e.kind] || SCHOOL_KIND.event;
    wrap.append(h("div", { class: `sch-banner ${meta.cls}` },
      h("span", { class: "sch-badge" }, meta.label),
      h("span", { class: "sch-banner-title" }, e.title)));
  });
  if (!items.length && !schEvents.length) wrap.append(emptyState("calendar", "Nothing scheduled", "Click “Add here” to plan something for this day."));
  else wrap.append(h("div", { class: "stack" }, items.map((a) => {
    const c = Courses.get(a.courseId); const r = relDue(a.due, todayStr());
    return h("div", { class: "row-item" + (a.status === "done" ? " done" : "") },
      h("span", { class: `prio ${a.priority}` }),
      h("button", { class: "checkbox" + (a.status === "done" ? " checked" : ""), html: icon("check", 11, 3.4), onClick: () => { Assignments.toggle(a.id); rerender(); } }),
      h("div", { class: "ri-body" },
        h("div", { class: "ri-title" }, a.title),
        h("div", { class: "ri-meta" },
          c ? h("span", { class: "tag" }, h("i", { class: "course-dot", style: `background:${c.color}` }), c.code) : null,
          a.time ? h("span", { class: "tag" }, fmt.time12(a.time)) : null,
          h("span", { class: `tag ${r.tone}` }, r.label))),
      h("button", { class: "mini-btn", html: icon("edit", 14), onClick: () => openAssignmentModal(a) }));
  })));
  return wrap;
}

export default {
  id: "calendar", title: "Calendar", icon: "calendar",
  render(el) {
    const rerender = () => this.render(el);
    if (!mode) mode = ["month", "week", "day"].includes(S.settings.defaultCalView) ? S.settings.defaultCalView : "month";
    const step = (dir) => {
      if (mode === "month") cursor.setMonth(cursor.getMonth() + dir);
      else if (mode === "week") cursor.setDate(cursor.getDate() + dir * 7);
      else cursor.setDate(cursor.getDate() + dir);
      rerender();
    };
    const label = mode === "day" ? fmt.date(dstr(cursor)) : fmt.monthYear(cursor);

    // hidden file input + upload handler for the district .ics calendar
    const fileInput = h("input", { type: "file", accept: ".ics,text/calendar", style: "display:none" });
    fileInput.addEventListener("change", () => {
      const f = fileInput.files[0]; if (!f) return;
      const reader = new FileReader();
      reader.onload = () => {
        const { events, calName } = parseICS(String(reader.result || ""));
        if (!events.length) { toast("Couldn't read any events from that file — make sure it's an .ics calendar", "error"); return; }
        SchoolCal.import(events, calName || f.name.replace(/\.ics$/i, ""));
        toast(`Imported ${events.length} events from your school calendar`);
        rerender();
      };
      reader.readAsText(f);
    });
    const uploadBtn = SchoolCal.list().length
      ? h("button", { class: "btn", onClick: () => fileInput.click() }, iconEl("calendar", 14), "Replace calendar")
      : h("button", { class: "btn primary", onClick: () => fileInput.click() }, iconEl("plus", 14), "Upload school calendar");

    el.innerHTML = "";
    el.append(
      pageHead("Overview", "Calendar", "Your assignments plus your district's academic calendar — click a day to add, drag a chip to reschedule.", [
        uploadBtn,
        seg([{ label: "Month", value: "month" }, { label: "Week", value: "week" }, { label: "Day", value: "day" }], mode, (v) => { mode = v; rerender(); }),
      ]),
      fileInput);

    // imported-calendar status + a legend of school event types
    if (SchoolCal.list().length) {
      el.append(h("div", { class: "sch-status card pad" },
        h("span", { class: "sch-status-name" }, iconEl("calendar", 14), SchoolCal.name() || "Academic calendar", h("span", { class: "sch-count" }, `${SchoolCal.list().length} events`)),
        h("div", { class: "sch-legend" },
          h("span", { class: "sch-off" }, "No school"),
          h("span", { class: "sch-exam" }, "Exams"),
          h("span", { class: "sch-early" }, "Early out"),
          h("span", { class: "sch-term" }, "Term dates")),
        h("button", { class: "btn sm danger", style: "margin-left:auto", onClick: async () => { if (await confirmModal("Remove school calendar?", "This removes the imported academic calendar. Your own assignments stay.", "Remove")) { SchoolCal.clear(); toast("School calendar removed"); rerender(); } } }, iconEl("trash", 12), "Remove")));
    }

    el.append(
      h("div", { class: "cal-head" },
        h("span", { class: "cal-month" }, label),
        h("button", { class: "btn icon", html: icon("chevL", 15), onClick: () => step(-1) }),
        h("button", { class: "btn icon", html: icon("chevR", 15), onClick: () => step(1) }),
        h("button", { class: "btn sm", onClick: () => { cursor = new Date(); rerender(); } }, "Today"),
        h("div", { class: "legend", style: "margin-left:auto" },
          Courses.list().slice(0, 5).map((c) => h("span", null, h("i", { style: `background:${c.color}` }), c.code)))),
      mode === "month" ? monthView(rerender) : mode === "week" ? weekView(rerender) : dayView(rerender));
  },
};
