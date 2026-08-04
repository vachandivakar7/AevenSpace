/** Google Calendar API client — the two-way half of the integration.
 *
 *  IN   listUpcoming()  — events from the user's calendars, normalized into the
 *                         same { title, course, due, points } shape every other
 *                         importer produces, so it flows through importItems().
 *  OUT  pushBlocks()    — AevenSpace study blocks written onto a dedicated
 *                         "AevenSpace" calendar, so they appear on the user's
 *                         phone alongside everything else.
 *
 *  Everything runs browser→Google directly; the Calendar API sends CORS headers
 *  for Bearer-authorized requests, so no relay is involved.
 */
import { accessToken } from "./googleAuth.js";
import { S, save } from "./store.js";

const BASE = "https://www.googleapis.com/calendar/v3";

async function api(path, { method = "GET", body, params } = {}) {
  const token = await accessToken();
  const qs = params ? `?${new URLSearchParams(params)}` : "";
  let r;
  try {
    r = await fetch(`${BASE}${path}${qs}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch { throw new Error("Couldn't reach Google Calendar — are you online?"); }

  if (r.status === 204) return null;
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const msg = data.error?.message || `Google Calendar error ${r.status}`;
    if (r.status === 401) throw new Error("Google sign-in expired — connect again");
    if (r.status === 403 && /insufficient/i.test(msg)) {
      throw new Error("AevenSpace wasn't granted calendar access — disconnect and connect again, ticking the calendar permission");
    }
    throw new Error(msg);
  }
  return data;
}

/* ── settings slot ── */
function slot() {
  if (!S.integrations) S.integrations = {};
  if (!S.integrations.gcal) S.integrations.gcal = {};
  return S.integrations.gcal;
}

/* ═══════════════ IN — import events as assignments ═══════════════ */

export async function listCalendars() {
  const data = await api("/users/me/calendarList", { params: { maxResults: 250, minAccessRole: "reader" } });
  return (data.items || []).map((c) => ({
    id: c.id,
    name: c.summaryOverride || c.summary || c.id,
    primary: !!c.primary,
    // Classroom publishes coursework to calendars named "<Class name>" owned by
    // classroom.google.com — worth surfacing separately in the picker.
    classroom: /classroom\.google\.com$/i.test(c.id || ""),
  }));
}

const pad = (n) => String(n).padStart(2, "0");
const localDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/* A Google event's date, in the viewer's local timezone.
 *
 * Two distinct shapes, and conflating them is the classic day-shift bug (the
 * same one the .ics importer had):
 *   • start.date     — all-day. A literal calendar day with no timezone. Must
 *                      be taken as-is; running it through Date() would parse it
 *                      as UTC midnight and shift it a day back for anyone west
 *                      of UTC.
 *   • start.dateTime — a real instant (RFC3339, with offset). Must be converted
 *                      to the viewer's LOCAL day, so an 11pm-UTC deadline shows
 *                      on the right local date. */
function eventDate(ev) {
  const s = ev.start || {};
  if (s.date) return s.date;
  if (s.dateTime) {
    const d = new Date(s.dateTime);
    return isNaN(d) ? null : localDate(d);
  }
  return null;
}

export async function listUpcoming(calendarIds, daysAhead = 120) {
  const ids = calendarIds?.length ? calendarIds : ["primary"];
  const now = new Date();
  const timeMin = new Date(now.getTime() - 24 * 3600 * 1000).toISOString(); // include today
  const timeMax = new Date(now.getTime() + daysAhead * 24 * 3600 * 1000).toISOString();

  const perCal = await Promise.all(ids.map(async (id) => {
    try {
      const out = [];
      let pageToken;
      // singleEvents expands recurring series into individual dated instances —
      // without it a weekly class returns one event with an RRULE we'd have to
      // expand ourselves.
      for (let i = 0; i < 5; i++) {
        const data = await api(`/calendars/${encodeURIComponent(id)}/events`, {
          params: {
            timeMin, timeMax,
            singleEvents: "true",
            orderBy: "startTime",
            maxResults: "250",
            ...(pageToken ? { pageToken } : {}),
          },
        });
        out.push(...(data.items || []).map((ev) => ({ ev, calName: data.summary || "" })));
        pageToken = data.nextPageToken;
        if (!pageToken) break;
      }
      return out;
    } catch {
      return []; // one unreadable calendar shouldn't fail the whole sync
    }
  }));

  const today = localDate(new Date());
  return perCal.flat()
    .filter(({ ev }) => ev.status !== "cancelled" && ev.summary)
    .map(({ ev, calName }) => {
      const due = eventDate(ev);
      // Classroom titles its events "Assignment name (Class name)"; Canvas and
      // Schoology use "Assignment name [Course name]". Pull either out so items
      // land in their real course instead of a catch-all.
      const m = ev.summary.match(/^(.*?)\s*[[(]([^\])]+)[\])]\s*$/);
      return {
        title: (m ? m[1] : ev.summary).trim(),
        course: (m ? m[2] : calName || "Google Calendar").trim(),
        due,
        gcalId: ev.id,
      };
    })
    .filter((it) => it.title && (!it.due || it.due >= today));
}

/* ═══════════════ OUT — push study blocks to Google ═══════════════ */

const AEVEN_CAL_NAME = "AevenSpace";

/* Find (or create once) the dedicated calendar we write to. Keeping our events
 * off the user's primary calendar means "clear what AevenSpace put here" is
 * always safe, and they can hide our blocks with one toggle in Google. */
export async function ensureAevenCalendar() {
  const s = slot();
  if (s.pushCalendarId) {
    // Verify it still exists — users delete calendars, and a stale id would
    // make every push fail with a confusing 404.
    try {
      await api(`/calendars/${encodeURIComponent(s.pushCalendarId)}`);
      return s.pushCalendarId;
    } catch { delete s.pushCalendarId; }
  }
  const existing = (await listCalendars()).find((c) => c.name === AEVEN_CAL_NAME);
  if (existing) { s.pushCalendarId = existing.id; save(); return existing.id; }

  const made = await api("/calendars", {
    method: "POST",
    body: { summary: AEVEN_CAL_NAME, description: "Study blocks and deadlines scheduled by AevenSpace.", timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone },
  });
  s.pushCalendarId = made.id;
  save();
  return made.id;
}

/* Turn "3:55" / "15:55" plus a date into an RFC3339 local timestamp. Google
 * pairs it with an explicit timeZone so DST is Google's problem, not ours. */
function rfc3339(dateStr, timeStr, addMinutes = 0) {
  const m = String(timeStr || "").match(/^(\d{1,2}):(\d{2})\s*(am|pm)?$/i);
  if (!m) return null;
  let hh = Number(m[1]);
  const mm = Number(m[2]);
  const ap = (m[3] || "").toLowerCase();
  if (ap === "pm" && hh !== 12) hh += 12;
  if (ap === "am" && hh === 12) hh = 0;
  // A bare "3:55" in a school-day plan means the afternoon.
  if (!ap && hh < 7) hh += 12;
  const d = new Date(`${dateStr}T00:00:00`);
  d.setHours(hh, mm + addMinutes, 0, 0);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:00`;
}

/* A stable, collision-resistant Google event id for one block.
 *
 * Google requires base32hex — digits 0-9 and letters a-v only, 5–1024 chars.
 * Simply lower-casing the title and dropping the rest isn't enough: letters
 * w/x/y/z are outside the alphabet, and titles longer than the cap share a
 * prefix. Folding those away would make two different blocks collide, and a
 * collision here doesn't error — it silently overwrites the other block.
 *
 * So the readable part is truncated hard, and a 32-bit FNV-1a hash of the FULL
 * key is appended. Same block → same id (idempotent re-push); different block →
 * different id, even when the visible prefix matches. */
function eventId(dateStr, time, title) {
  const key = `${dateStr}|${time}|${title}`;
  let hash = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  const readable = `aeven${dateStr}${time}${title}`
    .toLowerCase().replace(/[^a-v0-9]/g, "").slice(0, 60);
  // base32 (0-9 a-v) is exactly what toString(32) emits — no remapping needed.
  return `${readable}${hash.toString(32)}`;
}

/* Push a day's blocks. Idempotent: every event carries a deterministic id
 * derived from the block, so re-pushing updates in place instead of piling up
 * duplicates every time the user presses Sync.
 *
 * `blocks` is [{ time, title, sub, minutes }] — the shape Today's Plan builds. */
export async function pushBlocks(blocks, dateStr, { minutes = 45 } = {}) {
  const calId = await ensureAevenCalendar();
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  let written = 0, failed = 0;

  for (const b of blocks) {
    const start = rfc3339(dateStr, b.time);
    if (!start) { failed++; continue; }
    const end = rfc3339(dateStr, b.time, b.minutes || minutes);

    const id = eventId(dateStr, b.time, b.title);

    const body = {
      id,
      summary: b.title,
      description: [b.sub, "Scheduled by AevenSpace"].filter(Boolean).join("\n\n"),
      start: { dateTime: start, timeZone: tz },
      end: { dateTime: end, timeZone: tz },
      source: { title: "AevenSpace", url: location.origin },
    };

    try {
      // Insert first; if that id already exists Google returns 409, so update.
      await api(`/calendars/${encodeURIComponent(calId)}/events`, { method: "POST", body });
      written++;
    } catch (e) {
      if (/already exists|duplicate|409/i.test(e.message)) {
        try {
          await api(`/calendars/${encodeURIComponent(calId)}/events/${id}`, { method: "PUT", body });
          written++;
        } catch { failed++; }
      } else { failed++; }
    }
  }
  slot().lastPush = Date.now();
  save();
  return { written, failed };
}

/* Remove everything AevenSpace wrote for a date — used when a plan is
 * regenerated so yesterday's abandoned blocks don't linger on the phone. */
export async function clearPushedFor(dateStr) {
  const calId = slot().pushCalendarId;
  if (!calId) return 0;
  const data = await api(`/calendars/${encodeURIComponent(calId)}/events`, {
    params: {
      timeMin: `${dateStr}T00:00:00Z`,
      timeMax: `${dateStr}T23:59:59Z`,
      singleEvents: "true",
      maxResults: "250",
    },
  }).catch(() => null);
  if (!data?.items?.length) return 0;
  let n = 0;
  for (const ev of data.items) {
    try { await api(`/calendars/${encodeURIComponent(calId)}/events/${ev.id}`, { method: "DELETE" }); n++; }
    catch { /* already gone */ }
  }
  return n;
}
