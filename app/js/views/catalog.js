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

/* One list row: color dot · name · quiet badges · right-aligned actions.
   Watchable rows open the in-app course; the row itself is the affordance. */
function courseRow(entry, group, onAdd) {
  const added = alreadyAdded(entry.name);
  const addBtn = h("button", {
    class: "cat-add" + (added ? " added" : ""),
    disabled: added ? "" : null,
    title: added ? "Already in your courses" : "Add to my courses",
  }, added ? iconEl("check", 13) : iconEl("plus", 13), added ? "Added" : "Add");

  const hasLearn = !!learnFor(entry.name);
  const row = h("div", { class: "catr" + (hasLearn ? " watchable" : ""), style: `--tint:${group.tint}` },
    h("span", { class: "catr-dot" }),
    h("span", { class: "catr-name" }, entry.name),
    entry.level === "ap" ? h("span", { class: "catr-badge" }, "AP") : null,
    entry.stateReq ? h("span", { class: "catr-badge" }, "Required") : null,
    h("div", { class: "catr-actions" },
      hasLearn
        ? h("span", { class: "catr-watch" }, iconEl("play", 11), h("span", null, "Watch"))
        : h("a", { class: "catr-khan", href: entry.khan, target: "_blank", rel: "noopener", title: "Open the matching Khan Academy course" }, iconEl("book", 12), h("span", null, "Khan Academy")),
      addBtn));

  if (!added) addBtn.addEventListener("click", (e) => { e.stopPropagation(); onAdd(entry, addBtn); });
  row.querySelector(".catr-khan")?.addEventListener("click", (e) => e.stopPropagation());
  if (hasLearn) {
    row.setAttribute("role", "link");
    row.title = `Open ${entry.name} — full course inside AevenSpace`;
    row.addEventListener("click", () => (location.hash = `#/learn?c=${encodeURIComponent(entry.name)}`));
  }
  row.dataset.name = entry.name.toLowerCase();
  return row;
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

    /* ── one list per subject ── */
    const sections = groups.map((g) => {
      const rows = g.courses.map((c) => courseRow(c, g, onAdd));
      const section = h("div", { class: "cat-section" },
        h("div", { class: "cat-section-head" },
          h("h2", { class: "cat-section-title" }, g.subject),
          h("span", { class: "cat-section-count" }, `${g.courses.length}`)),
        h("div", { class: "cat-list" }, rows));
      el.append(section);
      return { section, cards: rows, subject: g.subject };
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
