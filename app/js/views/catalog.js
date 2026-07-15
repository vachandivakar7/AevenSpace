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

// Have we already added a course with this catalog name?
function alreadyAdded(name) {
  return Courses.list().some((c) => c.name.toLowerCase() === name.toLowerCase());
}

function courseCard(entry, group, onAdd) {
  const added = alreadyAdded(entry.name);
  const addBtn = h("button", {
    class: "cat-add" + (added ? " added" : ""),
    disabled: added ? "" : null,
    title: added ? "Already in your courses" : "Add to my courses",
  }, added ? iconEl("check", 14) : iconEl("plus", 14), added ? "Added" : "Add");

  const hasLearn = !!learnFor(entry.name);
  const card = h("div", { class: "catc" + (hasLearn ? " watchable" : ""), style: `--tint:${group.tint}` },
    h("div", { class: "catc-head" },
      h("span", { class: "catc-ico", html: icon(group.icon, 17) }),
      h("span", { class: "catc-subject" }, group.subject),
      entry.level === "ap" ? h("span", { class: "catc-badge ap" }, "AP") : null,
      entry.stateReq ? h("span", { class: "catc-badge state" }, "Required") : null),
    h("div", { class: "catc-name" }, entry.name),
    hasLearn
      ? h("div", { class: "catc-watch" }, h("span", { class: "catc-play", html: icon("play", 10) }), "Full course inside AevenSpace")
      : h("div", { class: "catc-watch muted" }, "Standard high-school course"),
    h("div", { class: "catc-foot" },
      hasLearn
        ? h("a", { class: "catc-khan", href: entry.khan, target: "_blank", rel: "noopener", title: "Exercises & quizzes on khanacademy.org" }, iconEl("edit", 13), "Practice")
        : h("a", { class: "catc-khan", href: entry.khan, target: "_blank", rel: "noopener", title: "Open the matching Khan Academy course" }, iconEl("book", 13), "Khan Academy"),
      addBtn));

  if (!added) addBtn.addEventListener("click", (e) => { e.stopPropagation(); onAdd(entry, addBtn); });
  card.querySelector(".catc-khan").addEventListener("click", (e) => e.stopPropagation());
  if (hasLearn) {
    card.setAttribute("role", "link");
    card.title = `Open ${entry.name} — Khan Academy course inside AevenSpace`;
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
    const sub = state
      ? `${total} standard high-school courses for ${state} — every one linked to free Khan Academy help`
      : `${total} standard high-school courses — every one linked to free Khan Academy help`;

    el.append(pageHead("Work", "Course Catalog", sub, [
      h("button", { class: "btn", onClick: () => (location.hash = "#/courses") }, iconEl("chevL", 14), "My courses"),
    ]));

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

    /* ── sections of course cards ── */
    const sections = groups.map((g) => {
      const cards = g.courses.map((c) => courseCard(c, g, onAdd));
      const section = h("div", { class: "cat-section" },
        h("div", { class: "cat-section-head" },
          h("span", { class: "cat-section-ico", style: `--tint:${g.tint}`, html: icon(g.icon, 16) }),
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
      ...groups.map((g) => h("button", { class: "cat-chip", style: `--tint:${g.tint}` }, h("i"), g.subject))];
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
