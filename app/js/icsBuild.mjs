/** Build an iCalendar document from a student's plan.
 *
 *  The mirror of ics.js (which parses feeds coming IN). This writes the feed
 *  going OUT — deadlines, study blocks and breaks as a calendar any app can
 *  read: Apple Calendar, Google Calendar, Outlook.
 *
 *  Pure and dependency-free on purpose: the same function backs the in-browser
 *  "Download .ics" button and the server endpoint at /api/feed, so a
 *  subscription and a downloaded file can never drift apart.
 */

/* RFC 5545 escaping: backslash first, or it double-escapes what follows. */
function esc(s) {
  return String(s == null ? "" : s)
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r?\n/g, "\\n");
}

/* Lines longer than 75 octets must be folded, continued with a leading space.
 * Measured in UTF-8 bytes rather than characters — a line of accented text can
 * pass a character check and still break a strict parser. */
function fold(line) {
  const enc = new TextEncoder();
  if (enc.encode(line).length <= 75) return line;
  const out = [];
  let cur = "";
  for (const ch of line) {                     // by code point, never splitting one
    const next = cur + ch;
    const limit = out.length === 0 ? 75 : 74;  // continuations lose one to the space
    if (enc.encode(next).length > limit) { out.push(cur); cur = ch; }
    else cur = next;
  }
  if (cur) out.push(cur);
  return out.join("\r\n ");
}

const pad = (n) => String(n).padStart(2, "0");

/* All-day values are a bare date; DTSTART;VALUE=DATE:20260810 */
const dateOnly = (ymd) => String(ymd || "").replace(/-/g, "");

/* A local wall-clock date + "HH:MM" as a UTC stamp. Times are converted rather
 * than written floating, so a block at 4pm shows at 4pm for the person who
 * scheduled it regardless of the viewing device's timezone. */
function utcStamp(ymd, hm) {
  const [y, m, d] = String(ymd).split("-").map(Number);
  let hh = 0, mm = 0;
  const t = /^(\d{1,2}):(\d{2})/.exec(hm || "");
  if (t) { hh = Number(t[1]); mm = Number(t[2]); }
  const local = new Date(y, (m || 1) - 1, d || 1, hh, mm, 0, 0);
  return `${local.getUTCFullYear()}${pad(local.getUTCMonth() + 1)}${pad(local.getUTCDate())}T${pad(local.getUTCHours())}${pad(local.getUTCMinutes())}00Z`;
}

function addMinutes(ymd, hm, mins) {
  const [y, m, d] = String(ymd).split("-").map(Number);
  let hh = 0, mm = 0;
  const t = /^(\d{1,2}):(\d{2})/.exec(hm || "");
  if (t) { hh = Number(t[1]); mm = Number(t[2]); }
  const dt = new Date(y, (m || 1) - 1, d || 1, hh, mm + (mins || 0), 0, 0);
  return {
    date: `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`,
    time: `${pad(dt.getHours())}:${pad(dt.getMinutes())}`,
  };
}

/* A stable UID per item. Calendar apps key updates off this: same UID means
 * "the same event, changed" rather than a second copy appearing beside it. */
const uidFor = (kind, id) => `${kind}-${id}@aevenspace.org`;

/**
 * @param {object}   data           { assignments, courses }
 * @param {object}   opts           { blocks, deadlines, breaks, name, now }
 * @returns {string} an iCalendar document
 */
export function buildICS(data, opts = {}) {
  const assignments = data.assignments || [];
  const courses = data.courses || [];
  const want = {
    blocks: opts.blocks !== false,
    deadlines: opts.deadlines !== false,
    breaks: !!opts.breaks,
  };
  const courseName = new Map(courses.map((c) => [c.id, c.name]));
  const stamp = utcStamp(
    (opts.now || new Date()).toISOString().slice(0, 10),
    (opts.now || new Date()).toTimeString().slice(0, 5)
  );

  const L = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//AevenSpace//Plan Feed//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${esc(opts.name || "AevenSpace")}`,
    "X-WR-CALDESC:Deadlines and study blocks from AevenSpace",
    // Hint to subscribers not to hammer the feed. Apple honours this; others
    // use their own schedule regardless.
    "X-PUBLISHED-TTL:PT1H",
    "REFRESH-INTERVAL;VALUE=DURATION:PT1H",
  ];

  for (const a of assignments) {
    if (!a || !a.due || !a.title) continue;
    if (a.status === "done") continue;          // finished work is not upcoming

    const timed = !!a.time;
    const isBlock = timed;                      // a time on it means it is scheduled
    if (isBlock && !want.blocks) continue;
    if (!isBlock && !want.deadlines) continue;

    const course = courseName.get(a.courseId) || "";
    const ev = ["BEGIN:VEVENT", `UID:${uidFor("a", a.id)}`, `DTSTAMP:${stamp}`];

    if (timed) {
      const end = addMinutes(a.due, a.time, a.duration || 60);
      ev.push(`DTSTART:${utcStamp(a.due, a.time)}`);
      ev.push(`DTEND:${utcStamp(end.date, end.time)}`);
    } else {
      // All-day. DTEND is exclusive in iCalendar, so it must be the NEXT day —
      // using the same date makes a zero-length event that some apps hide.
      const next = addMinutes(a.due, "00:00", 24 * 60);
      ev.push(`DTSTART;VALUE=DATE:${dateOnly(a.due)}`);
      ev.push(`DTEND;VALUE=DATE:${dateOnly(next.date)}`);
    }

    ev.push(`SUMMARY:${esc(course ? `${a.title} [${course}]` : a.title)}`);
    const desc = [a.notes, course && `Course: ${course}`, "From AevenSpace"].filter(Boolean).join("\n");
    ev.push(`DESCRIPTION:${esc(desc)}`);
    if (a.type === "exam") ev.push("CATEGORIES:Exam");
    ev.push("END:VEVENT");
    L.push(...ev);
  }

  if (want.breaks) {
    for (const b of data.breaks || []) {
      if (!b || !b.date || !b.time) continue;
      const end = addMinutes(b.date, b.time, b.minutes || 15);
      L.push(
        "BEGIN:VEVENT",
        `UID:${uidFor("b", b.id || `${b.date}${b.time}`)}`,
        `DTSTAMP:${stamp}`,
        `DTSTART:${utcStamp(b.date, b.time)}`,
        `DTEND:${utcStamp(end.date, end.time)}`,
        `SUMMARY:${esc(b.title || "Break")}`,
        "DESCRIPTION:From AevenSpace",
        "END:VEVENT"
      );
    }
  }

  L.push("END:VCALENDAR");
  // CRLF is required by RFC 5545; some parsers reject bare LF.
  return L.map(fold).join("\r\n") + "\r\n";
}
