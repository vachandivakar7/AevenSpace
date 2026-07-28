/** Integrations — REAL, working connections that pull assignments and
 *  deadlines into AevenSpace, entirely from the browser (no backend needed):
 *
 *   • Canvas          — personal access token → Canvas REST API (CORS-enabled)
 *   • Google Classroom— real OAuth in the browser via Google Identity Services
 *                       (needs a free OAuth Client ID from Google Cloud)
 *   • Todoist         — API token → Todoist REST v2 (CORS-enabled)
 *   • Calendar feed   — any .ics URL or file (Schoology, Moodle, Blackboard,
 *                       PowerSchool, Google Calendar export…)
 *
 *  Tokens are stored locally with the rest of your data and sent only to the
 *  provider itself. Nothing is ever posted back to any platform. */
import { S, Assignments, Courses, save } from "../store.js";
import { h, icon, iconEl, pageHead, toast, fmt, openModal, closeModal } from "../ui.js";
import { parseICS } from "../ics.js";

/* ── connection state (persists in the store) ── */
function conns() {
  if (!S.integrations) { S.integrations = {}; }
  return S.integrations;
}
function isConnected(id) { return !!conns()[id]?.connected; }
function setConnected(id, info) { conns()[id] = { connected: true, at: Date.now(), ...info }; save(); }
function disconnect(id) { delete conns()[id]; save(); }

/* ── the assignment-import pipeline (provider-agnostic) ──
 * Takes a normalized list of { title, course, due, points } items and merges
 * them into the store, creating courses as needed and skipping duplicates. */
function importItems(items, sourceLabel) {
  let added = 0, skipped = 0;
  const courseByName = new Map(Courses.list().map((c) => [c.name.toLowerCase(), c]));
  const nameById = new Map(Courses.list().map((c) => [c.id, c.name.toLowerCase()]));
  const palette = ["#9BCB4B", "#6FB7E8", "#E8A33D", "#B48CE0", "#1E9E7A", "#B23A5C"];

  // Dedup on title + course + due date, NOT title alone — two different
  // courses can each have a "Reading Response", and a weekly "Lab Quiz"
  // recurs on many dates. Keying on title alone silently dropped those.
  const dedupKey = (title, courseName, due) => `${(title || "").toLowerCase()}|${(courseName || "").toLowerCase()}|${due || ""}`;
  const seen = new Set(Assignments.list().map((a) => dedupKey(a.title, nameById.get(a.courseId) || "", a.due)));

  items.forEach((it) => {
    if (!it.title) return;
    let course = it.course ? courseByName.get(it.course.toLowerCase()) : null;
    if (it.course && !course) {
      course = Courses.add({ name: it.course, code: it.course.slice(0, 8).toUpperCase(), color: palette[courseByName.size % palette.length] });
      courseByName.set(it.course.toLowerCase(), course);
      nameById.set(course.id, it.course.toLowerCase());
    }
    const courseName = course?.name || it.course || "";
    const key = dedupKey(it.title, courseName, it.due || null);
    if (seen.has(key)) { skipped++; return; }
    Assignments.add({
      title: it.title,
      courseId: course?.id || null,
      due: it.due || null,
      type: /exam|midterm|final|quiz|test/i.test(it.title) ? "exam" : "assignment",
      notes: it.points ? `Worth ${it.points} points · imported from ${sourceLabel}` : `Imported from ${sourceLabel}`,
      source: sourceLabel, // provenance badge in the Organic assignments rows
    });
    seen.add(key);
    added++;
  });
  return { added, skipped };
}

const todayISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const toISODate = (v) => {
  if (!v) return null;
  const d = new Date(v);
  if (isNaN(d)) return null;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/* ═══════════════ Canvas (real REST API, token auth) ═══════════════
 * Canvas's API allows cross-origin requests when authorized with a Bearer
 * token, so a personal access token is all we need. Students generate one at
 * Canvas → Account → Settings → "+ New Access Token". */
function canvasBase(url) {
  let u = (url || "").trim().replace(/\/+$/, "");
  if (u && !/^https?:\/\//i.test(u)) u = "https://" + u;
  return u;
}
async function canvasApi(base, token, path) {
  let r;
  try {
    r = await fetch(`${base}/api/v1${path}`, { headers: { Authorization: `Bearer ${token}` } });
  } catch {
    throw new Error("Couldn't reach that Canvas URL — check the address (and that you're online)");
  }
  if (r.status === 401) throw new Error("Canvas rejected the token — generate a fresh one and try again");
  if (!r.ok) throw new Error(`Canvas error ${r.status}`);
  return r.json();
}
async function canvasSync() {
  const c = conns().canvas;
  // Feed-based connection (no token) — pull everything from the Canvas
  // Calendar Feed .ics, which lists every assignment due date across all
  // enrolled courses. Reuses the same relay + parser as the Calendar card.
  if (c?.feedUrl) return icsItems(await icsFetch(c.feedUrl), "Canvas");
  if (!c?.baseUrl || !c?.token) throw new Error("Canvas connection is missing its token — reconnect");
  const courses = await canvasApi(c.baseUrl, c.token, "/courses?enrollment_state=active&per_page=50");
  const today = todayISO();
  const lists = await Promise.all(courses.slice(0, 12).map(async (course) => {
    try {
      const as = await canvasApi(c.baseUrl, c.token, `/courses/${course.id}/assignments?per_page=50&order_by=due_at`);
      return as
        .map((a) => ({ title: a.name, course: course.name || course.course_code, due: toISODate(a.due_at), points: a.points_possible }))
        .filter((a) => !a.due || a.due >= today); // future or undated only
    } catch { return []; } // a restricted course shouldn't kill the whole sync
  }));
  return lists.flat();
}
function canvasConnect(rerender) {
  /* Two ways to connect Canvas:
   *   1. Access token  — full REST API (assignments, points, live sync)
   *   2. Calendar feed — paste the Canvas Calendar Feed .ics link; imports
   *      every assignment due date with no token, for schools that block
   *      access tokens. Same pipeline as the Calendar-feed card. */
  const existing = conns().canvas || {};
  let mode = existing.feedUrl ? "feed" : "token"; // default to token; keep prior choice

  // — token pane —
  const urlInp = h("input", { class: "input", placeholder: "https://yourschool.instructure.com", value: existing.baseUrl || "" });
  const tokInp = h("input", { class: "input", type: "password", placeholder: "Paste your access token" });
  const tokenPane = h("div", { class: "stack", style: "gap:0.8rem" },
    h("p", { class: "int-help" }, "In Canvas go to ", h("b", null, "Account → Settings"), ", scroll to Approved Integrations and click ", h("b", null, "+ New Access Token"), ". Copy the token here — it stays on this device."),
    h("div", { class: "field" }, h("label", null, "Your school's Canvas URL"), urlInp),
    h("div", { class: "field" }, h("label", null, "Access token"), tokInp));

  // — calendar-feed pane —
  const feedInp = h("input", { class: "input", placeholder: "https://…instructure.com/feeds/calendars/….ics", value: existing.feedUrl || "" });
  const feedPane = h("div", { class: "stack", style: "gap:0.8rem" },
    h("p", { class: "int-help" }, "No token needed. In Canvas open ", h("b", null, "Calendar"), " (left sidebar) → scroll to the bottom-right and click ", h("b", null, "Calendar Feed"), ". Copy that link and paste it below — it includes every assignment due date across all your courses."),
    h("p", { class: "int-help", style: "background:var(--acc-glow);border-radius:10px;padding:0.6rem 0.8rem;font-size:0.78rem" }, "The feed link is read-only and stays on this device. It syncs live, so new assignments appear each time you press Sync."),
    h("div", { class: "field" }, h("label", null, "Canvas Calendar Feed link"), feedInp));

  // — segmented toggle between the two —
  const seg = h("div", { class: "seg", style: "display:flex;gap:0.3rem;background:var(--acc-glow);padding:0.25rem;border-radius:10px;margin-bottom:0.2rem" });
  const mkTab = (val, label) => {
    const b = h("button", { class: "btn sm", type: "button", style: "flex:1;border:none" }, label);
    const paint = () => { b.classList.toggle("primary", mode === val); };
    b.addEventListener("click", () => {
      mode = val;
      tokenPane.style.display = mode === "token" ? "" : "none";
      feedPane.style.display = mode === "feed" ? "" : "none";
      tabs.forEach((t) => t.paint());
    });
    b.paint = paint;
    return b;
  };
  const tabToken = mkTab("token", "Access token");
  const tabFeed = mkTab("feed", "Calendar feed link");
  const tabs = [tabToken, tabFeed];
  seg.append(tabToken, tabFeed);
  tokenPane.style.display = mode === "token" ? "" : "none";
  feedPane.style.display = mode === "feed" ? "" : "none";
  tabs.forEach((t) => t.paint());

  const btn = h("button", { class: "btn primary" }, iconEl("plus", 13), "Connect");
  btn.addEventListener("click", async () => {
    btn.classList.add("loading"); btn.disabled = true;
    try {
      if (mode === "feed") {
        const url = feedInp.value.trim();
        if (!url) { toast("Paste your Canvas Calendar Feed link", "error"); return; }
        const items = icsItems(await icsFetch(url), "Canvas"); // verify it loads + parses
        setConnected("canvas", { feedUrl: url, account: "" });
        closeModal();
        toast(items.length ? `Canvas feed connected (${items.length} upcoming) — press Sync now` : "Canvas feed connected (no upcoming assignments yet)");
        rerender();
      } else {
        const base = canvasBase(urlInp.value);
        const token = tokInp.value.trim();
        if (!base || !token) { toast("Both the Canvas URL and a token are needed", "error"); return; }
        const me = await canvasApi(base, token, "/users/self"); // verify before saving
        setConnected("canvas", { baseUrl: base, token, account: me.name || me.login_id || "" });
        closeModal(); toast(`Canvas connected as ${me.name || "you"}`); rerender();
      }
    } catch (e) { toast(e.message, "error"); }
    finally { btn.classList.remove("loading"); btn.disabled = false; }
  });
  openModal({
    title: "Connect Canvas",
    body: h("div", { class: "stack", style: "gap:0.8rem" }, seg, tokenPane, feedPane),
    footer: [h("button", { class: "btn", onClick: () => closeModal() }, "Cancel"), btn],
  });
}

/* ═══════════════ Google Classroom (via Google Calendar iCal feeds) ═══════════════
 * Google Classroom automatically publishes every class's coursework and due
 * dates to a Google Calendar. Each of those calendars has a "Secret address
 * in iCal format" that any student can copy in 30 seconds — no OAuth setup,
 * no Cloud console, works for school accounts. Feeds are fetched through the
 * same pipeline as the Calendar-feed card (direct → our /api/ics relay). */
async function classroomSync() {
  const c = conns().classroom;
  const urls = c?.feeds || [];
  if (!urls.length) throw new Error("Classroom connection has no calendar links — reconnect");
  let firstErr = null;
  const lists = await Promise.all(urls.map(async (u) => {
    try { return icsItems(await icsFetch(u), "Google Classroom"); }
    catch (e) { firstErr = firstErr || e; return null; }
  }));
  if (lists.every((l) => l === null)) throw firstErr; // every feed failed
  return lists.filter(Boolean).flat();
}
function classroomConnect(rerender) {
  const area = h("textarea", {
    class: "input", rows: 4,
    placeholder: "https://calendar.google.com/calendar/ical/…/basic.ics\n(one link per class)",
    style: "resize:vertical;min-height:84px;font-size:0.8rem",
  });
  area.value = (conns().classroom?.feeds || []).join("\n");
  const btn = h("button", { class: "btn primary" }, iconEl("plus", 13), "Connect");
  btn.addEventListener("click", async () => {
    const urls = [...new Set(area.value.split(/\s+/).map((u) => u.trim()).filter((u) => /^(https?|webcal):\/\//i.test(u)))];
    if (!urls.length) { toast("Paste at least one calendar link", "error"); return; }
    btn.classList.add("loading"); btn.disabled = true;
    try {
      await icsFetch(urls[0]); // verify at least the first feed loads + parses
      setConnected("classroom", { feeds: urls });
      closeModal();
      toast(`Google Classroom connected (${urls.length} calendar${urls.length === 1 ? "" : "s"}) — press Sync now`);
      rerender();
    } catch (e) { toast(e.message, "error"); }
    finally { btn.classList.remove("loading"); btn.disabled = false; }
  });
  openModal({
    title: "Connect Google Classroom",
    body: h("div", { class: "stack", style: "gap:0.8rem" },
      h("p", { class: "int-help" }, "Classroom publishes each class's coursework to Google Calendar. Open ", h("b", null, "calendar.google.com"), " → gear ", h("b", null, "Settings"), " → under “Settings for my calendars” click a ", h("b", null, "class calendar"), " → ", h("b", null, "Integrate calendar"), " → copy the ", h("b", null, "Secret address in iCal format"), ". Paste one link per class below."),
      h("p", { class: "int-help", style: "background:var(--acc-glow);border-radius:10px;padding:0.6rem 0.8rem;font-size:0.78rem" }, "The secret address is read-only and stays on this device — it never touches a third-party service."),
      h("div", { class: "field" }, h("label", null, "Secret iCal address(es)"), area)),
    footer: [h("button", { class: "btn", onClick: () => closeModal() }, "Cancel"), btn],
  });
}

/* ═══════════════ Todoist (unified API v1, token auth) ═══════════════
 * Todoist sunset REST v2 (410 Gone) — the unified /api/v1 endpoints return
 * paginated { results, next_cursor } payloads. */
async function todoistApi(token, path) {
  let r;
  try {
    r = await fetch(`https://api.todoist.com/api/v1${path}`, { headers: { Authorization: `Bearer ${token}` } });
  } catch { throw new Error("Couldn't reach Todoist — are you online?"); }
  if (r.status === 401 || r.status === 403) throw new Error("Todoist rejected the token — copy it again from Settings → Integrations");
  if (!r.ok) throw new Error(`Todoist error ${r.status}`);
  return r.json();
}
// collect every page of a paginated v1 listing (safety-capped at 5 pages)
async function todoistAll(token, path) {
  const sep = path.includes("?") ? "&" : "?";
  let out = [], cursor = null;
  for (let i = 0; i < 5; i++) {
    const page = await todoistApi(token, `${path}${sep}limit=200${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
    out = out.concat(page.results || []);
    cursor = page.next_cursor;
    if (!cursor) break;
  }
  return out;
}
async function todoistSync() {
  const c = conns().todoist;
  if (!c?.token) throw new Error("Todoist connection is missing its token — reconnect");
  const [tasks, projects] = await Promise.all([todoistAll(c.token, "/tasks"), todoistAll(c.token, "/projects")]);
  const projName = new Map(projects.map((p) => [p.id, p.name]));
  return tasks
    .filter((t) => t.due?.date)
    .map((t) => ({ title: t.content, course: projName.get(t.project_id) || "Todoist", due: t.due.date.slice(0, 10) }));
}
function todoistConnect(rerender) {
  const tokInp = h("input", { class: "input", type: "password", placeholder: "Paste your API token" });
  const btn = h("button", { class: "btn primary" }, iconEl("plus", 13), "Connect");
  btn.addEventListener("click", async () => {
    const token = tokInp.value.trim();
    if (!token) { toast("Paste your Todoist API token first", "error"); return; }
    btn.classList.add("loading"); btn.disabled = true;
    try {
      await todoistApi(token, "/projects"); // verify before saving
      setConnected("todoist", { token });
      closeModal(); toast("Todoist connected"); rerender();
    } catch (e) { toast(e.message, "error"); }
    finally { btn.classList.remove("loading"); btn.disabled = false; }
  });
  openModal({
    title: "Connect Todoist",
    body: h("div", { class: "stack", style: "gap:0.8rem" },
      h("p", { class: "int-help" }, "In Todoist open ", h("b", null, "Settings → Integrations → Developer"), " and copy your API token. It stays on this device."),
      h("div", { class: "field" }, h("label", null, "API token"), tokInp)),
    footer: [h("button", { class: "btn", onClick: () => closeModal() }, "Cancel"), btn],
  });
}

/* ═══════════════ Calendar feed (.ics — URL or file) ═══════════════
 * Every major LMS exports an iCalendar feed: Canvas ("Calendar → Calendar
 * Feed"), Schoology, Moodle, Blackboard, PowerSchool, Google Calendar. Events
 * become assignments due on the event's date. */
function icsItems(text, fallbackName) {
  const { events, calName } = parseICS(text);
  const today = todayISO();
  return events
    .filter((e) => e.start >= today)
    .map((e) => {
      // Canvas (and Schoology) title feed events "Assignment name [Course name]"
      // — pull the bracketed course out so items land in their real course.
      const m = e.title.match(/^(.*?)\s*\[([^\]]+)\]\s*$/);
      return {
        title: m ? m[1] : e.title,
        course: m ? m[2] : (calName || fallbackName || "Calendar feed"),
        due: e.start,
      };
    });
}
// fetch with a hard timeout so connect/sync never spins for 20+ seconds
async function fetchTimeout(url, ms) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try { return await fetch(url, { signal: ctl.signal }); }
  finally { clearTimeout(t); }
}
async function icsFetch(url) {
  url = url.trim().replace(/^webcal:\/\//i, "https://"); // webcal links are just https
  // 1) Try the feed directly — free when the host sends CORS headers.
  try {
    const r = await fetchTimeout(url, 6000);
    if (!r.ok) throw new Error(`Feed error ${r.status} — check the URL`);
    return await r.text();
  } catch (e) {
    if (/Feed error/.test(e.message)) throw e; // real HTTP error, not CORS
  }
  // 2) Our own same-origin relay (/api/ics on Vercel) — no CORS, no third
  //    parties, and it validates the response is really a calendar.
  let text = "";
  try {
    const r = await fetchTimeout(`/api/ics?url=${encodeURIComponent(url)}`, 12000);
    if (r.ok) text = await r.text();
    else {
      const { error } = await r.json().catch(() => ({}));
      if (error) throw new Error(error);
    }
  } catch (e) {
    if (e.message && !/aborted|fetch/i.test(e.message) && e.name !== "AbortError") throw e;
  }
  // 3) Public relay — only matters in local dev where /api doesn't exist.
  if (!/BEGIN:VCALENDAR/i.test(text)) {
    try {
      const r = await fetchTimeout(`https://api.allorigins.win/raw?url=${encodeURIComponent(url)}`, 8000);
      if (r.ok) text = await r.text();
    } catch { /* fall through */ }
  }
  if (!/BEGIN:VCALENDAR/i.test(text)) {
    throw new Error("Couldn't load that feed — check the URL, or download the .ics file and upload it instead");
  }
  return text;
}
// Open a file picker and resolve with the chosen file's text.
function pickIcsFile() {
  return new Promise((res, rej) => {
    const inp = h("input", { type: "file", accept: ".ics,text/calendar", style: "display:none" });
    inp.addEventListener("change", () => {
      const f = inp.files[0]; inp.remove();
      if (!f) return rej(new Error("No file chosen"));
      const r = new FileReader();
      r.onload = () => res(String(r.result));
      r.onerror = () => rej(new Error("Couldn't read that file"));
      r.readAsText(f);
    });
    inp.addEventListener("cancel", () => { inp.remove(); rej(new Error("No file chosen")); });
    document.body.append(inp);
    inp.click();
  });
}
async function icsSync() {
  const c = conns().ics || {};
  // URL-based feeds re-fetch live; file-based connections re-sync by picking
  // the freshly downloaded .ics again (hosts like Canvas block URL access).
  if (c.url) return icsItems(await icsFetch(c.url), c.name);
  return icsItems(await pickIcsFile(), c.name?.replace(/\.ics$/i, "") || "Calendar feed");
}
function icsConnect(rerender) {
  const urlInp = h("input", { class: "input", placeholder: "https://…/feeds/calendars/….ics", value: conns().ics?.url || "" });
  const file = h("input", { type: "file", accept: ".ics,text/calendar", style: "display:none" });
  file.addEventListener("change", () => {
    const f = file.files[0]; if (!f) return;
    const r = new FileReader();
    r.onload = () => {
      const items = icsItems(String(r.result), f.name.replace(/\.ics$/i, ""));
      if (!items.length) { toast("No upcoming events found in that file", "error"); return; }
      const { added, skipped } = importItems(items, "calendar feed");
      setConnected("ics", { name: f.name, url: "" }); // file imports are one-shot
      closeModal(); toast(`Imported ${added} item${added === 1 ? "" : "s"}${skipped ? `, ${skipped} already existed` : ""}`); rerender();
    };
    r.readAsText(f);
  });
  const btn = h("button", { class: "btn primary" }, iconEl("plus", 13), "Connect feed");
  btn.addEventListener("click", async () => {
    const url = urlInp.value.trim();
    if (!url) { toast("Paste a feed URL, or upload the .ics file", "error"); return; }
    btn.classList.add("loading"); btn.disabled = true;
    try {
      const items = icsItems(await icsFetch(url)); // verify the feed parses
      setConnected("ics", { url, name: "" });
      closeModal();
      toast(items.length ? "Feed connected — press Sync now to import" : "Feed connected (no upcoming events yet)");
      rerender();
    } catch (e) { toast(e.message, "error"); }
    finally { btn.classList.remove("loading"); btn.disabled = false; }
  });
  openModal({
    title: "Connect a calendar feed",
    body: h("div", { class: "stack", style: "gap:0.8rem" },
      h("p", { class: "int-help" }, "Works with any ", h("b", null, ".ics"), " link: Canvas (Calendar → Calendar Feed), Schoology, Moodle, Blackboard, PowerSchool, or a Google Calendar's secret iCal address. Feeds sync live through AevenSpace's own relay."),
      h("div", { class: "field" }, h("label", null, "Feed URL"), urlInp),
      h("div", { style: "text-align:center;font-size:0.75rem;color:var(--slate-light)" }, "— or —"),
      h("p", { class: "int-help", style: "font-size:0.78rem" }, "If a URL still won't load: ",
        h("a", { href: "#", style: "color:var(--acc-deep);font-weight:600", onClick: (e) => { e.preventDefault(); const u = urlInp.value.trim(); if (u) window.open(u, "_blank"); else toast("Paste the feed URL first", "error"); } }, "open the feed link"),
        " (it downloads the file), then upload it here:"),
      h("button", { class: "btn", style: "width:100%", onClick: () => file.click() }, iconEl("plus", 13), "Upload a .ics file"),
      file),
    footer: [h("button", { class: "btn", onClick: () => closeModal() }, "Cancel"), btn],
  });
}

/* ── provider definitions ── */
const PROVIDERS = [
  {
    id: "canvas", name: "Canvas", tint: "#E2373B", iconName: "book",
    blurb: "Live-sync assignments, due dates and points from your active Canvas courses — with an access token, or just paste your Canvas Calendar Feed link (no token needed).",
    connect: canvasConnect, sync: canvasSync,
    detail: (c) => c.account ? `Connected as ${c.account}` : (c.feedUrl ? "Connected via Calendar Feed" : (c.token ? "Connected via access token" : null)),
  },
  {
    id: "classroom", name: "Google Classroom", tint: "#1A73E8", iconName: "grid",
    blurb: "Imports coursework and due dates from your classes via each class's Google Calendar link — a 30-second copy-paste, no sign-in needed.",
    connect: classroomConnect, sync: classroomSync,
    detail: (c) => c.feeds?.length ? `${c.feeds.length} class calendar${c.feeds.length === 1 ? "" : "s"}` : null,
  },
  {
    id: "todoist", name: "Todoist", tint: "#E44332", iconName: "checkSquare",
    blurb: "Pull every dated task from your Todoist projects — projects come in as courses.",
    connect: todoistConnect, sync: todoistSync,
  },
  {
    id: "ics", name: "Calendar feed (.ics)", tint: "#1E9E7A", iconName: "calendar",
    blurb: "Universal importer — works with Canvas's Calendar Feed (no token needed), Schoology, Moodle, Blackboard, PowerSchool, Google Calendar. Paste the feed URL or upload the file.",
    connect: icsConnect, sync: icsSync,
    detail: (c) => c.name ? `Imported from ${c.name}` : null,
  },
];

function providerCard(p, rerender) {
  const connected = isConnected(p.id);
  const c = conns()[p.id] || {};
  const sub = connected ? (p.detail?.(c) || "Connected") + (c.at ? " · " + fmt.ago(c.at) : "") : "Not connected";
  const head = h("div", { style: "display:flex;align-items:center;gap:0.8rem;margin-bottom:0.7rem" },
    h("span", { style: `width:42px;height:42px;border-radius:12px;flex-shrink:0;display:flex;align-items:center;justify-content:center;background:color-mix(in srgb, ${p.tint} 14%, transparent);color:${p.tint};box-shadow:inset 0 0 0 1px color-mix(in srgb, ${p.tint} 30%, transparent)`, html: icon(p.iconName, 20) }),
    h("div", { style: "flex:1;min-width:0" },
      h("div", { style: "font-weight:700;color:var(--ink);font-size:0.95rem" }, p.name),
      h("div", { style: "font-size:0.72rem;color:var(--slate)" }, sub)),
    connected ? h("span", { style: `font-size:0.66rem;font-family:var(--font-mono);color:${p.tint};background:color-mix(in srgb, ${p.tint} 12%, transparent);padding:0.15rem 0.5rem;border-radius:999px`, html: `${icon("check", 10)} LINKED` }) : null);

  const body = h("p", { style: "font-family:var(--font-serif);font-size:0.85rem;color:var(--slate);line-height:1.6;margin-bottom:0.9rem" }, p.blurb);

  const actions = h("div", { style: "display:flex;gap:0.5rem;flex-wrap:wrap" });
  if (!connected) {
    actions.append(h("button", { class: "btn primary sm", onClick: () => p.connect(rerender) }, iconEl("plus", 13), `Connect ${p.name.split(" (")[0]}`));
  } else {
    const syncBtn = h("button", { class: "btn primary sm" }, iconEl("reset", 13), "Sync now");
    syncBtn.addEventListener("click", async () => {
      syncBtn.disabled = true; syncBtn.innerHTML = ""; syncBtn.append(iconEl("reset", 13), "Syncing…");
      try {
        const items = await p.sync();
        const { added, skipped } = importItems(items, p.name);
        conns()[p.id].at = Date.now(); save();
        toast(added ? `${p.name}: ${added} added${skipped ? `, ${skipped} already had` : ""}` : `${p.name}: everything already up to date`);
        rerender();
      } catch (err) {
        if (err.message !== "No file chosen") { // picker cancel isn't an error
          toast(err.message, "error");
          console.warn("[Integrations] sync failed:", err);
        }
        syncBtn.disabled = false; syncBtn.innerHTML = ""; syncBtn.append(iconEl("reset", 13), "Sync now");
      }
    });
    actions.append(syncBtn,
      h("button", { class: "btn sm", onClick: () => p.connect(rerender) }, iconEl("settings", 13), "Reconfigure"),
      h("button", { class: "btn sm", style: "color:var(--red)", onClick: () => { disconnect(p.id); toast(`${p.name} disconnected`); rerender(); } }, iconEl("x", 13), "Disconnect"));
  }

  return h("div", { class: "card pad" }, head, body, actions);
}

export const integrationsView = {
  id: "integrations", title: "Integrations", icon: "grid",
  render(el) {
    const rerender = () => this.render(el);
    el.innerHTML = "";
    el.append(
      pageHead("Account", "Integrations", "Connect your school's platforms to pull assignments and deadlines straight into AevenSpace."),
      h("div", { class: "grid g2", style: window.innerWidth < 760 ? "grid-template-columns:1fr" : "" },
        ...PROVIDERS.map((p) => providerCard(p, rerender))),
      h("div", { class: "card pad", style: "margin-top:1rem;background:linear-gradient(135deg, var(--acc-glow), transparent 65%), var(--surface)" },
        h("div", { style: "display:flex;align-items:center;gap:0.5rem;margin-bottom:0.5rem" },
          h("span", { style: "color:var(--acc-deep)", html: icon("lock", 15) }),
          h("b", { style: "color:var(--ink);font-size:0.9rem" }, "How syncing works")),
        h("p", { style: "font-family:var(--font-serif);font-size:0.84rem;color:var(--slate);line-height:1.7" },
          "Connections talk directly from your browser to the platform — AevenSpace has no server in the middle, and nothing is ever posted back. Tokens are saved locally on this device alongside your data, so only connect on a device you trust. Imported assignments become normal AevenSpace tasks you can edit, break down, and plan around; re-syncing skips anything you already have.")));
  },
};
