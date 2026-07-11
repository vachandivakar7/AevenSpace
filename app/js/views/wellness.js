/** Wellness — pared down to the essentials: a daily check-in
 *  (mood + energy/stress/focus + a private note) and mood analytics
 *  over time. Everything stays in the student's own storage. */
import { Wellness } from "../store.js";
import { h, iconEl, pageHead, toast, lineChart, fmt } from "../ui.js";

const MOODS = ["Rough", "Low", "Okay", "Good", "Great"];
const MOOD_TONE = ["#B98A6E", "#C6A583", "#B4B08C", "#8FB566", "#6FA83B"];

/* Elegant metric slider (1–5) with an icon, live value word, fill + thumb,
   and invisible click-stops over the track for precise selection. */
const METRIC_WORDS = {
  Energy: ["Depleted", "Low", "Steady", "High", "Vibrant"],
  Stress: ["Calm", "Easy", "Moderate", "Tense", "Overwhelmed"],
  Focus: ["Scattered", "Hazy", "Present", "Sharp", "Locked in"],
};
export function metric(label, iconName, value, onPick) {
  const words = METRIC_WORDS[label] || ["Very low", "Low", "Medium", "High", "Very high"];
  const pct = (v) => `${((v - 1) / 4) * 100}%`;
  let cur = value;

  const fill = h("div", { class: "metric-fill", style: `width:${pct(cur)}` });
  const thumb = h("div", { class: "metric-thumb", style: `left:${pct(cur)}`, tabindex: "0", role: "slider",
    "aria-label": label, "aria-valuemin": "1", "aria-valuemax": "5", "aria-valuenow": String(cur), "aria-valuetext": words[cur - 1] });
  const valEl = h("span", { class: "metric-val" }, words[cur - 1]);
  // dot markers so the 5 steps read clearly
  const ticks = h("div", { class: "metric-ticks" }, [1, 2, 3, 4, 5].map((i) => h("i", { class: "metric-tick" + (i <= cur ? " on" : "") })));

  const set = (v, animate = true) => {
    v = Math.max(1, Math.min(5, v));
    if (v === cur && animate) return;
    cur = v;
    fill.style.transition = thumb.style.transition = animate ? "" : "none";
    fill.style.width = pct(v); thumb.style.left = pct(v);
    valEl.textContent = words[v - 1];
    thumb.setAttribute("aria-valuenow", String(v));
    thumb.setAttribute("aria-valuetext", words[v - 1]);
    ticks.querySelectorAll(".metric-tick").forEach((t, i) => t.classList.toggle("on", i < v));
    onPick(v);
  };

  const track = h("div", { class: "metric-track" }, ticks, fill, thumb);

  // Pointer drag/click anywhere on the track snaps to the nearest of the 5 steps.
  const valueFromEvent = (clientX) => {
    const r = track.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - r.left) / r.width));
    return Math.round(ratio * 4) + 1;
  };
  let dragging = false;
  const onMove = (e) => { if (dragging) set(valueFromEvent(e.clientX), false); };
  const onUp = () => { dragging = false; document.removeEventListener("pointermove", onMove); document.removeEventListener("pointerup", onUp); };
  track.addEventListener("pointerdown", (e) => {
    dragging = true; track.setPointerCapture?.(e.pointerId);
    set(valueFromEvent(e.clientX), false);
    document.addEventListener("pointermove", onMove);
    document.addEventListener("pointerup", onUp);
    e.preventDefault();
  });
  // Keyboard support on the thumb
  thumb.addEventListener("keydown", (e) => {
    if (e.key === "ArrowLeft" || e.key === "ArrowDown") { set(cur - 1); e.preventDefault(); }
    else if (e.key === "ArrowRight" || e.key === "ArrowUp") { set(cur + 1); e.preventDefault(); }
    else if (e.key === "Home") { set(1); e.preventDefault(); }
    else if (e.key === "End") { set(5); e.preventDefault(); }
  });

  return h("div", { class: "metric" },
    h("div", { class: "metric-head" },
      h("span", { class: "metric-label" }, iconEl(iconName, 14), label),
      valEl),
    track);
}

function checkinCard(rerender) {
  const existing = Wellness.todayCheckin();
  const draft = { mood: existing?.mood || 0, energy: existing?.energy || 3, stress: existing?.stress || 3, motivation: existing?.motivation || 3, journal: existing?.journal || "" };

  // labeled mood scale — connected segments, calm → bright, no emoji
  const moodScale = h("div", { class: "mood-scale" });
  MOODS.forEach((label, i) => {
    const seg = h("button", { class: "mood-seg" + (draft.mood === i + 1 ? " on" : ""), type: "button" }, label);
    seg.addEventListener("click", () => { draft.mood = i + 1; moodScale.querySelectorAll(".mood-seg").forEach((x) => x.classList.remove("on")); seg.classList.add("on"); });
    moodScale.append(seg);
  });

  const journal = h("textarea", { class: "input", placeholder: "Anything on your mind — kept private to you." }, draft.journal);

  return h("div", { class: "card pad" },
    h("div", { class: "sec-row" },
      h("span", { class: "sec-title" }, iconEl("heart", 16), existing ? "Today's check-in" : "Daily check-in"),
      h("span", { class: "tag" }, iconEl("lock", 10), "Private")),
    h("div", { class: "stack", style: "gap:1.3rem" },
      h("div", { class: "field" }, h("label", null, "How's your mood"), moodScale),
      h("div", { class: "stack", style: "gap:1.05rem" },
        metric("Energy", "zap", draft.energy, (v) => (draft.energy = v)),
        metric("Stress", "wind", draft.stress, (v) => (draft.stress = v)),
        metric("Focus", "target", draft.motivation, (v) => (draft.motivation = v))),
      h("div", { class: "field" }, h("label", null, "A note for yourself"), journal),
      h("button", { class: "btn primary", style: "align-self:flex-start", onClick: () => {
        if (!draft.mood) { toast("Choose a mood to begin", "error"); return; }
        draft.journal = journal.value;
        Wellness.saveCheckin(draft);
        toast(existing ? "Check-in updated" : "Checked in — your plans adapt to how you feel");
        rerender();
      } }, iconEl("check", 14), existing ? "Update check-in" : "Save check-in")));
}

function analyticsCard() {
  const moods = Wellness.lastCheckins(14);
  const card = h("div", { class: "card pad" },
    h("div", { class: "sec-row" }, h("span", { class: "sec-title" }, iconEl("chart", 16), "Mood · last 14 days")));

  if (moods.length < 2) {
    card.append(h("p", { style: "font-size:0.85rem;color:var(--slate-light);font-family:var(--font-serif);text-align:center;padding:1.6rem 0" },
      "Your mood trend appears here after a couple of check-ins."));
    return card;
  }

  // averages + latest, as a small stat strip
  const avg = (key) => moods.reduce((s, m) => s + (m[key] || 0), 0) / moods.length;
  const latest = moods[moods.length - 1];
  const stat = (label, val, tone) =>
    h("div", { class: "well-stat" },
      h("b", { style: tone ? `color:${tone}` : "" }, val),
      h("span", null, label));

  card.append(
    h("div", { class: "well-stats" },
      stat("Avg mood", avg("mood").toFixed(1), MOOD_TONE[Math.round(avg("mood")) - 1]),
      stat("Today", latest.mood ? MOODS[latest.mood - 1] : "—"),
      stat("Avg energy", avg("energy").toFixed(1)),
      stat("Avg stress", avg("stress").toFixed(1)),
      stat("Avg focus", avg("motivation").toFixed(1))),
    lineChart(moods.map((m) => m.mood), { min: 1, max: 5 }),
    h("div", { style: "display:flex;justify-content:space-between;font-size:0.66rem;color:var(--slate-light);font-family:var(--font-mono);margin-top:4px" },
      h("span", null, fmt.short(moods[0].date)), h("span", null, "today")));
  return card;
}

export default {
  id: "wellness", title: "Wellness", icon: "heart",
  render(el) {
    const rerender = () => this.render(el);
    el.innerHTML = "";
    el.append(
      pageHead("Growth", "Wellness", "A daily check-in that shapes how Aeven plans your work."),
      h("div", { class: "grid g2 well-grid" },
        checkinCard(rerender),
        analyticsCard()));
  },
};
