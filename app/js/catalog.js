/** Course catalog — a curated set of the standard high-school courses,
 *  grouped by subject, each deep-linked to the most relevant Khan Academy
 *  course for extra help. A handful of state-specific required courses are
 *  layered on top based on the student's state (from onboarding).
 *
 *  This is a hand-curated list, not an exhaustive per-district catalog —
 *  these courses are near-universal across US high schools. Khan links
 *  point at the closest matching Khan course; where Khan has no direct
 *  equivalent, the link falls back to the subject landing page. */

const KA = "https://www.khanacademy.org";

// Each course: { name, level? ("standard"|"honors"|"ap"), khan (full URL) }
export const CATALOG = [
  {
    subject: "Mathematics", icon: "target", tint: "#3E7CA8",
    courses: [
      { name: "Pre-Algebra", khan: `${KA}/math/pre-algebra` },
      { name: "Algebra 1", khan: `${KA}/math/algebra` },
      { name: "Geometry", khan: `${KA}/math/geometry` },
      { name: "Algebra 2", khan: `${KA}/math/algebra2` },
      { name: "Trigonometry", khan: `${KA}/math/trigonometry` },
      { name: "Precalculus", khan: `${KA}/math/precalculus` },
      { name: "Statistics", khan: `${KA}/math/statistics-probability` },
      { name: "AP Statistics", level: "ap", khan: `${KA}/math/ap-statistics` },
      { name: "AP Calculus AB", level: "ap", khan: `${KA}/math/ap-calculus-ab` },
      { name: "AP Calculus BC", level: "ap", khan: `${KA}/math/ap-calculus-bc` },
    ],
  },
  {
    subject: "Science", icon: "spark", tint: "#1E9E7A",
    courses: [
      { name: "Biology", khan: `${KA}/science/biology` },
      { name: "AP Biology", level: "ap", khan: `${KA}/science/ap-biology` },
      { name: "Chemistry", khan: `${KA}/science/chemistry` },
      { name: "AP Chemistry", level: "ap", khan: `${KA}/science/ap-chemistry-beta` },
      { name: "Physics", khan: `${KA}/science/physics` },
      { name: "AP Physics 1", level: "ap", khan: `${KA}/science/ap-physics-1` },
      { name: "AP Physics 2", level: "ap", khan: `${KA}/science/ap-physics-2` },
      { name: "Environmental Science", khan: `${KA}/science/hs-biology` },
      { name: "Anatomy & Physiology", khan: `${KA}/science/health-and-medicine` },
    ],
  },
  {
    subject: "English", icon: "book", tint: "#B23A5C",
    courses: [
      { name: "English 9", khan: `${KA}/humanities/grammar` },
      { name: "English 10", khan: `${KA}/humanities/grammar` },
      { name: "English 11", khan: `${KA}/ela/cc-9th-reading-vocab` },
      { name: "English 12", khan: `${KA}/ela/cc-9th-reading-vocab` },
      { name: "AP English Language", level: "ap", khan: `${KA}/humanities/grammar` },
      { name: "AP English Literature", level: "ap", khan: `${KA}/ela/cc-9th-reading-vocab` },
    ],
  },
  {
    subject: "History & Social Studies", icon: "flag", tint: "#CE8A24",
    courses: [
      { name: "World History", khan: `${KA}/humanities/world-history` },
      { name: "AP World History", level: "ap", khan: `${KA}/humanities/world-history` },
      { name: "US History", khan: `${KA}/humanities/us-history` },
      { name: "AP US History", level: "ap", khan: `${KA}/humanities/us-history` },
      { name: "US Government & Civics", khan: `${KA}/humanities/us-government-and-civics` },
      { name: "AP US Government", level: "ap", khan: `${KA}/humanities/ap-us-government-and-politics` },
      { name: "Macroeconomics", khan: `${KA}/economics-finance-domain/macroeconomics` },
      { name: "AP Macroeconomics", level: "ap", khan: `${KA}/economics-finance-domain/ap-macroeconomics` },
      { name: "Microeconomics", khan: `${KA}/economics-finance-domain/microeconomics` },
      { name: "AP Microeconomics", level: "ap", khan: `${KA}/economics-finance-domain/ap-microeconomics` },
    ],
  },
  {
    subject: "Computer Science", icon: "grid", tint: "#7D56AC",
    courses: [
      { name: "Intro to Computer Science", khan: `${KA}/computing/intro-to-python-fundamentals` },
      { name: "AP Computer Science Principles", level: "ap", khan: `${KA}/computing/ap-computer-science-principles` },
      { name: "Computer Programming", khan: `${KA}/computing/computer-programming` },
    ],
  },
  {
    subject: "Arts & Electives", icon: "heart", tint: "#E57B9A",
    courses: [
      { name: "Art History", khan: `${KA}/humanities/art-history-basics` },
      { name: "AP Art History", level: "ap", khan: `${KA}/humanities/ap-art-history` },
      { name: "Music Theory", khan: `${KA}/humanities/music` },
      { name: "Personal Finance", khan: `${KA}/college-careers-more/personal-finance` },
    ],
  },
];

// State-specific required/common courses layered on top. Only a few states
// have a distinctive, well-known requirement worth surfacing — this isn't
// exhaustive, just a bit of local flavor where it's reliably known.
const STATE_EXTRAS = {
  "California": [{ subject: "History & Social Studies", name: "US Government (CA requirement)", khan: `${KA}/humanities/us-government-and-civics` }],
  "Texas": [{ subject: "History & Social Studies", name: "Texas History", khan: `${KA}/humanities/us-history` }],
  "New York": [{ subject: "History & Social Studies", name: "Participation in Government", khan: `${KA}/humanities/us-government-and-civics` }],
  "Florida": [{ subject: "History & Social Studies", name: "US Government (FL requirement)", khan: `${KA}/humanities/us-government-and-civics` }],
};

/** Returns the catalog, with any state-specific extras merged into their
 *  subject group. `state` is the student's state name from their profile. */
export function catalogForState(state) {
  const extras = STATE_EXTRAS[state] || [];
  if (!extras.length) return CATALOG;
  // deep-ish clone so we don't mutate the shared CATALOG
  const out = CATALOG.map((g) => ({ ...g, courses: [...g.courses] }));
  extras.forEach((ex) => {
    const group = out.find((g) => g.subject === ex.subject);
    if (group && !group.courses.some((c) => c.name === ex.name)) {
      group.courses.push({ name: ex.name, khan: ex.khan, stateReq: true });
    }
  });
  return out;
}

/** Best-effort Khan link for an already-created course, matched by name
 *  against the catalog (case-insensitive, ignoring level prefixes). Returns
 *  a URL string or "" if nothing matches. */
export function khanLinkFor(courseName) {
  if (!courseName) return "";
  const norm = (s) => s.toLowerCase().replace(/^(ap|honors|h)\s+/i, "").replace(/[^a-z0-9]+/g, " ").trim();
  const target = norm(courseName);
  let best = "";
  for (const g of CATALOG) {
    for (const c of g.courses) {
      const cn = norm(c.name);
      if (cn === target) return c.khan;                 // exact match wins
      if (!best && (cn.includes(target) || target.includes(cn))) best = c.khan; // loose fallback
    }
  }
  return best;
}
