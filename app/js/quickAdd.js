/** Quick Add — the Organic "type it the way you'd say it" dialog.
 *  Route: opened via the ⌘K palette action, the N shortcut, or any
 *  "+ New" button that wants the fast path instead of the full form.
 *
 *  One natural-language line ("Essay intro for English 11, Friday 8pm, 1h")
 *  is parsed live into course / day / time / duration / type / priority.
 *  Anything the parser picks up shows as a chip under the input and pre-fills
 *  the field below it — but every field stays a normal control you can
 *  override by hand, and once you touch a field directly the parser stops
 *  fighting you for it. An Aeven-read strip previews what's about to be
 *  scheduled before you commit. */
import { Assignments, Courses, todayStr } from "./store.js";
import { h, icon, toast } from "./ui.js";

const TYPES = [["assignment", "Task"], ["todo", "To-do"], ["exam", "Exam"], ["project", "Project"], ["deadline", "Deadline"]];
const PRIORITIES = [["high", "High"], ["med", "Medium"], ["low", "Low"]];
const DIFFICULTIES = [[1, "Easy"], [2, "Medium"], [3, "Hard"]];
const EFFORTS = [15, 30, 45, 60, 90, 120, 180];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const addDays = (n) => iso(new Date(Date.now() + n * 864e5));
const fmtEffort = (m) => (m < 60 ? `${m}m` : `${(m % 60 ? (m / 60).toFixed(1).replace(".0", "") : m / 60)}h`);

/* Pull course / day / time / duration / type / priority out of one typed
   line. Returns only the keys it's confident about — Quick Add merges these
   under whatever the user has touched by hand. */
function parseRaw(raw, courses) {
  const out = {};
  const s = raw.toLowerCase();
  if (!s.trim()) return out;

  courses.forEach((c, i) => { if (s.includes(c.name.toLowerCase())) out.courseIdx = i; });

  if (/\btomorrow\b/.test(s)) out.due = addDays(1);
  else if (/\btoday\b/.test(s)) out.due = addDays(0);
  else {
    const day = DAYS.findIndex((d) => new RegExp(`\\b${d.toLowerCase()}`).test(s));
    if (day >= 0) {
      const delta = (day - new Date().getDay() + 7) % 7 || 7;
      out.due = addDays(delta);
    }
  }

  const t = s.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/);
  if (t) {
    let h = (+t[1]) % 12; if (t[3] === "pm") h += 12;
    out.time = `${String(h).padStart(2, "0")}:${t[2] || "00"}`;
  }

  const dur = s.match(/\b(\d+(?:\.\d+)?)\s*(h|hr|hrs|hour|hours|m|min|mins)\b/);
  if (dur) out.duration = /^h/.test(dur[2]) ? Math.round(+dur[1] * 60) : +dur[1];

  if (/\b(exam|test|quiz)\b/.test(s)) out.type = "exam";
  else if (/\bproject\b/.test(s)) out.type = "project";
  // "todo: email Ms. Reyes" / "to-do return the library book"
  else if (/\bto-?do\b/.test(s)) out.type = "todo";

  if (/\b(urgent|asap|important)\b/.test(s)) out.priority = "high";
  return out;
}

const relDayLabel = (dueISO) => {
  const d = new Date(`${dueISO}T00:00:00`);
  const days = Math.round((d - new Date(`${todayStr()}T00:00:00`)) / 864e5);
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  if (days > 1 && days < 7) return d.toLocaleDateString(undefined, { weekday: "long" });
  return `on ${d.toLocaleDateString(undefined, { month: "short", day: "numeric" })}`;
};

/** Opens the Quick Add dialog. `preset` may set courseId / due to seed state
 *  (e.g. opened from a specific course or calendar day). */
export function openQuickAdd(preset = {}) {
  const courses = Courses.list();
  if (!courses.length) { toast("Add a course first — Quick Add needs one to file under", "error"); return; }

  const st = {
    raw: "",
    courseIdx: Math.max(0, courses.findIndex((c) => c.id === preset.courseId)),
    type: "assignment", priority: "med", difficulty: 2, effort: 60,
    due: preset.due || addDays(1), time: "20:00",
    touched: {}, noteOpen: false,
  };

  const root = h("div", { class: "qa-overlay" });
  const close = () => { root.classList.remove("on"); setTimeout(() => root.remove(), 200); document.removeEventListener("keydown", onKey); };
  const onKey = (e) => {
    if (e.key === "Escape") close();
    else if ((e.metaKey || e.ctrlKey) && e.key === "Enter") { e.preventDefault(); submit(); }
  };
  document.addEventListener("keydown", onKey);
  root.addEventListener("mousedown", (e) => { if (e.target === root) close(); });

  const set = (key, value) => { st[key] = value; st.touched[key] = true; render(); };

  const submit = () => {
    const parsed = parseRaw(st.raw, courses);
    const merged = (key) => (st.touched[key] || parsed[key] === undefined) ? st[key] : parsed[key];
    const courseIdx = st.touched.courseIdx !== undefined ? st.courseIdx : (parsed.courseIdx ?? st.courseIdx);
    const course = courses[courseIdx] || courses[0];
    const type = merged("type"), priority = merged("priority"), due = merged("due"), time = merged("time");
    const effort = merged("duration") ?? st.effort;
    const title = st.raw.trim() || "Untitled";
    Assignments.add({
      title, courseId: course.id, type, due, time, priority,
      duration: type === "deadline" ? 0 : effort,
      // a to-do is an errand, not graded work — it carries no difficulty
      difficulty: type === "deadline" || type === "todo" ? 0 : st.difficulty,
      notes: noteInput?.value.trim() || "",
    });
    toast(type === "deadline" ? "Deadline added" : type === "todo" ? "To-do added" : "Assignment added");
    close();
    window.dispatchEvent(new Event("aeven:refresh"));
  };

  let noteInput = null;
  const card = h("div", { class: "qa-card", role: "dialog", "aria-label": "New assignment" });
  root.append(h("span", { class: "qa-backdrop" }), card);

  const render = () => {
    card.innerHTML = "";
    const parsed = parseRaw(st.raw, courses);
    const val = (key) => (st.touched[key] || parsed[key] === undefined) ? st[key] : parsed[key];
    const courseIdx = st.touched.courseIdx !== undefined ? st.courseIdx : (parsed.courseIdx ?? st.courseIdx);
    const type = val("type"), priority = val("priority"), due = val("due"), time = val("time"), effort = val("duration") ?? st.effort;
    const course = courses[courseIdx] || courses[0];
    const when = relDayLabel(due);

    /* ── parse-hint chips under the input ── */
    const parsedChips = [];
    if (parsed.courseIdx !== undefined) parsedChips.push(courses[parsed.courseIdx].name);
    if (parsed.due) parsedChips.push(`due ${relDayLabel(parsed.due)}`);
    if (parsed.time) parsedChips.push(parsed.time);
    if (parsed.duration) parsedChips.push(fmtEffort(parsed.duration));
    if (parsed.type) parsedChips.push(TYPES.find(([v]) => v === parsed.type)?.[1]);

    const rawInp = h("input", {
      class: "qa-input", type: "text", value: st.raw, autocomplete: "off",
      placeholder: "Essay intro for English 11, Friday 8pm, 1h",
    });
    rawInp.addEventListener("input", () => {
      st.raw = rawInp.value;
      const caret = rawInp.selectionStart;
      render();
      const freshInp = card.querySelector(".qa-input");
      freshInp?.focus();
      freshInp?.setSelectionRange(caret, caret);
    });
    rawInp.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submit(); } });

    const hintText = h("span", { class: "qa-hint-text" });
    const chipsWrap = h("span", { class: "qa-hint-chips" });
    const hintRow = h("div", { class: "qa-hint-row" }, hintText, chipsWrap);

    /* course chips */
    const courseWrap = h("div", { class: "qa-chipset" });
    courses.forEach((c, i) => {
      const on = i === courseIdx;
      const chip = h("button", { type: "button", class: "qa-chip" + (on ? " on" : ""), style: on ? `background:${c.color};color:#f9f4ed` : "" },
        h("span", { class: "qa-chip-dot", style: `background:${on ? "rgba(249,244,237,.85)" : c.color}` }), c.name);
      chip.addEventListener("click", () => set("courseIdx", i));
      courseWrap.append(chip);
    });

    /* type segmented */
    const typeWrap = h("div", { class: "qa-seg" });
    TYPES.forEach(([v, label]) => {
      const b = h("button", { type: "button", class: "qa-segbtn" + (v === type ? " on" : "") }, label);
      b.addEventListener("click", () => set("type", v));
      typeWrap.append(b);
    });

    /* day chips + date/time inputs */
    const weekendOff = (6 - new Date().getDay() + 7) % 7 || 6;
    const dayChipDefs = [["Today", addDays(0)], ["Tomorrow", addDays(1)], ["This weekend", addDays(weekendOff)]];
    const dayWrap = h("div", { class: "qa-daychips" });
    dayChipDefs.forEach(([label, v]) => {
      const chip = h("button", { type: "button", class: "qa-chip" + (v === due ? " on" : "") }, label);
      chip.addEventListener("click", () => set("due", v));
      dayWrap.append(chip);
    });
    const dateInp = h("input", { class: "qa-input qa-date", type: "date", value: due });
    dateInp.addEventListener("change", () => set("due", dateInp.value));
    const timeInp = h("input", { class: "qa-input qa-time", type: "time", value: time });
    timeInp.addEventListener("change", () => set("time", timeInp.value));

    /* effort chips */
    const effortWrap = h("div", { class: "qa-chipset" });
    EFFORTS.forEach((m) => {
      const chip = h("button", { type: "button", class: "qa-chip" + (m === effort ? " on" : "") }, fmtEffort(m));
      chip.addEventListener("click", () => set("duration", m));
      effortWrap.append(chip);
    });
    const effortNote = effort >= 90
      ? "Longer than a focus block — split it across two sittings."
      : `One focus block. It'll sit in your ${time < "12:00" ? "morning" : "evening"}.`;

    /* priority segmented */
    const prioWrap = h("div", { class: "qa-seg" });
    PRIORITIES.forEach(([v, label]) => {
      const b = h("button", { type: "button", class: "qa-segbtn" + (v === priority ? " on" : "") }, label);
      b.addEventListener("click", () => set("priority", v));
      prioWrap.append(b);
    });

    /* difficulty segmented (dot-weighted) */
    const diffWrap = h("div", { class: "qa-seg" });
    DIFFICULTIES.forEach(([n, label]) => {
      const b = h("button", { type: "button", class: "qa-segbtn qa-diffbtn" + (n === st.difficulty ? " on" : "") },
        h("span", { class: "qa-diffdots" }, [...Array(n)].map(() => h("i"))), label);
      b.addEventListener("click", () => { st.difficulty = n; render(); });
      diffWrap.append(b);
    });

    /* note (collapsed by default, template's "+ Add a note for future-you") */
    const noteSection = h("div", { class: "qa-note-section" });
    const renderNote = () => {
      noteSection.innerHTML = "";
      if (!st.noteOpen) {
        const btn = h("button", { type: "button", class: "qa-ghost" }, "+ Add a note for future-you");
        btn.addEventListener("click", () => { st.noteOpen = true; renderNote(); requestAnimationFrame(() => noteInput?.focus()); });
        noteSection.append(btn);
        return;
      }
      noteInput = h("textarea", { class: "qa-input qa-note", rows: "3", placeholder: "Anything future-you should know…" });
      noteSection.append(h("span", { class: "qa-lab" }, "Note"), noteInput);
    };
    renderNote();

    /* Aeven-read strip */
    const aevenRow = h("div", { class: "qa-aeven" },
      h("span", { class: "qa-aeven-orb", html: icon("spark", 14) }),
      h("p", { class: "qa-aeven-line" }, `That's ${fmtEffort(effort)} of ${course.name} due ${when}.`),
      h("button", { type: "button", class: "qa-ghost qa-aeven-btn" }, "Schedule it"));

    const submitBtn = h("button", { type: "button", class: "btn primary qa-submit" }, `Add to ${course.name}`);
    submitBtn.addEventListener("click", submit);
    const cancelBtn = h("button", { type: "button", class: "qa-ghost" }, "Cancel");
    cancelBtn.addEventListener("click", close);

    function renderChipsAndFields() {
      hintText.textContent = st.raw.trim()
        ? (parsedChips.filter(Boolean).length ? "Picked up" : "Type a course name, a day or a length and it fills the rest in")
        : "Write it the way you'd say it — the fields below follow along.";
      chipsWrap.innerHTML = "";
      parsedChips.filter(Boolean).forEach((label) => chipsWrap.append(h("span", { class: "qa-picked" }, label)));
    }

    card.append(
      h("div", { class: "qa-head" },
        h("div", null,
          h("span", { class: "qa-eyebrow" }, "Quick add"),
          h("h2", { class: "qa-title" }, "Something new to do.")),
        h("button", { type: "button", class: "qa-close", "aria-label": "Close", html: icon("x", 16), onClick: close })),
      h("div", { class: "qa-searchwrap" },
        h("span", { class: "qa-search-ico", html: icon("spark", 16) }),
        rawInp),
      hintRow,
      h("div", { class: "qa-grid" },
        h("div", null, h("span", { class: "qa-lab" }, "Course"), courseWrap),
        h("div", null, h("span", { class: "qa-lab" }, "Type"), typeWrap),
        h("div", null,
          h("span", { class: "qa-lab" }, "Due"),
          dayWrap,
          h("div", { class: "qa-daterow" }, dateInp, timeInp)),
        h("div", null,
          h("span", { class: "qa-lab" }, "How long it'll take"),
          effortWrap,
          h("p", { class: "qa-note-hint" }, effortNote)),
        h("div", null, h("span", { class: "qa-lab" }, "Priority"), prioWrap),
        h("div", null, h("span", { class: "qa-lab" }, "Difficulty"), diffWrap)),
      noteSection,
      aevenRow,
      h("div", { class: "qa-foot" },
        h("span", { class: "qa-kbd-hint" }, "⌘↵ to save · Esc to close"),
        h("div", { class: "qa-foot-btns" }, cancelBtn, submitBtn)));

    renderChipsAndFields();
  };

  render();
  document.body.append(root);
  requestAnimationFrame(() => { root.classList.add("on"); root.querySelector(".qa-input")?.focus(); });
}
