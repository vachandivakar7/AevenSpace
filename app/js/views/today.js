/** Today — the Organic home screen (design S1). One question answered:
 *  what should I do next?
 *
 *  Structure: top strip (search · context · add) → dated greeting → the
 *  three priorities (hard cap) → the day spine (school events + Aeven-placed
 *  study blocks, provisional until kept) → coming up + weekly promises →
 *  the sage Aeven rail on the right. All real data: assignments, imported
 *  school events (.ics / LMS), the planner, and focus history. */
import { S, Assignments, Courses, SchoolCal, hoursByDay, streak, todayStr } from "../store.js";
import { h, icon, iconEl, fmt, relDue, toast, toastUndo } from "../ui.js";
import { todayPlan } from "../ai.js";
import { openAssignmentModal } from "./assignments.js";
import { openQuickAdd } from "../quickAdd.js";

const refresh = () => window.dispatchEvent(new Event("aeven:refresh"));

function firstName() { return (S.profile.name || "there").trim().split(/\s+/)[0]; }
function daypart() {
  const hr = new Date().getHours();
  return hr < 5 ? "Up late" : hr < 12 ? "Morning" : hr < 17 ? "Afternoon" : "Evening";
}

/* the three priorities: overdue first, then soonest-due open work */
function priorities() {
  const seen = new Set();
  const out = [];
  for (const a of [...Assignments.overdue(), ...Assignments.dueWithin(7)]) {
    if (a.status === "done" || seen.has(a.id)) continue;
    seen.add(a.id); out.push(a);
    if (out.length === 3) break;
  }
  return out;
}

function prioRow(a, i) {
  const c = Courses.get(a.courseId);
  const r = relDue(a.due, todayStr());
  const pct = a.status === "doing" ? 50 : 0;
  const isNow = i === 0;
  const check = h("button", { class: "op-check", "aria-label": "Mark done", html: icon("check", 13, 3.5) });
  check.addEventListener("click", () => {
    Assignments.toggle(a.id);
    check.classList.add("done");
    toastUndo("Marked done", () => { Assignments.toggle(a.id); refresh(); });
    setTimeout(refresh, 350);
  });
  const metaBits = [];
  if (a.due) metaBits.push(a.time ? `Due ${fmt.time12(a.time)}` : `Due ${fmt.date(a.due)}`);
  if (c) metaBits.push(c.name);
  if (a.type !== "deadline" && a.duration) metaBits.push(`about ${fmt.mins(a.duration)} of work`);
  const tagClass = r.tone === "urgent" ? "t-acc" : r.tone === "warn" ? "t-sage" : "t-neutral";
  return h("div", { class: "o-prio" + (isNow ? " now" : "") },
    check,
    h("span", { class: "op-n" }, String(i + 1)),
    h("div", { class: "op-body" },
      h("p", { class: "op-title" }, a.title),
      h("p", { class: "op-meta" }, metaBits.join(" · "))),
    h("span", { class: `o-tag ${tagClass} op-tag` }, r.label),
    h("span", { class: "op-prog" },
      h("span", { class: "op-bar" }, h("i", { style: `width:${pct}%` })),
      h("span", { class: "op-pct" }, pct ? `${pct}%` : "—")));
}

/* the day spine: today's imported school events + Aeven-placed focus blocks */
function daySpine(dismissed) {
  const t = todayStr();
  const nowMins = new Date().getHours() * 60 + new Date().getMinutes();
  const toMins = (hhmm) => { const [H, M] = (hhmm || "0:0").split(":").map(Number); return H * 60 + (M || 0); };

  // School-calendar events are all-day (imported .ics): shown as day banners.
  const banners = SchoolCal.on(t).map((e) => ({ kind: "banner", title: e.title }));

  // Aeven's plan for today → the timed spine. Focus blocks become provisional
  // sage brackets; breaks become quiet untimed rows between them.
  let planned = [];
  try {
    planned = (todayPlan() || [])
      .filter((s) => s.time && !dismissed.has(s.label))
      .map((s) => s.kind === "break"
        ? { kind: "break", time: s.time, title: s.label, sub: fmt.mins(s.mins) }
        : { kind: "aeven", time: s.time, title: `${s.label} — ${fmt.mins(s.mins)}`, label: s.label });
  } catch { /* planner unavailable — spine still shows banners */ }

  const slots = [...planned].sort((a, b) => toMins(a.time) - toMins(b.time));

  const spine = h("div", { class: "o-spine" });
  banners.forEach((b) => spine.append(
    h("div", { class: "o-slot", style: "margin-left:-8px;padding:10px 14px;background:var(--surface);border-radius:14px" },
      h("p", { class: "os-title" }, b.title),
      h("p", { class: "os-sub" }, "school calendar"))));
  if (!slots.length) {
    spine.append(h("p", { class: "o-quiet", style: "padding:8px 0" },
      "Nothing on the clock today. Import your school calendar in Settings → Integrations, or add work and Aeven will shape the day."));
    return spine;
  }
  slots.forEach((s) => {
    if (s.kind === "aeven") {
      const block = h("div", { class: "o-aeven-slot" },
        h("span", { class: "os-time" }, fmt.time12(s.time)),
        h("div", { class: "o-aeven-kicker" }, iconEl("oSpark", 14, 2.75), "Placed by Aeven · study block"),
        h("p", { class: "oa-title" }, s.title),
        h("p", { class: "oa-why" }, "Fits the open gap in your day — provisional until you keep it."),
        h("div", { class: "oa-actions" },
          h("button", { class: "o-btn p", onClick: () => { block.querySelector(".oa-actions").remove(); block.style.borderStyle = "solid"; toast("Kept — it's on your day"); } }, "Keep it"),
          h("button", { class: "o-btn s", onClick: () => { toast("Rebuilding the plan"); refresh(); } }, "Move"),
          h("button", { class: "o-btn g", onClick: () => { dismissed.add(s.label); block.remove(); } }, "Not today")));
      spine.append(block);
    } else {
      spine.append(h("div", { class: "o-slot" + (toMins(s.time) < nowMins - 45 ? " past" : "") },
        h("span", { class: "os-time" }, fmt.time12(s.time)),
        h("span", { class: "os-dot", style: s.kind === "break" ? "background:rgba(32,30,29,.2)" : "" }),
        h("p", { class: "os-title" + (s.kind === "break" ? " quiet" : "") }, s.title),
        s.sub ? h("p", { class: "os-sub" }, s.sub) : null));
    }
  });
  return spine;
}

/* right column: coming up + this week's promises */
function comingUp() {
  const t = todayStr();
  const items = Assignments.list()
    .filter((a) => a.status !== "done" && a.due && a.due > t)
    .sort((a, b) => a.due.localeCompare(b.due))
    .slice(0, 4);
  const wrap = h("div", { class: "o-coming" });
  if (!items.length) wrap.append(h("p", { class: "o-quiet" }, "Nothing else on the horizon."));
  const DOT = ["var(--acc-500)", "var(--sage-400)", "var(--acc-700)", "var(--sage-600)"];
  items.forEach((a, i) => {
    const d = new Date(a.due + "T00:00:00");
    const days = Math.round((d - new Date(t + "T00:00:00")) / 86400000);
    const label = days <= 6 ? ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getDay()] : fmt.short(a.due);
    wrap.append(h("div", { class: "o-coming-row" },
      h("span", { class: "oc-day" }, label),
      h("span", { class: "oc-dot", style: `background:${DOT[i % 4]}` }),
      h("span", { class: "oc-title" }, a.title)));
  });
  return wrap;
}

function promises() {
  const goalH = 8;
  const mins = hoursByDay(7).reduce((s, d) => s + d.minutes, 0);
  const hrs = Math.round((mins / 60) * 10) / 10;
  const cells = [];
  for (let i = 0; i < 7; i++) {
    const filled = hrs - i * (goalH / 7);
    cells.push(h("span", { class: filled >= goalH / 7 ? "full" : filled > 0 ? "half" : "" }));
  }
  const sk = streak();
  return h("div", null,
    h("h3", { class: "o-h3-sm", style: "margin-bottom:6px" }, "This week's promise"),
    h("p", { class: "o-quiet" }, "Steady beats heroic. Here's where you stand."),
    h("div", { class: "o-promise" },
      h("div", { class: "opr-head" },
        h("span", { class: "opr-label" }, `Study ${goalH} hours`),
        h("span", { class: "opr-num" }, String(hrs))),
      h("div", { class: "opr-cells" }, cells)),
    h("div", { class: "o-promise" },
      h("div", { class: "opr-head" },
        h("span", { class: "opr-label" }, "Nothing finished late"),
        h("span", { class: "opr-num sage" }, `${sk} day${sk === 1 ? "" : "s"}`)),
      h("p", { class: "opr-note" }, sk ? "Longest run counts. Today keeps it alive." : "Finish something on time today to start a run.")));
}

/* the sage Aeven rail */
function aevenRail() {
  const open = Assignments.open().length;
  const soon = Assignments.dueWithin(2).filter((a) => a.status !== "done").length;
  const note = soon > 1
    ? `I read your week. The next two days are heavy — ${soon} things land at once — so today's plan pulls the biggest one forward.`
    : open
      ? `I read your week. ${open} open piece${open === 1 ? "" : "s"} of work, nothing alarming — today is about steady progress.`
      : "Nothing open right now. Good time to get ahead — or genuinely rest.";
  const go = (prefill) => {
    if (prefill) sessionStorage.setItem("aeven:prefill", prefill);
    location.hash = "#/aeven";
  };
  const askInp = h("input", { placeholder: "Ask Aeven about today…" });
  const suggestions = [
    ["heart", "Plan my day around how I feel", "Plan my day around how I'm feeling right now"],
    ["oCheck", "Quiz me on my hardest course", "Quiz me on my hardest course — 10 questions"],
    ["oCal", "Rebuild my week around what's due", "Rebuild my week around what's due"],
  ];
  return h("aside", { class: "o-airail" },
    h("div", { class: "ar-head" },
      h("span", { class: "ar-orb" }, h("img", { src: "../../assets/aeven-logo-google.png", style: "width:17px;height:17px;object-fit:contain", alt: "" })),
      h("span", { class: "ar-name" }, "Aeven"),
      h("span", { class: "ar-kbd" }, "⌘K")),
    h("p", { class: "ar-note" }, note),
    h("div", { class: "o-aicard" },
      h("span", { class: "ak" }, "What I noticed"),
      h("p", null, soon
        ? "Your nearest deadline is the one to open first — starting is the part that stalls."
        : "Your focus hours land best before dinner. Protect that window today."),
      h("button", { class: "o-btn p", onClick: () => go("Help me start my next assignment") }, "Help me start it")),
    h("div", null,
      h("span", { class: "ak", style: "color:rgba(32,30,29,.42)" }, "Right now, you could"),
      h("div", { class: "o-ar-list" },
        suggestions.map(([ic, label, prompt], i) =>
          h("button", { class: "o-ar-item" + (i === 0 ? " hot" : ""), onClick: () => go(prompt) },
            iconEl(ic, 17, 2.75), label)))),
    h("form", { class: "o-ar-ask", onSubmit: (e) => { e.preventDefault(); if (askInp.value.trim()) go(askInp.value.trim()); } },
      askInp,
      h("button", { class: "ar-send", type: "submit", "aria-label": "Ask Aeven" }, "→")));
}

export default {
  id: "today", title: "Today", icon: "oHome",
  render(el) {
    el.innerHTML = "";
    const dismissed = new Set();
    const now = new Date();
    const open = Assignments.open().length;
    const dueToday = Assignments.dueOn(todayStr()).filter((a) => a.status !== "done").length;
    const prios = priorities();
    const evToday = SchoolCal.on(todayStr()).length;

    const lede = prios.length
      ? `${Math.min(prios.length, 3)} thing${prios.length === 1 ? "" : "s"} matter${prios.length === 1 ? "s" : ""} today. The rest can wait.`
      : "Nothing pressing. A rare, honest zero — spend it well.";

    el.append(h("div", { class: "o-with-rail" },
      h("div", { class: "o-main-col" },
        h("div", { class: "o-top" },
          h("button", { class: "o-search", onClick: () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: true })) },
            iconEl("oSearch", 16, 2.75), "Search anything", h("kbd", null, "⌘K")),
          h("span", { class: "o-context" }, `${open} open · ${dueToday} due today`),
          h("button", { class: "o-btn s", onClick: () => openQuickAdd() }, "＋ Add work")),

        h("p", { class: "o-eyebrow" }, `${fmt.date(todayStr())} · ${fmt.time12(`${now.getHours()}:${String(now.getMinutes()).padStart(2, "0")}`)}`),
        h("h1", { class: "o-display" }, `${daypart()}, ${firstName()}.`),
        h("p", { class: "o-lede" }, lede),

        prios.length
          ? h("div", { class: "o-prios" }, prios.map((a, i) => prioRow(a, i)))
          : null,

        h("div", { class: "o-daygrid" },
          h("div", null,
            h("div", { style: "display:flex;align-items:baseline;justify-content:space-between;margin-bottom:22px" },
              h("h3", { class: "o-h3" }, "Your day"),
              h("span", { class: "o-subcount" }, evToday ? `${evToday} on the calendar` : "no classes imported")),
            daySpine(dismissed)),
          h("div", { style: "display:flex;flex-direction:column;gap:38px" },
            h("div", null, h("h3", { class: "o-h3-sm" }, "Coming up"), comingUp()),
            promises()))),
      aevenRail()));
  },
};
