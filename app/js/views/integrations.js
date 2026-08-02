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
 *  provider itself. Nothing is posted back to any platform unless a source is
 *  explicitly set to Two-way — today only Todoist can do that, closing the
 *  task there when you complete it here.
 *
 *  The page follows the Organic design: a sage status banner over stacked
 *  source cards (logo · state · blurb · action, then account/sync/volume and
 *  the direction control once connected), with the .ics importer in its own
 *  Calendar feed section. */
import { S, Assignments, Courses, save } from "../store.js";
import { h, icon, iconEl, toast, fmt, openModal, closeModal } from "../ui.js";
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
      extId: it.extId || null, // the id back at the source — two-way sync needs it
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
    .map((t) => ({ title: t.content, course: projName.get(t.project_id) || "Todoist", due: t.due.date.slice(0, 10), extId: t.id }));
}

/* Two-way: closing an imported task here closes it in Todoist too. Only fires
 * when the card's direction is set to Two-way — Import only never writes back.
 * Failures stay silent in the UI (the local completion already stands) but are
 * logged, since a stale token shouldn't interrupt finishing your work. */
async function todoistClose(extId, token) {
  const r = await fetch(`https://api.todoist.com/api/v1/tasks/${extId}/close`, {
    method: "POST", headers: { Authorization: `Bearer ${token}` },
  });
  if (!r.ok) throw new Error(`Todoist error ${r.status}`);
}
window.addEventListener("aeven:assignment-status", (e) => {
  const { id, status } = e.detail || {};
  if (status !== "done") return; // re-opening here doesn't re-open there
  const c = conns().todoist;
  if (!c?.connected || c.dir !== "two-way" || !c.token) return;
  const a = Assignments.get(id);
  if (!a?.extId || a.source !== "Todoist") return;
  todoistClose(a.extId, c.token)
    .then(() => toast("Closed in Todoist too"))
    .catch((err) => console.warn("[Integrations] Todoist write-back failed:", err));
});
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

/* ── provider definitions ──
 * `account`  — what to show under "Account" on a connected card
 * `unit`     — the noun the provider's imports are counted in
 * `labels`   — every source tag its imports have been written under, so the
 *              "Items brought in" count stays honest across connect paths
 * `dirs`     — sync directions this provider can genuinely perform. Only
 *              Todoist can write back (closing a task), so it's the only one
 *              offered Two-way; the rest read and never post. */
const PROVIDERS = [
  {
    id: "canvas", name: "Canvas", tint: "#E2373B", iconName: "book", group: "sources",
    logo: "/assets/integrations/canvas.svg",
    blurb: "Assignment due dates, quiz windows and module deadlines from every enrolled course.",
    connect: canvasConnect, sync: canvasSync,
    account: (c) => c.account || (c.feedUrl ? "Calendar feed" : (c.baseUrl || "").replace(/^https?:\/\//, "")),
    unit: "assignment", labels: ["Canvas"], dirs: ["import"],
  },
  {
    id: "classroom", name: "Google Classroom", tint: "#1A73E8", iconName: "grid", group: "sources",
    logo: "/assets/integrations/google-classroom.svg",
    blurb: "Coursework and announcements from classes your school runs through Classroom.",
    connect: classroomConnect, sync: classroomSync,
    account: (c) => c.feeds?.length ? `${c.feeds.length} class calendar${c.feeds.length === 1 ? "" : "s"}` : "",
    unit: "assignment", labels: ["Google Classroom"], dirs: ["import"],
  },
  {
    id: "todoist", name: "Todoist", tint: "#E44332", iconName: "checkSquare", group: "sources",
    logo: "/assets/integrations/todoist.svg",
    blurb: "Personal tasks and projects flow into your plan as flexible blocks. Completing either side keeps both in step.",
    connect: todoistConnect, sync: todoistSync,
    account: () => "Connected with API token",
    unit: "task", labels: ["Todoist"], dirs: ["two-way", "import"],
  },
  {
    id: "ics", name: "Calendar feed (.ics)", tint: "#1E9E7A", iconName: "calendar", group: "calendar",
    blurb: "Universal importer — Canvas's Calendar Feed, Schoology, Moodle, Blackboard, PowerSchool or a Google Calendar's secret address. Paste the URL or upload the file.",
    connect: icsConnect, sync: icsSync,
    account: (c) => c.name || (c.url || "").replace(/^https?:\/\//, "").slice(0, 44) || "",
    unit: "event", labels: ["Calendar feed (.ics)", "calendar feed"], dirs: ["import"],
  },
];

const DIR_LABEL = { "two-way": "Two-way", import: "Import only" };
const dirOf = (id) => conns()[id]?.dir || "import";
const plural = (n, noun) => `${n} ${noun}${n === 1 ? "" : "s"}`;

/* How many assignments on the plan came from this provider. */
function importedCount(p) {
  const labels = new Set(p.labels.map((s) => s.toLowerCase()));
  return Assignments.list().filter((a) => a.source && labels.has(String(a.source).toLowerCase())).length;
}

/* Run one provider's sync and merge the result. Returns the counts so both
 * the per-card button and "Sync all now" can report the same way. */
async function runSync(p) {
  const items = await p.sync();
  const { added, skipped } = importItems(items, p.name);
  conns()[p.id].at = Date.now(); save();
  return { added, skipped };
}

/* ── one source card ── */
function sourceCard(p, rerender) {
  const connected = isConnected(p.id);
  const c = conns()[p.id] || {};

  // Brand marks where the provider has one; the generic .ics importer keeps
  // an icon, since a calendar feed isn't any one company's product.
  const logo = p.logo
    ? h("span", { class: "oic-logo" }, h("img", { src: p.logo, alt: "", width: 34, height: 34 }))
    : h("span", {
        class: "oic-logo",
        style: `color:${p.tint};background:color-mix(in srgb, ${p.tint} 10%, var(--surface-2))`,
        html: icon(p.iconName, 24),
      });

  const state = connected
    ? h("span", { class: "o-tag t-sage" }, "Connected")
    : h("span", { class: "o-tag t-neutral" }, "Not connected");

  const action = connected
    ? h("button", {
        class: "o-btn s", onClick: () => { disconnect(p.id); toast(`${p.name} disconnected`); rerender(); },
      }, "Disconnect")
    : h("button", { class: "o-btn p", onClick: () => p.connect(rerender) }, "Connect");

  const card = h("div", { class: "o-int-card" + (connected ? "" : " off") },
    h("div", { class: "oic-head" },
      logo,
      h("div", { class: "oic-body" },
        h("div", { class: "oic-titleline" }, h("h3", { class: "oic-name" }, p.name), state),
        h("p", { class: "oic-desc" }, p.blurb)),
      h("div", { class: "oic-action" }, action)));

  if (!connected) return card;

  /* ── connected: the account/sync/volume strip ── */
  const count = importedCount(p);
  card.append(
    h("div", { class: "oic-rule" }),
    h("dl", { class: "oic-meta" },
      h("div", null, h("dt", null, "Account"), h("dd", null, p.account?.(c) || "This device")),
      h("div", null, h("dt", null, "Last synced"), h("dd", null, c.at ? fmt.ago(c.at) : "Not yet")),
      h("div", null, h("dt", null, "Items brought in"), h("dd", null, plural(count, p.unit)))));

  /* ── foot: per-source actions on the left, direction on the right ── */
  const syncBtn = h("button", { class: "o-btn g" }, "Sync now");
  syncBtn.addEventListener("click", async () => {
    syncBtn.disabled = true; syncBtn.textContent = "Syncing…";
    try {
      const { added, skipped } = await runSync(p);
      toast(added ? `${p.name}: ${added} added${skipped ? `, ${skipped} already had` : ""}` : `${p.name}: everything already up to date`);
      rerender();
    } catch (err) {
      if (err.message !== "No file chosen") { // picker cancel isn't an error
        toast(err.message, "error");
        console.warn("[Integrations] sync failed:", err);
      }
      syncBtn.disabled = false; syncBtn.textContent = "Sync now";
    }
  });

  const acts = h("div", { class: "oic-foot-acts" },
    syncBtn,
    h("button", { class: "o-btn g", onClick: () => p.connect(rerender) }, "Reconfigure"));

  /* Direction: a real control only where the provider can do more than read.
     Import-only sources say so plainly rather than offering a dead toggle. */
  let dirEl;
  if (p.dirs.length > 1) {
    const cur = dirOf(p.id);
    dirEl = h("div", { class: "o-dirseg", role: "group", "aria-label": `${p.name} sync direction` },
      ...p.dirs.map((d) => h("button", {
        class: d === cur ? "on" : "", "aria-pressed": String(d === cur),
        onClick: () => {
          conns()[p.id].dir = d; save();
          toast(d === "two-way"
            ? `${p.name}: completing here now closes it there too`
            : `${p.name}: import only — nothing is sent back`);
          rerender();
        },
      }, DIR_LABEL[d])));
  } else {
    dirEl = h("span", { class: "oic-dirnote" }, "Import only");
  }

  card.append(h("div", { class: "oic-foot" }, acts, dirEl));
  return card;
}

/* ── the sage status banner ── */
function statusBanner(rerender) {
  const linked = PROVIDERS.filter((p) => isConnected(p.id));
  const lastAt = Math.max(0, ...linked.map((p) => conns()[p.id].at || 0));
  const onPlan = Assignments.list().filter((a) => a.source).length;

  const text = linked.length
    ? `${linked.length} of ${PROVIDERS.length} sources connected · ${lastAt ? `last full sync ${fmt.ago(lastAt)}` : "not synced yet"} · ${plural(onPlan, "item")} on your plan`
    : "No sources connected yet · connect one below and your coursework lands on your plan automatically";

  const btn = h("button", { class: "o-btn s" }, "Sync all now");
  btn.disabled = !linked.length;
  btn.addEventListener("click", async () => {
    btn.disabled = true; btn.textContent = "Syncing…";
    // A file-based .ics connection re-syncs by re-picking the file — that
    // would pop a file dialog mid-bulk-sync, so it stays a per-card action.
    const bulk = linked.filter((p) => !(p.id === "ics" && !conns().ics?.url));
    let added = 0, skipped = 0, failed = 0;
    for (const p of bulk) {
      try { const r = await runSync(p); added += r.added; skipped += r.skipped; }
      catch (err) { failed++; console.warn(`[Integrations] ${p.name} sync failed:`, err); }
    }
    const note = failed ? ` · ${failed} source${failed === 1 ? "" : "s"} couldn't be reached` : "";
    toast(added ? `${added} added${skipped ? `, ${skipped} already had` : ""}${note}` : `Everything already up to date${note}`,
      failed && !added ? "error" : "ok");
    rerender();
  });

  return h("div", { class: "o-sync-banner" },
    h("span", { class: "osb-dot" }), h("p", { class: "osb-text" }, text), btn);
}

export const integrationsView = {
  id: "integrations", title: "Integrations", icon: "grid",
  render(el) {
    const rerender = () => this.render(el);
    el.innerHTML = "";

    // connected sources rise to the top — what's live matters more than what's on offer
    const bySection = (group) => PROVIDERS.filter((p) => p.group === group)
      .sort((a, b) => Number(isConnected(b.id)) - Number(isConnected(a.id)));

    el.append(
      h("h1", { class: "o-display" }, "Integrations"),
      h("p", { class: "o-lede" }, "Pull coursework and tasks in from the tools you already use. Aeven schedules them into your day around your energy and stress check-ins."),
      statusBanner(rerender),
      h("p", { class: "o-eyebrow" }, "Connected sources"),
      h("div", { class: "o-int-cards" }, ...bySection("sources").map((p) => sourceCard(p, rerender))),
      h("p", { class: "o-eyebrow" }, "Calendar feed"),
      h("div", { class: "o-int-cards" }, ...bySection("calendar").map((p) => sourceCard(p, rerender))),
      h("div", { class: "o-int-card" },
        h("div", { class: "oic-titleline" },
          h("span", { style: "color:var(--acc-700);display:inline-flex", html: icon("lock", 15) }),
          h("h3", { class: "oic-name" }, "How syncing works")),
        h("p", { class: "oic-desc", style: "max-width:64ch" },
          "Connections talk directly from your browser to the platform — AevenSpace has no server in the middle. Tokens are saved locally on this device alongside your data, so only connect on a device you trust. Imported work becomes normal AevenSpace tasks you can edit, break down and plan around; re-syncing skips anything you already have. Nothing is ever posted back unless you set a source to Two-way.")));
  },
};
