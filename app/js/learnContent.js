/** Khan Academy learning content for catalog courses.
 *
 *  Every playlist here is owned by the official Khan Academy YouTube channel
 *  (each ID was verified against the playlist's RSS <author> — third-party
 *  re-uploads were rejected). Videos stream inside AevenSpace through
 *  YouTube's privacy-enhanced embed; exercises and quizzes can't be embedded
 *  (khanacademy.org blocks framing), so those link out to the matching
 *  Khan Academy course.
 *
 *  A course maps to one or more "units" — each unit is one playlist. The
 *  player's built-in playlist UI handles lesson-to-lesson navigation. */

const U = (t, p) => ({ t, p });

/* verified-official playlists, shared across courses */
const PL = {
  preAlgebra: "PL238F98B2C6422A95",
  algebra1: "PLSQl0a2vh4HAIu1ZvUEjn1xWBBa7RPQFL",
  geometry: "PL26812DF9846578C3",
  algebra2: "PLSQl0a2vh4HDzDrcqo8UKuxLdisVoI9jr",
  trig: "PLD6DA74C1DBF770E7",
  precalc: "PLE88E3C9C7791BD2D",
  stats: "PL1328115D3D8A2566",
  calculus: "PL19E79A0638C8D449",
  bcLimits: "PLSQl0a2vh4HBReS9_V4QYOnqP2aguahxS",
  bcIntegration: "PLSQl0a2vh4HCF6n9DhNVgQsYpCyNiwI41",
  bcDiffEq: "PLSQl0a2vh4HA3rBfCvZPsEREvCkSSalfg",
  bcSeries: "PLSQl0a2vh4HDe1hn9KwPKKhzVOXeR_SeO",
  bcExams: "PLSQl0a2vh4HD3ptvg4rRVjEAPbd-IY2iS",
  hsBiology: "PLSQl0a2vh4HC65RNqfPbFw_LOx9h0w1ml",
  chemAtoms: "PLSQl0a2vh4HBSf5CVmr7BQ-DAayIsE71N",
  chemBonding: "PLSQl0a2vh4HAYCvTHhMGsNvLS-btVPXRw",
  chemReactions: "PLSQl0a2vh4HCMPYDKDWzckresmNj5geHf",
  physics: "PLSQl0a2vh4HCiFE95STYVxTZ6Ep402vfa",
  apPhysics1: "PLSQl0a2vh4HAsNV9T7AvFlXdeVBqTKQm2",
  anatomy: "PLSQl0a2vh4HCAXMlb3xNdpGU3UvtcPD93",
  grammar: "PLSQl0a2vh4HAbVPn5Gbugtg1o5hfdzEH1",
  partsOfSpeech: "PLSQl0a2vh4HCBK6dHaH_IDcD7pqketGEg",
  worldHistory: "PLSQl0a2vh4HB9UeibLURBlcdR4XzputM9",
  apWorld1450: "PLSQl0a2vh4HDjp8Qy1pGS83U5cn9E-K5M",
  usHistory: "PLAC6B9F15C835224C",
  apushP1: "PLSQl0a2vh4HByymLVKvji8m8Kxa47GP4L",
  usGovFoundations: "PLSQl0a2vh4HCiaYVxvsl6CNtNu6NxF3qL",
  apMacro: "PLSQl0a2vh4HCkIPyaMD_aT5zHq5wYFCSQ",
  microMacro: "PLAEA5E9ACA1508F92",
  personalFinance: "PL83DF21B47327EDFE",
  introCS: "PLSQl0a2vh4HDkbhG0sDW0b-VZXykEIAe5",
  musicBasics: "PLSQl0a2vh4HDFvmGd8eL5PJusJqrNZ0ge",
  artHistory: "PLSQl0a2vh4HC3uCrZB74Kdx-tFZIubvzd",
};

const ENGLISH_UNITS = [U("Grammar", PL.grammar), U("Parts of speech", PL.partsOfSpeech)];
const GOV_UNITS = [U("Foundations of American democracy", PL.usGovFoundations)];

export const LEARN = {
  "Pre-Algebra": [U("Pre-algebra", PL.preAlgebra)],
  "Algebra 1": [U("Algebra 1", PL.algebra1)],
  "Geometry": [U("Geometry", PL.geometry)],
  "Algebra 2": [U("Algebra 2", PL.algebra2)],
  "Trigonometry": [U("Trigonometry", PL.trig)],
  "Precalculus": [U("Precalculus", PL.precalc)],
  "Statistics": [U("Statistics", PL.stats)],
  "AP Statistics": [U("Statistics", PL.stats)],
  "AP Calculus AB": [U("Calculus", PL.calculus)],
  "AP Calculus BC": [
    U("Limits & continuity", PL.bcLimits),
    U("Integration & accumulation", PL.bcIntegration),
    U("Differential equations", PL.bcDiffEq),
    U("Series", PL.bcSeries),
    U("Solved AP exams", PL.bcExams),
  ],
  "Biology": [U("High school biology", PL.hsBiology)],
  "AP Biology": [U("High school biology", PL.hsBiology)],
  "Chemistry": [
    U("Atoms, isotopes & ions", PL.chemAtoms),
    U("Chemical bonding", PL.chemBonding),
    U("Chemical reactions", PL.chemReactions),
  ],
  "AP Chemistry": [
    U("Atoms, isotopes & ions", PL.chemAtoms),
    U("Chemical bonding", PL.chemBonding),
    U("Chemical reactions", PL.chemReactions),
  ],
  "Physics": [U("Motion, forces & energy", PL.physics)],
  "AP Physics 1": [U("AP Physics 1", PL.apPhysics1)],
  "AP Physics 2": [U("Motion, forces & energy", PL.physics)],
  "Anatomy & Physiology": [U("Human anatomy & physiology", PL.anatomy)],
  "English 9": ENGLISH_UNITS,
  "English 10": ENGLISH_UNITS,
  "English 11": ENGLISH_UNITS,
  "English 12": ENGLISH_UNITS,
  "AP English Language": ENGLISH_UNITS,
  "AP English Literature": ENGLISH_UNITS,
  "World History": [U("World history", PL.worldHistory)],
  "AP World History": [U("1450 – present", PL.apWorld1450), U("World history (full)", PL.worldHistory)],
  "US History": [U("US history", PL.usHistory)],
  "AP US History": [U("Period 1: 1491–1607", PL.apushP1), U("US history (full)", PL.usHistory)],
  "US Government & Civics": GOV_UNITS,
  "AP US Government": GOV_UNITS,
  "US Government (CA requirement)": GOV_UNITS,
  "US Government (FL requirement)": GOV_UNITS,
  "Participation in Government": GOV_UNITS,
  "Macroeconomics": [U("AP Macroeconomics", PL.apMacro), U("Micro & macro (classic)", PL.microMacro)],
  "AP Macroeconomics": [U("AP Macroeconomics", PL.apMacro)],
  "Microeconomics": [U("Micro & macroeconomics", PL.microMacro)],
  "AP Microeconomics": [U("Micro & macroeconomics", PL.microMacro)],
  "Personal Finance": [U("Personal finance", PL.personalFinance)],
  "Intro to Computer Science": [U("Intro to CS — Python", PL.introCS)],
  "Computer Programming": [U("Intro to CS — Python", PL.introCS)],
  "AP Computer Science Principles": [U("Intro to CS — Python", PL.introCS)],
  "Music Theory": [U("Music basics", PL.musicBasics)],
  "Art History": [U("Art history basics", PL.artHistory)],
  "AP Art History": [U("Art history basics", PL.artHistory)],
};

/** Units for a course name, or null when we have no verified content
 *  (e.g. Environmental Science, Texas History — Khan Academy has no
 *  official playlist for those). */
export function learnFor(name) {
  return LEARN[name] || null;
}
