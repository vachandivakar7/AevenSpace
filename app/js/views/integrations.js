/** Integrations — REAL, working connections that pull assignments and
 *  deadlines into AevenSpace, entirely from the browser (no backend needed):
 *
 *   • Canvas          — access token → REST API, or the Calendar Feed .ics.
 *                       Both routes bring in coursework plus anything on the
 *                       student's OWN Canvas calendar (imported as to-dos).
 *                       "My To Do" planner notes need the token: Canvas
 *                       publishes them to no feed at all.
 *   • Google Calendar — real OAuth 2.0 with PKCE (no client secret anywhere),
 *                       and the one TWO-WAY source: events come in, study
 *                       blocks go back out. Covers Google Classroom coursework,
 *                       which Classroom publishes to a calendar per class.
 *   • Google Classroom— the no-OAuth route: each class calendar's secret iCal
 *                       link. Redundant if Google Calendar is connected.
 *   • Schoology       — the personal iCal feed. Its REST API signs every call
 *                       with OAuth 1.0a and sends no CORS, so the browser
 *                       can't reach it; the feed has neither problem.
 *   • Todoist         — API token → Todoist unified API v1 (CORS-enabled)
 *   • Calendar feed   — any .ics URL or file (Moodle, Blackboard,
 *                       PowerSchool, Google Calendar export…)
 *
 *  Tokens are stored locally with the rest of your data and sent only to the
 *  provider itself. The only thing ever written back out is your own schedule,
 *  to your own Google Calendar, and only when you turn that on. */
import { S, Assignments, Courses, save, currentUserId } from "../store.js";
import { importItems } from "../lmsImport.js";
import { openPasteImport } from "../pasteImport.js";
import { h, icon, iconEl, pageHead, toast, fmt, openModal, closeModal } from "../ui.js";
import { parseICS } from "../ics.js";
import { buildICS } from "../icsBuild.mjs";
import * as GAuth from "../googleAuth.js";
import * as GCal from "../googleCalendar.js";

/* ── connection state (persists in the store) ── */
function conns() {
  if (!S.integrations) { S.integrations = {}; }
  return S.integrations;
}
function isConnected(id) { return !!conns()[id]?.connected; }
function setConnected(id, info) { conns()[id] = { connected: true, at: Date.now(), ...info }; save(); }
function disconnect(id) { delete conns()[id]; save(); }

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
/* Local "HH:MM" from an API timestamp. Canvas due dates are real moments
 * ("11:59pm on the 3rd"), and the hour is worth keeping — it's the difference
 * between "due today" and "due in twenty minutes". Midnight reads as no time
 * at all, which is how APIs spell an all-day deadline. */
const toLocalTime = (v) => {
  if (!v) return "";
  const d = new Date(v);
  if (isNaN(d)) return "";
  const t = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  return t === "00:00" ? "" : t;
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
/* The student's own To-Dos — the notes they add from the Canvas calendar's
 * "＋ → My To Do" tab. Canvas stores these as planner notes, which live on the
 * planner rather than on any course, so they appear in NEITHER
 * /courses/:id/assignments NOR the calendar feed (see canvasSync). An access
 * token and this endpoint are the only way to reach them.
 *
 * Best-effort by design: some deployments scope personal access tokens away
 * from the planner, and a 403 there must not sink the assignment import. The
 * reason is kept so the Canvas card can say why the To-Dos are missing rather
 * than leaving the student to wonder. */
async function canvasPlannerNotes(c, courseNameById) {
  const back = new Date(); back.setDate(back.getDate() - 14);
  const ahead = new Date(); ahead.setDate(ahead.getDate() + 180);
  const day = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  let notes;
  try {
    notes = await canvasApi(c.baseUrl, c.token, `/planner_notes?start_date=${day(back)}&end_date=${day(ahead)}&per_page=100`);
  } catch (e) {
    console.warn("[Integrations] Canvas to-dos unavailable:", e?.message || e);
    return { items: [], note: `Canvas wouldn't share your To-Dos (${e?.message || "unknown error"}). Assignments still synced.` };
  }
  if (!Array.isArray(notes)) return { items: [], note: "" };
  const items = notes
    // The endpoint already returns only active notes; this guards a deployment
    // that hands back deleted ones anyway.
    .filter((n) => n && n.title && n.workflow_state !== "deleted")
    .map((n) => ({
      title: n.title,
      // Canvas is inconsistent about numeric vs string ids across endpoints —
      // compare them as strings so a to-do still finds its course.
      course: courseNameById.get(String(n.course_id)) || "",
      due: toISODate(n.todo_date),
      kind: "todo",
      // The API takes "details" when you WRITE a note but returns it as
      // "description". Reading only `details` silently dropped every body.
      notes: n.description || n.details || "",
      url: c.baseUrl ? `${c.baseUrl}/calendar` : "",
    }));
  return { items, note: "" };
}

/* Why the Canvas card may have no To-Dos on it. Set on every sync so the
 * message reflects the connection as it is now, not as it was when connected. */
function setCanvasTodoNote(note) {
  const c = conns().canvas;
  if (c) { c.todoNote = note; save(); }
}

async function canvasSync() {
  const c = conns().canvas;
  // Feed-based connection (no token) — the Canvas Calendar Feed .ics lists
  // every assignment due date across all enrolled courses. It does NOT carry
  // To-Dos: Canvas builds that feed from calendar events and assignments, and
  // planner notes are neither, so no parser can find what was never published.
  // Say so on the card rather than letting it look broken.
  if (c?.feedUrl) {
    setCanvasTodoNote("Canvas never publishes “My To Do” items to any calendar feed. Add yours on the calendar's ＋ → Event tab instead and they arrive here as to-dos. (An access token also picks up My To Do items, if your school allows one.)");
    return icsItems(await icsFetch(c.feedUrl), "Canvas");
  }
  if (!c?.baseUrl || !c?.token) throw new Error("Canvas connection is missing its token — reconnect");
  const courses = await canvasApi(c.baseUrl, c.token, "/courses?enrollment_state=active&per_page=50");
  const courseNameById = new Map(courses.map((x) => [String(x.id), x.name || x.course_code || ""]));
  const today = todayISO();
  const lists = await Promise.all(courses.slice(0, 12).map(async (course) => {
    try {
      const as = await canvasApi(c.baseUrl, c.token, `/courses/${course.id}/assignments?per_page=50&order_by=due_at`);
      return as
        .map((a) => ({
          title: a.name, course: course.name || course.course_code,
          due: toISODate(a.due_at), time: toLocalTime(a.due_at),
          points: a.points_possible, url: a.html_url || "",
        }))
        .filter((a) => !a.due || a.due >= today); // future or undated only
    } catch { return []; } // a restricted course shouldn't kill the whole sync
  }));
  const todos = await canvasPlannerNotes(c, courseNameById);
  setCanvasTodoNote(todos.note);
  return [...lists.flat(), ...todos.items];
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
    h("p", { class: "int-help", style: "background:var(--acc-glow);border-radius:10px;padding:0.6rem 0.8rem;font-size:0.78rem" }, "The only route that reaches ", h("b", null, "＋ → My To Do"), " items, which Canvas keeps out of every calendar feed. Anything you add on the calendar's ", h("b", null, "Event"), " tab comes in either way."),
    h("div", { class: "field" }, h("label", null, "Your school's Canvas URL"), urlInp),
    h("div", { class: "field" }, h("label", null, "Access token"), tokInp));

  // — calendar-feed pane —
  const feedInp = h("input", { class: "input", placeholder: "https://…instructure.com/feeds/calendars/….ics", value: existing.feedUrl || "" });
  const feedPane = h("div", { class: "stack", style: "gap:0.8rem" },
    h("p", { class: "int-help" }, "No token needed. In Canvas open ", h("b", null, "Calendar"), " (left sidebar) → scroll to the bottom-right and click ", h("b", null, "Calendar Feed"), ". Copy that link and paste it below — it includes every assignment due date across all your courses."),
    /* Where the link lives is the only genuinely confusing part of this flow —
     * it sits below the fold of a sidebar most people never scroll. The picture
     * is a drawing, not a capture: every name, course and URL in it is invented,
     * so nobody's timetable ships inside the app. */
    h("img", {
      class: "int-shot", src: "/assets/help/canvas-calendar-feed.svg", loading: "lazy",
      alt: "In the Canvas Calendar, the Calendar Feed link sits at the bottom of the right-hand sidebar, "
         + "below UNDATED. Clicking it opens a dialog containing the feed URL to copy.",
      style: "display:block;width:100%;height:auto;border-radius:10px;border:1px solid rgba(0,0,0,0.08);background:#fff",
    }),
    h("p", { class: "int-help", style: "background:var(--acc-glow);border-radius:10px;padding:0.6rem 0.8rem;font-size:0.78rem" }, "The feed link is read-only and stays on this device. It syncs live, so new assignments appear each time you press Sync."),
    // Canvas builds this feed from assignments and CALENDAR EVENTS only —
    // "My To Do" items are planner notes, which it never publishes anywhere.
    // Events made on the student's own calendar DO ride the feed, so that is
    // the route that works with no token, and it is worth spelling out.
    h("p", { class: "int-help", style: "font-size:0.78rem;background:var(--surface);border-radius:10px;padding:0.6rem 0.8rem" },
      h("b", null, "Want your to-dos here too?"), " In the Canvas calendar press ", h("b", null, "＋"), " and use the ", h("b", null, "Event"), " tab (with your own name as the calendar) rather than ", h("b", null, "My To Do"), ". Events ride the feed and land in AevenSpace as to-dos. Canvas never publishes My To Do items to any feed — only an access token can reach those."),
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
        const nTodo = items.filter((i) => i.kind === "todo").length;
        setConnected("canvas", { feedUrl: url, account: "" });
        closeModal();
        toast(items.length
          ? `Canvas feed connected (${items.length} upcoming${nTodo ? `, ${nTodo} to-do${nTodo === 1 ? "" : "s"}` : ""}) — press Sync now`
          : "Canvas feed connected (no upcoming assignments yet)");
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

/* ═══════════════ Google Calendar (real OAuth, two-way) ═══════════════
 * The only two-way source here. OAuth 2.0 with PKCE — no client secret exists
 * anywhere, so there's nothing to leak and no env var to set (see
 * ../googleAuth.js). Imports events as assignments, and pushes AevenSpace study
 * blocks onto a dedicated "AevenSpace" calendar so they show up on the phone. */
async function gcalSync() {
  const c = conns().gcal;
  if (!GAuth.tokens()) throw new Error("Google Calendar isn't connected — connect again");
  return GCal.listUpcoming(c?.calendars || []);
}

/* The calendar picker, shown after consent returns. */
async function gcalPicker(rerender) {
  const body = h("div", { class: "stack", style: "gap:0.8rem" },
    h("p", { class: "int-help" }, "Loading your calendars…"));
  openModal({ title: "Choose calendars", body, footer: [] });

  let cals;
  try { cals = await GCal.listCalendars(); }
  catch (e) { closeModal(); toast(e.message, "error"); return; }

  const chosen = new Set(conns().gcal?.calendars || cals.filter((c) => c.primary || c.classroom).map((c) => c.id));
  const rows = cals.map((c) => {
    const box = h("input", { type: "checkbox" });
    box.checked = chosen.has(c.id);
    box.addEventListener("change", () => { box.checked ? chosen.add(c.id) : chosen.delete(c.id); });
    const tag = c.classroom ? " · Classroom" : (c.primary ? " · main" : "");
    return h("label", { class: "int-chk", style: "display:flex;gap:0.5rem;align-items:center;padding:0.35rem 0" },
      box, h("span", null, c.name, h("span", { style: "color:var(--slate-light);font-size:0.78rem" }, tag)));
  });

  const save_ = h("button", { class: "btn primary" }, "Save & sync");
  save_.addEventListener("click", async () => {
    if (!chosen.size) { toast("Pick at least one calendar", "error"); return; }
    setConnected("gcal", { calendars: [...chosen], account: conns().gcal?.account || "" });
    closeModal();
    rerender();
    const p = PROVIDERS.find((x) => x.id === "gcal");
    try { const r = await runSync(p, null, rerender, true); toast(r.added ? `Google Calendar: ${r.added} item${r.added === 1 ? "" : "s"} imported` : "Google Calendar connected — nothing new to import"); }
    catch { /* runSync already reported */ }
  });

  body.innerHTML = "";
  body.append(
    h("p", { class: "int-help" }, "Pick the calendars to pull deadlines from. Classroom classes publish their coursework here, so they're ticked by default."),
    h("div", { style: "max-height:46vh;overflow:auto" }, ...rows));
  openModal({
    title: "Choose calendars",
    body,
    footer: [h("button", { class: "btn", onClick: () => closeModal() }, "Cancel"), save_],
  });
}

function gcalConnect(rerender) {
  // Already signed in — go straight to picking calendars.
  if (GAuth.tokens()) { gcalPicker(rerender); return; }

  if (!GAuth.isConfigured()) {
    openModal({
      title: "Google Calendar needs a Client ID",
      body: h("div", { class: "stack", style: "gap:0.8rem" },
        h("p", { class: "int-help" }, "This integration is built and ready — it just needs a free Google OAuth Client ID, which takes about ten minutes to create once."),
        h("p", { class: "int-help" }, "Open ", h("b", null, "docs/google-calendar-setup.md"), " in the repo and follow the steps, then paste the Client ID into ", h("b", null, "app/js/googleAuth.js"), "."),
        h("p", { class: "int-help", style: "background:var(--acc-glow);border-radius:10px;padding:0.6rem 0.8rem;font-size:0.78rem" }, "There is no client secret to copy — AevenSpace uses PKCE, so the Client ID is the only credential and it's safe in the code.")),
      footer: [h("button", { class: "btn primary", onClick: () => closeModal() }, "Got it")],
    });
    return;
  }

  const go = h("button", { class: "btn primary" }, iconEl("plus", 13), "Continue with Google");
  go.addEventListener("click", async () => {
    try { await GAuth.beginAuth(); } // navigates away
    catch (e) { toast(e.message, "error"); }
  });
  openModal({
    title: "Connect Google Calendar",
    body: h("div", { class: "stack", style: "gap:0.8rem" },
      h("p", { class: "int-help" }, "You'll sign in with Google and choose which calendars AevenSpace can see. Coursework from Google Classroom shows up here too."),
      h("p", { class: "int-help" }, "This one works ", h("b", null, "both ways"), ": deadlines come in, and your study blocks can be pushed back out so they appear on your phone's calendar."),
      h("p", { class: "int-help", style: "background:var(--acc-glow);border-radius:10px;padding:0.6rem 0.8rem;font-size:0.78rem" }, "AevenSpace talks straight to Google from this browser — no server in between. You can disconnect any time, which also revokes the access at Google.")),
    footer: [h("button", { class: "btn", onClick: () => closeModal() }, "Cancel"), go],
  });
}

/* Called from main.js on boot: finishes the OAuth redirect if we came back
 * from Google, then opens the calendar picker. */
export async function handleGoogleRedirect() {
  const res = await GAuth.completeAuthIfRedirected();
  if (!res) return;
  if (res.status === "error") { toast(res.message, "error"); return; }
  conns().gcal = { ...(conns().gcal || {}), connected: true, at: Date.now(), account: res.email || "" };
  save();
  toast(res.email ? `Signed in as ${res.email}` : "Google connected");
  // Let the view mount before stacking a modal on top of it.
  setTimeout(() => gcalPicker(() => { const el = document.querySelector("[data-view=integrations]"); if (el) integrationsView.render(el); }), 300);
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
  // Todoist tasks ARE to-dos — they come in as such so they sit beside the
  // ones imported from Canvas instead of masquerading as graded coursework.
  // Todoist priority runs 4 (urgent) → 1 (none).
  return tasks
    .filter((t) => t.due?.date)
    .map((t) => ({
      title: t.content,
      course: projName.get(t.project_id) || "Todoist",
      due: t.due.date.slice(0, 10),
      kind: "todo",
      priority: t.priority >= 4 ? "high" : t.priority === 3 ? "med" : "low",
      notes: t.description || "",
      url: t.url || "",
    }));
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

/* ═══════════════ Schoology (personal iCal feed) ═══════════════
 * Schoology's REST API can't be reached from a browser: it signs every request
 * with OAuth 1.0a (HMAC-SHA1 over a consumer secret, so the secret would have
 * to ship to the client) and sends no CORS headers. Its personal iCal feed has
 * neither problem — it's a per-user URL carrying every assignment, event and
 * due date, and it works on every instance regardless of whether the district
 * hands out API keys, which most don't for student accounts.
 *
 * The feed is a bearer credential: anyone with the link can read that user's
 * calendar. It stays on this device like every other token here.
 *
 * Schoology titles feed events "Assignment name [Course name]", which icsItems()
 * already unpacks, so items land in their real course. */
function schoologyUrl(raw) {
  let u = (raw || "").trim();
  if (!u) return "";
  u = u.replace(/^webcal:\/\//i, "https://"); // calendar apps hand out webcal://
  if (!/^https?:\/\//i.test(u)) u = "https://" + u;
  return u;
}
async function schoologySync() {
  const c = conns().schoology;
  if (!c?.url) throw new Error("Schoology connection has no feed link — reconnect");
  return icsItems(await icsFetch(c.url), c.host || "Schoology");
}
function schoologyConnect(rerender) {
  const existing = conns().schoology || {};
  const urlInp = h("input", {
    class: "input",
    placeholder: "https://yourschool.schoology.com/calendar/feed/ical/…",
    value: existing.url || "",
  });

  const btn = h("button", { class: "btn primary" }, iconEl("plus", 13), "Connect");
  btn.addEventListener("click", async () => {
    const url = schoologyUrl(urlInp.value);
    if (!url) { toast("Paste your Schoology calendar feed link", "error"); return; }
    btn.classList.add("loading"); btn.disabled = true;
    try {
      const items = icsItems(await icsFetch(url), "Schoology"); // verify it loads + parses
      // Keep the instance host ("westbrook.schoology.com") as the account label,
      // so the card says which school this is — students on more than one
      // instance can tell the connections apart.
      let host = "";
      try { host = new URL(url).hostname; } catch { /* label is cosmetic */ }
      setConnected("schoology", { url, host });
      closeModal();
      toast(items.length
        ? `Schoology connected (${items.length} upcoming) — press Sync now`
        : "Schoology connected (nothing upcoming yet)");
      rerender();
    } catch (e) { toast(e.message, "error"); }
    finally { btn.classList.remove("loading"); btn.disabled = false; }
  });

  openModal({
    title: "Connect Schoology",
    body: h("div", { class: "stack", style: "gap:0.8rem" },
      h("p", { class: "int-help" }, "In Schoology open ", h("b", null, "Calendar"), " from the left menu, then click the ", h("b", null, "iCal"), " button at the bottom-right of the calendar (it may read “Subscribe to iCal feed”). Copy the link it gives you and paste it below."),
      h("p", { class: "int-help", style: "background:var(--acc-glow);border-radius:10px;padding:0.6rem 0.8rem;font-size:0.78rem" }, "The feed is read-only — AevenSpace can never post, submit or change anything in Schoology. Treat the link like a password though: anyone who has it can see your calendar. It stays on this device."),
      h("div", { class: "field" }, h("label", null, "Schoology iCal feed link"), urlInp),
      h("p", { class: "int-help", style: "font-size:0.78rem" }, "Don't see an iCal button? Some districts turn the feed off. The ", h("b", null, "Calendar feed (.ics)"), " card below takes any calendar link or downloaded .ics file instead.")),
    footer: [h("button", { class: "btn", onClick: () => closeModal() }, "Cancel"), btn],
  });
}

/* ═══════════════ Calendar feed (.ics — URL or file) ═══════════════
 * Every major LMS exports an iCalendar feed: Canvas ("Calendar → Calendar
 * Feed"), Schoology, Moodle, Blackboard, PowerSchool, Google Calendar. Events
 * become assignments due on the event's date. */
/* A feed entry the student made for THEMSELVES rather than coursework.
 *
 * Canvas stamps every entry in a calendar feed with two things we can read:
 *   UID: event-calendar-event-<id>   (a calendar entry, not an assignment)
 *   URL: …/calendar?include_contexts=user_<id>…   (it lives on the student's
 *                                                  OWN calendar, not a course)
 * Together those mean "the student put this on their personal calendar", which
 * is a to-do in everything but name. Both signals are required: keying on the
 * UID alone would turn a class field trip into a personal errand.
 *
 * This is what makes to-dos work on a feed-only connection. Canvas will not
 * publish "My To Do" planner notes to any feed, but anything added on the
 * calendar's Event tab rides the feed and lands here. */
function isPersonalEntry(e) {
  if (!/event-calendar-event/i.test(e.uid || "")) return false;
  return /[?&]include_contexts=user[_%]/i.test(e.url || "");
}

/* Canvas names a personal feed "<Student name> Calendar (Canvas)". Filing
 * coursework under a course of that name is nonsense — and it is what every
 * Canvas feed import was doing. Strip the decoration down to the platform. */
function feedCourseName(calName, fallbackName) {
  const m = /^(.*?)\s+Calendar\s*\((.+)\)\s*$/.exec((calName || "").trim());
  if (m) return fallbackName || m[2] || "Calendar feed";
  return calName || fallbackName || "Calendar feed";
}

function icsItems(text, fallbackName) {
  const { events, todos, calName } = parseICS(text);
  const today = todayISO();
  // A to-do you set for last Tuesday and never ticked off is exactly the kind
  // of thing this app exists to surface, so open to-dos are pulled from a
  // fortnight back as well as forward. Everything else stays future-only —
  // nobody wants last semester's calendar landing in their work list.
  const backstop = (() => { const d = new Date(); d.setDate(d.getDate() - 14); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; })();
  const inWindow = (e) => (e.todo && !e.done ? e.start >= backstop : e.start >= today);

  const courseFallback = feedCourseName(calName, fallbackName);
  return [...events, ...todos]
    .filter(inWindow)
    .map((e) => {
      // Canvas (and Schoology) title feed events "Assignment name [Course name]"
      // — pull the bracketed course out so items land in their real course.
      const m = e.title.match(/^(.*?)\s*\[([^\]]+)\]\s*$/);
      const personal = !e.todo && isPersonalEntry(e);
      const isTodo = e.todo || personal;
      return {
        title: m ? m[1] : e.title,
        // A personal item belongs to no class; inventing a course for it would
        // clutter the course list. Only coursework falls back to a name.
        course: m ? m[2] : (isTodo ? "" : courseFallback),
        due: e.start,
        time: e.allDay ? "" : e.time,
        kind: isTodo ? "todo" : "assignment",
        done: !!e.done,
        priority: e.priority || "",
        notes: e.desc || "",
        url: e.url || "",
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

/* ═══════════════ Sync preferences (Organic "Sync behaviour" card) ═══════════
 * Persisted alongside the connections so they survive reloads and ride the
 * existing Firestore sync. Three of these do real work today:
 *   • interval      — drives the background scheduler further down this file
 *   • autoSchedule  — imported deadlines are handed to the planner
 *   • skipLowEnergy — placement is deferred on a high-stress check-in
 * `writeBack` only means anything for Google Calendar, the one two-way
 * source; every other provider here is import-only (see the file header). */
const PREF_DEFAULTS = {
  interval: "5",        // "manual", or a whole number of MINUTES as a string
  // Whether the student picked the cadence themselves. Only this makes a
  // stored "manual" their decision rather than an inherited default — see
  // upgradeInterval() below, which is why it must not be dropped.
  intervalChosen: false,
  writeBack: false,
  autoSchedule: true,
  skipLowEnergy: false,
  feed: { blocks: true, deadlines: true, breaks: false },
};
function prefs() {
  const c = conns();
  if (!c.__prefs) c.__prefs = { ...PREF_DEFAULTS, feed: { ...PREF_DEFAULTS.feed } };
  // merge forward so a preference added later doesn't read as undefined
  return Object.assign({}, PREF_DEFAULTS, c.__prefs, { feed: Object.assign({}, PREF_DEFAULTS.feed, c.__prefs.feed) });
}
function setPref(patch) {
  const c = conns();
  c.__prefs = Object.assign({}, prefs(), patch);
  save();
}

/* One-time upgrade for stores written while "Manually only" was the default.
 *
 * A stored "manual" is not evidence anybody wanted it: it was the old default,
 * and prefs() writes the defaults into the store merely by being read, so it
 * landed in the data of everyone who ever opened this screen. `intervalChosen`
 * is the honest signal, and it is set only by the dropdown — so this moves the
 * inherited "manual" to the new 5-minute default exactly once, and never
 * touches a student who has chosen Manually only for themselves.
 *
 * Called at boot, before anything renders, so the screen and the scheduler
 * agree on the cadence from the first paint. */
export function upgradeInterval() {
  const p = conns().__prefs;
  if (!p || p.intervalChosen || p.interval !== "manual") return;
  p.interval = PREF_DEFAULTS.interval;
  save();
}

/* ── how often to check ──
 * The stored value is a plain minute count, so a number the student types is
 * as first-class as a preset; "manual" is the one non-numeric value and means
 * "never on a timer". PRESETS is only what the dropdown offers up front — a
 * custom cadence (and any older stored value, e.g. the 720 that used to spell
 * "twice a day") joins the list as its own option, so the select always shows
 * what is really set instead of quietly snapping to a preset. */
const PRESETS = ["5", "10", "15", "30", "60"];
const MIN_MINUTES = 1, MAX_MINUTES = 1440; // one minute … 24 hours

function intervalLabel(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return "Manually only";
  if (n % 60 === 0) { const hrs = n / 60; return hrs === 1 ? "Every hour" : `Every ${hrs} hours`; }
  return `Every ${n} minute${n === 1 ? "" : "s"}`;
}
/* Minutes currently configured, or 0 for manual. Anything unparseable — an
 * older value, a hand-edited store — reads as manual rather than as a runaway
 * timer, and the ceiling keeps a stray "999999" from meaning "never again". */
function intervalMinutes() {
  const n = Number(prefs().interval);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(Math.max(Math.round(n), MIN_MINUTES), MAX_MINUTES);
}

/* ── provider definitions ──
 * Array order is the render order of the cards. The .ics feed leads: it is the
 * one path that works at every school regardless of LMS, needs no token and no
 * OAuth app, and is where the named providers send people when their own
 * connect flow will not go through. */
const PROVIDERS = [
  {
    id: "ics", name: "Calendar feed (.ics)", tint: "#1E9E7A", iconName: "calendar",
    blurb: "Universal importer — Moodle, Blackboard, PowerSchool or any Google Calendar. Paste the feed URL or upload the file.",
    connect: icsConnect, sync: icsSync,
    // A file-based connection re-reads by opening a file picker, so it can only
    // ever be synced by hand — on a timer it would throw a dialog at whatever
    // screen the student is on. URL feeds re-fetch by themselves and are fine.
    auto: (c) => !!c.url,
    detail: (c) => c.name ? `Imported from ${c.name}` : null,
  },
  {
    id: "canvas", name: "Canvas", tint: "#E2373B", iconName: "book",
    logo: "/assets/brand/integrations/canvas.png",
    blurb: "Assignment due dates, quiz windows and module deadlines from every enrolled course, plus anything on your own Canvas calendar as a to-do.",
    connect: canvasConnect, sync: canvasSync,
    detail: (c) => c.account ? `Connected as ${c.account}` : (c.feedUrl ? "Connected via Calendar Feed" : (c.token ? "Connected via access token" : null)),
    note: (c) => c.todoNote || "",
  },
  {
    id: "gcal", name: "Google Calendar", tint: "#4285F4", iconName: "calendar",
    logo: "/assets/brand/integrations/gcal.svg",
    blurb: "Two-way. Deadlines and Classroom coursework come in; your study blocks go out to your phone's calendar.",
    connect: gcalConnect, sync: gcalSync,
    disconnect: () => GAuth.revoke(),
    detail: (c) => c.account || (c.calendars?.length ? `${c.calendars.length} calendar${c.calendars.length === 1 ? "" : "s"}` : null),
  },
  {
    id: "classroom", name: "Google Classroom", tint: "#1A73E8", iconName: "grid",
    logo: "/assets/brand/integrations/classroom.svg",
    blurb: "Coursework from classes your school runs through Classroom, via each class calendar's secret iCal link. Connecting Google Calendar above covers this too, with no links to paste.",
    connect: classroomConnect, sync: classroomSync,
    detail: (c) => c.feeds?.length ? `${c.feeds.length} class calendar${c.feeds.length === 1 ? "" : "s"}` : null,
  },
  {
    id: "schoology", name: "Schoology", tint: "#56B2E5", iconName: "book",
    logo: "/assets/brand/integrations/schoology.svg",
    blurb: "Assignments, tests and events from every course, straight off your Schoology calendar.",
    connect: schoologyConnect, sync: schoologySync,
    detail: (c) => c.host || (c.url ? "Connected via calendar feed" : null),
  },
  {
    id: "todoist", name: "Todoist", tint: "#E44332", iconName: "checkSquare",
    logo: "/assets/brand/integrations/todoist.svg",
    blurb: "Personal tasks and projects flow into your plan as flexible blocks — projects come in as courses.",
    connect: todoistConnect, sync: todoistSync,
  },
];

/* How many assignments each source has contributed — the design's "Items
 * brought in" figure, counted from real provenance rather than invented. */
function itemsFrom(name) {
  return Assignments.list().filter((a) => a.source === name).length;
}

/* ── one integration card ── */
function providerCard(p, rerender) {
  const connected = isConnected(p.id);
  const c = conns()[p.id] || {};

  // Mark: the real brand logo where we have one, else the app's own icon
  // tinted to the brand colour — never a bare grey square.
  const mark = h("span", { class: "int-mark" });
  if (p.logo) mark.append(h("img", { src: p.logo, alt: "", loading: "lazy" }));
  else { mark.style.color = p.tint; mark.innerHTML = icon(p.iconName, 22); }

  const pill = h("span", { class: `int-pill${connected ? " on" : ""}` }, connected ? "Connected" : "Not connected");

  const actions = h("div", { class: "int-acts" });
  if (!connected) {
    actions.append(h("button", { class: "int-btn primary", onClick: () => p.connect(rerender) }, "Connect"));
  } else {
    const syncBtn = h("button", { class: "int-btn primary" }, "Sync now");
    syncBtn.addEventListener("click", () => runSync(p, syncBtn, rerender));
    actions.append(
      syncBtn,
      h("button", { class: "int-btn", onClick: () => p.connect(rerender) }, "Reconfigure"),
      // OAuth sources revoke at the provider too, so "Disconnect" really means
      // disconnected — not just forgotten on this device.
      h("button", { class: "int-btn", onClick: async () => {
        try { await p.disconnect?.(); } catch { /* local clear still happens */ }
        disconnect(p.id); toast(`${p.name} disconnected`); rerender();
      } }, "Disconnect"));
  }

  const card = h("div", { class: "int-card" },
    h("div", { class: "int-top" },
      mark,
      h("div", { class: "int-id" },
        h("div", { class: "int-name-row" }, h("b", null, p.name), pill),
        h("p", { class: "int-blurb" }, p.blurb)),
      actions));

  // The meta strip only exists once a source is live — an empty
  // Account/Last synced/Items row on a disconnected card reads as broken.
  if (connected) {
    const meta = (label, value) => h("div", { class: "int-meta-cell" },
      h("p", { class: "int-meta-k" }, label), h("p", { class: "int-meta-v" }, value));
    card.append(h("div", { class: "int-meta" },
      meta("Account", p.detail?.(c) || "Connected"),
      meta("Last synced", c.at ? fmt.ago(c.at) : "Not yet"),
      meta("Items brought in", String(itemsFrom(p.name)))));
    // Anything the last sync couldn't fetch, said plainly on the card — an
    // empty To-Do list should never look like a bug in AevenSpace.
    const note = p.note?.(c);
    if (note) card.append(h("p", { class: "int-limit" }, iconEl("alert", 13), note));
  }
  return card;
}

/* Shared by the per-card button and "Sync all now". */
async function runSync(p, btn, rerender, quiet) {
  if (btn) { btn.disabled = true; btn.textContent = "Syncing…"; }
  try {
    const items = await p.sync();
    const { added, skipped, todos } = importItems(items, p.name);
    conns()[p.id].at = Date.now();
    save();
    // Two-way: once new work is in, mirror today's blocks out to Google.
    // Best-effort — a push failure must not make the import look failed.
    if (prefs().writeBack && isConnected("gcal") && added) {
      try {
        const { blocks, dateStr } = collectTodaysBlocks();
        if (blocks.length) await GCal.pushBlocks(blocks, dateStr);
      } catch (e) { console.warn("[Integrations] push-back failed:", e); }
    }
    if (!quiet) {
      const todoNote = todos ? ` (${todos} to-do${todos === 1 ? "" : "s"})` : "";
      toast(added
        ? `${p.name}: ${added} added${todoNote}${skipped ? `, ${skipped} already had` : ""}`
        : `${p.name}: everything already up to date`);
    }
    if (rerender) rerender();
    return { added, skipped, todos };
  } catch (err) {
    if (err.message !== "No file chosen") { // picker cancel isn't an error
      if (!quiet) toast(err.message, "error");
      console.warn("[Integrations] sync failed:", err);
    }
    if (btn) { btn.disabled = false; btn.textContent = "Sync now"; }
    throw err;
  }
}

/* ── status banner ── */
function statusBanner(rerender) {
  const live = PROVIDERS.filter((p) => isConnected(p.id));
  const times = live.map((p) => conns()[p.id]?.at).filter(Boolean);
  const last = times.length ? Math.max(...times) : 0;
  const onPlan = Assignments.list().filter((a) => PROVIDERS.some((p) => a.source === p.name)).length;

  const bits = [`${live.length} of ${PROVIDERS.length} sources connected`];
  if (last) bits.push(`last sync ${fmt.ago(last)}`);
  if (onPlan) bits.push(`${onPlan} item${onPlan === 1 ? "" : "s"} on your plan`);

  const btn = h("button", { class: "int-btn" }, "Sync all now");
  btn.addEventListener("click", async () => {
    if (!live.length) { toast("Connect a source first", "error"); return; }
    btn.disabled = true; btn.textContent = "Syncing…";
    let added = 0, failed = 0;
    for (const p of live) {
      try { added += (await runSync(p, null, null, true)).added; }
      catch { failed++; }
    }
    toast(failed
      ? `Synced ${live.length - failed} of ${live.length} — ${added} new item${added === 1 ? "" : "s"}`
      : (added ? `${added} new item${added === 1 ? "" : "s"} imported` : "Everything already up to date"),
      failed ? "error" : "ok");
    rerender();
  });

  return h("div", { class: "int-status" },
    h("span", { class: "int-dot" }),
    h("p", null, bits.join(" · ")),
    h("div", { class: "int-acts" }, btn));
}

/* ── calendar feed card (publish AevenSpace → your calendar app) ──
 * The reverse direction from the importers above: a read-only .ics of the
 * student's own plan. The token lives in the store so the link is stable
 * across reloads and can be revoked with "Reset link". */
function feedToken() {
  const c = conns();
  if (!c.__feedToken) { c.__feedToken = Math.random().toString(16).slice(2, 10) + Math.random().toString(16).slice(2, 6); save(); }
  return c.__feedToken;
}
function feedUrl() { return `${location.origin}/api/feed/${feedToken()}.ics`; }
/* Whether this device has registered its token against the signed-in account.
 * Until it has, the endpoint has no uid to look up and the link would 404. */
function feedPublished() { return !!conns().__feedPublishedAt; }

/* Register token → uid in Firestore so the endpoint can find this user's data.
 * Written from the client under the user's own credentials, which the existing
 * rules already allow for their own document; the endpoint reads it with the
 * admin SDK. Publishing again after a reset overwrites the old mapping. */
async function publishFeed() {
  const uid = currentUserId();
  if (!uid) throw new Error("Sign in first — a live feed needs an account to read from");
  const { app } = await import("../../auth/firebase-config.js");
  const { getFirestore, doc, setDoc } = await import("https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js");
  const db = getFirestore(app);
  await setDoc(doc(db, "feeds", feedToken()), {
    uid,
    createdAt: Date.now(),
    prefs: { ...prefs().feed },
  });
  conns().__feedPublishedAt = Date.now();
  save();
}

function feedCard(rerender) {
  const p = prefs();
  const url = feedUrl();

  const code = h("code", { class: "int-feed-url" }, url);

  /* Download is the path that works for everyone: the file is built here, from
   * the data already in the browser, so it needs no account and no server. The
   * subscribe link below needs both — see subscribeBtn. */
  const dlBtn = h("button", { class: "int-btn primary" }, "Download .ics");
  dlBtn.addEventListener("click", () => {
    try {
      const f = prefs().feed;
      const text = buildICS(
        { assignments: Assignments.list(), courses: Courses.list() },
        { blocks: f.blocks, deadlines: f.deadlines, breaks: f.breaks, name: "AevenSpace" }
      );
      const events = (text.match(/BEGIN:VEVENT/g) || []).length;
      if (!events) { toast("Nothing to export yet — add an assignment first", "error"); return; }
      const blob = new Blob([text], { type: "text/calendar;charset=utf-8" });
      const a = h("a", { href: URL.createObjectURL(blob), download: "aevenspace.ics", style: "display:none" });
      document.body.append(a);
      a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 0);
      toast(`Downloaded ${events} event${events === 1 ? "" : "s"} — open the file to add them`);
    } catch (e) { toast(`Couldn't build the file: ${e.message}`, "error"); }
  });

  const copyBtn = h("button", { class: "int-btn" }, "Copy link");
  copyBtn.addEventListener("click", async () => {
    // The feed only exists once it has been published for this account: the
    // endpoint reads synced data, so a signed-out device has nothing to serve.
    if (!currentUserId() && !feedPublished()) {
      toast("Sign in to use a live subscribe link — or use Download .ics", "error");
      return;
    }
    try {
      if (navigator.clipboard) await navigator.clipboard.writeText(url);
      else { const t = h("textarea", { style: "position:fixed;opacity:0" }); t.value = url; document.body.append(t); t.select(); document.execCommand("copy"); t.remove(); }
      copyBtn.textContent = "Copied";
      setTimeout(() => { copyBtn.textContent = "Copy link"; }, 1800);
    } catch { toast("Couldn't copy — select the link and copy it manually", "error"); }
  });

  const resetBtn = h("button", { class: "int-btn" }, "Reset link");
  resetBtn.addEventListener("click", () => {
    // Drop the published flag with the token: a new token has no mapping on
    // the server, so leaving the card saying "Live" would be a lie.
    delete conns().__feedToken;
    delete conns().__feedPublishedAt;
    save();
    toast("Feed link reset — the old link no longer works. Publish again to turn the new one on.");
    rerender();
  });

  /* The subscribe link only works once the token is registered against the
   * account, because the endpoint reads the synced copy rather than this
   * device. Publishing is therefore an explicit step, not something that
   * silently happens — and it says plainly what it does. */
  const pubBtn = h("button", { class: "int-btn" }, feedPublished() ? "Re-publish" : "Publish live feed");
  pubBtn.addEventListener("click", async () => {
    pubBtn.disabled = true;
    const was = pubBtn.textContent;
    pubBtn.textContent = "Publishing…";
    try {
      await publishFeed();
      toast("Live feed published — paste the link into your calendar app");
      rerender();
    } catch (e) {
      toast(e.message, "error");
      pubBtn.disabled = false; pubBtn.textContent = was;
    }
  });

  const opts = [
    ["blocks", "Study blocks"],
    ["deadlines", "Deadlines"],
    ["breaks", "Breaks & wellness time"],
  ].map(([k, label]) => checkRow(label, p.feed[k], (on) => setPref({ feed: { ...prefs().feed, [k]: on } })));

  const live = feedPublished();
  return h("div", { class: "int-card" },
    h("div", { class: "int-top" },
      h("span", { class: "int-mark ics" }, "ICS"),
      h("div", { class: "int-id" },
        h("div", { class: "int-name-row" }, h("b", null, "Send your plan to your calendar"),
          live ? h("span", { class: "int-pill on" }, "Live") : null),
        h("p", { class: "int-blurb" },
          "Your deadlines, study blocks and breaks as a calendar. ",
          h("b", null, "Download"), " gives you a file to import anywhere, right now. ",
          h("b", null, "Publish"), " turns on a link you can subscribe to, so it keeps updating on its own."))),
    h("div", { class: "int-feed-row" }, dlBtn, pubBtn),
    live
      ? h("div", { class: "int-feed-row", style: "margin-top:0.6rem" }, code, copyBtn, resetBtn)
      : null,
    h("div", { class: "int-feed-opts" }, ...opts),
    h("p", { class: "int-help", style: "font-size:0.76rem;margin-top:0.6rem" },
      live
        ? "Anyone with this link can read your plan — treat it like a password. “Reset link” makes the old one stop working."
        : "The download works offline and needs no account. A subscribe link needs you signed in, because it's served from your synced data."));
}

/* ── push-to-Google card (the outbound half of two-way sync) ──
 * Only meaningful once Google Calendar is connected, so it hides otherwise
 * rather than sitting there as a dead control. */
function pushCard(rerender) {
  if (!isConnected("gcal")) return null;
  const c = conns().gcal || {};

  const btn = h("button", { class: "int-btn primary" }, "Push today's blocks");
  btn.addEventListener("click", async () => {
    btn.disabled = true; btn.textContent = "Pushing…";
    try {
      const { blocks, dateStr } = collectTodaysBlocks();
      if (!blocks.length) { toast("No timed blocks on today's plan yet", "error"); return; }
      const { written, failed } = await GCal.pushBlocks(blocks, dateStr);
      toast(failed
        ? `Pushed ${written} block${written === 1 ? "" : "s"}, ${failed} couldn't be written`
        : `${written} block${written === 1 ? "" : "s"} on your Google Calendar`, failed ? "error" : "ok");
      rerender();
    } catch (e) { toast(e.message, "error"); }
    finally { btn.disabled = false; btn.textContent = "Push today's blocks"; }
  });

  const clearBtn = h("button", { class: "int-btn" }, "Clear today's");
  clearBtn.addEventListener("click", async () => {
    clearBtn.disabled = true;
    try {
      const n = await GCal.clearPushedFor(todayISO());
      toast(n ? `Removed ${n} block${n === 1 ? "" : "s"} from Google` : "Nothing to remove for today");
      rerender();
    } catch (e) { toast(e.message, "error"); }
    finally { clearBtn.disabled = false; }
  });

  return h("div", { class: "int-card" },
    h("div", { class: "int-top" },
      h("span", { class: "int-mark", style: "color:#4285F4" }),
      h("div", { class: "int-id" },
        h("div", { class: "int-name-row" }, h("b", null, "Push blocks to Google Calendar"),
          h("span", { class: "int-pill on" }, "Two-way")),
        h("p", { class: "int-blurb" }, "Writes your scheduled study blocks to a separate ", h("b", null, "AevenSpace"), " calendar in your Google account — so today's plan is on your phone without opening the app. Pushing again updates the same events instead of duplicating them.")),
      h("div", { class: "int-acts" }, btn, clearBtn)),
    c.lastPush
      ? h("div", { class: "int-meta" },
          h("div", { class: "int-meta-cell" },
            h("p", { class: "int-meta-k" }, "Last pushed"), h("p", { class: "int-meta-v" }, fmt.ago(c.lastPush))))
      : null);
}

/* Today's timed blocks, in the shape pushBlocks() wants. Reads the same
 * assignments Today's Plan draws from, so what lands on the phone matches what
 * the app shows rather than being a second, drifting schedule. */
function collectTodaysBlocks() {
  const dateStr = todayISO();
  const due = Assignments.list().filter((a) => a.due === dateStr && !a.done);
  // Space the day's work from 4pm at 45-minute intervals — the same after-school
  // shape Today's Plan lays out.
  let hh = 16, mm = 0;
  const blocks = due.slice(0, 8).map((a) => {
    const time = `${hh}:${String(mm).padStart(2, "0")}`;
    mm += 45; while (mm >= 60) { mm -= 60; hh++; }
    return {
      time,
      title: a.title,
      sub: Courses.get(a.courseId)?.name || "",
      minutes: 45,
    };
  });
  return { blocks, dateStr };
}

/* ── small controls, styled to the Organic spec ── */
function checkRow(label, checked, onChange) {
  const box = h("input", { type: "checkbox" });
  box.checked = !!checked;
  box.addEventListener("change", () => onChange(box.checked));
  return h("label", { class: "int-chk" }, box, h("span", null, label));
}

function behaviourRow(title, sub, control) {
  return h("div", { class: "int-row" },
    h("div", { class: "int-row-copy" }, h("b", null, title), h("span", null, sub)),
    h("div", { class: "int-acts" }, control));
}

/* Ask for a cadence of the student's own. Whole minutes, from 1 to 24 hours:
 * under a minute is a request to be rate-limited by every provider at once, and
 * past a day "Manually only" is the honest setting. Resolves to a minute string,
 * or null if they backed out — in which case the select snaps back untouched. */
function askCustomInterval(current) {
  return new Promise((resolve) => {
    // Resolve exactly once: the Save/Cancel buttons and onClose all land here.
    let settled = false;
    const done = (v) => { if (!settled) { settled = true; resolve(v); } };

    const inp = h("input", {
      class: "input", type: "number", inputmode: "numeric",
      min: String(MIN_MINUTES), max: String(MAX_MINUTES), step: "1",
      value: String(current || 20),
    });
    const err = h("p", { class: "int-help", style: "color:var(--red);display:none" });
    const submit = () => {
      const n = Math.round(Number(inp.value));
      if (!Number.isFinite(n) || n < MIN_MINUTES || n > MAX_MINUTES) {
        err.textContent = `Enter a whole number of minutes between ${MIN_MINUTES} and ${MAX_MINUTES} (24 hours).`;
        err.style.display = "";
        inp.focus();
        return;
      }
      done(String(n));
      closeModal();
    };
    inp.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); submit(); } });

    openModal({
      title: "Custom sync interval",
      body: h("div", { class: "stack", style: "gap:0.8rem" },
        h("p", { class: "int-help" }, "How many minutes should Aeven wait between checks? Every connected source is pulled on that beat, for as long as AevenSpace is open."),
        h("div", { class: "field" }, h("label", null, "Minutes"), inp),
        err),
      footer: [
        h("button", { class: "btn", onClick: () => { done(null); closeModal(); } }, "Cancel"),
        h("button", { class: "btn primary", onClick: submit }, "Save"),
      ],
      onClose: () => done(null),
    });
  });
}

/* The cadence dropdown: the presets, whatever is actually set (if that isn't
 * one of them), "Manually only", and "Custom…" to type a number. */
function intervalSelect() {
  const sel = h("select", { class: "int-select" });
  let cur = String(prefs().interval ?? "manual");

  const paint = () => {
    const values = [...PRESETS];
    if (cur !== "manual" && !values.includes(cur)) values.push(cur);
    values.sort((a, b) => Number(a) - Number(b));
    sel.innerHTML = "";
    sel.append(
      ...values.map((v) => h("option", { value: v }, intervalLabel(v))),
      h("option", { value: "manual" }, "Manually only"),
      h("option", { value: "custom" }, "Custom…"));
    sel.value = cur;
  };
  paint();

  sel.addEventListener("change", async () => {
    if (sel.value === "custom") {
      const mins = await askCustomInterval(Number(cur) || 20);
      sel.value = cur;        // restore the visible choice either way
      if (!mins) return;      // cancelled — nothing changes
      cur = mins;
    } else {
      cur = sel.value;
    }
    paint();                  // a new custom value earns a permanent option
    // Chosen by hand: from here on this cadence — "Manually only" included —
    // is theirs, and no future default change overwrites it.
    setPref({ interval: cur, intervalChosen: true });
    startAutoSync();          // re-arm on the new beat, now rather than later
    toast(cur === "manual"
      ? "Automatic checks turned off"
      : `Checking for updates ${intervalLabel(cur).toLowerCase()}`);
  });
  return sel;
}

function behaviourCard() {
  const p = prefs();

  return h("div", { class: "int-behaviour" },
    behaviourRow("Check for updates",
      "How often Aeven pulls new assignments and tasks from connected sources, while AevenSpace is open. Pick a preset or set your own.",
      intervalSelect()),
    behaviourRow("Push blocks to Google Calendar",
      "After each sync, today's study blocks are written to your Google Calendar automatically.",
      checkRow("Enabled", p.writeBack, (on) => {
        setPref({ writeBack: on });
        // Honest about scope: Google Calendar is the only two-way source today.
        // Todoist and Canvas still read only.
        if (on && !isConnected("gcal")) toast("Saved — connect Google Calendar to use this", "ok");
        else if (on) toast("Today's blocks will be pushed after each sync", "ok");
      })),
    behaviourRow("Auto-schedule imported deadlines",
      "New coursework gets placed into study blocks that fit your focus pattern. You can always move them.",
      checkRow("Enabled", p.autoSchedule, (on) => setPref({ autoSchedule: on }))),
    behaviourRow("Skip low-energy days",
      "If your check-in reports stress above your threshold, imported work shifts to the next open day.",
      checkRow("Enabled", p.skipLowEnergy, (on) => setPref({ skipLowEnergy: on }))));
}

/* ═══════════════ automatic sync ═══════════════
 * "Every 15 minutes" is only true if something is counting the minutes, so the
 * scheduler lives at module scope rather than on the Integrations screen: it is
 * started once at boot (main.js) and keeps running whichever page is showing.
 *
 * Each pass syncs the sources whose OWN last sync is older than the chosen gap,
 * so pressing "Sync now" resets that source's clock too, and a source connected
 * mid-session is picked up on the next tick. Those timestamps are persisted with
 * the connections, which is what makes the gap survive a reload: reopening the
 * app an hour into a 15-minute cadence syncs immediately instead of starting the
 * countdown over.
 *
 * Honest about scope: this runs while AevenSpace is open. There is no service
 * worker, so nothing syncs with the tab closed — the pass on next open covers it. */
let tickTimer = null;
let syncing = false;      // one pass at a time; a slow sync must not stack up
let schedulerWired = false;

/* Providers a timer is allowed to drive. Anything that needs the student's
 * hands (see the .ics `auto` flag) stays out of background passes. */
function autoSyncable(p) {
  return isConnected(p.id) && (p.auto ? p.auto(conns()[p.id] || {}) : true);
}

/* One pass over everything that is due. Quiet by design: a background failure
 * (offline, an expired token) leaves that card's "Last synced" untouched and is
 * retried on the next tick instead of interrupting whatever is on screen. */
async function runDueSyncs(rerender) {
  const ms = intervalMinutes() * 60000;
  if (!ms || syncing) return 0;
  const now = Date.now();
  const due = PROVIDERS.filter((p) => autoSyncable(p) && now - (conns()[p.id]?.at || 0) >= ms);
  if (!due.length) return 0;

  syncing = true;
  let added = 0;
  try {
    for (const p of due) {
      try { added += (await runSync(p, null, null, true)).added; }
      catch { /* stay quiet on a background pass */ }
    }
  } finally { syncing = false; }

  if (added) {
    toast(`${added} new item${added === 1 ? "" : "s"} imported`);
    // Repaint whatever screen is showing — work that arrived on a timer should
    // appear on Today as readily as on the Integrations page.
    if (rerender) rerender();
    else window.dispatchEvent(new Event("aeven:refresh"));
  }
  return added;
}

/* Poll on a beat rather than arming one long timer per source: a laptop that
 * slept through three ticks then syncs on the first tick after it wakes, and the
 * check itself is two timestamp comparisons. The beat tracks the chosen gap so a
 * 5-minute cadence is not served by the same heartbeat as a daily one. */
function tickFor(mins) {
  return Math.max(10000, Math.min(30000, (mins * 60000) / 4));
}

/* Called at boot and whenever the interval changes, so a new choice takes effect
 * immediately instead of on the next visit to Integrations. */
export function startAutoSync() {
  if (!schedulerWired) {
    schedulerWired = true;
    // A backgrounded tab has its timers throttled hard, so catch up the moment
    // it comes back to the front rather than waiting out a stretched tick.
    document.addEventListener("visibilitychange", () => { if (!document.hidden) runDueSyncs(); });
    // A pass that failed while offline is worth retrying as soon as there's a
    // network again, rather than sitting on stale work for another full gap.
    window.addEventListener("online", () => runDueSyncs());
  }
  if (tickTimer) { clearInterval(tickTimer); tickTimer = null; }
  const mins = intervalMinutes();
  if (!mins) return;        // manual: no timer at all
  tickTimer = setInterval(() => runDueSyncs(), tickFor(mins));
  runDueSyncs();            // anything already overdue shouldn't wait a tick
}

/* ── paste-import card ──
 * The fallback for a school that blocks every automated route. Canvas keeps
 * "My To Do" items as planner notes, which it publishes to no feed, and a
 * district can switch off both access tokens and personal calendar events —
 * at which point nothing can reach them but the student's own clipboard. */
function pasteCard(rerender) {
  const mark = h("span", { class: "int-mark" });
  mark.style.color = "#7a8a5e";
  mark.innerHTML = icon("list", 22);
  return h("div", { class: "int-card" },
    h("div", { class: "int-top" },
      mark,
      h("div", { class: "int-id" },
        h("div", { class: "int-name-row" }, h("b", null, "Paste a list")),
        h("p", { class: "int-blurb" }, "Copy your To-Dos out of Canvas (or anywhere) and paste them in. Bullets, checkboxes and dates like “Friday” or “9/5” are read automatically. Works when your school blocks access tokens and calendar events — nothing leaves this device.")),
      h("div", { class: "int-acts" },
        h("button", { class: "int-btn primary", onClick: () => openPasteImport(rerender) }, "Paste now"))));
}

export const integrationsView = {
  id: "integrations", title: "Integrations", icon: "grid",
  render(el) {
    const rerender = () => this.render(el);
    el.innerHTML = "";

    const group = (label, ...kids) => h("div", { class: "int-group" },
      h("p", { class: "int-gtitle" }, label), ...kids);

    el.append(
      pageHead("Account", "Integrations",
        "Pull coursework and tasks in from the tools you already use. Aeven schedules them into your day around your energy and stress check-ins."),
      statusBanner(rerender),
      group("Connected sources",
        h("div", { class: "int-list" }, ...PROVIDERS.map((p) => providerCard(p, rerender)))),
      group("Type or paste it in", pasteCard(rerender)),
      group("Calendar feed", feedCard(rerender)),
      ...(isConnected("gcal") ? [group("Push to Google", pushCard(rerender))] : []),
      group("Sync behaviour", behaviourCard()),
      h("p", { class: "int-note" },
        "Connections talk directly from your browser to the platform — AevenSpace has no server in the middle. Nothing is written back anywhere except your own Google Calendar, and only if you switch that on. Tokens are saved on this device alongside your data, so only connect on a device you trust. Imported assignments become normal AevenSpace tasks you can edit, break down and plan around; re-syncing skips anything you already have."));

    runDueSyncs(rerender);
  },
};
