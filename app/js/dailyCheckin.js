/** Daily check-in popup — shown once per day on first login. Asks the same
 *  wellness questions as the Wellness page (mood + energy/stress/focus + a
 *  private note) in a polished overlay, saves the check-in, then sends the
 *  student to the Today's Plan page. Independent of the Wellness page.
 *
 *  Its own full-screen overlay (reuses the .ob-overlay styling) with a
 *  "Maybe later" escape hatch — not the dismissible openModal(). */
import { S, Wellness, save, todayStr } from "./store.js";
import { h, iconEl, toast } from "./ui.js";
import { metric } from "./views/wellness.js";

const MOODS = ["Rough", "Low", "Okay", "Good", "Great"];

/** Shows the daily check-in overlay. Resolves when finished or dismissed. */
export function showDailyCheckin() {
  return new Promise((resolve) => {
    const existing = Wellness.todayCheckin();
    const draft = {
      mood: existing?.mood || 0,
      energy: existing?.energy || 3,
      stress: existing?.stress || 3,
      motivation: existing?.motivation || 3,
      journal: existing?.journal || "",
    };

    const root = h("div", { class: "ob-overlay dci-overlay" });
    const card = h("div", { class: "ob-card dci-card" });
    root.append(card);
    document.body.append(root);
    requestAnimationFrame(() => root.classList.add("on"));

    // mark shown for today regardless of outcome, so it won't nag again today
    S.profile.lastCheckinPrompt = todayStr();

    const finish = () => {
      save();
      root.classList.remove("on");
      setTimeout(() => root.remove(), 260);
      resolve();
    };

    const name = (S.profile.name || "there").split(" ")[0];

    const renderForm = () => {
      card.innerHTML = "";
      const moodScale = h("div", { class: "mood-scale" });
      MOODS.forEach((label, i) => {
        const seg = h("button", { class: "mood-seg" + (draft.mood === i + 1 ? " on" : ""), type: "button" }, label);
        seg.addEventListener("click", () => { draft.mood = i + 1; moodScale.querySelectorAll(".mood-seg").forEach((x) => x.classList.remove("on")); seg.classList.add("on"); });
        moodScale.append(seg);
      });
      const journal = h("textarea", { class: "input", rows: 2, placeholder: "Anything on your mind — private to you." }, draft.journal);

      const save_ = () => {
        if (!draft.mood) { toast("Pick a mood to check in", "error"); return; }
        draft.journal = journal.value;
        Wellness.saveCheckin(draft);
        toast("Checked in — here's your day");
        finish();
        location.hash = "#/today"; // show the plan on the actual Today's Plan page
      };

      card.append(
        h("div", { class: "dci-head" },
          h("h2", { class: "dci-title" }, `Good ${greetWord()}, ${name}`),
          h("p", { class: "dci-sub" }, "A quick check-in shapes today's plan around how you actually feel.")),
        h("div", { class: "stack", style: "gap:1.25rem" },
          h("div", { class: "field" }, h("label", null, "How's your mood"), moodScale),
          h("div", { class: "stack", style: "gap:1rem" },
            metric("Energy", "zap", draft.energy, (v) => (draft.energy = v)),
            metric("Stress", "wind", draft.stress, (v) => (draft.stress = v)),
            metric("Focus", "target", draft.motivation, (v) => (draft.motivation = v))),
          h("div", { class: "field" }, h("label", null, "A note for yourself (optional)"), journal)),
        h("div", { class: "ob-nav" },
          h("button", { class: "ob-skip", onClick: finish }, "Maybe later"),
          h("div", { style: "flex:1" }),
          h("button", { class: "btn primary sm", onClick: save_ }, iconEl("check", 13), "Save & see my day")));
    };

    renderForm();
  });
}

function greetWord() {
  const hr = new Date().getHours();
  return hr < 12 ? "morning" : hr < 17 ? "afternoon" : "evening";
}
