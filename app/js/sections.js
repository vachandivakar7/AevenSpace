/** AevenSpace — Section model (the app's information architecture).
 *
 *  The app is organised into a few carefully-designed SECTIONS instead of a
 *  flat list of pages. A section is either a single view, or a tabbed group
 *  of related views. Tabbed sections route by hash as  #/<section>/<tab>
 *  (e.g. #/academics/assignments), and expose a standard view interface
 *  ({ id, title, icon, render, tabs }) so the router/sidebar treat them
 *  uniformly with the single-view sections.
 *
 *  This is the seam that makes AevenSpace feel like one ecosystem rather than
 *  ten separate tools: navigation is 6 sections, each with its own internal
 *  tabs, and every tab shares the same chrome (header, tab bar, transitions). */
import { h, iconEl } from "./ui.js";

import dashboard from "./views/dashboard.js";
import courses from "./views/courses.js";
import assignments from "./views/assignments.js";
import calendar from "./views/calendar.js";
import today from "./views/today.js";
import catalog from "./views/catalog.js";
import projects from "./views/projects.js";
import aeven from "./views/aeven.js";
import wellness from "./views/wellness.js";

/* Build a tabbed section view. `tabs` is [{ id, label, view }]. It renders a
 * section tab bar, then delegates to the active tab's view.render(). The
 * active tab comes from the hash (#/section/tab), defaulting to the first. */
function tabbedSection({ id, title, icon, tint, tabs }) {
  return {
    id, title, icon, tint,
    tabs,                       // exposed so the sidebar can show sub-nav
    isSection: true,
    // which tab is active given the current hash
    activeTab() {
      const parts = location.hash.replace(/^#\//, "").split("?")[0].split("/");
      const wanted = parts[1];
      return tabs.find((t) => t.id === wanted) || tabs[0];
    },
    render(el) {
      const active = this.activeTab();
      el.innerHTML = "";

      // section tab bar — consistent chrome across every tabbed section
      const bar = h("div", { class: "section-tabs" },
        tabs.map((t) =>
          h("button", {
            class: "section-tab" + (t.id === active.id ? " on" : ""),
            onClick: () => (location.hash = `#/${id}/${t.id}`),
          }, t.icon ? iconEl(t.icon, 15) : null, t.label)));

      const body = h("div", { class: "section-body" });
      el.append(bar, body);

      // delegate to the active tab's own view — returns its cleanup, if any
      const cleanup = active.view.render(body);
      return cleanup || null;
    },
  };
}

/* ── the six sections ──
 * Dashboard, Aeven, and Wellness are single views. Academics, Planner, and
 * Learning are tabbed. Catalog lives under Learning (external resources),
 * distinct from Academics (the student's own courses & work). */
export const SECTIONS = [
  { ...dashboard, tint: "#5B8A2E", isSection: true },

  tabbedSection({
    id: "academics", title: "Academics", icon: "book", tint: "#7D56AC",
    tabs: [
      { id: "courses", label: "Courses", icon: "book", view: courses },
      { id: "assignments", label: "Assignments", icon: "checkSquare", view: assignments },
      { id: "projects", label: "Projects", icon: "target", view: projects },
    ],
  }),

  { ...today, tint: "#CE8A24", isSection: true },

  // Planner is the calendar (single view) now that Today's Plan is its own section.
  { ...calendar, id: "planner", title: "Planner", icon: "calendar", tint: "#3E7CA8", isSection: true },

  tabbedSection({
    id: "learning", title: "Learning", icon: "grid", tint: "#C77D3A",
    tabs: [
      { id: "catalog", label: "Course Catalog", icon: "grid", view: catalog },
    ],
  }),

  { ...aeven, tint: "#4C8DF6", isSection: true },

  { ...wellness, tint: "#1E9E7A", isSection: true },
];

/* Legacy flat routes → their new section path, so old links / deep links /
 * anything hardcoded to #/courses still lands in the right place. */
export const LEGACY_ROUTES = {
  courses: "academics/courses",
  assignments: "academics/assignments",
  projects: "academics/projects",
  calendar: "planner",
  catalog: "learning/catalog",
  // note: "today" is now its own top-level section (#/today), no redirect needed
};

/* For deep pages (course detail/edit) and the topbar eyebrow: which section
 * does a given route id belong to? */
export const ROUTE_SECTION = {
  dashboard: "dashboard",
  academics: "academics", courses: "academics", assignments: "academics",
  projects: "academics",
  course: "academics", "course-edit": "academics",
  today: "today",
  planner: "planner", calendar: "planner",
  learning: "learning", catalog: "learning", learn: "learning", quiz: "learning",
  aeven: "aeven", wellness: "wellness",
};
