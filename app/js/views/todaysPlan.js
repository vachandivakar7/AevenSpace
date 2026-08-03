/** Today's Plan — the Organic "Aevenspace Today's Plan" template as its own
 *  rail page (#/plan). The whole day is derived from this morning's mental
 *  health check-in: capacity = f(mood, energy, stress) picks how many study
 *  blocks fit and how long they run; high stress inserts a reset before the
 *  first block; everything that doesn't fit is re-dated, not dropped.
 *
 *  The check-in dials are live — adjusting one updates the stored check-in
 *  (Wellness.saveCheckin) and rebuilds the plan; a "Feeling different?"
 *  retune trims or extends the day without touching the check-in itself. */
import { Wellness, Assignments, Courses, todayStr, addDaysStr } from "../store.js";
import { h, icon, toast, relDue, fmt } from "../ui.js";
import { start, setTask } from "../timer.js";

const WORDS = {
  energy: ["Empty", "Low", "Steady", "High", "Full"],
  stress: ["Calm", "Easy", "Moderate", "Tense", "Flooded"],
  focus: ["Scattered", "Hazy", "Present", "Sharp", "Locked in"],
};
const SHAPES = [
  { count: 1, len: 15, word: "A rough day" },
  { count: 2, len: 20, word: "A gentle day" },
  { count: 3, len: 25, word: "A steady day" },
  { count: 4, len: 35, word: "A full day" },
  { count: 5, len: 45, word: "A big day" },
];
const SLOTS = ["11:00", "4:00", "5:10", "6:20", "7:30"];
const hrs = (m) => (m >= 60 ? `${Math.floor(m / 60)}h ${m % 60 ? `${m % 60}m` : ""}` : `${m}m`).trim();

/* Open work due soonest (within ~a week), shaped like the template's TASKS. */
function openTasks() {
  const horizon = addDaysStr(7);
  return Assignments.open()
    .filter((a) => a.due && a.due <= horizon)
    .sort((a, b) => a.due.localeCompare(b.due))
    .slice(0, 5)
    .map((a) => ({
      id: a.id, title: a.title, mins: a.type === "deadline" ? 15 : (a.duration || 45),
      course: Courses.get(a.courseId)?.name || "", color: Courses.get(a.courseId)?.color || "#8c491a",
      hard: a.priority === "high" || (a.difficulty || 2) >= 3,
      when: relDue(a.due, todayStr()).label, due: `due ${relDue(a.due, todayStr()).label.toLowerCase()}`,
    }));
}

let retune = 0; // -1 lighter · 0 as checked in · +1 more — per-session, not saved
/* Blocks the student has kept. Module scope for the same reason as retune:
   every retune and "Not today" re-renders the whole view, and a kept block
   that reverted to dashed-and-green on the next render would read as the app
   forgetting the decision. Keyed by title, reset when the day rolls over. */
let keptDay = todayStr();
let keptBlocks = new Set();

export default {
  id: "plan", title: "Today's plan", icon: "sun",
  render(el) {
    const rerender = () => this.render(el);
    el.innerHTML = "";
    if (keptDay !== todayStr()) { keptDay = todayStr(); keptBlocks = new Set(); }

    const ci = Wellness.todayCheckin();
    const st = {
      mood: ci?.mood || 3, energy: ci?.energy || 3,
      stress: ci?.stress || 3, focus: ci?.motivation || 3,
    };
    const TASKS = openTasks();

    const base = Math.round((st.energy + st.mood) / 2 - (st.stress - 3) * 0.6);
    const cap = Math.max(1, Math.min(5, base + retune));
    const shape = SHAPES[cap - 1];
    const stressHigh = st.stress >= 4;
    const scheduled = TASKS.slice(0, shape.count);
    const deferred = TASKS.slice(shape.count);
    const totalMins = scheduled.reduce((s, t) => s + Math.min(t.mins, shape.len), 0) + (stressHigh ? 10 : 0);

    const today = new Date();
    const dateLine = today.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });

    /* ── header ── */
    const startBtn = h("button", { class: "btn primary tp-start" }, "Start the first block");
    startBtn.addEventListener("click", () => {
      const first = scheduled[0];
      if (!first) { toast("Nothing scheduled — enjoy the quiet"); return; }
      setTask({ id: first.id, title: first.title });
      start();
      toast(`Focus started — ${first.title}`);
    });
    el.append(h("div", { class: "tp-head" },
      h("div", { class: "tp-head-body" },
        h("p", { class: "tp-eyebrow" }, `${dateLine} · Today's plan`),
        h("h1", { class: "tp-headline" },
          cap <= 2 ? "Today is deliberately small." : cap === 3 ? "Three things, in the right order." : "You've got room today."),
        h("p", { class: "tp-subhead" }, ci
          ? `Your check-in said ${WORDS.energy[st.energy - 1].toLowerCase()} energy and ${WORDS.stress[st.stress - 1].toLowerCase()} stress, so the plan is ${shape.count} block${shape.count === 1 ? "" : "s"} of ${shape.len} minutes${stressHigh ? ", with a reset before the first one." : ", hardest work while your head is clearest."}`
          : "No check-in yet today — this is the steady default. Check in and the day reshapes around how you actually feel.")),
      startBtn));

    /* ── capacity band: dials · workload · retune ── */
    const dial = (label, key) => {
      const wordEl = h("span", { class: "tp-dial-word" }, WORDS[key][st[key] - 1]);
      const steps = h("div", { class: "tp-dial-steps", role: "group", "aria-label": label },
        WORDS[key].map((word, i) => {
          const v = i + 1;
          const b = h("button", {
            class: "tp-step" + (v <= st[key] ? " on" : "") + (v === st[key] ? " cur" : ""),
            title: word, "aria-label": word, style: `height:${18 + i * 3}px`,
          });
          b.dataset.metric = key === "stress" && st[key] >= 4 ? "stress-high" : key;
          b.addEventListener("click", () => {
            // live-adjust the stored check-in, then rebuild the plan
            const next = { mood: st.mood, energy: st.energy, stress: st.stress, motivation: st.focus, journal: ci?.journal || "" };
            next[key === "focus" ? "motivation" : key] = v;
            Wellness.saveCheckin(next);
            rerender();
          });
          return b;
        }));
      return h("div", { class: "tp-dial" },
        h("div", { class: "tp-dial-head" }, h("span", { class: "tp-dial-label" }, label), wordEl),
        steps);
    };

    const retunes = h("div", { class: "tp-retunes" },
      [["Lighter", -1], ["As checked in", 0], ["I can do more", 1]].map(([label, v]) => {
        const b = h("button", { class: "tp-seg" + (retune === v ? " on" : "") }, label);
        b.addEventListener("click", () => { retune = v; rerender(); });
        return b;
      }));

    el.append(h("div", { class: "tp-band" },
      h("div", { class: "tp-band-cap" },
        h("p", { class: "tp-band-kicker" }, ci ? "From this morning's check-in" : "No check-in yet"),
        ci ? h("p", { class: "tp-cap-word" }, shape.word)
           : h("button", { class: "tp-ghost", onClick: () => (location.hash = "#/wellness") }, "Check in now →")),
      h("div", { class: "tp-dials" }, dial("Energy", "energy"), dial("Stress", "stress"), dial("Focus", "focus")),
      h("div", { class: "tp-band-load" },
        h("p", { class: "tp-band-kicker" }, "Workload waiting"),
        h("p", { class: "tp-band-loadline" }, TASKS.length
          ? `${TASKS.length} thing${TASKS.length === 1 ? "" : "s"} due within a week · ${hrs(TASKS.reduce((s, t) => s + t.mins, 0))} of work in total`
          : "Nothing due within a week. Rare air.")),
      h("div", { class: "tp-retune-row" },
        h("span", { class: "tp-retune-q" }, "Feeling different than you said?"),
        retunes,
        h("span", { class: "tp-retune-note" },
          retune === 0 ? "Rebuilt from this morning's answers." : retune < 0 ? "Trimmed. The rest keeps its old dates." : "Pulled work forward from later this week."))));

    /* ── the day spine ── */
    const items = [];
    // fixed points: any timed work due today reads as an anchor row
    Assignments.dueOn(todayStr()).filter((a) => a.time).sort((a, b) => a.time.localeCompare(b.time))
      .forEach((a) => items.push({ time: fmt.time12(a.time), title: a.title, sub: Courses.get(a.courseId)?.name || "", kind: "class", tone: Courses.get(a.courseId)?.color || "rgba(32,30,29,.2)" }));

    let si = 0;
    const block = (t, why) => items.push({
      time: SLOTS[Math.min(si++, SLOTS.length - 1)],
      title: `${t.title} — ${Math.min(t.mins, shape.len)} min`, sub: why, kind: "aeven", task: t,
    });

    if (cap >= 3 && scheduled[0]) {
      block(scheduled[0], `Free period, and you work best before lunch. ${scheduled[0].due}.`);
    } else {
      items.push({ time: "11:00", title: "Free period — keep it free", sub: `On ${shape.word.toLowerCase().replace("a ", "a ")} this stays empty. Eat something.`, kind: "soft" });
      si++;
    }
    if (stressHigh) items.push({ time: "3:55", title: "Reset before you start — 10 min", sub: `Stress is ${WORDS.stress[st.stress - 1].toLowerCase()}. Two minutes of breathing, tidy your notes, pick one thing.`, kind: "soft" });

    (cap >= 3 ? scheduled.slice(1) : scheduled).forEach((t, n) => {
      const why = n === 0
        ? (t.hard ? `Hardest thing first while your focus is ${WORDS.focus[st.focus - 1].toLowerCase()}.` : [t.course, t.due].filter(Boolean).join(" · "))
        : [t.course, t.due].filter(Boolean).join(" · ") + (cap <= 2 ? " · short by design" : "");
      block(t, why);
    });
    items.push({ time: cap >= 4 ? "8:40" : "7:40", title: "Done for the day", sub: cap >= 4 ? "Blocks all in. Tomorrow is already lighter for it." : "That's the whole plan. Anything left is dated, not late.", kind: "end" });

    const spine = h("div", { class: "tp-spine" });
    items.forEach((i) => {
      const panel = i.kind === "aeven" || i.kind === "soft";
      /* Key on the task title, not i.title: the rendered title embeds the
         block length ("… — 35 min"), which a retune changes, so a kept block
         would come back provisional the moment the day was retuned. */
      const keyFor = (it) => (it.task && it.task.title) || it.title;
      const isKept = i.kind === "aeven" && keptBlocks.has(keyFor(i));
      const row = h("div", { class: `tp-slot tp-${i.kind}` + (isKept ? " is-kept" : "") },
        h("span", { class: "tp-slot-time" }, i.time),
        panel ? null : h("span", { class: "tp-slot-dot", style: i.kind === "end" ? "background:var(--sage-600)" : `background:${i.tone || "rgba(32,30,29,.2)"}` }),
        panel ? h("span", { class: "tp-slot-kicker" }, isKept ? "On your day" : i.kind === "aeven" ? "Placed by Aeven · study block" : "Placed by Aeven · protected") : null,
        h("p", { class: "tp-slot-title" }, i.title),
        i.sub ? h("p", { class: "tp-slot-sub" }, i.sub) : null);
      if (i.kind === "aeven" && !isKept) {
        const acts = h("div", { class: "tp-slot-acts" },
          h("button", {
            class: "btn primary tp-keep",
            onClick: () => {
              keptBlocks.add(keyFor(i));
              row.classList.add("is-kept");
              const k = row.querySelector(".tp-slot-kicker");
              if (k) k.textContent = "On your day";
              acts.remove();
            },
          }, "Keep it"),
          h("button", { class: "tp-ghost", onClick: () => (location.hash = "#/planner") }, "Move"),
          h("button", { class: "tp-ghost tp-not", onClick: () => { retune = Math.max(-1, retune - 1); rerender(); } }, "Not today"));
        row.append(acts);
      }
      spine.append(row);
    });

    /* ── right column ── */
    const reasons = [
      stressHigh
        ? `Stress reads ${WORDS.stress[st.stress - 1].toLowerCase()}, so nothing starts cold — the first ten minutes are a reset, not work.`
        : `Stress reads ${WORDS.stress[st.stress - 1].toLowerCase()}, so the day runs at full block length with breaks between.`,
      `Blocks are ${shape.len} minutes because your focus is ${WORDS.focus[st.focus - 1].toLowerCase()} — long enough to get somewhere, short enough to finish.`,
      deferred.length
        ? `${deferred.length} item${deferred.length === 1 ? "" : "s"} moved to later this week. Every one still lands before its due date.`
        : "Nothing needed moving — everything due this week fits inside today and tomorrow.",
    ];

    const loadBars = h("div", { class: "tp-load-bars" },
      [...Array(6)].map((_, i) => h("span", { class: "tp-load-bar" + (i < Math.round((totalMins / 180) * 6) ? " full" : "") })));
    const loadNote = totalMins <= 60
      ? "Well under a usual day. That is the point of a light one."
      : totalMins <= 140 ? "A little under a usual day — sustainable, and it keeps the streak alive."
      : "Above a usual day. Fine today; tomorrow will run shorter to match.";

    const protectLine = cap <= 2
      ? "Sleep before 10:30. On low-energy days that single change moves tomorrow's check-in more than any extra block would."
      : stressHigh
        ? "The 6:20 break stays a break. Every time stress reads tense and you skip it, the next day reads worse."
        : "The 11:00 free period. It is the only quiet hour before tonight's work, and it is already yours.";

    el.append(h("div", { class: "tp-grid" },
      h("div", null,
        h("div", { class: "tp-day-head" },
          h("h3", { class: "tp-h3" }, "Your day"),
          h("span", { class: "tp-day-count" }, `${shape.count} study block${shape.count === 1 ? "" : "s"}${stressHigh ? " · 1 reset" : ""}`)),
        spine),
      h("div", { class: "tp-side" },
        h("div", null,
          h("h3", { class: "tp-h3 sm" }, "Why it looks like this"),
          h("p", { class: "tp-side-sub" }, "Three decisions Aeven made for you today."),
          h("div", { class: "tp-reasons" }, reasons.map((r) => h("p", { class: "tp-reason" }, r)))),
        h("div", null,
          h("div", { class: "tp-side-head" },
            h("h3", { class: "tp-h3 sm" }, "Today's load"),
            h("span", { class: "tp-load-total" }, `${hrs(totalMins)} of focus`)),
          h("div", { class: "tp-load-card" }, loadBars, h("p", { class: "tp-load-note" }, loadNote))),
        h("div", null,
          h("div", { class: "tp-side-head" },
            h("h3", { class: "tp-h3 sm" }, "Moved off today"),
            h("span", { class: "tp-def-count" }, deferred.length ? `${deferred.length} item${deferred.length === 1 ? "" : "s"}` : "nothing")),
          h("p", { class: "tp-side-sub" }, "Nothing is dropped — only re-dated, and nothing here is late."),
          h("div", { class: "tp-def-list" }, deferred.map((t) =>
            h("div", { class: "tp-def-row" },
              h("span", { class: "tp-def-when" }, t.when),
              h("span", { class: "tp-def-dot", style: `background:${t.color}` }),
              h("span", { class: "tp-def-title" }, t.title),
              h("span", { class: "tp-def-len" }, hrs(t.mins)))))),
        h("div", { class: "tp-protect" },
          h("div", { class: "tp-protect-head" },
            h("span", { class: "tp-protect-orb", html: icon("spark", 13) }),
            h("span", { class: "tp-protect-kicker" }, "One thing to protect")),
          h("p", { class: "tp-protect-line" }, protectLine),
          h("button", { class: "tp-ghost tp-hold", onClick: () => toast("Held — that slot is yours") }, "Hold that slot")))));
  },
};
