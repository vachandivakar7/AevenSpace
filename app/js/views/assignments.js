/** Assignments — the Organic work screen (design S2): a lens rail on the
 *  left (state lenses · courses · shortcuts), grouped work rows on the
 *  right, a "one thing slipped" callout when something is overdue, and LMS
 *  provenance badges on imported rows. The create/edit modal is shared
 *  app-wide (Quick Add, Calendar, palette).
 *
 *  Marking work off is the thing students do here most, so it is built to be
 *  fast rather than merely possible:
 *    • One click on the circle ticks a row off IN PLACE — the row strikes
 *      through, then slides out, and only the counts around it repaint. The
 *      screen no longer rebuilds itself (which threw away your scroll
 *      position and any open group on every single tick).
 *    • Every group header carries "Mark all done", so a finished day is one
 *      click rather than eight.
 *    • "Select" turns the rows into checkboxes for a bulk bar: done, push to
 *      tomorrow or next week, or delete — one undoable action for the batch.
 *    • The whole screen is keyboard-drivable: ↑/↓ (or j/k) to move, Space to
 *      tick, x to select, e to edit, Esc to clear.
 *    • Batches go through the store's bulk helpers, so ticking off eight
 *      things is one write instead of eight. */
import { S, Assignments, Courses, todayStr } from "../store.js";
import { h, icon, iconEl, openModal, closeModal, confirmModal, toast, toastUndo, seg, emptyState, relDue, fmt, diffDots } from "../ui.js";
import { breakdown } from "../ai.js";
import { start, setTask } from "../timer.js";
import { openQuickAdd } from "../quickAdd.js";
import { openPasteImport } from "../pasteImport.js";

/* ── shared create/edit modal (also used by Quick Add & Calendar) ── */
export function openAssignmentModal(existing = null, preset = {}, onSaved = null) {
  const a = existing || { title: "", courseId: preset.courseId || Courses.list()[0]?.id || "", type: preset.type || "assignment", due: preset.due || todayStr(), time: "", priority: "med", duration: 60, difficulty: 2, notes: "" };
  let priority = a.priority, type = a.type, difficulty = a.difficulty;

  const title = h("input", { class: "input", value: a.title, placeholder: "e.g. Write essay introduction", maxlength: 90 });
  const course = h("select", { class: "select" },
    // Imported to-dos usually belong to no class at all, so "No course" has to
    // be a real choice — otherwise editing one silently files it under
    // whichever class happens to sort first.
    h("option", { value: "", selected: !a.courseId }, "No course"),
    Courses.list().map((c) => h("option", { value: c.id, selected: c.id === a.courseId }, `${c.name} (${c.code})`)));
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
  // selecting it hides them and swaps the wording throughout. A to-do keeps
  // its estimate (it still eats time) but drops the difficulty rating —
  // nobody rates "return the library book" out of three.
  const estFieldWrap = h("div", { class: "field span2" }, h("label", null, "Estimated time"), estField);
  const diffFieldWrap = h("div", { class: "field span2" }, h("label", null, "Difficulty"),
    seg([{ label: "● Easy", value: 1 }, { label: "●● Medium", value: 2 }, { label: "●●● Hard", value: 3 }], difficulty, (v) => (difficulty = v)));
  const titleInputLabel = h("label", null, "Title");

  const applyType = () => {
    const isDeadline = type === "deadline";
    const isTodo = type === "todo";
    estFieldWrap.style.display = isDeadline ? "none" : "";
    diffFieldWrap.style.display = isDeadline || isTodo ? "none" : "";
    titleInputLabel.textContent = isDeadline ? "What's due" : isTodo ? "What you need to do" : "Title";
    title.placeholder = isDeadline ? "e.g. Scholarship application" : isTodo ? "e.g. Email Ms. Reyes about the lab" : "e.g. Write essay introduction";
    submitBtn.textContent = existing ? "Save changes" : isDeadline ? "Add deadline" : isTodo ? "Add to-do" : "Add assignment";
  };

  const body = [
    h("div", { class: "field" }, titleInputLabel, title),
    h("div", { class: "form-grid" },
      h("div", { class: "field" }, h("label", null, "Course"), course),
      h("div", { class: "field" }, h("label", null, "Type"), seg([{ label: "Task", value: "assignment" }, { label: "To-do", value: "todo" }, { label: "Exam", value: "exam" }, { label: "Project", value: "project" }, { label: "Deadline", value: "deadline" }], type, (v) => { type = v; applyType(); })),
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
    const label = isDeadline ? "Deadline" : type === "todo" ? "To-do" : "Assignment";
    const data = { title: t, courseId: course.value || null, type, due: due.value, time: time.value, priority,
      duration: isDeadline ? 0 : Math.max(5, +duration.value || 60),
      difficulty: isDeadline || type === "todo" ? 0 : difficulty, notes: notes.value.trim() };
    if (existing) { Assignments.update(existing.id, data); toast(`${label} updated`); }
    else { Assignments.add(data); toast(`${label} added`); }
    closeModal();
    onSaved?.();
  };
  const submitBtn = h("button", { class: "btn primary", onClick: submit }, "Add assignment");
  applyType(); // set initial labels/visibility for the starting type
  openModal({
    title: existing ? (type === "deadline" ? "Edit deadline" : type === "todo" ? "Edit to-do" : "Edit assignment") : "New assignment",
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

/* ── screen state (kept across re-renders) ── */
let lens = { kind: "open", course: "" }; // kind: open | week | overdue | done
let selectMode = false;
const selected = new Set();
let cursorId = null;      // the keyboard cursor's row
let detachKeys = null;    // teardown for the document-level key handler

const daysOut = (due) => Math.round((new Date(due + "T00:00:00") - new Date(todayStr() + "T00:00:00")) / 86400000);
const isOverdue = (a) => a.status !== "done" && !!a.due && a.due < todayStr();
/* "This week" means today through the next seven days. Anything already past
 * belongs to Slipped — counting it in both made the rail's number disagree
 * with the list it opened. */
const inWeek = (a) => a.status !== "done" && !!a.due && daysOut(a.due) >= 0 && daysOut(a.due) <= 7;

/* Does an item still belong under the lens that's showing? Used to decide
 * whether a row should slide away after you tick it. */
function matchesLens(a) {
  if (!a) return false;
  if (lens.course && a.courseId !== lens.course) return false;
  if (lens.kind === "done") return a.status === "done";
  if (lens.kind === "overdue") return isOverdue(a);
  if (lens.kind === "week") return inWeek(a);
  return a.status !== "done";
}

/* provenance: where an assignment came from (LMS badge) */
function sourceOf(a) {
  if (a.source) return a.source;
  const m = /imported from ([\w .]+)/i.exec(a.notes || "");
  return m ? m[1].trim() : null;
}

const motionOff = () => !!S.settings.reduceMotion || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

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

/* ═══════════════════════ the screen ═══════════════════════ */
function renderView(el) {
  // A re-render replaces the DOM this handler was reading — drop the old one
  // before wiring a new one, or every lens change stacks another listener.
  if (detachKeys) { detachKeys(); detachKeys = null; }
  const rerender = () => renderView(el);
  el.innerHTML = "";

  const all = Assignments.list();
  const open = all.filter((a) => a.status !== "done");
  const done = all.filter((a) => a.status === "done");
  const overdue = all.filter(isOverdue);

  /* what the current lens shows */
  let list = lens.kind === "done" ? done
    : lens.kind === "overdue" ? overdue
    : lens.kind === "week" ? open.filter(inWeek)
    : open;
  if (lens.course) list = list.filter((a) => a.courseId === lens.course);

  // A selection can't outlive the rows it pointed at (deleted elsewhere,
  // filtered out by a new lens).
  const visible = new Set(list.map((a) => a.id));
  [...selected].forEach((id) => { if (!visible.has(id)) selected.delete(id); });
  if (!list.some((a) => a.id === cursorId)) cursorId = null;

  /* ── left rail ── */
  const countEls = {};
  const courseCountEls = new Map();
  const lensBtn = (kind, label, count) => {
    const n = h("span", { class: "n" }, String(count));
    countEls[kind] = n;
    return h("button", { class: "o-lens-item" + (lens.kind === kind && !lens.course ? " on" : ""), type: "button", onClick: () => { lens = { kind, course: "" }; selected.clear(); cursorId = null; rerender(); } }, label, n);
  };

  const rail = h("div", { class: "o-lens-rail" },
    h("div", { class: "o-lens-group" },
      h("span", { class: "lg-label" }, "Lens"),
      lensBtn("open", "All open", open.length),
      lensBtn("week", "This week", open.filter(inWeek).length),
      lensBtn("overdue", "Slipped", overdue.length),
      lensBtn("done", "Done", done.length)),
    h("div", { class: "o-lens-group" },
      h("span", { class: "lg-label" }, "Courses"),
      Courses.list().map((c) => {
        const n = h("span", { class: "n" }, String(open.filter((a) => a.courseId === c.id).length));
        courseCountEls.set(c.id, n);
        return h("button", { class: "o-lens-item" + (lens.course === c.id ? " on" : ""), type: "button", onClick: () => { lens = { kind: "open", course: c.id }; selected.clear(); cursorId = null; rerender(); } }, c.name, n);
      })),
    h("div", { class: "o-lens-group" },
      h("span", { class: "lg-label" }, "Shortcuts"),
      h("button", { class: "o-lens-item", type: "button", onClick: () => openQuickAdd() }, "＋ New assignment"),
      h("button", { class: "o-lens-item", type: "button", onClick: () => openPasteImport(rerender) }, "Paste a list"),
      h("button", { class: "o-lens-item", type: "button", onClick: () => (location.hash = "#/integrations") }, "Import from your LMS")));

  /* ── main column ── */
  const main = h("div", null);
  const eyebrow = h("p", { class: "o-eyebrow" }, `${open.length} open · ${done.length} finished`);

  const selectBtn = h("button", { class: "o-selbtn" + (selectMode ? " on" : ""), type: "button" },
    iconEl(selectMode ? "x" : "checkSquare", 13, 2.4), selectMode ? "Done selecting" : "Select");
  selectBtn.addEventListener("click", () => { setSelectMode(!selectMode); });

  main.append(
    h("div", { class: "o-work-top" },
      h("div", null,
        eyebrow,
        h("h1", { class: "o-display", style: "font-size:44px;margin:0" }, "Your work")),
      list.length ? selectBtn : null),
    h("p", { class: "o-lede", style: "margin-bottom:10px" }, "Everything, in the order it lands. Imported work carries its source."),
    h("p", { class: "o-keyhint" },
      "Tick a circle to mark something done. ",
      h("kbd", null, "↑"), h("kbd", null, "↓"), " move · ",
      h("kbd", null, "Space"), " done · ",
      h("kbd", null, "X"), " select · ",
      h("kbd", null, "E"), " edit"));

  let slippedEl = null;
  if (overdue.length && lens.kind !== "done") {
    const worst = [...overdue].sort((a, b) => (a.due || "").localeCompare(b.due || ""))[0];
    slippedEl = h("div", { class: "o-slipped" },
      h("span", { class: "sl-kicker" }, "One thing slipped"),
      h("p", null, `“${worst.title}” was due ${fmt.date(worst.due)}. Twenty minutes on it today beats an apology tomorrow — `,
        h("a", { href: "#", onClick: (e) => { e.preventDefault(); showBreakdown(worst); } }, "let Aeven break it down"), "."));
    main.append(slippedEl);
  }

  /* ── live chrome: counts, eyebrow, the slipped callout ──
   * Everything that has to stay truthful while rows come and go, repainted
   * from the store without rebuilding the screen. */
  function paintChrome() {
    const now = Assignments.list();
    const nOpen = now.filter((a) => a.status !== "done");
    const nDone = now.filter((a) => a.status === "done");
    const nOver = now.filter(isOverdue);
    countEls.open && (countEls.open.textContent = String(nOpen.length));
    countEls.week && (countEls.week.textContent = String(nOpen.filter(inWeek).length));
    countEls.overdue && (countEls.overdue.textContent = String(nOver.length));
    countEls.done && (countEls.done.textContent = String(nDone.length));
    courseCountEls.forEach((node, id) => { node.textContent = String(nOpen.filter((a) => a.courseId === id).length); });
    eyebrow.textContent = `${nOpen.length} open · ${nDone.length} finished`;
    if (!nOver.length && slippedEl?.isConnected) slippedEl.remove();
    paintBulkBar();
  }

  /* ── bulk action bar (select mode) ── */
  const bulkBar = h("div", { class: "o-bulkbar", hidden: true });
  function paintBulkBar() {
    if (!selectMode || !selected.size) { bulkBar.hidden = true; bulkBar.innerHTML = ""; return; }
    const ids = [...selected];
    const items = ids.map((id) => Assignments.get(id)).filter(Boolean);
    const allDone = items.length > 0 && items.every((a) => a.status === "done");
    bulkBar.innerHTML = "";
    bulkBar.hidden = false;
    bulkBar.append(
      h("span", { class: "bb-n" }, `${ids.length} selected`),
      h("button", { class: "bb-btn primary", type: "button", onClick: () => bulkStatus(ids, allDone ? "todo" : "done") },
        iconEl("check", 13, 3), allDone ? "Mark not done" : "Mark done"),
      h("button", { class: "bb-btn", type: "button", onClick: () => bulkShift(ids, 1) }, "Tomorrow"),
      h("button", { class: "bb-btn", type: "button", onClick: () => bulkShift(ids, 7) }, "Next week"),
      h("button", { class: "bb-btn danger", type: "button", onClick: () => bulkDelete(ids) }, iconEl("trash", 13), "Delete"),
      h("button", { class: "bb-btn ghost", type: "button", onClick: () => { selected.clear(); paintSelection(); } }, "Clear"));
  }
  function paintSelection() {
    main.querySelectorAll(".o-row").forEach((r) => r.classList.toggle("is-sel", selected.has(r.dataset.id)));
    paintBulkBar();
  }
  function setSelectMode(on) {
    selectMode = on;
    if (!on) selected.clear();
    main.classList.toggle("selecting", on);
    selectBtn.classList.toggle("on", on);
    selectBtn.innerHTML = "";
    selectBtn.append(iconEl(on ? "x" : "checkSquare", 13, 2.4), document.createTextNode(on ? "Done selecting" : "Select"));
    paintSelection();
  }

  /* ── row removal, without rebuilding the screen ── */
  let emptied = false;
  function rowEl(id) { return [...main.querySelectorAll(".o-row")].find((r) => r.dataset.id === id) || null; }
  function dropRow(id, delay = 0) {
    const row = rowEl(id);
    if (!row) return;
    const finish = () => {
      const host = row.parentElement;
      row.remove();
      // a group with nothing left in it is just a floating heading
      if (host && !host.querySelector(".o-row")) host.closest(".o-work-group")?.remove();
      if (!emptied && !main.querySelector(".o-row")) { emptied = true; rerender(); return; }
      paintChrome();
    };
    if (motionOff()) { finish(); return; }
    setTimeout(() => {
      row.classList.add("leaving");
      setTimeout(finish, 200);
    }, delay);
  }

  /* ── the actions ── */
  const snapStatus = (ids) => ids.map((id) => { const a = Assignments.get(id); return a && { id, status: a.status, completedAt: a.completedAt ?? null }; }).filter(Boolean);

  function toggleOne(a) {
    const wasDone = a.status === "done";
    const snap = snapStatus([a.id]);
    Assignments.setStatus(a.id, wasDone ? "todo" : "done");
    const row = rowEl(a.id);
    if (row) {
      row.classList.toggle("done", !wasDone);
      row.classList.add("just-ticked");
      row.querySelector(".or-check")?.setAttribute("aria-pressed", wasDone ? "false" : "true");
    }
    selected.delete(a.id);
    paintChrome();
    // Let the tick land visibly before the row leaves the lens it no longer
    // belongs to — the strike-through IS the feedback.
    if (!matchesLens(Assignments.get(a.id))) dropRow(a.id, 260);
    toastUndo(wasDone ? "Marked not done" : "Marked done", () => { Assignments.restoreStatuses(snap); rerender(); });
  }

  function bulkStatus(ids, status) {
    const live = ids.filter((id) => { const a = Assignments.get(id); return a && a.status !== status; });
    if (!live.length) { toast("Nothing to change there"); return; }
    const snap = snapStatus(live);
    Assignments.setStatusMany(live, status);
    live.forEach((id) => {
      const row = rowEl(id);
      if (row) { row.classList.toggle("done", status === "done"); row.querySelector(".or-check")?.setAttribute("aria-pressed", status === "done" ? "true" : "false"); }
      selected.delete(id);
      if (!matchesLens(Assignments.get(id))) dropRow(id, 200);
    });
    paintChrome();
    const verb = status === "done" ? "marked done" : "reopened";
    toastUndo(`${live.length} ${live.length === 1 ? "item" : "items"} ${verb}`, () => { Assignments.restoreStatuses(snap); rerender(); });
  }

  function bulkShift(ids, days) {
    const live = ids.filter((id) => Assignments.get(id));
    if (!live.length) return;
    const snap = live.map((id) => ({ id, due: Assignments.get(id).due }));
    Assignments.shiftDueMany(live, days);
    selected.clear();
    toastUndo(`Moved ${live.length} to ${days === 1 ? "tomorrow" : "next week"}`, () => { Assignments.restoreDates(snap); rerender(); });
    rerender(); // dates changed → the grouping has to be rebuilt
  }

  async function bulkDelete(ids) {
    const live = ids.filter((id) => Assignments.get(id));
    if (!live.length) return;
    const ok = await confirmModal(
      live.length === 1 ? "Delete assignment?" : `Delete ${live.length} items?`,
      live.length === 1 ? `“${Assignments.get(live[0]).title}” will be removed permanently.` : "They'll be removed permanently — undo is available for a few seconds.");
    if (!ok) return;
    const gone = live.map((id) => ({ ...Assignments.get(id) }));
    Assignments.removeMany(live);
    live.forEach((id) => { selected.delete(id); dropRow(id); });
    paintChrome();
    toastUndo(`${live.length} deleted`, () => { Assignments.restoreMany(gone); rerender(); });
  }

  /* ── keyboard cursor ── */
  function rowIds() { return [...main.querySelectorAll(".o-row")].map((r) => r.dataset.id); }
  function paintCursor() {
    main.querySelectorAll(".o-row").forEach((r) => r.classList.toggle("cursor", r.dataset.id === cursorId));
  }
  function moveCursor(step) {
    const ids = rowIds();
    if (!ids.length) return;
    const i = ids.indexOf(cursorId);
    cursorId = ids[i === -1 ? (step > 0 ? 0 : ids.length - 1) : Math.min(Math.max(i + step, 0), ids.length - 1)];
    paintCursor();
    rowEl(cursorId)?.scrollIntoView({ block: "nearest", behavior: motionOff() ? "auto" : "smooth" });
  }
  function toggleSelect(id, range = false) {
    if (!selectMode) setSelectMode(true);
    if (range && cursorId && cursorId !== id) {
      // Shift-click / Shift-move: take everything between the cursor and here.
      const ids = rowIds();
      const [i, j] = [ids.indexOf(cursorId), ids.indexOf(id)].sort((x, y) => x - y);
      if (i >= 0 && j >= 0) ids.slice(i, j + 1).forEach((x) => selected.add(x));
    } else if (selected.has(id)) selected.delete(id);
    else selected.add(id);
    cursorId = id;
    paintSelection();
    paintCursor();
  }

  /* ── one work row ── */
  function orRow(a) {
    const c = Courses.get(a.courseId);
    const r = relDue(a.due, todayStr());
    const isDone = a.status === "done";
    const src = sourceOf(a);

    const check = h("button", {
      class: "or-check", type: "button", role: "checkbox",
      "aria-checked": isDone ? "true" : "false",
      "aria-pressed": isDone ? "true" : "false",
      "aria-label": `${isDone ? "Mark not done" : "Mark done"}: ${a.title}`,
      title: isDone ? "Mark not done" : "Mark done",
      html: icon("check", 12, 3.5),
    });
    check.addEventListener("click", (e) => {
      e.stopPropagation();
      if (selectMode || e.shiftKey) { toggleSelect(a.id, e.shiftKey); return; }
      toggleOne(a);
    });

    const meta = [];
    if (c) meta.push(c.name);
    if (a.type === "exam") meta.push("Exam");
    if (a.type === "todo") meta.push("To-do");
    if (a.time) meta.push(fmt.time12(a.time));
    if (a.type !== "deadline" && a.duration) meta.push(fmt.mins(a.duration));

    const tagClass = isDone ? "t-neutral" : r.tone === "urgent" ? "t-acc" : r.tone === "warn" ? "t-sage" : "t-neutral";
    const row = h("div", {
      class: "o-row" + (isDone ? " done" : "") + (selected.has(a.id) ? " is-sel" : "") + (a.id === cursorId ? " cursor" : ""),
      dataset: { id: a.id },
    },
      check,
      h("div", { class: "or-body" },
        h("p", { class: "or-title" }, a.title),
        h("p", { class: "or-meta" },
          meta.join(" · "),
          src ? h("span", { class: "or-src" }, iconEl("oGrid", 10, 3), `from ${src}`) : null,
          a.type !== "deadline" && a.type !== "todo" && !isDone ? diffDots(a.difficulty) : null)),
      h("span", { class: `o-tag ${tagClass} or-due` }, r.label),
      h("div", { class: "or-acts" },
        a.sourceUrl
          ? h("a", { class: "o-mini", href: a.sourceUrl, target: "_blank", rel: "noopener noreferrer", title: `Open in ${src || "the source"}`, html: icon("arrowUpRight", 14), onClick: (e) => e.stopPropagation() })
          : null,
        a.type !== "deadline" ? h("button", { class: "o-mini", type: "button", title: "Aeven breakdown", html: icon("spark", 14), onClick: (e) => { e.stopPropagation(); showBreakdown(a); } }) : null,
        h("button", { class: "o-mini", type: "button", title: "Delete", html: icon("trash", 14), onClick: (e) => { e.stopPropagation(); bulkDelete([a.id]); } })));

    // Shift-clicking a range otherwise drags a text highlight across the rows.
    row.addEventListener("mousedown", (e) => { if (e.shiftKey) e.preventDefault(); });
    row.addEventListener("click", (e) => {
      if (e.target.closest("a,button")) return;
      if (selectMode || e.shiftKey) { toggleSelect(a.id, e.shiftKey); return; }
      cursorId = a.id;
      openAssignmentModal(a, {}, rerender);
    });
    return row;
  }

  /* ── the list ── */
  if (!list.length) {
    main.append(emptyState("check", lens.kind === "done" ? "Nothing finished yet" : "Clear",
      lens.kind === "done" ? "Finished work lands here." : "No work under this lens. Add something or import from your LMS.",
      { label: "New assignment", onClick: () => openQuickAdd() }));
  } else if (lens.kind === "done") {
    main.append(h("div", { class: "o-work-group" }, h("div", { class: "o-work-rows" }, list.slice(0, 30).map(orRow))));
  } else {
    const g = groups(list);
    const section = (label, sub, items) => {
      if (!items.length) return null;
      const rows = h("div", { class: "o-work-rows" }, items.map(orRow));
      const group = h("div", { class: "o-work-group" });
      const head = h("div", { class: "o-work-head" },
        h("h3", { class: "o-work-label" }, label),
        h("span", { class: "o-work-n" }, String(items.length)));
      // One click for a finished group. Read from the live DOM, not the list
      // captured at render time, so rows already ticked off aren't re-touched.
      if (items.length > 1) {
        head.append(h("button", { class: "o-work-clear", type: "button", onClick: () => bulkStatus([...rows.querySelectorAll(".o-row")].map((x) => x.dataset.id), "done") },
          iconEl("check", 12, 3), "Mark all done"));
      }
      // native append() stringifies null — only pass real nodes
      group.append(...[head, sub ? h("p", { class: "o-work-sub" }, sub) : null, rows].filter(Boolean));
      return group;
    };
    // native append() stringifies null — keep only real sections
    main.append(...[
      section("Slipped", "Past due — do these first.", g.overdue),
      section("Today", null, g.today),
      section("This week", null, g.week),
      section("Rest of the term", null, g.later),
      section("No date", "Give these a date and they'll join the day.", g.nodate),
    ].filter(Boolean));
  }

  if (selectMode) main.classList.add("selecting");
  main.append(bulkBar);
  paintBulkBar();

  /* ── keyboard ── */
  const onKey = (e) => {
    if (!el.isConnected) { document.removeEventListener("keydown", onKey); return; } // view was routed away
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (document.querySelector(".modal-overlay, .palette-overlay")) return;
    const ae = document.activeElement;
    if (ae?.isContentEditable || /input|textarea|select/i.test(ae?.tagName || "")) return;
    const k = e.key;

    if (k === "Escape") {
      if (selected.size) { selected.clear(); paintSelection(); e.preventDefault(); }
      else if (selectMode) { setSelectMode(false); e.preventDefault(); }
      return;
    }
    if (k === "ArrowDown" || k === "j") { e.preventDefault(); moveCursor(1); return; }
    if (k === "ArrowUp" || k === "k") { e.preventDefault(); moveCursor(-1); return; }
    if (!cursorId && (k === " " || k === "x" || k === "X" || k === "e" || k === "E")) { e.preventDefault(); moveCursor(1); return; }
    const a = cursorId && Assignments.get(cursorId);
    if (!a) return;
    if (k === " ") { e.preventDefault(); if (selectMode) toggleSelect(a.id); else toggleOne(a); }
    else if (k === "x" || k === "X") { e.preventDefault(); toggleSelect(a.id, e.shiftKey); }
    else if (k === "e" || k === "E") { e.preventDefault(); openAssignmentModal(a, {}, rerender); }
  };
  document.addEventListener("keydown", onKey);
  detachKeys = () => document.removeEventListener("keydown", onKey);

  el.append(h("div", { class: "o-lens" }, rail, main));
  // The router keeps the cleanup it got from the FIRST render, so hand it an
  // indirection rather than this render's own teardown — otherwise routing
  // away after a lens change would unbind a listener that is already gone and
  // leave the live one attached.
  return () => { if (detachKeys) { detachKeys(); detachKeys = null; } };
}

export default {
  id: "assignments", title: "Assignments", icon: "oCheck",
  render(el) { return renderView(el); },
};
