/** Today's Plan — Pomodoro focus timer (circular ring) + a generated daily
 *  schedule timeline built from the student's real prioritized work. The timer
 *  is the global singleton in timer.js, so it keeps running across views; this
 *  page just renders controls + a live ring bound to onTick. */
import { Assignments, Wellness, minutesOn, todayStr } from "../store.js";
import { h, icon, iconEl, pageHead, fmt, toast, emptyState, seg } from "../ui.js";
import { T, MODES, onTick, toggle, reset, skip, setMode, setTask, setFocusDuration, start } from "../timer.js";
import { todayPlan, explainTodayPlan } from "../ai.js";
import { openAssignmentModal } from "./assignments.js";

const MODE_LABEL = { focus: "Focus", short: "Short break", long: "Long break" };

/* ── circular Pomodoro timer card ── */
function timerCard() {
  const R = 78, C = 2 * Math.PI * R;
  // SVG must be built in the SVG namespace — h()/createElement makes HTML
  // elements that don't render as SVG. Build the ring via innerHTML instead.
  const svgWrap = h("div");
  svgWrap.innerHTML = `<svg class="pomo-ring" viewBox="0 0 168 168">
    <circle class="pomo-track" cx="84" cy="84" r="${R}"></circle>
    <circle class="pomo-fill" cx="84" cy="84" r="${R}" stroke-dasharray="${C}" stroke-dashoffset="0"></circle>
  </svg>`;
  const svg = svgWrap.firstElementChild;
  const ring = svg.querySelector(".pomo-fill");
  const timeB = h("b", {}, "25:00");
  const timeS = h("span", {}, "Focus");
  const mainBtn = h("button", { class: "pomo-main-btn", "aria-label": "Start / pause", html: icon("play", 20) });
  const resetBtn = h("button", { class: "pomo-sub-btn", title: "Reset", html: icon("reset", 15) });
  const skipBtn = h("button", { class: "pomo-sub-btn", title: "Skip", html: icon("skip", 15) });

  mainBtn.addEventListener("click", () => toggle());
  resetBtn.addEventListener("click", () => reset());
  skipBtn.addEventListener("click", () => skip());

  // mode segmented control (uses the shared seg() helper)
  const modeRow = seg(
    Object.keys(MODES).map((m) => ({ label: MODE_LABEL[m], value: m })),
    T.mode,
    (m) => setMode(m));

  const taskLine = h("div", { style: "font-size:0.76rem;color:var(--slate);font-family:var(--font-serif);min-height:1.1rem;text-align:center" });

  const paint = (t) => {
    timeB.textContent = fmt.clock(t.left);
    timeS.textContent = MODE_LABEL[t.mode] || "Focus";
    ring.style.strokeDashoffset = String(C * (1 - t.left / t.total));
    ring.classList.toggle("break", t.mode !== "focus");
    mainBtn.innerHTML = icon(t.running ? "pause" : "play", 20);
    // re-sync the seg control if the timer changed mode on its own (auto break)
    modeRow.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.textContent === MODE_LABEL[t.mode]));
    taskLine.textContent = t.task ? `Working on: ${t.task.title}` : (t.mode === "focus" ? "No task selected — pick one below" : "Time for a break");
  };
  const off = onTick(paint);
  paint(T);

  const card = h("div", { class: "card pad" },
    h("div", { class: "sec-row" }, h("span", { class: "sec-title" }, iconEl("clock", 16), "Focus timer")),
    modeRow,
    h("div", { class: "pomo-wrap" },
      h("div", { class: "pomo-ring-wrap" }, svg, h("div", { class: "pomo-time" }, timeB, timeS)),
      taskLine,
      h("div", { class: "pomo-ctl" }, resetBtn, mainBtn, skipBtn)));
  card._cleanup = off; // router will call this on view change (see main.js)
  return card;
}

/* ── daily schedule timeline ── */
function scheduleCard(slots) {
  const nowMin = new Date().getHours() * 60 + new Date().getMinutes();
  const card = h("div", { class: "card pad" },
    h("div", { class: "sec-row" }, h("span", { class: "sec-title" }, iconEl("sun", 16), "Today's shape"),
      h("span", { style: "font-size:0.72rem;color:var(--slate-light)" }, `${slots.filter((s) => s.kind !== "break" && s.kind !== "activity").length} focus blocks`)));

  if (!slots.length) { card.append(emptyState("sun", "Nothing scheduled", "Add an assignment and I'll shape your day around it.", { label: "Add assignment", onClick: () => openAssignmentModal() })); return card; }

  const tl = h("div", { class: "timeline" });
  slots.forEach((s) => {
    const [H, M] = s.time.split(":").map(Number);
    const slotMin = H * 60 + M;
    const state = slotMin + s.mins <= nowMin ? "past" : (slotMin <= nowMin && nowMin < slotMin + s.mins ? "now" : "");
    const isBreak = s.kind === "break";
    const isActivity = s.kind === "activity";
    const kindIcon = isBreak ? "coffee" : isActivity ? "target" : s.kind === "study" ? "book" : "zap";
    const kindColor = isBreak ? "var(--blue)" : isActivity ? "var(--amber-deep)" : "var(--acc-deep)";
    const subtitle = isBreak ? fmt.mins(s.mins) : isActivity ? `${fmt.mins(s.mins)} activity` : `${fmt.mins(s.mins)} focus block`;
    const clickable = !isBreak && !isActivity && s.ref;
    const openAssignment = () => {
      const a = Assignments.get(s.ref);
      if (a) openAssignmentModal(a);
    };
    const tlCard = h("div", {
      class: `tl-card card pad${clickable ? " tl-clickable" : ""}`,
      style: "padding:0.6rem 0.8rem;display:flex;align-items:center;gap:0.6rem",
      ...(clickable ? { onClick: openAssignment, role: "button", tabindex: "0", onKeydown: (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openAssignment(); } } } : {}),
    },
      h("span", { html: icon(kindIcon, 15), style: `color:${kindColor}` }),
      h("div", { style: "flex:1;min-width:0" },
        h("div", { style: "font-size:0.82rem;font-weight:600;color:var(--ink);overflow:hidden;text-overflow:ellipsis;white-space:nowrap" }, s.label),
        h("div", { style: "font-size:0.68rem;color:var(--slate)" }, subtitle)),
      !isBreak && s.ref ? h("button", {
        class: "btn sm", onClick: (e) => {
          e.stopPropagation();
          const a = Assignments.get(s.ref);
          if (a) { setTask({ id: a.id, title: a.title }); setFocusDuration(s.mins); start(); toast(`Focusing on “${a.title}” for ${fmt.mins(s.mins)}`); }
        },
      }, "Focus") : null);
    const item = h("div", { class: `tl-item ${state}` },
      h("div", { class: "tl-time" }, fmt.time12(s.time)),
      tlCard);
    tl.append(item);
  });
  card.append(tl);
  return card;
}

/* ── "Why this plan" — concise bulleted reasoning ──
 * Renders instantly with short deterministic bullets, then quietly upgrades
 * to Aeven's (Gemini's) personalised bullets when they arrive. Never blocks
 * the page, never breaks if the API is down. */
function localPlanBullets(slots) {
  const work = slots.filter((s) => s.kind !== "break");
  if (!work.length) return ["Add an assignment and the plan will take shape around it."];
  const ck = Wellness.todayCheckin();
  const maxBlock = Math.max(...work.map((s) => s.mins));
  const bullets = [`Starts with “${work[0].label}” — highest on urgency and weight.`];

  // Lead with the check-in when it actually shaped the day.
  if (ck) {
    const lowEnergy = (ck.energy ?? 3) <= 2;
    const highStress = (ck.stress ?? 3) >= 4;
    if (lowEnergy || highStress) {
      bullets.push(highStress
        ? "Stress is high today, so shorter blocks and extra breaks to keep it gentle."
        : "Energy's low today, so lighter blocks and more recovery time.");
    } else if ((ck.energy ?? 3) >= 4) {
      bullets.push("You're feeling strong today, so longer focus blocks and more tasks.");
    } else {
      bullets.push("Paced to match today's check-in — steady blocks and breaks.");
    }
  } else {
    bullets.push("Check in on Wellness and I'll pace the day to how you feel.");
  }

  bullets.push(`Focus blocks capped around ${maxBlock} min, where quality holds up.`);
  if (slots.some((s) => s.kind === "break")) bullets.push("Breaks between blocks so each one starts fresh.");
  return bullets;
}

// Parse Aeven's reply into clean bullet strings (strips -, •, *, numbering).
function toBullets(text) {
  return String(text || "")
    .split(/\n+/)
    .map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "").trim())
    .filter(Boolean)
    .slice(0, 5);
}

function whyCard(slots) {
  const list = h("ul", { class: "why-list" });
  const paint = (bullets) => { list.innerHTML = ""; bullets.forEach((b) => list.append(h("li", {}, b))); };
  paint(localPlanBullets(slots));
  const source = h("span", { style: "font-size:0.66rem;color:var(--slate-light);font-family:var(--font-mono);letter-spacing:0.04em" }, "PLANNER LOGIC");
  const card = h("div", { class: "card pad why-card", style: "background:linear-gradient(135deg, var(--acc-glow), transparent 65%), var(--surface)" },
    h("div", { class: "sec-row" }, h("span", { class: "sec-title" }, iconEl("spark", 16), "Why this plan"), source),
    list);
  // async upgrade: replace with Aeven's concise bullets when they arrive
  if (slots.length) {
    explainTodayPlan(slots).then((text) => {
      const bullets = toBullets(text);
      if (bullets.length && card.isConnected) { paint(bullets); source.textContent = "EXPLAINED BY AEVEN"; }
    }).catch(() => {});
  }
  return card;
}

export default {
  id: "today", title: "Today's Plan", icon: "sun",
  render(el) {
    const focusToday = minutesOn(todayStr());
    const narrow = window.innerWidth < 900;
    el.innerHTML = "";

    // schedule + "why" region lives in its own slot so the Generate button
    // can rebuild just this part, without touching the running timer.
    const planSlot = h("div");
    const whySlot = h("div");
    const genBtn = h("button", { class: "btn primary" }, iconEl("spark", 15), "Generate today's plan");

    // The plan is built ON DEMAND by the Generate button (not silently on
    // load), so pressing it produces a visible result. A short "Generating…"
    // beat + fade-in makes the build feel intentional; regenerating after a
    // check-in or new assignment re-shapes the day.
    const paintPlan = () => {
      try {
        const slots = todayPlan();
        const schedEl = scheduleCard(slots); schedEl.classList.add("view-enter");
        const whyEl = whyCard(slots); whyEl.classList.add("view-enter");
        planSlot.innerHTML = ""; planSlot.append(schedEl);
        whySlot.innerHTML = ""; whySlot.append(whyEl);
        toast("Today's plan is ready");
      } catch (err) {
        console.error("[Today's Plan] generate failed:", err);
        planSlot.innerHTML = "";
        planSlot.append(h("div", { class: "card pad" }, h("p", { style: "color:var(--red);font-size:0.8rem" }, `Couldn't generate the plan: ${err.message}`)));
      }
      genBtn.disabled = false; genBtn.innerHTML = ""; genBtn.append(iconEl("spark", 15), "Regenerate plan");
    };
    genBtn.addEventListener("click", paintPlan);

    el.append(pageHead("Overview", "Today's Plan", `A focus timer and a realistic shape for your day${focusToday ? ` · ${fmt.mins(focusToday)} focused so far` : ""}.`, [
      h("button", { class: "btn", onClick: () => openAssignmentModal() }, iconEl("plus", 15), "New assignment"),
      genBtn,
    ]));

    // "Why this plan" sits at the TOP, then a compact focus timer beside the
    // schedule. Plain flex so nothing is lost to grid-span placement quirks.
    const timer = timerCard();
    const bottom = h("div", { style: narrow ? "display:flex;flex-direction:column;gap:1rem;margin-top:1rem" : "display:flex;gap:1rem;align-items:flex-start;margin-top:1rem" },
      h("div", { style: narrow ? "" : "flex:0 0 210px" }, timer),
      h("div", { style: "flex:1;min-width:0" }, planSlot));
    el.append(whySlot, bottom);

    // Build the plan immediately so arriving here (e.g. from the daily
    // check-in) shows a ready schedule. If there's genuinely nothing to plan,
    // scheduleCard() shows its own "nothing scheduled" empty state.
    paintPlan();
    // hand the timer's onTick unsubscribe to the router for cleanup
    return timer._cleanup;
  },
};
