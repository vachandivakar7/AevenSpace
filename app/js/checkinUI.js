/** Daily check-in UI — the Organic "Aevenspace Check-in" template, shared by
 *  the once-a-day login popup (dailyCheckin.js) and the dedicated Check-in
 *  page (views/wellness.js). Four taps — mood, then energy / stress / focus
 *  as five-step bars — build a live preview of today's plan; an optional
 *  private note; then a saved state that lays out the day. Everything saves
 *  to the student's own storage via Wellness.saveCheckin. */
import { S, Wellness } from "./store.js";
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
const SHAPES = [
  { blocks: 2, len: 15, breaks: "long breaks", copy: "A rough start gets a small day: two short sittings, the rest pushed to tomorrow." },
  { blocks: 3, len: 20, breaks: "breaks every 20", copy: "I'll keep today gentle — three short blocks, and the Spanish reading can wait." },
  { blocks: 3, len: 25, breaks: "2 breaks", copy: "A steady day: three focus blocks, hardest thing first while your head is clearest." },
  { blocks: 4, len: 35, breaks: "2 breaks", copy: "You've got room today — four blocks, and I'll pull the chem lab forward from Thursday." },
  { blocks: 4, len: 45, breaks: "1 break", copy: "Big tank. Four long blocks, and I'll front-load the DBQ so tomorrow is easy." },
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
    card.append(h("div", { class: "ci-head" },
      h("div", { class: "ci-kicker" },
        h("span", { class: "ci-kicker-orb", html: icon("heart", 12) }),
        h("span", null, "Daily check-in · private to you")),
      h("h2", { class: "ci-title" }, `Good ${greetWord()}, ${name}.`),
      h("p", { class: "ci-lede" }, "Four taps. Today's plan gets built around the answers — lighter when you need it, fuller when you've got it.")));

    // mood row
    const moodWrap = h("div", { class: "ci-moods" });
    const moodBtns = MOODS.map(([label, size], i) => {
      const v = i + 1;
      const b = h("button", { type: "button", class: "ci-mood" + (draft.mood === v ? " on" : ""), "aria-pressed": String(draft.mood === v) },
        h("span", { class: "ci-mood-dot", style: `width:${size}px;height:${size}px` }),
        h("span", { class: "ci-mood-label" }, label));
      b.dataset.v = v;
      b.addEventListener("click", () => { draft.mood = v; syncMoods(); refreshPlan(); refreshReady(); });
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
        b.addEventListener("click", () => { draft[key] = v; syncSteps(); refreshPlan(); });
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

    // live plan preview
    const planWrap = h("div", { class: "ci-plan" });
    card.append(planWrap);
    function refreshPlan() {
      const shape = SHAPES[loadLevel(draft) - 1];
      const stressHigh = draft.stress >= 4;
      planWrap.innerHTML = "";
      if (!draft.mood) { planWrap.classList.remove("show"); return; }
      planWrap.classList.add("show");
      planWrap.append(
        h("span", { class: "ci-plan-orb", html: icon("spark", 15) }),
        h("div", { class: "ci-plan-body" },
          h("p", { class: "ci-plan-line" }, shape.copy),
          h("div", { class: "ci-plan-bits" },
            [`${shape.blocks} focus blocks`, `${shape.len} min each`, shape.breaks, stressHigh ? "2 min breathing first" : "hardest task first"]
              .map((t) => h("span", { class: "ci-plan-bit" }, t)))));
    }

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
      readyHint.textContent = draft.mood ? "Takes effect right away" : "Pick where you're at first";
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
    refreshPlan(); refreshReady();
  }

  /* ── the saved state ── */
  function renderSaved() {
    const shape = SHAPES[loadLevel(draft) - 1];
    const stressHigh = draft.stress >= 4;
    const load = loadLevel(draft);
    const focusWords = METRICS[1][3], energyWords = METRICS[0][3];
    const plan = [
      stressHigh
        ? { time: "4:10 pm", what: "Breathe, tidy notes, pick one thing", len: "10 min" }
        : { time: "4:10 pm", what: "APUSH DBQ outline — the hard one first", len: `${shape.len} min` },
      { time: "5:00 pm", what: "Chem problem set 4", len: `${shape.len} min` },
      { time: load >= 4 ? "6:00 pm" : "6:30 pm", what: load >= 4 ? "Spanish reading, pulled from Thursday" : "Spanish reading — moved to tomorrow", len: load >= 4 ? `${shape.len} min` : "skipped" },
    ];

    host.innerHTML = "";
    const card = h("div", { class: "ci-card ci-saved" + (opts.compact ? " ci-compact" : "") });
    card.append(
      h("span", { class: "ci-saved-check", html: icon("check", 26, 2.75) }),
      h("h2", { class: "ci-title" }, load <= 2 ? "Logged. Going easy on you." : "Logged. Here's the shape of it."),
      h("p", { class: "ci-lede" }, `Today is built for ${focusWords[draft.stress - 1].toLowerCase()} stress and ${energyWords[draft.energy - 1].toLowerCase()} energy. You can nudge any of it on the plan.`),
      h("div", { class: "ci-saved-plan" }, plan.map((p) =>
        h("div", { class: "ci-saved-row" },
          h("span", { class: "ci-saved-time" }, p.time),
          h("span", { class: "ci-saved-what" }, p.what),
          h("span", { class: "ci-saved-len" }, p.len)))),
      h("div", { class: "ci-saved-acts" },
        opts.goToday ? h("button", { class: "btn primary", onClick: () => { opts.onDone ? opts.onDone() : (location.hash = "#/today"); } }, "Take me to today") : null,
        h("button", { class: "ci-ghost", onClick: renderForm }, "Change my answers")));
    host.append(card);
  }

  renderForm();
  return { renderForm, renderSaved };
}
