/** Check-in — the dedicated page (rail item) for the daily wellness check-in.
 *  Presents the Organic check-in template (shared with the login popup via
 *  checkinUI.js) alongside a mood trend over time. Everything stays in the
 *  student's own storage. Route id stays `wellness` for link compatibility. */
import { Wellness } from "../store.js";
import { h, iconEl, pageHead, lineChart, fmt } from "../ui.js";
import { buildCheckin } from "../checkinUI.js";

const MOODS = ["Rough", "Low", "Okay", "Good", "Great"];
const MOOD_TONE = ["#B98A6E", "#C6A583", "#B4B08C", "#8FB566", "#6FA83B"];

function analyticsCard() {
  const moods = Wellness.lastCheckins(14);
  const card = h("div", { class: "card pad" },
    h("div", { class: "sec-row" }, h("span", { class: "sec-title" }, iconEl("chart", 16), "Mood · last 14 days")));

  if (moods.length < 2) {
    card.append(h("p", { style: "font-size:0.85rem;color:var(--slate-light);font-family:var(--font-serif);text-align:center;padding:1.6rem 0" },
      "Your mood trend appears here after a couple of check-ins."));
    return card;
  }

  const avg = (key) => moods.reduce((s, m) => s + (m[key] || 0), 0) / moods.length;
  const latest = moods[moods.length - 1];
  const stat = (label, val, tone) =>
    h("div", { class: "well-stat" }, h("b", { style: tone ? `color:${tone}` : "" }, val), h("span", null, label));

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
  id: "wellness", title: "Check-in", icon: "heart",
  render(el) {
    const rerender = () => this.render(el);
    el.innerHTML = "";
    el.append(pageHead("You", "Daily check-in", "A quick pulse on how you're doing — it shapes how Aeven plans your work. Private to you."));

    const grid = h("div", { class: "ci-page-grid" });
    const checkinCol = h("div", { class: "ci-page-col" });
    let analytics = analyticsCard();
    // On save, refresh only the analytics card — leave the saved-state view
    // that buildCheckin has just rendered intact.
    buildCheckin(checkinCol, { compact: true, onSaved: () => {
      const fresh = analyticsCard();
      analytics.replaceWith(fresh); analytics = fresh;
    } });
    grid.append(checkinCol, analytics);
    el.append(grid);
  },
};
