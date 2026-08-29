/** Paste importer — the route for a locked-down school.
 *
 *  Some districts turn off Canvas access tokens AND personal calendar events,
 *  which leaves a student's own To-Dos unreachable by any API or feed: Canvas
 *  keeps them as planner notes and publishes them nowhere. But the student can
 *  still SEE them. So they select the list, copy it, and paste it here.
 *
 *  Each line becomes one to-do. The parser strips the things a pasted list
 *  carries — bullets, checkboxes, "Due:" labels, dates, times — off the front
 *  and back of the line so the title reads like a title, and turns what it
 *  removed into real fields. Everything it understands is shown in a preview
 *  before anything is saved, and each row can be dropped from the batch.
 *
 *  Nothing here talks to a network. It is deliberately dumb text handling,
 *  which is exactly why no school setting can switch it off. */
import { Courses, todayStr, addDaysStr } from "./store.js";
import { h, icon, iconEl, openModal, closeModal, toast } from "./ui.js";
import { importItems } from "./lmsImport.js";

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const DOWS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

const pad = (n) => String(n).padStart(2, "0");
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/* A bare "Sep 5" or "9/5" has no year. Read it as the next such date rather
 * than one in the past — a pasted list is about what's coming. */
function resolveMonthDay(month, day) {
  const now = new Date();
  let y = now.getFullYear();
  const t = todayStr();
  if (`${y}-${pad(month + 1)}-${pad(day)}` < t) y += 1;
  const d = new Date(y, month, day);
  return isNaN(d) ? "" : ymd(d);
}

function nextWeekday(idx) {
  const now = new Date();
  const delta = (idx - now.getDay() + 7) % 7 || 7; // "friday" on a Friday means next Friday
  return addDaysStr(delta);
}

/* Pull a date out of the line, returning the date and the line with the words
 * that produced it removed. Ordered most-specific first so "2026-09-05" is not
 * half-eaten by the numeric-date rule. */
function extractDate(line) {
  const tries = [
    // 2026-09-05
    [/\b(\d{4})-(\d{2})-(\d{2})\b/, (m) => `${m[1]}-${m[2]}-${m[3]}`],
    // Sep 5 / September 5th / 5 Sep
    [new RegExp(`\\b(${MONTHS.join("|")})[a-z]*\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`, "i"),
      (m) => resolveMonthDay(MONTHS.indexOf(m[1].toLowerCase().slice(0, 3)), +m[2])],
    [new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(${MONTHS.join("|")})[a-z]*\\.?\\b`, "i"),
      (m) => resolveMonthDay(MONTHS.indexOf(m[2].toLowerCase().slice(0, 3)), +m[1])],
    // 9/5 or 9-5 (US month/day, which is what a school list uses)
    [/\b(\d{1,2})[/](\d{1,2})(?:[/](\d{2,4}))?\b/, (m) => {
      const mo = +m[1] - 1, da = +m[2];
      if (mo < 0 || mo > 11 || da < 1 || da > 31) return "";
      if (!m[3]) return resolveMonthDay(mo, da);
      const y = m[3].length === 2 ? 2000 + +m[3] : +m[3];
      return ymd(new Date(y, mo, da));
    }],
    [/\btoday\b/i, () => todayStr()],
    [/\btomorrow\b/i, () => addDaysStr(1)],
    [/\bnext week\b/i, () => addDaysStr(7)],
    [/\bin (\d{1,2}) days?\b/i, (m) => addDaysStr(+m[1])],
    // next friday / friday / fri
    [new RegExp(`\\b(?:next\\s+)?(${DOWS.join("|")}|mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)\\b`, "i"), (m) => {
      const w = m[1].toLowerCase();
      const idx = DOWS.findIndex((d) => d.startsWith(w.slice(0, 3)));
      return idx === -1 ? "" : nextWeekday(idx);
    }],
  ];
  for (const [re, toDate] of tries) {
    const m = line.match(re);
    if (!m) continue;
    const due = toDate(m);
    if (!due) continue;
    return { due, rest: line.slice(0, m.index) + line.slice(m.index + m[0].length) };
  }
  return { due: "", rest: line };
}

function extractTime(line) {
  const m = line.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i) || line.match(/\b(\d{1,2}):(\d{2})\b/);
  if (!m) return { time: "", rest: line };
  let hr = +m[1];
  const min = m[2] || "00";
  const ap = (m[3] || "").toLowerCase();
  if (ap === "pm" && hr < 12) hr += 12;
  if (ap === "am" && hr === 12) hr = 0;
  if (hr > 23) return { time: "", rest: line };
  return { time: `${pad(hr)}:${min}`, rest: line.slice(0, m.index) + line.slice(m.index + m[0].length) };
}

/** Parse one pasted line into an importable item, or null if there's nothing
 *  left once the decoration is stripped. */
export function parseLine(raw, courses = []) {
  let line = String(raw || "").trim();
  if (!line) return null;

  // "- ", "* ", "• ", "1. ", "2) "
  line = line.replace(/^\s*(?:[-*•‣·—–]|\d{1,2}[.)])\s+/, "");
  // "[ ] " / "[x] " — a ticked box means it's already finished
  let done = false;
  const box = line.match(/^\[\s*([xX✓])?\s*\]\s*/);
  if (box) { done = !!box[1]; line = line.slice(box[0].length); }

  // "!" / "!!" / "urgent" raise the priority
  let priority = "";
  if (/\bmust\b|\burgent\b|\basap\b|!!/i.test(line) || /(^|\s)!(\s|$)/.test(line)) priority = "high";
  line = line.replace(/\s*!+\s*$/, " ").replace(/\b(urgent|asap)\b/gi, " ");

  // A leading "Bio:" or "Biology -" that names a real course files it there.
  let course = "";
  const lead = line.match(/^\s*([^:—–-]{2,30})\s*[:—–-]\s+/);
  if (lead) {
    const key = lead[1].trim().toLowerCase();
    const hit = courses.find((c) => c.name.toLowerCase() === key || (c.code || "").toLowerCase() === key);
    if (hit) { course = hit.name; line = line.slice(lead[0].length); }
  }

  // Canvas and most exports label the date; the label itself is noise.
  line = line.replace(/\b(due|due date|by|deadline)\s*[:\-–—]?\s*/gi, " ");

  const d = extractDate(line); line = d.rest;
  const t = extractTime(line); line = t.rest;

  // Whatever produced a field left a hole — close it up.
  const title = line
    .replace(/\s*[([{]\s*[)\]}]\s*/g, " ")            // emptied "( )" brackets
    .replace(/\s{2,}/g, " ")
    // "…test at 4:30pm" loses the time and is left pointing at nothing
    .replace(/\s+(?:at|by|on|before|@|due)\s*$/i, "")
    .replace(/[\s,;·|]*[-–—:]\s*$/, "")                // trailing " —" / " -" / " :"
    .replace(/^[\s,;·|]*[-–—:]\s*/, "")                // and the same at the front
    .replace(/\s*,\s*$/, "")
    .trim();
  if (!title) return null;

  return {
    title: title.slice(0, 90),
    course,
    due: d.due,
    time: t.time,
    kind: /\b(exam|midterm|final|quiz|test)\b/i.test(title) ? "assignment" : "todo",
    done,
    priority,
  };
}

export function parseList(text, courses = []) {
  return String(text || "")
    .split(/\r?\n/)
    .map((l) => parseLine(l, courses))
    .filter(Boolean);
}

/** The dialog. `onDone` runs after a successful import so the caller can
 *  repaint whatever list it is showing. */
export function openPasteImport(onDone = null) {
  const courses = Courses.list();
  const area = h("textarea", {
    class: "input", rows: 7, spellcheck: "false",
    placeholder: "Read chapter 3 — Friday\n[ ] Email Ms. Reyes about the make-up lab 9/5 3pm\nBio: lab safety quiz Sep 8\nBuy poster board tomorrow",
    style: "resize:vertical;min-height:150px;font-size:0.86rem;line-height:1.6",
  });
  const preview = h("div", { class: "pi-preview" });
  const summary = h("p", { class: "int-help", style: "margin:0" });
  const dropped = new Set();   // indices the student has removed from the batch

  let rows = [];
  const paint = () => {
    rows = parseList(area.value, courses);
    preview.innerHTML = "";
    if (!rows.length) {
      summary.textContent = "Paste your list above — one to-do per line.";
      preview.append(h("p", { class: "pi-empty" }, "Nothing to import yet."));
      return;
    }
    const keeping = rows.filter((_, i) => !dropped.has(i));
    const dated = keeping.filter((r) => r.due).length;
    summary.textContent = `${keeping.length} to-do${keeping.length === 1 ? "" : "s"} ready · ${dated} with a date`;
    rows.forEach((r, i) => {
      const off = dropped.has(i);
      const row = h("div", { class: "pi-row" + (off ? " off" : "") },
        h("button", {
          class: "pi-x", type: "button", title: off ? "Put back" : "Leave this one out",
          html: icon(off ? "plus" : "x", 12, 2.6),
          onClick: () => { off ? dropped.delete(i) : dropped.add(i); paint(); },
        }),
        h("span", { class: "pi-title" }, r.title),
        r.course ? h("span", { class: "pi-tag" }, r.course) : null,
        r.done ? h("span", { class: "pi-tag" }, "done") : null,
        r.priority === "high" ? h("span", { class: "pi-tag" }, "high") : null,
        h("span", { class: "pi-when" }, r.due ? (r.time ? `${r.due} · ${r.time}` : r.due) : "no date"));
      preview.append(row);
    });
  };
  area.addEventListener("input", paint);

  const btn = h("button", { class: "btn primary" }, iconEl("plus", 13), "Add to my work");
  btn.addEventListener("click", () => {
    const keep = rows.filter((_, i) => !dropped.has(i));
    if (!keep.length) { toast("Nothing to import — paste a list first", "error"); return; }
    const { added, skipped } = importItems(keep, "Pasted list");
    closeModal();
    toast(added
      ? `${added} added${skipped ? `, ${skipped} already on your list` : ""}`
      : "Everything on that list was already here");
    onDone?.();
  });

  openModal({
    title: "Paste a list",
    wide: true,
    body: h("div", { class: "stack", style: "gap:0.8rem" },
      h("p", { class: "int-help" }, "One item per line. Bullets, ", h("b", null, "[ ]"), " checkboxes and “Due:” labels are stripped, and dates like ", h("b", null, "Friday"), ", ", h("b", null, "9/5"), ", ", h("b", null, "Sep 8"), " or ", h("b", null, "tomorrow"), " become real due dates."),
      h("p", { class: "int-help", style: "background:var(--acc-glow);border-radius:10px;padding:0.6rem 0.8rem;font-size:0.78rem" }, "Made for locked-down schools: if your Canvas blocks access tokens and calendar events, select your To-Do list in Canvas, copy it, and paste it here. Nothing leaves this device."),
      area,
      summary,
      preview),
    footer: [h("button", { class: "btn", onClick: () => closeModal() }, "Cancel"), btn],
  });
  paint();
  setTimeout(() => area.focus(), 80);
}
