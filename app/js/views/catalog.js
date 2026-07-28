/** Course Catalog — browse the standard high-school courses (with any
 *  state-specific extras for the student's state) and add them to your own
 *  Courses in one tap. Every course carries a Khan Academy help link.
 *
 *  Presented as a browsable card catalog: a search bar, subject filter
 *  chips, and tinted course cards — filtering happens in place (no
 *  re-render) so typing in the search box never loses focus. */
import { S, Courses } from "../store.js";
import { h, icon, iconEl, toast, pageHead } from "../ui.js";
import { catalogForState } from "../catalog.js";
import { learnFor } from "../learnContent.js";

const LEVEL_SWATCH = ["#9BCB4B", "#6FB7E8", "#E8A33D", "#B48CE0", "#E57B9A", "#5BC9B1", "#E5744B", "#8A9BB8"];

/* one readout in the engineered metric bar (matches Courses/Assignments) */
function metric(label, value, sub, tone) {
  return h("div", { class: "metric" + (tone ? ` m-${tone}` : "") },
    h("span", { class: "metric-label" }, label),
    h("b", { class: "metric-val" }, value),
    sub ? h("span", { class: "metric-sub" }, sub) : null);
}

// Have we already added a course with this catalog name?
function alreadyAdded(name) {
  return Courses.list().some((c) => c.name.toLowerCase() === name.toLowerCase());
}

/* One card: the course name as the focal point, one quiet meta line, and a
   calm footer (link + Add). Watchable cards open the in-app course — the
   whole tile is the affordance. */
function courseCard(entry, group, onAdd) {
  const added = alreadyAdded(entry.name);
  const addBtn = h("button", {
    class: "cat-add" + (added ? " added" : ""),
    disabled: added ? "" : null,
    title: added ? "Already in your courses" : "Add to my courses",
  }, added ? iconEl("check", 13) : iconEl("plus", 13), added ? "Added" : "Add");

  const hasLearn = !!learnFor(entry.name);
  const badge = entry.level === "ap" ? "AP" : entry.stateReq ? "Required" : null;
  const card = h("div", { class: "catc" + (hasLearn ? " watchable" : "") + (badge ? " has-badge" : ""), style: `--tint:${group.tint}` },
    badge ? h("span", { class: "catc-badge" }, badge) : null,
    h("div", { class: "catc-name" }, entry.name),
    h("div", { class: "catc-meta" }, group.subject),
    h("div", { class: "catc-foot" },
      h("a", {
        class: "catc-link", href: entry.khan, target: "_blank", rel: "noopener",
        title: hasLearn ? "Exercises & quizzes on khanacademy.org" : "Open the matching Khan Academy course",
      }, hasLearn ? "Practice" : "Khan Academy"),
      addBtn));

  if (!added) addBtn.addEventListener("click", (e) => { e.stopPropagation(); onAdd(entry, addBtn); });
  card.querySelector(".catc-link")?.addEventListener("click", (e) => e.stopPropagation());
  if (hasLearn) {
    card.setAttribute("role", "link");
    card.title = `Open ${entry.name} — full course inside AevenSpace`;
    card.addEventListener("click", () => (location.hash = `#/learn?c=${encodeURIComponent(entry.name)}`));
  }
  card.dataset.name = entry.name.toLowerCase();
  return card;
}

export default {
  id: "catalog", title: "Course Catalog", icon: "grid",
  render(el) {
    const state = S.profile.state || "";
    const groups = catalogForState(state);
    el.innerHTML = "";

    const total = groups.reduce((n, g) => n + g.courses.length, 0);
    const sub = state ? `${total} courses · ${state}` : `${total} courses`;

    el.append(pageHead("Work", "Course Catalog", sub, [
      h("button", { class: "btn", onClick: () => (location.hash = "#/courses") }, iconEl("chevL", 14), "My courses"),
    ]));

    // Engineered metric bar — catalog roll-up in mono readouts.
    const practiceReady = groups.reduce((n, g) => n + g.courses.filter((c) => learnFor(c.name)).length, 0);
    const addedCount = groups.reduce((n, g) => n + g.courses.filter((c) => alreadyAdded(c.name)).length, 0);
    el.append(h("div", { class: "metric-bar" },
      metric("CATALOG", String(total), "courses indexed"),
      metric("SUBJECTS", String(groups.length), "areas"),
      metric("PRACTICE-READY", String(practiceReady), "full courses inside", "ok"),
      metric("IN YOUR PLAN", String(addedCount), "already added"),
      h("div", { class: "metric-note" }, state ? `Tailored to ${state}` : "Common core catalog")));

    if (!state) {
      el.append(h("div", { class: "cat-nostate" },
        h("p", null, "Set your state in your profile to see courses tailored to where you study — for now, here's the common core catalog."),
        h("button", { class: "btn sm", onClick: () => (location.hash = "#/profile") }, "Set my state")));
    }

    /* ── toolbar: search + subject chips ── */
    const searchInp = h("input", { class: "cat-search-inp", type: "search", placeholder: "Search courses… (e.g. calculus, biology)", "aria-label": "Search courses" });
    const chipsWrap = h("div", { class: "cat-chips" });
    el.append(h("div", { class: "cat-toolbar" },
      h("label", { class: "cat-search" }, h("span", { class: "cat-search-ico", html: icon("search", 15) }), searchInp),
      chipsWrap));

    const emptyNote = h("div", { class: "cat-empty", hidden: "" },
      h("p", null, "No courses match that search."));
    el.append(emptyNote);

    const onAdd = (entry, btn) => {
      const color = LEVEL_SWATCH[Courses.list().length % LEVEL_SWATCH.length];
      Courses.add({ name: entry.name, color, level: entry.level || "standard", khan: entry.khan });
      toast(`Added “${entry.name}” to your courses`);
      // flip the button in place — filters and scroll position survive
      btn.classList.add("added");
      btn.disabled = true;
      btn.innerHTML = "";
      btn.append(iconEl("check", 14), "Added");
    };

    /* ── one card grid per subject ── */
    const sections = groups.map((g) => {
      const cards = g.courses.map((c) => courseCard(c, g, onAdd));
      const section = h("div", { class: "cat-section" },
        h("div", { class: "cat-section-head" },
          h("h2", { class: "cat-section-title" }, g.subject),
          h("span", { class: "cat-section-count" }, `${g.courses.length}`)),
        h("div", { class: "cat-grid" }, cards));
      el.append(section);
      return { section, cards, subject: g.subject };
    });

    /* ── in-place filtering (search × subject chip) ── */
    let activeSubject = ""; // "" = all
    const applyFilter = () => {
      const q = searchInp.value.trim().toLowerCase();
      let any = false;
      sections.forEach((s) => {
        if (activeSubject && s.subject !== activeSubject) { s.section.hidden = true; return; }
        let shown = 0;
        s.cards.forEach((c) => {
          const hit = !q || c.dataset.name.includes(q);
          c.hidden = !hit;
          if (hit) shown++;
        });
        s.section.hidden = shown === 0;
        if (shown) any = true;
      });
      emptyNote.hidden = any;
    };
    searchInp.addEventListener("input", applyFilter);

    const chips = [h("button", { class: "cat-chip on" }, "All"),
      ...groups.map((g) => h("button", { class: "cat-chip" }, g.subject))];
    chips.forEach((chip, i) => {
      chip.addEventListener("click", () => {
        chips.forEach((c) => c.classList.toggle("on", c === chip));
        activeSubject = i === 0 ? "" : groups[i - 1].subject;
        applyFilter();
      });
      chipsWrap.append(chip);
    });
  },
};
