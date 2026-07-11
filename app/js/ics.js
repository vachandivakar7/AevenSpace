/** Minimal iCalendar (.ics) parser — enough to import a school district's
 *  academic calendar: pulls VEVENTs with their SUMMARY and DTSTART/DTEND.
 *  Handles all-day (VALUE=DATE) and timed events, line unfolding, and the
 *  common ";TZID=…"/parameter noise. Returns events as:
 *    { title, start: "YYYY-MM-DD", end: "YYYY-MM-DD" (inclusive), allDay, kind } */

// ICS folds long lines by starting continuations with a space/tab — rejoin.
function unfold(text) {
  return text.replace(/\r\n/g, "\n").replace(/\n[ \t]/g, "");
}

// "20260902" or "2026-09-02" or "20260902T130000Z" → "YYYY-MM-DD"
function toDate(val) {
  const m = String(val).match(/(\d{4})-?(\d{2})-?(\d{2})/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : "";
}

// day before a date string (ICS DTEND for all-day events is exclusive)
function prevDay(ds) {
  const d = new Date(ds + "T00:00:00");
  d.setDate(d.getDate() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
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

/** Parse .ics text → array of events. Never throws; returns [] on garbage. */
export function parseICS(text) {
  const events = [];
  let calName = "";
  try {
    const lines = unfold(text).split("\n");
    let cur = null;
    for (const raw of lines) {
      const line = raw.trim();
      if (!line) continue;
      const ci = line.indexOf(":");
      if (ci === -1) continue;
      const keyPart = line.slice(0, ci);      // e.g. DTSTART;VALUE=DATE
      const value = line.slice(ci + 1);
      const key = keyPart.split(";")[0].toUpperCase();

      if (key === "X-WR-CALNAME") calName = value.trim();
      else if (line === "BEGIN:VEVENT") cur = { title: "", start: "", end: "", allDay: false };
      else if (line === "END:VEVENT") {
        if (cur && cur.title && cur.start) {
          if (!cur.end) cur.end = cur.start;
          cur.kind = classify(cur.title);
          events.push(cur);
        }
        cur = null;
      } else if (cur) {
        if (key === "SUMMARY") cur.title = value.trim();
        else if (key === "DTSTART") {
          cur.start = toDate(value);
          cur.allDay = /VALUE=DATE/i.test(keyPart) || !/T/.test(value);
        } else if (key === "DTEND") {
          let end = toDate(value);
          // all-day DTEND is exclusive per spec → step back one day to inclusive
          if ((/VALUE=DATE/i.test(keyPart) || !/T/.test(value)) && end) end = prevDay(end);
          cur.end = end;
        }
      }
    }
  } catch (e) {
    console.warn("[ics] parse failed:", e);
    return { events: [], calName: "" };
  }
  return { events, calName };
}
