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
import todaysPlan from "./views/todaysPlan.js";
import debrief from "./views/debrief.js";

/* ── Rail groups ──
   Nine sections in one undivided column is nine equal-weight choices, and a
   column that long stops being scannable somewhere around the fifth item —
   you read it rather than aim at it. They are not nine peers, though: four
   are the daily loop (open the app, say how you are, get a plan, close the
   day out), four are the coursework you keep coming back to, and Aeven is a
   different kind of thing altogether. Naming those three clusters is what
   turns the column back into three targets.

   The order inside each group is unchanged — only the spacing between them
   is new, so nobody's muscle memory moves. */
export const NAV_GROUPS = [
  { id: "day", label: "Your day" },
  { id: "work", label: "Coursework" },
  { id: "ai", label: "Aeven" },
];

/* Rail order & icons come straight from the design spec (S1's nav).
   The Notes page was removed; its rail slot now holds the daily Check-in.
   Today's Plan sits right after Today/Check-in — it's derived from that
   morning's check-in, so it belongs next to it in the rail.

   The rail paints `navIcon` (a SOLID silhouette from ui.js's SOLID set); the
   stroked `icon` stays on each section because other surfaces — the command
   palette, section headers, empty states — still render it at larger sizes
   where an outline reads better. `group` places the item in one of the
   NAV_GROUPS clusters above. */
export const SECTIONS = [
  { ...today, id: "today", title: "Today", icon: "oHome", navIcon: "navHome", tint: "#c67139", group: "day", isSection: true },
  { ...wellness, id: "wellness", title: "Check-in", icon: "heart", navIcon: "navHeart", tint: "#7a8a5e", group: "day", isSection: true },
  { ...todaysPlan, id: "plan", title: "Today's plan", icon: "oSun", navIcon: "navSun", tint: "#c67139", group: "day", isSection: true },
  // Sits beside the check-in on purpose: one records how the day felt in
  // numbers, the other in the student's own words.
  { ...debrief, id: "debrief", title: "Debrief", icon: "oDoc", navIcon: "navDebrief", tint: "#7a8a5e", group: "day", isSection: true },
  { ...assignments, id: "assignments", title: "Assignments", icon: "oCheck", navIcon: "navCheck", tint: "#c67139", group: "work", isSection: true },
  { ...courses, id: "courses", title: "Courses", icon: "oBook", navIcon: "navBook", tint: "#c67139", group: "work", isSection: true },
  { ...catalog, id: "catalog", title: "Catalog", icon: "oGrid", navIcon: "navGrid", tint: "#c67139", group: "work", isSection: true },
  { ...calendar, id: "planner", title: "Calendar", icon: "oCal", navIcon: "navCal", tint: "#c67139", group: "work", isSection: true },
  { ...aeven, id: "aeven", title: "Aeven", icon: "oSpark", navIcon: "navSpark", tint: "#7a8a5e", group: "ai", isSection: true },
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
  plan: "plan",
  assignments: "assignments", projects: "assignments",
  courses: "courses", course: "courses", "course-edit": "courses",
  catalog: "catalog", learn: "catalog", quiz: "catalog", learning: "catalog",
  planner: "planner", calendar: "planner",
  wellness: "wellness", notes: "wellness",
  debrief: "debrief",
  aeven: "aeven",
  integrations: "today",
};
