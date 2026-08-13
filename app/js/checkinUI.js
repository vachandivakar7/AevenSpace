/** Daily check-in UI — the Organic "Aevenspace Check-in" template, shared by
 *  the once-a-day login popup (dailyCheckin.js) and the dedicated Check-in
 *  page (views/wellness.js). Four taps — mood, then energy / stress / focus
 *  as five-step bars — plus an optional private note; then a saved state that
 *  lays out the day. Everything saves to the student's own storage via
 *  Wellness.saveCheckin. */
import { S, Wellness, Assignments, Courses, todayStr, addDaysStr } from "./store.js";
import { h, icon } from "./ui.js";

const MOODS = [["Rough", 9], ["Low", 13], ["Okay", 17], ["Good", 21], ["Great", 25]];
const METRICS = [
  ["Energy", "energy", "how much is in the tank", ["Empty", "Low", "Steady", "High", "Full"]],
  ["Stress", "stress", "how loud is your head", ["Calm", "Easy", "Moderate", "Tense", "Flooded"]],
  ["Focus", "focus", "can you hold a thought", ["Scattered", "Hazy", "Present", "Sharp", "Locked in"]],
];
// the template's "focus" maps to the store's existing `motivation` field
const KEY_MAP = { energy: "energy", stress: "stress", focus: "motivation" };

const greetWord = () => { const h = new Date().getHours(); return h < 12 ? "morning" : h < 17 ? "afternoon" : "evening"; };

/* Shape of the day derived from mood/energy/stress — mirrors the template. */
function loadLevel(d) {
  return Math.max(1, Math.min(5, Math.round((d.energy + d.mood) / 2 - (d.stress - 3) * 0.6)));
}
/* Copy describes the SHAPE of the day, never a specific assignment. Three of
   these lines used to name real-sounding work — a Spanish reading, a chem lab,
   "the DBQ" — none of which is drawn from the student's actual courses. On a
   new account that is Aeven confidently discussing homework that does not
   exist; on any account it is a coin flip. The plan itself is built from real
   assignments (see renderSaved), so these only need to explain the shape. */
const SHAPES = [
  { blocks: 2, len: 15, breaks: "long breaks", copy: "A rough start gets a small day: two short sittings, the rest pushed to tomorrow." },
  { blocks: 3, len: 20, breaks: "breaks every 20", copy: "I'll keep today gentle — three short blocks, and anything that can wait, waits." },
  { blocks: 3, len: 25, breaks: "2 breaks", copy: "A steady day: three focus blocks, hardest thing first while your head is clearest." },
  { blocks: 4, len: 35, breaks: "2 breaks", copy: "You've got room today — four blocks, and I'll pull something forward from later in the week." },
  { blocks: 4, len: 45, breaks: "1 break", copy: "Big tank. Four long blocks, and I'll front-load the heaviest one so tomorrow is easy." },
];

/**
 * Build the check-in interface into `host`.
 * opts.compact  — tighter paddings (used by the page vs. the popup dialog)
 * opts.onSaved(draft) — called after a successful save
 * opts.onSkip()  — called when "Not today" is pressed (popup only; omit on page)
 * opts.goToday   — if true, adds a "Take me to today" button on the saved state
 */
export function buildCheckin(host, opts = {}) {
  const existing = Wellness.todayCheckin();
  const draft = {
    mood: existing?.mood || 0,
    energy: existing?.energy || 3,
    stress: existing?.stress || 3,
    focus: existing?.motivation || 3,
    note: existing?.journal || "",
  };
  let noteOpen = !!draft.note;
  const name = (S.profile.name || "there").split(" ")[0];

  const save = () => {
    if (!draft.mood) return;
    Wellness.saveCheckin({ mood: draft.mood, energy: draft.energy, stress: draft.stress, motivation: draft.focus, journal: draft.note });
    renderSaved();
    opts.onSaved && opts.onSaved(draft);
  };

  /* ── the form ── */
  function renderForm() {
    host.innerHTML = "";
    const card = h("div", { class: "ci-card" + (opts.compact ? " ci-compact" : "") });
    card.append(h("span", { class: "ci-orb" }));

    // header
    // The greeting stands on its own — the kicker (heart + "Daily check-in ·
    // private to you") and the lede below it both restated what the form
    // itself makes obvious.
    card.append(h("div", { class: "ci-head" },
      h("h2", { class: "ci-title" }, `Good ${greetWord()}, ${name}.`)));

    // mood row
    const moodWrap = h("div", { class: "ci-moods" });
    const moodBtns = MOODS.map(([label, size], i) => {
      const v = i + 1;
      const b = h("button", { type: "button", class: "ci-mood" + (draft.mood === v ? " on" : ""), "aria-pressed": String(draft.mood === v) },
        h("span", { class: "ci-mood-dot", style: `width:${size}px;height:${size}px` }),
        h("span", { class: "ci-mood-label" }, label));
      b.dataset.v = v;
      b.addEventListener("click", () => { draft.mood = v; syncMoods(); refreshReady(); });
      moodWrap.append(b);
      return b;
    });
    const syncMoods = () => moodBtns.forEach((b) => {
      const on = +b.dataset.v === draft.mood;
      b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on));
      const v = +b.dataset.v;
      b.querySelector(".ci-mood-dot").dataset.tone = v >= 4 ? "good" : v === 3 ? "mid" : "low";
    });
    syncMoods();
    card.append(h("div", { class: "ci-section" },
      h("p", { class: "ci-q" }, "Where are you at this morning?"),
      moodWrap));

    // energy / stress / focus step meters
    const metricsWrap = h("div", { class: "ci-metrics" });
    METRICS.forEach(([label, key, hint, words], mi) => {
      const wordEl = h("span", { class: "ci-metric-word" }, words[draft[key] - 1]);
      const bars = h("div", { class: "ci-steps", role: "group", "aria-label": label });
      const stepBtns = words.map((word, i) => {
        const v = i + 1;
        const b = h("button", { type: "button", class: "ci-step", title: word, "aria-label": word, style: `height:${30 + i * 5}px` });
        b.dataset.v = v;
        b.addEventListener("click", () => { draft[key] = v; syncSteps(); });
        bars.append(b);
        return b;
      });
      const syncSteps = () => {
        const cur = draft[key];
        wordEl.textContent = words[cur - 1];
        wordEl.dataset.tone = key === "stress" && cur >= 4 ? "warn" : "";
        stepBtns.forEach((b) => {
          const v = +b.dataset.v;
          b.classList.toggle("on", v <= cur);
          b.classList.toggle("cur", v === cur);
          b.dataset.metric = key;
        });
      };
      syncSteps();
      metricsWrap.append(h("div", { class: "ci-metric" + (mi < 2 ? " div" : "") },
        h("div", { class: "ci-metric-head" },
          h("span", { class: "ci-metric-label" }, label),
          h("span", { class: "ci-metric-hint" }, hint),
          wordEl),
        bars));
    });
    card.append(metricsWrap);

    // The live plan preview that used to sit here (shape copy + focus-block
    // chips) is gone — the saved state already shows the real plan, so this
    // was a rehearsal of it. SHAPES/loadLevel still drive that saved view.

    // optional note
    const noteWrap = h("div", { class: "ci-note-wrap" });
    card.append(noteWrap);
    function renderNote() {
      noteWrap.innerHTML = "";
      if (!noteOpen) {
        const btn = h("button", { type: "button", class: "ci-ghost" }, "＋ Say a little more (optional)");
        btn.addEventListener("click", () => { noteOpen = true; renderNote(); requestAnimationFrame(() => noteWrap.querySelector("textarea")?.focus()); });
        noteWrap.append(btn);
        return;
      }
      const ta = h("textarea", { class: "ci-note", rows: "3", placeholder: "Chem test tomorrow and I keep putting off studying…" });
      ta.value = draft.note;
      ta.addEventListener("input", () => { draft.note = ta.value; });
      noteWrap.append(h("p", { class: "ci-note-q" }, "What's on your mind — nobody else sees this"), ta);
    }
    renderNote();

    // footer
    const readyHint = h("span", { class: "ci-ready" });
    const saveBtn = h("button", { type: "button", class: "btn primary ci-save" }, "Save & see my day");
    saveBtn.addEventListener("click", save);
    const refreshReady = () => {
      // Once a mood is picked the hint has nothing left to say; it stays only
      // as the prompt telling you what is still missing.
      readyHint.textContent = draft.mood ? "" : "Pick where you're at first";
      saveBtn.disabled = !draft.mood;
    };
    const foot = h("div", { class: "ci-foot" });
    if (opts.onSkip) {
      const skip = h("button", { type: "button", class: "ci-ghost ci-skip" }, "Not today");
      skip.addEventListener("click", () => opts.onSkip());
      foot.append(skip);
    }
    foot.append(readyHint, saveBtn);
    card.append(foot);

    host.append(card);
    refreshReady();
  }

  /* ── the saved state ── */
  function renderSaved() {
    const shape = SHAPES[loadLevel(draft) - 1];
    const stressHigh = draft.stress >= 4;
    const load = loadLevel(draft);
    const focusWords = METRICS[1][3], energyWords = METRICS[0][3];
    /* The plan is built from the student's OWN open work.
       This used to be three hardcoded rows — an APUSH DBQ, a chem problem
       set, a Spanish reading — shown to everybody. A new account that had
       just signed up and owned no courses at all was told its evening was
       booked with three assignments that do not exist, which is the worst
       possible first impression for a product whose whole claim is that it
       has read your actual week.

       Real work now, soonest deadline first, capped at the block count the
       check-in itself decided. High stress still earns a reset block first,
       because that is a judgement about the person rather than about their
       assignments. If there is nothing due, the card says so instead of
       inventing something. */
    const SLOT_TIMES = ["4:10 pm", "5:00 pm", "6:00 pm", "7:00 pm", "8:00 pm"];
    const horizon = addDaysStr(7);
    const upcoming = Assignments.open()
      .filter((a) => a.due && a.due <= horizon)
      .sort((a, b) => a.due.localeCompare(b.due))
      .slice(0, shape.count || 3);

    const plan = [];
    if (stressHigh) plan.push({ time: SLOT_TIMES[0], what: "Breathe, tidy notes, pick one thing", len: "10 min" });
    upcoming.forEach((a, i) => {
      const slot = SLOT_TIMES[Math.min(plan.length, SLOT_TIMES.length - 1)];
      const course = Courses.get(a.courseId)?.name;
      plan.push({
        time: slot,
        what: i === 0 && !stressHigh ? `${a.title} — the hard one first` : a.title,
        sub: course || "",
        len: `${shape.len} min`,
      });
    });

    host.innerHTML = "";
    const card = h("div", { class: "ci-card ci-saved" + (opts.compact ? " ci-compact" : "") });
    card.append(
      h("span", { class: "ci-saved-check", html: icon("check", 26, 2.75) }),
      // "Here's the shape of it" promises a plan; with nothing due there is
      // no shape to show, so the heading says only what is true.
      h("h2", { class: "ci-title" }, !plan.length ? "Logged." : load <= 2 ? "Logged. Going easy on you." : "Logged. Here's the shape of it."),
      h("p", { class: "ci-lede" }, plan.length
        ? `Today is built for ${focusWords[draft.stress - 1].toLowerCase()} stress and ${energyWords[draft.energy - 1].toLowerCase()} energy. You can nudge any of it on the plan.`
        : `Noted — ${focusWords[draft.stress - 1].toLowerCase()} stress and ${energyWords[draft.energy - 1].toLowerCase()} energy. Nothing is due in the next week, so there is no plan to build yet.`),
      plan.length
        ? h("div", { class: "ci-saved-plan" }, plan.map((p) =>
            h("div", { class: "ci-saved-row" },
              h("span", { class: "ci-saved-time" }, p.time),
              h("span", { class: "ci-saved-what" },
                p.what,
                p.sub ? h("span", { class: "ci-saved-course" }, p.sub) : null),
              h("span", { class: "ci-saved-len" }, p.len))))
        : h("p", { class: "ci-empty-note" }, "Add a course or an assignment and your next check-in will shape the day around it."),
      h("div", { class: "ci-saved-acts" },
        opts.goToday ? h("button", { class: "btn primary", onClick: () => { opts.onDone ? opts.onDone() : (location.hash = "#/today"); } }, "Take me to today") : null,
        h("button", { class: "ci-ghost", onClick: renderForm }, "Change my answers")));
    host.append(card);
  }

  renderForm();
  return { renderForm, renderSaved };
}
