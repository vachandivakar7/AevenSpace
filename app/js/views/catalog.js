/** Course Catalog — browse the standard high-school courses (with any
 *  state-specific extras for the student's state) and add them to your own
 *  Courses in one tap. Every course carries a Khan Academy help link. */
import { S, Courses } from "../store.js";
import { h, icon, iconEl, toast, pageHead } from "../ui.js";
import { catalogForState } from "../catalog.js";

const LEVEL_SWATCH = ["#9BCB4B", "#6FB7E8", "#E8A33D", "#B48CE0", "#E57B9A", "#5BC9B1", "#E5744B", "#8A9BB8"];

// Have we already added a course with this catalog name?
function alreadyAdded(name) {
  return Courses.list().some((c) => c.name.toLowerCase() === name.toLowerCase());
}

function courseRow(entry, tint, onAdd) {
  const added = alreadyAdded(entry.name);
  const addBtn = h("button", {
    class: "cat-add" + (added ? " added" : ""),
    disabled: added ? "" : null,
    title: added ? "Already in your courses" : "Add to my courses",
  }, added ? iconEl("check", 14) : iconEl("plus", 14), added ? "Added" : "Add");
  if (!added) addBtn.addEventListener("click", () => onAdd(entry, tint, addBtn));

  return h("div", { class: "cat-row" },
    h("div", { class: "cat-row-main" },
      h("span", { class: "cat-dot", style: `background:${tint}` }),
      h("span", { class: "cat-name" }, entry.name),
      entry.level === "ap" ? h("span", { class: "cat-tag ap" }, "AP") : null,
      entry.stateReq ? h("span", { class: "cat-tag state" }, "State req.") : null),
    h("div", { class: "cat-row-actions" },
      h("a", { class: "cat-khan", href: entry.khan, target: "_blank", rel: "noopener", title: "Open Khan Academy help" }, iconEl("book", 13), "Khan help"),
      addBtn));
}

export default {
  id: "catalog", title: "Course Catalog", icon: "grid",
  render(el) {
    const rerender = () => this.render(el);
    const state = S.profile.state || "";
    const groups = catalogForState(state);
    el.innerHTML = "";

    const sub = state
      ? `Standard high-school courses for ${state} · tap to add, each links to Khan Academy help`
      : `Standard high-school courses · tap to add, each links to Khan Academy help`;

    el.append(pageHead("Work", "Course Catalog", sub, [
      h("button", { class: "btn", onClick: () => (location.hash = "#/courses") }, iconEl("chevL", 14), "My courses"),
    ]));

    if (!state) {
      el.append(h("div", { class: "card pad cat-nostate" },
        h("p", null, "Set your state in your profile to see courses tailored to where you study — for now, here's the common core catalog."),
        h("button", { class: "btn sm", onClick: () => (location.hash = "#/profile") }, "Set my state")));
    }

    const onAdd = (entry, tint) => {
      // pick a color that isn't already heavily used, keep it simple
      const color = LEVEL_SWATCH[Courses.list().length % LEVEL_SWATCH.length];
      Courses.add({ name: entry.name, color, level: entry.level || "standard", khan: entry.khan });
      toast(`Added “${entry.name}” to your courses`);
      rerender();
    };

    groups.forEach((g) => {
      const section = h("div", { class: "cat-section" },
        h("div", { class: "cat-section-head" },
          h("span", { class: "cat-section-ico", style: `--tint:${g.tint}`, html: icon(g.icon, 16) }),
          h("h2", { class: "cat-section-title" }, g.subject),
          h("span", { class: "cat-section-count" }, `${g.courses.length}`)),
        h("div", { class: "card cat-list" }, g.courses.map((c) => courseRow(c, g.tint, onAdd))));
      el.append(section);
    });
  },
};
