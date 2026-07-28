/** Assignments — the Organic work screen (design S2): a lens rail on the
 *  left (state lenses · courses · shortcuts), grouped work rows on the
 *  right, a "one thing slipped" callout when something is overdue, and LMS
 *  provenance badges on imported rows. The create/edit modal is shared
 *  app-wide (Quick Add, Calendar, palette). */
import { Assignments, Courses, todayStr } from "../store.js";
import { h, icon, iconEl, openModal, closeModal, confirmModal, toast, toastUndo, seg, emptyState, pageHead, relDue, fmt, diffDots } from "../ui.js";
import { breakdown } from "../ai.js";
import { start, setTask } from "../timer.js";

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

/* ── Organic lens state ── */
let lens = { kind: "open", course: "" }; // kind: open | week | overdue | done

/* provenance: where an assignment came from (LMS badge) */
function sourceOf(a) {
  if (a.source) return a.source;
  const m = /imported from ([\w .]+)/i.exec(a.notes || "");
  return m ? m[1].trim() : null;
}

function orRow(a, rerender) {
  const c = Courses.get(a.courseId);
  const r = relDue(a.due, todayStr());
  const done = a.status === "done";
  const src = sourceOf(a);
  const check = h("button", { class: "or-check", "aria-label": "Toggle done", html: icon("check", 12, 3.5) });
  check.addEventListener("click", (e) => {
    e.stopPropagation();
    const wasDone = a.status === "done";
    Assignments.toggle(a.id);
    if (!wasDone) toastUndo("Marked done", () => { Assignments.toggle(a.id); rerender(); });
    rerender();
  });
  const meta = [];
  if (c) meta.push(c.name);
  if (a.type === "exam") meta.push("Exam");
  if (a.type !== "deadline" && a.duration) meta.push(fmt.mins(a.duration));
  const tagClass = done ? "t-neutral" : r.tone === "urgent" ? "t-acc" : r.tone === "warn" ? "t-sage" : "t-neutral";
  return h("div", { class: "o-row" + (done ? " done" : ""), onClick: () => openAssignmentModal(a, {}, rerender) },
    check,
    h("div", { class: "or-body" },
      h("p", { class: "or-title" }, a.title),
      h("p", { class: "or-meta" },
        meta.join(" · "),
        src ? h("span", { class: "or-src" }, iconEl("oGrid", 10, 3), `from ${src}`) : null,
        a.type !== "deadline" && !done ? diffDots(a.difficulty) : null)),
    h("span", { class: `o-tag ${tagClass} or-due` }, r.label),
    h("div", { class: "or-acts" },
      a.type !== "deadline" ? h("button", { class: "o-mini", title: "Aeven breakdown", html: icon("spark", 14), onClick: (e) => { e.stopPropagation(); showBreakdown(a); } }) : null,
      h("button", { class: "o-mini", title: "Delete", html: icon("trash", 14), onClick: async (e) => {
        e.stopPropagation();
        if (await confirmModal("Delete assignment?", `“${a.title}” will be removed permanently.`)) {
          const snap = { ...a }; Assignments.remove(a.id);
          toastUndo("Assignment deleted", () => { Assignments.restore(snap); rerender(); });
          rerender();
        }
      } })));
}

/* group open work by when it lands */
function groups(list) {
  const t = todayStr();
  const in7 = new Date(new Date(t + "T00:00:00").getTime() + 7 * 86400000).toISOString().slice(0, 10);
  const g = { overdue: [], today: [], week: [], later: [], nodate: [] };
  list.forEach((a) => {
    if (!a.due) g.nodate.push(a);
    else if (a.due < t) g.overdue.push(a);
    else if (a.due === t) g.today.push(a);
    else if (a.due <= in7) g.week.push(a);
    else g.later.push(a);
  });
  const byDue = (x, y) => (x.due || "9999").localeCompare(y.due || "9999");
  Object.values(g).forEach((arr) => arr.sort(byDue));
  return g;
}

export default {
  id: "assignments", title: "Assignments", icon: "oCheck",
  render(el) {
    const rerender = () => this.render(el);
    el.innerHTML = "";

    const all = Assignments.list();
    const open = all.filter((a) => a.status !== "done");
    const done = all.filter((a) => a.status === "done");
    const overdue = Assignments.overdue();
    const weekCount = open.filter((a) => a.due && a.due >= todayStr() && relDue(a.due, todayStr()).label !== "No date" && (new Date(a.due) - new Date(todayStr())) / 86400000 <= 7).length;

    /* what the current lens shows */
    let list = lens.kind === "done" ? done
      : lens.kind === "overdue" ? overdue
      : lens.kind === "week" ? open.filter((a) => a.due && (new Date(a.due) - new Date(todayStr())) / 86400000 <= 7)
      : open;
    if (lens.course) list = list.filter((a) => a.courseId === lens.course);

    const lensBtn = (kind, label, count) =>
      h("button", { class: "o-lens-item" + (lens.kind === kind && !lens.course ? " on" : ""), onClick: () => { lens = { kind, course: "" }; rerender(); } },
        label, h("span", { class: "n" }, String(count)));

    const rail = h("div", { class: "o-lens-rail" },
      h("div", { class: "o-lens-group" },
        h("span", { class: "lg-label" }, "Lens"),
        lensBtn("open", "All open", open.length),
        lensBtn("week", "This week", weekCount),
        lensBtn("overdue", "Slipped", overdue.length),
        lensBtn("done", "Done", done.length)),
      h("div", { class: "o-lens-group" },
        h("span", { class: "lg-label" }, "Courses"),
        Courses.list().map((c) => {
          const n = open.filter((a) => a.courseId === c.id).length;
          return h("button", { class: "o-lens-item" + (lens.course === c.id ? " on" : ""), onClick: () => { lens = { kind: "open", course: c.id }; rerender(); } },
            c.name, h("span", { class: "n" }, String(n)));
        })),
      h("div", { class: "o-lens-group" },
        h("span", { class: "lg-label" }, "Shortcuts"),
        h("button", { class: "o-lens-item", onClick: () => openAssignmentModal(null, {}, rerender) }, "＋ New assignment"),
        h("button", { class: "o-lens-item", onClick: () => (location.hash = "#/integrations") }, "Import from your LMS")));

    /* main column */
    const main = h("div", null);
    main.append(
      h("p", { class: "o-eyebrow" }, `${open.length} open · ${done.length} finished`),
      h("h1", { class: "o-display", style: "font-size:44px" }, "Your work"),
      h("p", { class: "o-lede", style: "margin-bottom:26px" }, "Everything, in the order it lands. Imported work carries its source."));

    if (overdue.length && lens.kind !== "done") {
      const worst = overdue[0];
      main.append(h("div", { class: "o-slipped" },
        h("span", { class: "sl-kicker" }, "One thing slipped"),
        h("p", null, `“${worst.title}” was due ${fmt.date(worst.due)}. Twenty minutes on it today beats an apology tomorrow — `,
          h("a", { href: "#", onClick: (e) => { e.preventDefault(); showBreakdown(worst); } }, "let Aeven break it down"), ".")));
    }

    if (!list.length) {
      main.append(emptyState("check", lens.kind === "done" ? "Nothing finished yet" : "Clear",
        lens.kind === "done" ? "Finished work lands here." : "No work under this lens. Add something or import from your LMS.",
        { label: "New assignment", onClick: () => openAssignmentModal(null, {}, rerender) }));
    } else if (lens.kind === "done") {
      main.append(h("div", { class: "o-work-rows" }, list.slice(0, 30).map((a) => orRow(a, rerender))));
    } else {
      const g = groups(list);
      const section = (label, sub, items) => items.length
        ? h("div", { class: "o-work-group" },
            h("h3", { class: "o-work-label" }, label),
            sub ? h("p", { class: "o-work-sub" }, sub) : null,
            h("div", { class: "o-work-rows" }, items.map((a) => orRow(a, rerender))))
        : null;
      // native append() stringifies null — keep only real sections
      main.append(...[
        section("Slipped", "Past due — do these first.", g.overdue),
        section("Today", null, g.today),
        section("This week", null, g.week),
        section("Rest of the term", null, g.later),
        section("No date", "Give these a date and they'll join the day.", g.nodate),
      ].filter(Boolean));
    }

    el.append(h("div", { class: "o-lens" }, rail, main));
  },
};
