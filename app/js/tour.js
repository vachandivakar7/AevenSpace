/** Product tour — a short, self-playing walkthrough shown once right after
 *  onboarding (first sign-up). Each slide is a live mini-mockup of a real
 *  AevenSpace feature with an animated cursor that clicks around, so new users
 *  see what the product does before they land in it. Pure code + CSS (no video
 *  files) — crisp at any size and always matches the current theme.
 *
 *  Full-screen overlay (reuses .ob-overlay styling) with Skip / Back / Next. */
import { S, save } from "./store.js";
import { h, iconEl } from "./ui.js";

/* ── the animated cursor ──
 * A little pointer that moves to a target inside the stage, then "clicks"
 * (pulse + the target gets a pressed look). Each slide defines a short
 * sequence of hops; it loops while the slide is visible. */
function cursorEl() {
  return h("div", { class: "tour-cursor", html: `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M5 3l14 7-5.5 1.8L11 19 5 3z" fill="#1b1b2b" stroke="#fff" stroke-width="1.4" stroke-linejoin="round"/></svg>` });
}

/* ── slide builders — each returns { el, play(cursor) } ──
 * `el` is the mockup; `play` animates the cursor across it and returns a
 * cancel fn. Mockups deliberately use the app's real tokens/classes so they
 * feel native. */

// Move the cursor to a target and click it. Returns pending timeout ids so the
// caller can cancel cleanly. A ripple element is spawned at the click point
// (inside the stage) instead of a ::after on the cursor, so it stays perfectly
// centered on the target and never leaves a stray artifact.
function moveCursorTo(cursor, stage, target, register) {
  const sr = stage.getBoundingClientRect();
  const tr = target.getBoundingClientRect();
  const x = tr.left - sr.left + tr.width / 2;
  const y = tr.top - sr.top + tr.height / 2;
  cursor.style.transform = `translate(${x}px, ${y}px)`;
  register(setTimeout(() => {
    // press-down feel on the cursor
    cursor.classList.add("clicking");
    target.classList.add("tour-pressed");
    // accent ripple, centered exactly on the target
    const ripple = h("span", { class: "tour-ripple", style: `left:${x}px; top:${y}px` });
    stage.append(ripple);
    register(setTimeout(() => {
      cursor.classList.remove("clicking");
      target.classList.remove("tour-pressed");
      ripple.remove();
    }, 480));
  }, 720)); // after the move settles
}

// tiny helper: a fake app "card"
const mock = (cls, ...kids) => h("div", { class: `tour-mock ${cls}` }, ...kids);
const btn = (cls, ...kids) => h("div", { class: `tour-btn ${cls}` }, ...kids);

/* Mirrors the real Today screen: a numbered, ordered shortlist with the first
   one tagged "Start here". It used to show a stat-tile dashboard — due today /
   done this week / day streak — which the screen no longer has, so the tour was
   teaching a layout that does not exist. */
function slideDashboard() {
  const addBtn = btn("primary", iconEl("plus", 12), "Add work");
  const el = mock("tour-dash",
    h("div", { class: "tour-topline" }, h("b", null, "Evening, Alex"), addBtn),
    h("div", { class: "tour-row prio now" },
      h("i", { class: "tour-n" }, "1"), h("span", null, "Write thesis chapter 3"), h("em", { class: "urgent" }, "Start here")),
    h("div", { class: "tour-row prio" },
      h("i", { class: "tour-n" }, "2"), h("span", null, "Lab report: osmosis"), h("em", null, "In 2d")),
    h("div", { class: "tour-row prio" },
      h("i", { class: "tour-n" }, "3"), h("span", null, "Problem set 4"), h("em", null, "In 3d")));
  return { el, targets: () => [addBtn] };
}

function slideAssignments() {
  const check = h("div", { class: "tour-check" });
  const el = mock("tour-list",
    h("div", { class: "tour-mock-head" }, iconEl("checkSquare", 13), "Assignments"),
    h("div", { class: "tour-row" }, check, "Lab writeup: titration", h("em", { class: "warn" }, "In 2d")),
    h("div", { class: "tour-row" }, h("div", { class: "tour-check" }), "Reading response Ch. 5", h("em", null, "In 4d")),
    h("div", { class: "tour-row" }, h("div", { class: "tour-check" }), "Midterm exam", h("em", { class: "urgent" }, "Exam · In 9d")));
  return { el, targets: () => [check], onClick: () => check.classList.add("done"), reset: () => check.classList.remove("done") };
}

function slideCalendar() {
  const cells = [];
  const grid = h("div", { class: "tour-cal" });
  for (let i = 0; i < 21; i++) {
    const c = h("div", { class: "tour-cal-cell" + (i === 9 ? " today" : "") },
      h("span", null, String(((i + 8) % 28) + 1)));
    if (i === 11) c.append(h("i", { class: "tour-chip blue" }));
    if (i === 15) c.append(h("i", { class: "tour-chip amber" }));
    cells.push(c); grid.append(c);
  }
  const el = mock("tour-calwrap", h("div", { class: "tour-mock-head" }, iconEl("calendar", 13), "Calendar"), grid);
  return {
    el, targets: () => [cells[13]],
    onClick: () => cells[13].append(h("i", { class: "tour-chip green pop" })),
    reset: () => cells[13].querySelector(".tour-chip.green")?.remove(),
  };
}

function slideCatalog() {
  // A mini course catalog: a couple of subject cards each with an "Add" pill.
  // The cursor taps Add on the first one, which flips to "Added" — mirroring
  // the real one-tap add-to-my-courses flow that makes the catalog useful.
  const addPill = h("div", { class: "tour-cat-add" }, iconEl("plus", 11), "Add");
  const card1 = h("div", { class: "tour-cat-card" },
    h("div", { class: "tour-cat-badge" }, "AP"),
    h("div", { class: "tour-cat-name" }, "AP Biology"),
    h("div", { class: "tour-cat-foot" }, h("span", { class: "tour-cat-link" }, "Khan Academy"), addPill));
  const card2 = h("div", { class: "tour-cat-card" },
    h("div", { class: "tour-cat-badge req" }, "Required"),
    h("div", { class: "tour-cat-name" }, "English III"),
    h("div", { class: "tour-cat-foot" }, h("span", { class: "tour-cat-link" }, "Practice"),
      h("div", { class: "tour-cat-add" }, iconEl("plus", 11), "Add")));
  const el = mock("tour-cat",
    h("div", { class: "tour-mock-head" }, iconEl("grid", 13), "Course Catalog"),
    h("div", { class: "tour-cat-search" }, iconEl("search", 11), h("span", null, "Search courses…")),
    h("div", { class: "tour-cat-grid" }, card1, card2));
  return {
    el, targets: () => [addPill],
    onClick: () => { addPill.classList.add("added"); addPill.innerHTML = ""; addPill.append(iconEl("check", 11), "Added"); },
    reset: () => { addPill.classList.remove("added"); addPill.innerHTML = ""; addPill.append(iconEl("plus", 11), "Add"); },
  };
}

function slideAeven() {
  const bubble = h("div", { class: "tour-ai-in" }, "Plan my week around my deadlines", h("span", { class: "tour-send" }, iconEl("send", 11)));
  const thread = h("div", { class: "tour-ai-thread" });
  const el = mock("tour-ai",
    h("div", { class: "tour-mock-head" }, iconEl("spark", 13), "Aeven AI"),
    thread, bubble);
  return {
    el, targets: () => [bubble.querySelector(".tour-send")],
    onClick: () => {
      thread.append(h("div", { class: "tour-ai-msg user pop" }, "Plan my week around my deadlines"));
      setTimeout(() => thread.append(h("div", { class: "tour-ai-msg aeven pop" }, iconEl("spark", 12), "Here's a balanced plan — 3 focus blocks today, lighter Friday.")), 500);
    },
    reset: () => { thread.innerHTML = ""; },
  };
}

function slideVoice() {
  // a mini voice-mode preview: the orb, a state line, and the little entry
  // button the cursor "taps" to show how to start talking to Aeven.
  const orb = h("div", { class: "tour-voice-orb" });
  const state = h("div", { class: "tour-voice-state" }, h("i"), h("span", null, "Tap to talk"));
  const entry = h("span", { class: "tour-voice-entry" }, h("span", { class: "tour-voice-entry-orb" }));
  const el = mock("tour-voice",
    h("div", { class: "tour-mock-head" }, iconEl("mic", 13), "Voice mode"),
    h("div", { class: "tour-voice-stage" }, orb, state),
    h("div", { class: "tour-voice-bar" }, "Ask Aeven anything…", entry));
  return {
    el, targets: () => [entry],
    onClick: () => {
      el.classList.add("listening");
      state.querySelector("span").textContent = "Listening…";
    },
    reset: () => {
      el.classList.remove("listening");
      state.querySelector("span").textContent = "Tap to talk";
    },
  };
}

function slideWellness() {
  const thumb = h("div", { class: "tour-slider-thumb" });
  const fill = h("div", { class: "tour-slider-fill" });
  const track = h("div", { class: "tour-slider" }, fill, thumb);
  const el = mock("tour-well",
    h("div", { class: "tour-mock-head" }, iconEl("heart", 13), "Daily check-in"),
    h("div", { class: "tour-mood" }, ["Rough", "Low", "Okay", "Good", "Great"].map((m, i) =>
      h("div", { class: "tour-mood-seg" + (i === 3 ? " on" : "") }, m))),
    h("div", { class: "tour-well-metric" }, h("small", null, "Energy"), track));
  return {
    el, targets: () => [thumb],
    onClick: () => { fill.style.width = "78%"; thumb.style.left = "78%"; },
    reset: () => { fill.style.width = "45%"; thumb.style.left = "45%"; },
  };
}

const SLIDES = [
  { title: "What to do, in order", sub: "Today puts your work in the order to do it — start at the top. Everything else waits.", build: slideDashboard },
  { title: "Never miss a deadline", sub: "Track assignments, exams and deadlines — check them off as you go.", build: slideAssignments },
  { title: "Build your courses in a tap", sub: "Browse the full catalog of standard and AP courses for your state — many include a whole course to learn from, right inside AevenSpace.", build: slideCatalog },
  { title: "See your month clearly", sub: "Your assignments and school calendar together. Click any day to plan.", build: slideCalendar },
  { title: "Meet Aeven, your study partner", sub: "Ask it to plan your week, break down a project, or make a quiz — it knows your courses.", build: slideAeven },
  { title: "Talk to Aeven, hands-free", sub: "Tap the glowing orb in the chat bar for Voice Mode — just speak, and Aeven listens, thinks, and answers out loud.", build: slideVoice },
  { title: "Study healthy, not just hard", sub: "A quick daily check-in tunes your plan to your energy and stress.", build: slideWellness },
];

/** Shows the product tour. Resolves when finished or skipped. */
export function showTour() {
  return new Promise((resolve) => {
    let i = 0, slideCleanup = null;

    const root = h("div", { class: "ob-overlay tour-overlay" });
    const card = h("div", { class: "ob-card tour-card" });
    root.append(card);
    document.body.append(root);
    requestAnimationFrame(() => root.classList.add("on"));

    const finish = () => {
      slideCleanup?.();
      S.profile.tourSeen = true; save();
      root.classList.remove("on");
      setTimeout(() => root.remove(), 260);
      resolve();
    };

    const render = () => {
      slideCleanup?.(); // stop the previous slide's cursor loop
      card.innerHTML = "";
      const slide = SLIDES[i];
      const built = slide.build();

      const stage = h("div", { class: "tour-stage" });
      const cursor = cursorEl();
      stage.append(built.el, cursor);

      const dots = h("div", { class: "ob-dots" }, SLIDES.map((_, idx) => h("span", { class: idx === i ? "on" : "" })));
      const isLast = i === SLIDES.length - 1;
      const backBtn = i > 0 ? h("button", { class: "btn sm", onClick: () => { i--; render(); } }, iconEl("chevL", 13), "Back") : h("span");
      const nextBtn = h("button", { class: "btn primary sm", onClick: () => { if (isLast) finish(); else { i++; render(); } } }, isLast ? "Get started" : "Next", isLast ? null : iconEl("chevR", 13));
      const skip = h("button", { class: "ob-skip", onClick: finish }, "Skip tour");

      card.append(
        h("div", { class: "tour-eyebrow" }, "Quick tour", h("span", null, `${i + 1} / ${SLIDES.length}`)),
        h("h2", { class: "ob-title" }, slide.title),
        h("p", { class: "ob-sub" }, slide.sub),
        stage, dots,
        h("div", { class: "ob-nav" }, backBtn, h("div", { style: "flex:1" }), skip, nextBtn));

      // Kick off the cursor animation once laid out, then loop it. Track every
      // pending timeout so switching/closing slides cancels them cleanly.
      const timers = [];
      const later = (fn, ms) => { const t = setTimeout(fn, ms); timers.push(t); return t; };
      const register = (t) => timers.push(t);
      const stopTimers = () => { timers.forEach(clearTimeout); timers.length = 0; };
      const playOnce = () => {
        const targets = built.targets(stage);
        if (!targets.length) return;
        cursor.classList.add("in");            // fade + settle in
        moveCursorTo(cursor, stage, targets[0], register);
        later(() => built.onClick?.(), 1020);  // fire the demo action at the click
        later(() => { cursor.classList.remove("in"); }, 3200); // cursor drifts out
        later(() => { built.reset?.(); playOnce(); }, 4000);   // loop
      };
      slideCleanup = stopTimers;
      // small delay so getBoundingClientRect is accurate after paint
      later(playOnce, 450);
    };
    render();
  });
}
