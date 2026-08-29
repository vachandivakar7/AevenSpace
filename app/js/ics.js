/** Minimal iCalendar (.ics) parser — enough to import a school district's
 *  academic calendar AND a student's LMS feed (Canvas, Schoology, Moodle…).
 *
 *  It reads two kinds of component:
 *    • VEVENT — dated things: assignments, quiz windows, school holidays.
 *    • VTODO  — checklist things: the To-Dos a student adds in the Canvas
 *               calendar ("＋ → My To Do"), Google Tasks, Outlook tasks.
 *      Canvas publishes some of those To-Dos as plain VEVENTs whose UID is
 *      `event-planner-note-…`, so both shapes are recognised (see isTodo()).
 *
 *  Returns:
 *    { calName, events: [...], todos: [...] }
 *  where every item is
 *    { title, start: "YYYY-MM-DD", end: "YYYY-MM-DD" (inclusive), time: "HH:MM"
 *      (local, "" when all-day), allDay, kind, todo, done, uid, desc, url,
 *      location, priority: "high"|"med"|"low"|"" } */

// ICS folds long lines by starting continuations with a space/tab — rejoin.
function unfold(text) {
  return text.replace(/\r\n/g, "\n").replace(/\n[ \t]/g, "");
}

/* RFC 5545 escapes commas, semicolons, backslashes and newlines inside every
 * TEXT value. Left as-is, a Canvas title like "Ch. 4\, 5 review" shows the
 * backslash to the student. */
function unesc(v) {
  return String(v == null ? "" : v)
    .replace(/\\([nN])|\\(.)/g, (_, nl, ch) => (nl ? "\n" : ch))
    .trim();
}

// Format a Date as a LOCAL "YYYY-MM-DD" (never UTC — toISOString would shift
// the day for anyone behind UTC).
function localYMD(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
const hhmm = (d) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;

// Parse an ICS date/date-time value → { date: local "YYYY-MM-DD", time: local
// "HH:MM" or "" }.
//   • All-day (VALUE=DATE, e.g. "20260902"): the date is timezone-less and
//     must NOT be shifted — return the literal calendar day, no time.
//   • Timed UTC (e.g. "20260903T045959Z"): LMS platforms emit due-times in
//     UTC. Convert to the viewer's local timezone before taking the date, so
//     an assignment due 11:59pm local lands on the correct local day (not the
//     next UTC day).
//   • Timed floating/local (e.g. "20260902T130000", no Z): treat the wall-clock
//     date and time as-is.
function toParts(val, allDay) {
  const s = String(val);
  const m = s.match(/(\d{4})-?(\d{2})-?(\d{2})(?:T(\d{2}):?(\d{2}):?(\d{2})?)?/);
  if (!m) return { date: "", time: "" };
  const [, y, mo, da, hh, mi, se] = m;
  const isUTC = /Z$/i.test(s);
  // All-day, or a timed value with no explicit UTC marker → keep the literal
  // calendar date (no timezone math that could shift the day).
  if (allDay || !hh) return { date: `${y}-${mo}-${da}`, time: "" };
  if (!isUTC) return { date: `${y}-${mo}-${da}`, time: `${hh}:${mi}` };
  // Timed UTC → convert to the viewer's local date and clock time.
  const d = new Date(Date.UTC(+y, +mo - 1, +da, +hh, +mi, +(se || 0)));
  if (isNaN(d)) return { date: `${y}-${mo}-${da}`, time: `${hh}:${mi}` };
  return { date: localYMD(d), time: hhmm(d) };
}

// day before a date string (ICS DTEND for all-day events is exclusive)
function prevDay(ds) {
  const d = new Date(ds + "T00:00:00");
  d.setDate(d.getDate() - 1);
  return localYMD(d);
}

// classify an event by its title so the calendar can tint days sensibly
function classify(title) {
  const t = title.toLowerCase();
  if (/no school|closed|holiday|break|recess|vacation|day off|non-?student|staff/.test(t)) return "off";
  if (/exam|final|midterm|assessment|testing|regents|ap exam/.test(t)) return "exam";
  if (/early|half day|dismissal|minimum/.test(t)) return "early";
  if (/first day|last day|start|end of|graduation|orientation/.test(t)) return "term";
  return "event";
}

/* Is this component one of the student's own To-Dos rather than a dated
 * event? Three signals, any of which is enough:
 *   1. It is a real VTODO component (the spec's answer).
 *   2. Canvas planner notes — the To-Dos added from the Canvas calendar —
 *      ride the feed as VEVENTs with a `…planner-note…` / `…planner_note…`
 *      UID. That UID is the only thing that distinguishes them from an
 *      assignment, so it is what we key on.
 *   3. The publisher tagged it CATEGORIES:TODO (Schoology, some Moodle
 *      builds) or "To Do". */
function isTodo(component, uid, categories) {
  if (component === "VTODO") return true;
  if (/planner[-_]?note/i.test(uid || "")) return true;
  return /(^|[,;\s])to[-_ ]?do(s)?([,;\s]|$)/i.test(categories || "");
}

/* ICS PRIORITY is 1 (highest) … 9 (lowest); 0/absent means "unset". Map it
 * onto the app's three levels so an urgent Canvas To-Do stays urgent. */
function toPriority(raw) {
  const n = parseInt(raw, 10);
  if (!n || isNaN(n)) return "";
  if (n <= 4) return "high";
  if (n === 5) return "med";
  return "low";
}

/** Parse .ics text → { events, todos, calName }. Never throws; returns empty
 *  lists on garbage. */
export function parseICS(text) {
  const events = [];
  const todos = [];
  let calName = "";
  try {
    const lines = unfold(String(text || "")).split("\n");
    let cur = null;        // the VEVENT/VTODO being built
    let component = "";    // "VEVENT" | "VTODO"
    let nested = 0;        // depth inside VALARM etc. — their properties are not ours

    for (const raw of lines) {
      const line = raw.trim();
      if (!line) continue;
      const ci = line.indexOf(":");
      if (ci === -1) continue;
      const keyPart = line.slice(0, ci);      // e.g. DTSTART;VALUE=DATE
      const value = line.slice(ci + 1);
      const key = keyPart.split(";")[0].toUpperCase();
      const upperVal = value.trim().toUpperCase();

      if (key === "BEGIN" && (upperVal === "VEVENT" || upperVal === "VTODO")) {
        cur = { title: "", start: "", end: "", time: "", allDay: false, uid: "", desc: "", url: "", location: "", status: "", percent: -1, completed: false, categories: "", priority: "" };
        component = upperVal;
        nested = 0;
        continue;
      }
      if (key === "END" && (upperVal === "VEVENT" || upperVal === "VTODO")) {
        if (cur && cur.title && cur.start) {
          if (!cur.end) cur.end = cur.start;
          const todo = isTodo(component, cur.uid, cur.categories);
          const done = todo && (cur.completed || cur.percent === 100 || /^(COMPLETED|CANCELLED)$/i.test(cur.status));
          const item = {
            title: cur.title, start: cur.start, end: cur.end, time: cur.time, allDay: cur.allDay,
            kind: todo ? "todo" : classify(cur.title),
            todo, done,
            uid: cur.uid, desc: cur.desc, url: cur.url, location: cur.location,
            priority: toPriority(cur.priority),
          };
          (todo ? todos : events).push(item);
        }
        cur = null; component = ""; nested = 0;
        continue;
      }
      // A VALARM (or any other sub-component) carries its own SUMMARY and
      // DESCRIPTION. Skipping its body keeps "Reminder" from overwriting the
      // assignment's real title.
      if (cur && key === "BEGIN") { nested++; continue; }
      if (cur && key === "END") { nested = Math.max(0, nested - 1); continue; }

      if (!cur) { if (key === "X-WR-CALNAME") calName = unesc(value); continue; }
      if (nested) continue;

      if (key === "SUMMARY") cur.title = unesc(value);
      else if (key === "UID") cur.uid = value.trim();
      else if (key === "DESCRIPTION") cur.desc = unesc(value);
      else if (key === "URL") cur.url = value.trim();
      else if (key === "LOCATION") cur.location = unesc(value);
      else if (key === "STATUS") cur.status = value.trim();
      else if (key === "CATEGORIES") cur.categories = unesc(value);
      else if (key === "PRIORITY") cur.priority = value.trim();
      else if (key === "COMPLETED") cur.completed = true;
      else if (key === "PERCENT-COMPLETE") cur.percent = parseInt(value, 10);
      else if (key === "DTSTART" || key === "DUE") {
        // A VTODO's deadline is DUE; DTSTART is when you may begin it. DUE
        // wins so a to-do lands on the day it is actually owed.
        if (key === "DTSTART" && cur.start && component === "VTODO") continue;
        const allDay = /VALUE=DATE(?!-TIME)/i.test(keyPart) || !/T/.test(value);
        cur.allDay = allDay;
        const { date, time } = toParts(value, allDay);
        cur.start = date;
        cur.time = time;
      } else if (key === "DTEND") {
        const allDay = /VALUE=DATE(?!-TIME)/i.test(keyPart) || !/T/.test(value);
        let end = toParts(value, allDay).date;
        // all-day DTEND is exclusive per spec → step back one day to inclusive
        if (allDay && end) end = prevDay(end);
        cur.end = end;
      }
    }
  } catch (e) {
    console.warn("[ics] parse failed:", e);
    return { events: [], todos: [], calName: "" };
  }
  return { events, todos, calName };
}
