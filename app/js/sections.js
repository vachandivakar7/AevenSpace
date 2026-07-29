/** AevenSpace — Section model (the app's information architecture).
 *
 *  Organic redesign: the rail is a FLAT list of seven screens, exactly the
 *  design spec's order — Today (home), Assignments, Courses, Catalog,
 *  Calendar, Notes, Aeven. No tabbed sections. Every view still exposes the
 *  same { id, title, icon, render } interface the router expects.
 *
 *  Wellness and Projects remain live views, reachable by hash and from the
 *  command palette / profile menu — just not rail items. */
import dashboard from "./views/dashboard.js";
import courses from "./views/courses.js";
import assignments from "./views/assignments.js";
import calendar from "./views/calendar.js";
import today from "./views/today.js";
import catalog from "./views/catalog.js";
import projects from "./views/projects.js";
import aeven from "./views/aeven.js";
import wellness from "./views/wellness.js";

/* Rail order & icons come straight from the design spec (S1's nav).
   The Notes page was removed; its rail slot now holds the daily Check-in. */
export const SECTIONS = [
  { ...today, id: "today", title: "Today", icon: "oHome", tint: "#c67139", isSection: true },
  { ...assignments, id: "assignments", title: "Assignments", icon: "oCheck", tint: "#c67139", isSection: true },
  { ...courses, id: "courses", title: "Courses", icon: "oBook", tint: "#c67139", isSection: true },
  { ...catalog, id: "catalog", title: "Catalog", icon: "oGrid", tint: "#c67139", isSection: true },
  { ...calendar, id: "planner", title: "Calendar", icon: "oCal", tint: "#c67139", isSection: true },
  { ...wellness, id: "wellness", title: "Check-in", icon: "heart", tint: "#7a8a5e", isSection: true },
  { ...aeven, id: "aeven", title: "Aeven", icon: "oSpark", tint: "#7a8a5e", isSection: true },
];

/* Off-rail views that must stay routable. */
export const EXTRA_VIEWS = [dashboard, projects];

/* Legacy routes → new flat paths, so old links keep landing right. */
export const LEGACY_ROUTES = {
  // old tabbed paths
  academics: "assignments",
  learning: "catalog",
  calendar: "planner",
  // the old home
  dashboard: "today",
  // Notes page removed — send any lingering /notes links to the check-in
  notes: "wellness",
};

/* Which rail item highlights for a given route id (deep pages included). */
export const ROUTE_SECTION = {
  today: "today", dashboard: "today",
  assignments: "assignments", projects: "assignments",
  courses: "courses", course: "courses", "course-edit": "courses",
  catalog: "catalog", learn: "catalog", quiz: "catalog", learning: "catalog",
  planner: "planner", calendar: "planner",
  wellness: "wellness", notes: "wellness",
  aeven: "aeven",
  integrations: "today",
};
