/** Assignments — a clean, focused list: search, status filter, sort, and
 *  per-item actions (Aeven breakdown, edit, delete). No board/drag clutter. */
import { Assignments, Courses, todayStr } from "../store.js";
import { h, icon, iconEl, openModal, closeModal, confirmModal, toast, toastUndo, seg, emptyState, pageHead, relDue, fmt, diffDots } from "../ui.js";
import { breakdown } from "../ai.js";
import { start, setTask } from "../timer.js";

let filters = { q: "", course: "all", status: "open", sort: "due" };

/* ── shared create/edit modal (also used by Quick Add & Calendar) ── */
export function openAssignmentModal(existing = null, preset = {}, onSaved = null) {
  const a = existing || { title: "", courseId: preset.courseId || Courses.list()[0]?.id || "", type: "assignment", due: preset.due || todayStr(), time: "", priority: "med", duration: 60, difficulty: 2, notes: "" };
  let priority = a.priority, type = a.type, difficulty = a.difficulty;

  const title = h("input", { class: "input", value: a.title, placeholder: "e.g. Write essay introduction", maxlength: 90 });
  const course = h("select", { class: "select" }, Courses.list().map((c) => h("option", { value: c.id, selected: c.id === a.courseId }, `${c.name} (${c.code})`)));
  const due = h("input", { class: "input", type: "date", value: a.due || "" });
  const time = h("input", { class: "input", type: "time", value: a.time || "" });
  const duration = h("input", { class: "input", type: "number", min: 5, step: 5, value: a.duration, style: "max-width:96px" });
  const notes = h("textarea", { class: "input", placeholder: "Anything future-you should know…" }, a.notes || "");

  // Quick estimated-time presets — one tap fills the number field.
  const EST_PRESETS = [[15, "15m"], [30, "30m"], [45, "45m"], [60, "1h"], [90, "1.5h"], [120, "2h"], [180, "3h"]];
  const estChips = h("div", { class: "est-chips" });
  const syncEstChips = () => estChips.querySelectorAll("button").forEach((b) => b.classList.toggle("on", +b.dataset.mins === +duration.value));
  EST_PRESETS.forEach(([mins, label]) => {
    const chip = h("button", { class: "est-chip", type: "button", dataset: { mins: String(mins) } }, label);
    chip.addEventListener("click", () => { duration.value = mins; syncEstChips(); });
    estChips.append(chip);
  });
  duration.addEventListener("input", syncEstChips);
  syncEstChips();
  const estField = h("div", { class: "est-wrap" }, estChips, h("div", { class: "est-num" }, duration, h("span", { class: "est-unit" }, "min")));

  // Work-effort fields (estimated time + difficulty) only make sense for
  // things you actively work on. A "deadline" is just a date to remember, so
  // selecting it hides them and swaps the wording throughout.
  const estFieldWrap = h("div", { class: "field span2" }, h("label", null, "Estimated time"), estField);
  const diffFieldWrap = h("div", { class: "field span2" }, h("label", null, "Difficulty"),
    seg([{ label: "● Easy", value: 1 }, { label: "●● Medium", value: 2 }, { label: "●●● Hard", value: 3 }], difficulty, (v) => (difficulty = v)));
  const titleInputLabel = h("label", null, "Title");

  const applyType = () => {
    const isDeadline = type === "deadline";
    estFieldWrap.style.display = isDeadline ? "none" : "";
    diffFieldWrap.style.display = isDeadline ? "none" : "";
    titleInputLabel.textContent = isDeadline ? "What's due" : "Title";
    title.placeholder = isDeadline ? "e.g. Scholarship application" : "e.g. Write essay introduction";
    submitBtn.textContent = existing ? "Save changes" : isDeadline ? "Add deadline" : "Add assignment";
  };

  const body = [
    h("div", { class: "field" }, titleInputLabel, title),
    h("div", { class: "form-grid" },
      h("div", { class: "field" }, h("label", null, "Course"), course),
      h("div", { class: "field" }, h("label", null, "Type"), seg([{ label: "Task", value: "assignment" }, { label: "Exam", value: "exam" }, { label: "Project", value: "project" }, { label: "Deadline", value: "deadline" }], type, (v) => { type = v; applyType(); })),
      h("div", { class: "field" }, h("label", null, "Due date"), due),
      h("div", { class: "field" }, h("label", null, "Time"), time),
      h("div", { class: "field span2" }, h("label", null, "Priority"), seg([{ label: "High", value: "high" }, { label: "Med", value: "med" }, { label: "Low", value: "low" }], priority, (v) => (priority = v))),
      estFieldWrap,
      diffFieldWrap,
      h("div", { class: "field span2" }, h("label", null, "Notes"), notes)),
  ];
  const submit = () => {
    const t = title.value.trim();
    if (!t) { title.focus(); title.classList.add("invalid"); return; }
    // Deadlines carry no work estimate/difficulty — store minimal values.
    const isDeadline = type === "deadline";
    const data = { title: t, courseId: course.value, type, due: due.value, time: time.value, priority,
      duration: isDeadline ? 0 : Math.max(5, +duration.value || 60),
      difficulty: isDeadline ? 0 : difficulty, notes: notes.value.trim() };
    if (existing) { Assignments.update(existing.id, data); toast(isDeadline ? "Deadline updated" : "Assignment updated"); }
    else { Assignments.add(data); toast(isDeadline ? "Deadline added" : "Assignment added"); }
    closeModal();
    onSaved?.();
  };
  const submitBtn = h("button", { class: "btn primary", onClick: submit }, "Add assignment");
  applyType(); // set initial labels/visibility for the starting type
  openModal({
    title: existing ? (type === "deadline" ? "Edit deadline" : "Edit assignment") : "New assignment",
    wide: true,
    body,
    footer: [
      h("button", { class: "btn", onClick: () => closeModal() }, "Cancel"),
      submitBtn,
    ],
  });
  title.addEventListener("keydown", (e) => e.key === "Enter" && submit());
}

function showBreakdown(a) {
  const b = breakdown(a);
  const total = b.steps.reduce((s, x) => s + x.mins, 0);
  openModal({
    title: "Aeven breakdown",
    body: [
      h("p", { style: "font-family:var(--font-serif);font-size:0.87rem;color:var(--slate)" }, `“${a.title}” in ${b.steps.length} steps · ~${fmt.mins(total)} total`),
      h("div", { class: "stack" }, b.steps.map((s, i) =>
        h("div", { class: "ai-step" }, h("span", { class: "n" }, String(i + 1)), h("span", { class: "t" }, s.text), h("span", { class: "time" }, fmt.mins(s.mins))))),
    ],
    footer: [h("button", { class: "btn primary", onClick: () => { setTask({ id: a.id, title: a.title }); start(); closeModal(); toast("Focus session started"); } }, "Start focus session")],
  });
}

/* ── filtering ── */
function filtered() {
  let list = [...Assignments.list()];
  const { q, course, status, sort } = filters;
  if (q) list = list.filter((a) => a.title.toLowerCase().includes(q) || (Courses.get(a.courseId)?.name || "").toLowerCase().includes(q));
  if (course !== "all") list = list.filter((a) => a.courseId === course);
  if (status === "open") list = list.filter((a) => a.status !== "done");
  else if (status !== "all") list = list.filter((a) => a.status === status);
  const key = { due: (a) => (a.due || "9999") + (a.time || "99"), priority: (a) => ({ high: 0, med: 1, low: 2 }[a.priority]), title: (a) => a.title.toLowerCase(), created: (a) => -a.createdAt };
  list.sort((x, y) => { const k = key[sort]; const a = k(x), b = k(y); return a < b ? -1 : a > b ? 1 : 0; });
  return list;
}

/* ── row & card renderers ── */
function courseTag(a) {
  const c = Courses.get(a.courseId);
  return c ? h("span", { class: "tag" }, h("i", { class: "course-dot", style: `background:${c.color}` }), c.code) : null;
}
function dueTag(a) {
  const r = relDue(a.due, todayStr());
  return h("span", { class: `tag ${a.status === "done" ? "" : r.tone}` }, r.label + (a.time ? ` · ${fmt.time12(a.time)}` : ""));
}
function rowEl(a, rerender) {
  const done = a.status === "done";
  return h("div", { class: "row-item" + (done ? " done" : "") },
    h("span", { class: `prio ${a.priority}` }),
    h("button", { class: "checkbox" + (done ? " checked" : ""), "aria-label": "toggle", html: icon("check", 11, 3.4), onClick: () => { const wasDone = a.status === "done"; Assignments.toggle(a.id); if (!wasDone) toastUndo("Marked done", () => { Assignments.toggle(a.id); rerender(); }); rerender(); } }),
    h("div", { class: "ri-body" },
      h("div", { class: "ri-title" }, a.title),
      h("div", { class: "ri-meta" }, courseTag(a), dueTag(a),
        a.type === "exam" ? h("span", { class: "tag urgent" }, "Exam") : a.type === "project" ? h("span", { class: "tag" }, "Project") : a.type === "deadline" ? h("span", { class: "tag" }, "Deadline") : null,
        // work-effort meta only for things you actually work on (not deadlines)
        a.type !== "deadline" ? h("span", { class: "tag" }, fmt.mins(a.duration)) : null,
        a.type !== "deadline" ? diffDots(a.difficulty) : null,
        a.status === "doing" ? h("span", { class: "tag warn" }, "In progress") : null)),
    h("div", { class: "ri-actions" },
      // deadlines have no work to break down — hide the Aeven breakdown action
      a.type !== "deadline" ? h("button", { class: "mini-btn", title: "Aeven breakdown", html: icon("spark", 14), onClick: () => showBreakdown(a) }) : null,
      h("button", { class: "mini-btn", title: "Edit", html: icon("edit", 14), onClick: () => openAssignmentModal(a) }),
      h("button", { class: "mini-btn danger", title: "Delete", html: icon("trash", 14), onClick: async () => { if (await confirmModal("Delete assignment?", `“${a.title}” will be removed permanently.`)) { const snap = { ...a }; Assignments.remove(a.id); toastUndo("Assignment deleted", () => { Assignments.restore(snap); rerender(); }); rerender(); } } })));
}

/* ── view ── */
export default {
  id: "assignments", title: "Assignments", icon: "checkSquare",
  render(el) {
    const rerender = () => this.render(el);

    const search = h("input", { class: "input asg-search", placeholder: "Search assignments…", value: filters.q });
    search.addEventListener("input", () => { filters.q = search.value.toLowerCase(); redrawBody(); });

    const courseSel = h("select", { class: "select asg-select" },
      h("option", { value: "all" }, "All courses"),
      Courses.list().map((c) => h("option", { value: c.id, selected: filters.course === c.id }, c.code)));
    courseSel.addEventListener("change", () => { filters.course = courseSel.value; redrawBody(); });

    const sortSel = h("select", { class: "select asg-select" },
      [["due", "Due date"], ["title", "Title"], ["created", "Newest"]].map(([v, l]) => h("option", { value: v, selected: filters.sort === v }, `Sort · ${l}`)));
    sortSel.addEventListener("change", () => { filters.sort = sortSel.value; redrawBody(); });

    const body = h("div", { class: "asg-body" });
    const redrawBody = () => {
      const items = filtered();
      body.innerHTML = "";
      if (!items.length) {
        body.append(emptyState("list", "Nothing here", filters.q || filters.course !== "all" ? "No assignments match these filters." : "Add your first assignment and Aeven will help you plan it.", { label: "New assignment", onClick: () => openAssignmentModal(null, {}, rerender) }));
        return;
      }
      const stack = h("div", { class: "stack" });
      items.forEach((a) => stack.append(rowEl(a, redrawBody)));
      body.append(stack);
    };

    // premium at-a-glance summary strip
    const all = Assignments.list();
    const open = Assignments.open().length;
    const overdue = Assignments.overdue().length;
    const dueSoon = Assignments.dueWithin(3).length;
    const doneCount = all.length - open;
    const statChip = (label, value, tone) =>
      h("div", { class: "asg-stat" + (tone ? ` ${tone}` : "") },
        h("b", null, String(value)), h("span", null, label));

    el.innerHTML = "";
    el.append(
      pageHead("Work", "Assignments", `${open} open · ${all.length} total`, [
        h("button", { class: "btn primary", onClick: () => openAssignmentModal(null, {}, rerender) }, iconEl("plus", 15), "New assignment"),
      ]),
      h("div", { class: "asg-stats" },
        statChip("Open", open),
        statChip("Due in 3 days", dueSoon, dueSoon ? "warn" : ""),
        statChip("Overdue", overdue, overdue ? "urgent" : ""),
        statChip("Completed", doneCount, "ok")),
      h("div", { class: "asg-toolbar" },
        h("div", { class: "asg-filters" }, search, courseSel, sortSel),
        seg([{ label: "Open", value: "open" }, { label: "Done", value: "done" }, { label: "All", value: "all" }], filters.status, (v) => { filters.status = v; redrawBody(); })),
      body);
    redrawBody();
  },
};
