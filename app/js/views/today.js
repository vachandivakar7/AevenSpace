/** Today — the Organic home screen (design S1). One question answered:
 *  what should I do next?
 *
 *  Structure: top strip (search · context · add) → dated greeting → the
 *  three priorities (hard cap) → the day spine (school events + Aeven-placed
 *  study blocks, provisional until kept) → coming up + weekly promises →
 *  the sage Aeven rail on the right. All real data: assignments, imported
 *  school events (.ics / LMS), the planner, and focus history. */
import { S, save, Assignments, Courses, SchoolCal, Convos, hoursByDay, streak, todayStr } from "../store.js";
import { h, icon, iconEl, fmt, relDue, toastUndo } from "../ui.js";
import { todayPlan, aevenRespond } from "../ai.js";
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
  if (a.type !== "deadline" && a.duration) metaBits.push(`takes about ${fmt.mins(a.duration)}`);
  if (pct) metaBits.push(`${pct}% done`);
  const tagClass = r.tone === "urgent" ? "t-acc" : r.tone === "warn" ? "t-sage" : "t-neutral";
  return h("div", { class: "o-prio" + (isNow ? " now" : "") },
    check,
    h("span", { class: "op-n" }, String(i + 1)),
    h("div", { class: "op-body" },
      h("p", { class: "op-title" }, a.title),
      h("p", { class: "op-meta" }, metaBits.join(" · "))),
    /* "Start here" on the first row, otherwise how long until it is due.
       The old bar-and-percentage column read as a progress tracker on work
       that has not been started, so its share now lives in the meta line. */
    isNow
      ? h("span", { class: "o-tag t-acc op-tag" }, "Start here")
      : h("span", { class: `o-tag ${tagClass} op-tag` }, r.label));
}

/* The day spine: when today's work is scheduled.
 *
 * Aeven's proposed study blocks are provisional — dashed sage border on a
 * sage tint — until you keep one. "Keep it" settles the block in place: the
 * border goes solid, the provisional green drops away, and the buttons are
 * replaced by a quiet "On your day" note. Kept blocks survive a re-render
 * (they are recorded in `kept`), so the state does not spring back the next
 * time the view refreshes. */
function daySpine(kept, dismissed) {
  const t = todayStr();
  const nowMins = new Date().getHours() * 60 + new Date().getMinutes();
  const toMins = (hhmm) => { const [H, M] = (hhmm || "0:0").split(":").map(Number); return H * 60 + (M || 0); };

  // School-calendar events are all-day (imported .ics): shown as day banners.
  const banners = SchoolCal.on(t).map((e) => ({ kind: "banner", title: e.title }));

  let planned = [];
  try {
    planned = (todayPlan() || [])
      .filter((s) => s.time && !dismissed.has(s.label))
      .map((s) => s.kind === "break"
        ? { kind: "break", time: s.time, title: s.label, sub: fmt.mins(s.mins) }
        : { kind: "aeven", time: s.time, title: s.label, sub: fmt.mins(s.mins), label: s.label });
  } catch { /* planner unavailable — spine still shows banners */ }

  const slots = [...planned].sort((a, b) => toMins(a.time) - toMins(b.time));

  const spine = h("div", { class: "o-spine" });
  banners.forEach((b) => spine.append(
    h("div", { class: "o-slot", style: "margin-left:-8px;padding:10px 14px;background:var(--surface);border-radius:14px" },
      h("p", { class: "os-title" }, b.title),
      h("p", { class: "os-sub" }, "from your school calendar"))));
  if (!slots.length) {
    spine.append(h("p", { class: "o-quiet", style: "padding:8px 0" },
      "Nothing scheduled yet. Add work and Aeven will find time for it, or import your school calendar in Settings → Integrations."));
    return spine;
  }
  slots.forEach((s) => {
    if (s.kind === "aeven") {
      const isKept = kept.has(s.label);
      const block = h("div", { class: "o-aeven-slot" + (isKept ? " is-kept" : "") },
        h("span", { class: "os-time" }, fmt.time12(s.time)),
        h("p", { class: "oa-title" }, s.title),
        h("p", { class: "oa-why" }, s.sub));
      const settle = () => {
        block.classList.add("is-kept");
        const acts = block.querySelector(".oa-actions");
        if (acts) acts.replaceWith(h("p", { class: "oa-kept-note" }, "On your day"));
      };
      if (isKept) {
        block.append(h("p", { class: "oa-kept-note" }, "On your day"));
      } else {
        block.append(h("div", { class: "oa-actions" },
          h("button", { class: "o-btn p", onClick: () => { kept.add(s.label); settle(); } }, "Keep it"),
          h("button", { class: "o-btn g", onClick: () => { dismissed.add(s.label); block.remove(); } }, "Not today")));
      }
      spine.append(block);
    } else {
      spine.append(h("div", { class: "o-slot" + (toMins(s.time) < nowMins - 45 ? " past" : "") },
        h("span", { class: "os-time" }, fmt.time12(s.time)),
        h("span", { class: "os-dot", style: "background:rgba(32,30,29,.2)" }),
        h("p", { class: "os-title quiet" }, s.title),
        h("p", { class: "os-sub" }, s.sub)));
    }
  });
  return spine;
}

/* right column: what is NOT already listed above, plus this week's promises.
 * `shown` carries the ids of the priorities so nothing appears twice. */
function comingUp(shown) {
  const t = todayStr();
  const items = Assignments.list()
    .filter((a) => a.status !== "done" && a.due && a.due > t && !shown.has(a.id))
    .sort((a, b) => a.due.localeCompare(b.due))
    .slice(0, 4);
  const wrap = h("div", { class: "o-coming" });
  if (!items.length) wrap.append(h("p", { class: "o-quiet" }, "Nothing else this week — what's above is the whole list."));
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
    // 6px hugged the subtitle that used to sit here; without it the heading
    // needs the normal gap to the first promise row.
    h("h3", { class: "o-h3-sm", style: "margin-bottom:14px" }, "This week's promise"),
    h("div", { class: "o-promise" },
      h("div", { class: "opr-head" },
        h("span", { class: "opr-label" }, `Study ${goalH} hours`),
        h("span", { class: "opr-num" }, String(hrs))),
      h("div", { class: "opr-cells" }, cells)),
    h("div", { class: "o-promise" },
      h("div", { class: "opr-head" },
        h("span", { class: "opr-label" }, "Nothing finished late"),
        h("span", { class: "opr-num sage" }, `${sk} day${sk === 1 ? "" : "s"}`)),
      // With a run going the day count says it; only the empty state needs
      // a line telling you how to start one.
      sk ? null : h("p", { class: "opr-note" }, "Finish something on time today to start a run.")));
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
  /* ── the rail is a real conversation, not a launcher ──
     Every control here used to stash a prefill in sessionStorage and jump to
     #/aeven. Asking a question meant losing the screen you were reading — the
     one thing the answer is usually about. The exchange happens in place now;
     the full screen is still one click away for history and longer sessions.

     Replies go through the same aevenRespond() the Aeven screen uses, so
     tool-actions, the LLM proxy and the local fallback all behave identically
     rather than drifting into a second implementation. */
  const thread = h("div", { class: "ar-thread", hidden: "" });
  const askInp = h("input", { placeholder: "Ask Aeven about today…" });

  // One conversation per day, so the rail keeps context within a session and
  // the Aeven screen shows the same thread rather than a separate history.
  let convoId = null;
  const convo = () => {
    if (convoId) { const c = Convos.get(convoId); if (c) return c; }
    const title = `Today · ${fmt.date(todayStr())}`;
    const existing = Convos.list().find((c) => c.title === title);
    const c = existing || Convos.create(title);
    convoId = c.id;
    return c;
  };

  const bubble = (who, text) => h("div", { class: `ar-msg ar-msg--${who}` },
    who === "aeven" ? h("span", { class: "ar-msg-orb" }, h("img", { src: "/assets/brand/mark.svg", alt: "" })) : null,
    h("div", { class: "ar-msg-body" }, text));

  let busy = false;
  async function ask(text) {
    if (busy || !text.trim()) return;
    busy = true;
    thread.hidden = false;
    askInp.value = "";
    const c = convo();
    Convos.push(c.id, { role: "user", text });
    thread.append(bubble("me", text));

    const thinking = h("div", { class: "ar-msg ar-msg--aeven ar-thinking" },
      h("span", { class: "ar-msg-orb" }, h("img", { src: "/assets/brand/mark.svg", alt: "" })),
      h("div", { class: "ar-msg-body" }, h("i"), h("i"), h("i")));
    thread.append(thinking);
    thread.scrollTop = thread.scrollHeight;

    let reply;
    try {
      reply = await aevenRespond(text, c.messages.slice(0, -1));
    } catch {
      reply = { text: "I couldn't reach my brain just then. Try again in a moment." };
    }
    thinking.remove();
    const answer = (reply && reply.text) || "Sorry — nothing came back.";
    Convos.push(c.id, { role: "aeven", text: answer });
    thread.append(bubble("aeven", answer));
    thread.scrollTop = thread.scrollHeight;
    busy = false;
  }

  // Kept for the one case where leaving really is the point: opening the
  // full screen with its history, longer answers and tool cards.
  const openFull = () => { location.hash = "#/aeven"; };
  const suggestions = [
    ["heart", "Plan my day around how I feel", "Plan my day around how I'm feeling right now"],
    ["oCheck", "Quiz me on my hardest course", "Quiz me on my hardest course — 10 questions"],
    ["oCal", "Rebuild my week around what's due", "Rebuild my week around what's due"],
  ];
  const dismiss = h("button", {
    class: "ar-dismiss", "aria-label": "Hide Aeven", title: "Hide Aeven",
    onClick: () => { S.settings.aevenRail = false; save(); refresh(); },
  }, iconEl("x", 14, 2.75));
  return h("aside", { class: "o-airail" },
    h("div", { class: "ar-head" },
      h("span", { class: "ar-orb" }, h("img", { src: "/assets/brand/mark.svg", style: "width:17px;height:17px;object-fit:contain", alt: "" })),
      h("span", { class: "ar-name" }, "Aeven"),
      // the full screen is still one click away — history, longer answers,
      // tool cards — it just is not the only way to ask a question now
      h("button", { class: "ar-expand", title: "Open the full Aeven screen", "aria-label": "Open the full Aeven screen", onClick: openFull }, iconEl("arrowUpRight", 14, 2.75)),
      dismiss),
    h("p", { class: "ar-note" }, note),
    h("div", { class: "o-aicard" },
      h("span", { class: "ak" }, "What I noticed"),
      h("p", null, soon
        ? "Your nearest deadline is the one to open first — starting is the part that stalls."
        : "Your focus hours land best before dinner. Protect that window today."),
      h("button", { class: "o-btn p", onClick: () => ask("Help me start my next assignment") }, "Help me start it")),
    h("div", null,
      h("span", { class: "ak", style: "color:rgba(32,30,29,.42)" }, "Right now, you could"),
      h("div", { class: "o-ar-list" },
        suggestions.map(([ic, label, prompt], i) =>
          h("button", { class: "o-ar-item" + (i === 0 ? " hot" : ""), onClick: () => ask(prompt) },
            iconEl(ic, 17, 2.75), label)))),
    thread,
    h("form", { class: "o-ar-ask", onSubmit: (e) => { e.preventDefault(); ask(askInp.value); } },
      askInp,
      h("button", { class: "ar-send", type: "submit", "aria-label": "Ask Aeven" }, "→")));
}

/* Which of today's proposed blocks have been kept or waved off. Module scope,
   not render scope: the view re-renders on every aeven:refresh, and a kept
   block that reverted to dashed-and-green on the next refresh would read as
   the app forgetting the decision. Keyed by plan label and reset when the
   date rolls over, since tomorrow's plan is a fresh set of proposals. */
let planDay = todayStr();
let kept = new Set();
let dismissed = new Set();

export default {
  id: "today", title: "Today", icon: "oHome",
  render(el) {
    el.innerHTML = "";
    if (planDay !== todayStr()) { planDay = todayStr(); kept = new Set(); dismissed = new Set(); }
    const now = new Date();
    const prios = priorities();
    const shown = new Set(prios.map((a) => a.id));
    const evToday = SchoolCal.on(todayStr()).length;

    // Only the empty state carries a lede now. With work on the board the
    // numbered list speaks for itself, so the instruction line is dropped.
    const lede = prios.length ? "" : "Nothing pressing. A rare, honest zero — spend it well.";

    // Aeven's rail is dismissible; when it is gone the grid collapses to one
    // column and a small button in the top strip brings it back.
    const railOn = S.settings.aevenRail !== false;
    const showRail = h("button", {
      class: "o-show-rail", "aria-label": "Show Aeven", title: "Show Aeven",
      onClick: () => { S.settings.aevenRail = true; save(); refresh(); },
    }, iconEl("oSpark", 15, 2.75), "Aeven");

    el.append(h("div", { class: "o-with-rail" + (railOn ? "" : " no-rail") },
      h("div", { class: "o-main-col" },
        h("div", { class: "o-top" },
          h("button", { class: "o-search", onClick: () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: true })) },
            iconEl("oSearch", 16, 2.75), "Search anything", h("kbd", null, "⌘K")),
          railOn ? null : showRail,
          h("button", { class: "o-btn s", onClick: () => openQuickAdd() }, "＋ Add work")),

        h("p", { class: "o-eyebrow" }, `${fmt.date(todayStr())} · ${fmt.time12(`${now.getHours()}:${String(now.getMinutes()).padStart(2, "0")}`)}`),
        h("h1", { class: "o-display" }, `${daypart()}, ${firstName()}.`),
        lede ? h("p", { class: "o-lede" }, lede) : null,

        prios.length
          ? h("div", null,
              h("h3", { class: "o-h3-sm", style: "margin-bottom:10px" }, "Work on these, in this order"),
              h("div", { class: "o-prios" }, prios.map((a, i) => prioRow(a, i))))
          : null,

        h("div", { class: "o-daygrid" },
          h("div", null,
            h("div", { style: "display:flex;align-items:baseline;justify-content:space-between;margin-bottom:22px" },
              h("h3", { class: "o-h3" }, "When to do it"),
              // the count is worth showing; its empty state was just noise
              evToday ? h("span", { class: "o-subcount" }, `${evToday} on the calendar`) : null),
            daySpine(kept, dismissed)),
          h("div", { style: "display:flex;flex-direction:column;gap:38px" },
            h("div", null, h("h3", { class: "o-h3-sm" }, "Later this week"), comingUp(shown)),
            promises()))),
      railOn ? aevenRail() : null));
  },
};
