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
      { name: "AP Precalculus", level: "ap", khan: `${KA}/math/ap-pre-calculus` },
      { name: "AP Calculus AB", level: "ap", khan: `${KA}/math/ap-calculus-ab` },
      { name: "AP Calculus BC", level: "ap", khan: `${KA}/math/ap-calculus-bc` },
      { name: "Multivariable Calculus", khan: `${KA}/math/multivariable-calculus` },
      { name: "Linear Algebra", khan: `${KA}/math/linear-algebra` },
    ],
  },
  {
    subject: "Science", icon: "spark", tint: "#1E9E7A",
    courses: [
      { name: "Physical Science", khan: `${KA}/science/physics` },
      { name: "Earth & Space Science", khan: `${KA}/science/cosmology-and-astronomy` },
      { name: "Biology", khan: `${KA}/science/biology` },
      { name: "AP Biology", level: "ap", khan: `${KA}/science/ap-biology` },
      { name: "Chemistry", khan: `${KA}/science/chemistry` },
      { name: "AP Chemistry", level: "ap", khan: `${KA}/science/ap-chemistry-beta` },
      { name: "Physics", khan: `${KA}/science/physics` },
      { name: "AP Physics 1", level: "ap", khan: `${KA}/science/ap-physics-1` },
      { name: "AP Physics 2", level: "ap", khan: `${KA}/science/ap-physics-2` },
      { name: "AP Physics C", level: "ap", khan: `${KA}/science/ap-physics-1` },
      { name: "AP Environmental Science", level: "ap", khan: `${KA}/science/hs-biology` },
      { name: "Environmental Science", khan: `${KA}/science/hs-biology` },
      { name: "Anatomy & Physiology", khan: `${KA}/science/health-and-medicine` },
      { name: "Astronomy", khan: `${KA}/science/cosmology-and-astronomy` },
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
      { name: "Creative Writing", khan: `${KA}/humanities/grammar` },
      { name: "Journalism", khan: `${KA}/humanities/grammar` },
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
      { name: "AP Computer Science A", level: "ap", khan: `${KA}/computing/computer-programming` },
      { name: "Computer Programming", khan: `${KA}/computing/computer-programming` },
      { name: "Web Development", khan: `${KA}/computing/computer-programming/html-css` },
    ],
  },
  {
    subject: "World Languages", icon: "flag", tint: "#3E9E9E",
    courses: [
      { name: "Spanish 1", khan: `${KA}` },
      { name: "Spanish 2", khan: `${KA}` },
      { name: "Spanish 3", khan: `${KA}` },
      { name: "AP Spanish", level: "ap", khan: `${KA}` },
      { name: "French 1", khan: `${KA}` },
      { name: "French 2", khan: `${KA}` },
      { name: "AP French", level: "ap", khan: `${KA}` },
      { name: "Mandarin Chinese", khan: `${KA}` },
      { name: "German", khan: `${KA}` },
      { name: "Latin", khan: `${KA}` },
      { name: "American Sign Language", khan: `${KA}` },
    ],
  },
  {
    subject: "Arts & Electives", icon: "heart", tint: "#E57B9A",
    courses: [
      { name: "Art History", khan: `${KA}/humanities/art-history-basics` },
      { name: "AP Art History", level: "ap", khan: `${KA}/humanities/ap-art-history` },
      { name: "Studio Art / Drawing", khan: `${KA}/humanities/art-history-basics` },
      { name: "Music Theory", khan: `${KA}/humanities/music` },
      { name: "AP Music Theory", level: "ap", khan: `${KA}/humanities/music` },
      { name: "Psychology", khan: `${KA}/test-prep/mcat/behavior` },
      { name: "AP Psychology", level: "ap", khan: `${KA}/test-prep/mcat/behavior` },
      { name: "Personal Finance", khan: `${KA}/college-careers-more/personal-finance` },
      { name: "Health", khan: `${KA}/science/health-and-medicine` },
    ],
  },
];

// State-specific required/common courses layered on top, based on each state's
// well-known high-school graduation requirements. Not an exhaustive per-district
// list — the reliably-known, distinctive state courses. `HIST`/`GOV`/`ECON` are
// the closest Khan links.
const HIST = `${KA}/humanities/us-history`;
const GOV = `${KA}/humanities/us-government-and-civics`;
const ECON = `${KA}/economics-finance-domain/microeconomics`;
const PFIN = `${KA}/college-careers-more/personal-finance`;
const S = "History & Social Studies";
const STATE_EXTRAS = {
  "Alabama": [{ subject: S, name: "US Government (AL requirement)", khan: GOV }, { subject: S, name: "Economics", khan: ECON }],
  "Alaska": [{ subject: S, name: "Alaska Studies", khan: HIST }],
  "Arizona": [{ subject: S, name: "US & Arizona Government", khan: GOV }],
  "Arkansas": [{ subject: S, name: "Civics", khan: GOV }, { subject: "Arts & Electives", name: "Personal & Family Finance", khan: PFIN }],
  "California": [{ subject: S, name: "US Government (CA requirement)", khan: GOV }, { subject: S, name: "Economics", khan: ECON }],
  "Colorado": [{ subject: S, name: "Civics", khan: GOV }],
  "Connecticut": [{ subject: S, name: "Civics & US Government", khan: GOV }],
  "Delaware": [{ subject: S, name: "Delaware History & Civics", khan: HIST }],
  "Florida": [{ subject: S, name: "US Government (FL requirement)", khan: GOV }, { subject: S, name: "Economics with Financial Literacy", khan: ECON }],
  "Georgia": [{ subject: S, name: "American Government / Civics", khan: GOV }, { subject: S, name: "Economics", khan: ECON }],
  "Hawaii": [{ subject: S, name: "Hawaiian History & Government", khan: HIST }, { subject: S, name: "Participation in Democracy", khan: GOV }],
  "Idaho": [{ subject: S, name: "American Government", khan: GOV }, { subject: "Arts & Electives", name: "Economics / Financial Literacy", khan: PFIN }],
  "Illinois": [{ subject: S, name: "Civics", khan: GOV }, { subject: S, name: "US Constitution Test", khan: GOV }],
  "Indiana": [{ subject: S, name: "US Government", khan: GOV }, { subject: S, name: "Economics", khan: ECON }],
  "Iowa": [{ subject: S, name: "Civics / Government", khan: GOV }],
  "Kansas": [{ subject: S, name: "Government / Civics", khan: GOV }],
  "Kentucky": [{ subject: S, name: "Civics", khan: GOV }],
  "Louisiana": [{ subject: S, name: "Civics", khan: GOV }, { subject: S, name: "Free Enterprise", khan: ECON }],
  "Maine": [{ subject: S, name: "US Government", khan: GOV }],
  "Maryland": [{ subject: S, name: "American Government", khan: GOV }, { subject: "Arts & Electives", name: "Financial Literacy", khan: PFIN }],
  "Massachusetts": [{ subject: S, name: "US Government & Civics", khan: GOV }],
  "Michigan": [{ subject: S, name: "US Government & Civics", khan: GOV }, { subject: S, name: "Economics", khan: ECON }],
  "Minnesota": [{ subject: S, name: "Government & Citizenship", khan: GOV }],
  "Mississippi": [{ subject: S, name: "Mississippi Studies", khan: HIST }, { subject: S, name: "US Government", khan: GOV }],
  "Missouri": [{ subject: S, name: "Government (with MO Constitution)", khan: GOV }, { subject: "Arts & Electives", name: "Personal Finance", khan: PFIN }],
  "Montana": [{ subject: S, name: "Government", khan: GOV }],
  "Nebraska": [{ subject: S, name: "American Government / Civics", khan: GOV }],
  "Nevada": [{ subject: S, name: "American Government", khan: GOV }, { subject: "Arts & Electives", name: "Financial Literacy", khan: PFIN }],
  "New Hampshire": [{ subject: S, name: "US & NH Government / Civics", khan: GOV }],
  "New Jersey": [{ subject: S, name: "US Government", khan: GOV }, { subject: "Arts & Electives", name: "Financial Literacy", khan: PFIN }],
  "New Mexico": [{ subject: S, name: "US & New Mexico Government", khan: GOV }],
  "New York": [{ subject: S, name: "Participation in Government", khan: GOV }, { subject: S, name: "Economics", khan: ECON }],
  "North Carolina": [
    // History & Social Studies — NC's required social-studies sequence
    { subject: S, name: "Founding Principles: Civics & Economics (NC)", khan: GOV, stateReq: true },
    { subject: S, name: "American History I: The Founding Principles", khan: HIST, stateReq: true },
    { subject: S, name: "American History II", khan: HIST, stateReq: true },
    { subject: S, name: "World History (NC)", khan: `${KA}/humanities/world-history`, stateReq: true },
    { subject: S, name: "Economics & Personal Finance (NC)", khan: ECON, stateReq: true },
    // Mathematics — NC's integrated Math 1/2/3 sequence (Future-Ready Core)
    { subject: "Mathematics", name: "NC Math 1", khan: `${KA}/math/algebra`, stateReq: true },
    { subject: "Mathematics", name: "NC Math 2", khan: `${KA}/math/geometry`, stateReq: true },
    { subject: "Mathematics", name: "NC Math 3", khan: `${KA}/math/algebra2`, stateReq: true },
    { subject: "Mathematics", name: "NC Math 4", khan: `${KA}/math/precalculus`, stateReq: false },
    { subject: "Mathematics", name: "Discrete Mathematics (NC)", khan: `${KA}/math/statistics-probability`, stateReq: false },
    // English — NC's English I–IV sequence
    { subject: "English", name: "English I (NC)", khan: `${KA}/humanities/grammar`, stateReq: true },
    { subject: "English", name: "English II (NC)", khan: `${KA}/humanities/grammar`, stateReq: true },
    { subject: "English", name: "English III (NC)", khan: `${KA}/ela/cc-9th-reading-vocab`, stateReq: true },
    { subject: "English", name: "English IV (NC)", khan: `${KA}/ela/cc-9th-reading-vocab`, stateReq: true },
    // Science — NC's required science progression
    { subject: "Science", name: "Earth & Environmental Science (NC)", khan: `${KA}/science/hs-biology`, stateReq: true },
    { subject: "Science", name: "Biology (NC)", khan: `${KA}/science/biology`, stateReq: true },
    { subject: "Science", name: "Physical Science (NC)", khan: `${KA}/science/physics`, stateReq: true },
    // Electives / other NC requirements
    { subject: "Arts & Electives", name: "Health & Physical Education (NC)", khan: `${KA}/science/health-and-medicine`, stateReq: true },
    { subject: "World Languages", name: "World Language (NC — 2 credits for UNC)", khan: `${KA}`, stateReq: false },
  ],
  "North Dakota": [{ subject: S, name: "US & North Dakota Government", khan: GOV }],
  "Ohio": [{ subject: S, name: "American Government", khan: GOV }, { subject: "Arts & Electives", name: "Financial Literacy", khan: PFIN }],
  "Oklahoma": [{ subject: S, name: "US Government / Oklahoma History", khan: GOV }],
  "Oregon": [{ subject: S, name: "Civics", khan: GOV }, { subject: "Arts & Electives", name: "Personal Finance", khan: PFIN }],
  "Pennsylvania": [{ subject: S, name: "Civics & Government", khan: GOV }],
  "Rhode Island": [{ subject: S, name: "Civics", khan: GOV }],
  "South Carolina": [{ subject: S, name: "US Government", khan: GOV }, { subject: S, name: "Economics & Personal Finance", khan: ECON }],
  "South Dakota": [{ subject: S, name: "US & SD Government", khan: GOV }],
  "Tennessee": [{ subject: S, name: "US Government & Civics", khan: GOV }, { subject: S, name: "Economics", khan: ECON }],
  "Texas": [
    { subject: S, name: "Texas History", khan: HIST },
    { subject: S, name: "US Government", khan: GOV },
    { subject: S, name: "Economics with Free Enterprise", khan: ECON },
  ],
  "Utah": [{ subject: S, name: "US Government & Citizenship", khan: GOV }, { subject: "Arts & Electives", name: "General Financial Literacy", khan: PFIN }],
  "Vermont": [{ subject: S, name: "Civics / Government", khan: GOV }],
  "Virginia": [{ subject: S, name: "Virginia & US Government", khan: GOV }, { subject: S, name: "Virginia & US History", khan: HIST }, { subject: "Arts & Electives", name: "Economics & Personal Finance", khan: PFIN }],
  "Washington": [{ subject: S, name: "Civics", khan: GOV }, { subject: "Arts & Electives", name: "Financial Education", khan: PFIN }],
  "West Virginia": [{ subject: S, name: "Civics / US Government", khan: GOV }],
  "Wisconsin": [{ subject: S, name: "Civics", khan: GOV }],
  "Wyoming": [{ subject: S, name: "US & Wyoming Government", khan: GOV }],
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
      // Respect the entry's own stateReq flag; default to true for the older
      // entries that omit it (they were all genuine requirements).
      const stateReq = ex.stateReq ?? true;
      group.courses.push({ name: ex.name, khan: ex.khan, level: ex.level, stateReq });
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
