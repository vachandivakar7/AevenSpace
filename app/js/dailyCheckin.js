/** Daily check-in popup — shown once per day on first login. Presents the
 *  Organic "Aevenspace Check-in" template (mood + energy/stress/focus + a
 *  private note) in a dimmed overlay, saves the check-in, then sends the
 *  student to Today. Shares its UI with the Check-in page (checkinUI.js).
 *
 *  Its own full-screen overlay with a "Not today" escape hatch — not the
 *  dismissible openModal(). */
import { S, todayStr } from "./store.js";
import { h } from "./ui.js";
import { buildCheckin } from "./checkinUI.js";

/** Shows the daily check-in overlay. Resolves when finished or dismissed. */
export function showDailyCheckin() {
  return new Promise((resolve) => {
    const root = h("div", { class: "ci-overlay" });
    const dialog = h("div", { class: "ci-dialog", role: "dialog", "aria-label": "Daily check-in" });
    root.append(dialog);
    document.body.append(root);
    requestAnimationFrame(() => root.classList.add("on"));

    // mark shown for today regardless of outcome, so it won't nag again today
    S.profile.lastCheckinPrompt = todayStr();

    const close = () => {
      root.classList.remove("on");
      setTimeout(() => root.remove(), 280);
      resolve();
    };

    buildCheckin(dialog, {
      goToday: true,
      onSkip: close,
      onSaved: () => { /* saved state renders inside the dialog */ },
      onDone: () => { close(); location.hash = "#/today"; },
    });
  });
}
