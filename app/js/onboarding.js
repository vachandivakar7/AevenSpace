/** First-run onboarding — a short survey shown once after signup, before the
 *  student lands in the app. Collects role, date of birth, school, how they
 *  heard about AevenSpace, and what they hope to achieve. Answers feed the
 *  profile and (lightly) personalize the greeting/tone.
 *
 *  Not built on openModal() — that's dismissible (X / Escape / backdrop
 *  click), which is wrong for a first-run flow. This is its own full-screen
 *  overlay with a "Skip for now" escape hatch instead of a close button. */
import { S, save } from "./store.js";
import { h, iconEl, toast } from "./ui.js";

/* ── animal avatar set ──
 * 20 friendly animal faces built as self-contained SVG data-URIs (no external
 * files, always crisp, theme-independent). Each is a soft colored circle with
 * simple ears/features so they read as a distinct animal at avatar size. */
/* The ink used for every eye, nose and mouth. Was #2e2b25 — a cold blue-grey
   that sat wrong against cream and made the faces read as clip-art dropped
   into the app rather than drawn for it. This is the Organic ink. */
const INK = "#2e2b25";

function animalSvg(name, { bg, fur, ears, feat }) {
  /* The plate is a CIRCLE, not a rounded square. Every place these appear —
     the picker, the rail, the settings row — masks them to a circle, so the
     old rx=22 rect had its corners clipped and the background sat a hair
     short of the mask edge. Drawing the circle at r=50 means the artwork ends
     exactly where the mask does. */
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'>
    <circle cx='50' cy='50' r='50' fill='${bg}'/>
    ${ears}
    <circle cx='50' cy='54' r='27' fill='${fur}'/>
    <circle cx='41' cy='51' r='3.4' fill='${INK}'/>
    <circle cx='59' cy='51' r='3.4' fill='${INK}'/>
    ${feat}
    <path d='M44 62 Q50 67 56 62' stroke='${INK}' stroke-width='2.4' fill='none' stroke-linecap='round'/>
  </svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg.replace(/\n\s*/g, ""))}`;
}
/* Background tints, drawn from the Organic palette rather than the stock
   pastel set these shipped with (#FCE4EC pink, #D9EEFB blue, #DDF3D8 mint —
   none of which appear anywhere else in the product). Twenty avatars need
   more than two hues to stay distinguishable, so this walks the warm range
   the app already owns — cream, sand, clay, sage, stone — at tint strength.
   The result reads as one set that belongs to this app, instead of twenty
   stickers. */
const T = {
  cream:  "#F5EAD8", sand:   "#EFE0C8", clay:   "#F2DCC8", blush:  "#F4DED2",
  sage:   "#E4EBD6", moss:   "#DCE5CE", stone:  "#E6E3DA", ash:    "#E2E0D9",
  wheat:  "#F1E6CC", ochre:  "#F0E2C4", linen:  "#F3EBDE", fern:   "#E0E9D2",
};
const ear = (cx, cy, r, fill) => `<circle cx='${cx}' cy='${cy}' r='${r}' fill='${fill}'/>`;
const triEar = (x, y, fill) => `<path d='M${x} ${y} l14 -18 l14 18 z' fill='${fill}'/>`;
const snout = (fill = '#fff') => `<ellipse cx='50' cy='61' rx='10' ry='7' fill='${fill}' opacity='0.9'/><circle cx='50' cy='59' r='3' fill='#2e2b25'/>`;

const ANIMALS = [
  { name: "Tiger",    bg: T.clay, fur: "#F5943E", ears: triEar(24,44,'#F5943E')+triEar(48,44,'#F5943E'), feat: `<path d='M40 34 v10 M50 32 v11 M60 34 v10' stroke='#c0651a' stroke-width='2.6' stroke-linecap='round'/>`+snout() },
  { name: "Lion",     bg: T.ochre, fur: "#F0B84E", ears: ear(30,40,9,'#F0B84E')+ear(70,40,9,'#F0B84E'), feat: `<circle cx='50' cy='54' r='34' fill='none' stroke='#C98A2E' stroke-width='6' stroke-dasharray='5 6'/>`+snout() },
  { name: "Zebra",    bg: T.stone, fur: "#F7F7FA", ears: ear(32,40,8,'#F7F7FA')+ear(68,40,8,'#F7F7FA'), feat: `<path d='M50 30 v12 M40 36 l4 8 M60 36 l-4 8' stroke='#2e2b25' stroke-width='2.6' stroke-linecap='round'/>`+snout('#2e2b25') },
  { name: "Panda",    bg: T.ash, fur: "#FFFFFF", ears: ear(30,38,10,'#2e2b25')+ear(70,38,10,'#2e2b25'), feat: `<ellipse cx='41' cy='51' rx='7' ry='9' fill='#2e2b25'/><ellipse cx='59' cy='51' rx='7' ry='9' fill='#2e2b25'/><circle cx='41' cy='51' r='3' fill='#fff'/><circle cx='59' cy='51' r='3' fill='#fff'/>`+snout('#2e2b25') },
  { name: "Fox",      bg: T.blush, fur: "#F0743C", ears: triEar(22,46,'#F0743C')+triEar(50,46,'#F0743C'), feat: `<path d='M50 58 l-9 6 h18 z' fill='#fff'/><circle cx='50' cy='62' r='3' fill='#2e2b25'/>` },
  { name: "Bear",     bg: T.sand, fur: "#B07E52", ears: ear(30,38,10,'#B07E52')+ear(70,38,10,'#B07E52'), feat: snout('#E9D5BE') },
  { name: "Koala",    bg: T.stone, fur: "#A9A395", ears: ear(28,46,13,'#A9A395')+ear(72,46,13,'#A9A395'), feat: `<ellipse cx='50' cy='60' rx='7' ry='9' fill='#43403a'/>` },
  { name: "Panther",  bg: T.ash, fur: "#4A4237", ears: triEar(24,44,'#4A4237')+triEar(48,44,'#4A4237'), feat: `<circle cx='41' cy='51' r='3.4' fill='#F0D24E'/><circle cx='59' cy='51' r='3.4' fill='#F0D24E'/>`+snout('#6b6355') },
  { name: "Rabbit",   bg: T.linen, fur: "#FBFBFD", ears: `<ellipse cx='40' cy='26' rx='6' ry='16' fill='#FBFBFD'/><ellipse cx='60' cy='26' rx='6' ry='16' fill='#FBFBFD'/>`, feat: `<path d='M50 58 v5' stroke='#2e2b25' stroke-width='2' stroke-linecap='round'/><circle cx='50' cy='57' r='2.6' fill='#DDA08C'/>` },
  { name: "Wolf",     bg: T.stone, fur: "#9B9384", ears: triEar(24,44,'#9B9384')+triEar(48,44,'#9B9384'), feat: `<path d='M50 57 l-8 6 h16 z' fill='#6b6357'/>`+`<circle cx='50' cy='61' r='2.6' fill='#2e2b25'/>` },
  { name: "Monkey",   bg: T.sand, fur: "#A9764B", ears: ear(26,52,10,'#C89A6E')+ear(74,52,10,'#C89A6E'), feat: `<ellipse cx='50' cy='60' rx='16' ry='12' fill='#E9D5BE'/><circle cx='45' cy='58' r='2.6' fill='#2e2b25'/><circle cx='55' cy='58' r='2.6' fill='#2e2b25'/>` },
  { name: "Elephant", bg: T.ash, fur: "#A8A08F", ears: ear(24,52,16,'#948C7B')+ear(76,52,16,'#948C7B'), feat: `<path d='M50 54 q-4 14 0 22 q6 -2 4 -12' fill='none' stroke='#8C8474' stroke-width='6' stroke-linecap='round'/>` },
  { name: "Penguin",  bg: T.stone, fur: "#3A362C", ears: "", feat: `<ellipse cx='50' cy='62' rx='14' ry='16' fill='#fff'/><path d='M50 52 l-5 5 h10 z' fill='#F0A500'/>` },
  { name: "Owl",      bg: T.wheat, fur: "#B99B6B", ears: triEar(26,40,'#B99B6B')+triEar(46,40,'#B99B6B'), feat: `<circle cx='41' cy='51' r='8' fill='#fff'/><circle cx='59' cy='51' r='8' fill='#fff'/><circle cx='41' cy='51' r='3.4' fill='#2e2b25'/><circle cx='59' cy='51' r='3.4' fill='#2e2b25'/><path d='M50 55 l-4 5 h8 z' fill='#F0A500'/>` },
  { name: "Deer",     bg: T.sand, fur: "#C79A6B", ears: `<path d='M34 40 l-6 -14 M34 40 l4 -12' stroke='#8A6A3E' stroke-width='2.6' stroke-linecap='round'/><path d='M66 40 l6 -14 M66 40 l-4 -12' stroke='#8A6A3E' stroke-width='2.6' stroke-linecap='round'/>`+ear(34,44,7,'#C79A6B')+ear(66,44,7,'#C79A6B'), feat: snout('#E9D5BE') },
  { name: "Frog",     bg: T.fern, fur: "#8FA86B", ears: `<circle cx='36' cy='36' r='11' fill='#8FA86B'/><circle cx='64' cy='36' r='11' fill='#8FA86B'/><circle cx='36' cy='34' r='4' fill='#2e2b25'/><circle cx='64' cy='34' r='4' fill='#2e2b25'/>`, feat: `<path d='M40 60 Q50 66 60 60' stroke='#2e2b25' stroke-width='2.6' fill='none' stroke-linecap='round'/>` },
  { name: "Cat",      bg: T.clay, fur: "#C89A6E", ears: triEar(24,44,'#C89A6E')+triEar(48,44,'#C89A6E'), feat: `<path d='M50 58 l-5 4 h10 z' fill='#DDA08C'/><path d='M34 58 h-9 M34 62 h-8 M66 58 h9 M66 62 h8' stroke='#2e2b25' stroke-width='1.6' stroke-linecap='round'/>` },
  { name: "Dog",      bg: T.wheat, fur: "#D2A878", ears: `<ellipse cx='26' cy='54' rx='8' ry='16' fill='#B98A5A'/><ellipse cx='74' cy='54' rx='8' ry='16' fill='#B98A5A'/>`, feat: `<ellipse cx='50' cy='61' rx='7' ry='5' fill='#5a4632'/>` },
  { name: "Hippo",    bg: T.moss, fur: "#B0A08D", ears: ear(34,36,6,'#B0A08D')+ear(66,36,6,'#B0A08D'), feat: `<ellipse cx='50' cy='62' rx='16' ry='11' fill='#CBBCA6'/><circle cx='44' cy='61' r='2.4' fill='#2e2b25'/><circle cx='56' cy='61' r='2.4' fill='#2e2b25'/>` },
  { name: "Giraffe",  bg: T.ochre, fur: "#E9C46A", ears: `<circle cx='38' cy='40' r='5' fill='#E9C46A'/><circle cx='62' cy='40' r='5' fill='#E9C46A'/><path d='M44 34 v-8 M56 34 v-8' stroke='#C99B3E' stroke-width='3' stroke-linecap='round'/><circle cx='44' cy='24' r='3' fill='#C99B3E'/><circle cx='56' cy='24' r='3' fill='#C99B3E'/>`, feat: `<circle cx='44' cy='60' r='4' fill='#C99B3E' opacity='0.5'/><circle cx='58' cy='64' r='3.4' fill='#C99B3E' opacity='0.5'/>`+snout('#F6E3A8') },
];
const ANIMAL_SRC = (a) => animalSvg(a.name, a);

const HEARD_FROM = ["A friend", "Social media", "School / teacher", "Search", "Somewhere else"];
const US_STATES = ["Alabama","Alaska","Arizona","Arkansas","California","Colorado","Connecticut","Delaware","Florida","Georgia","Hawaii","Idaho","Illinois","Indiana","Iowa","Kansas","Kentucky","Louisiana","Maine","Maryland","Massachusetts","Michigan","Minnesota","Mississippi","Missouri","Montana","Nebraska","Nevada","New Hampshire","New Jersey","New Mexico","New York","North Carolina","North Dakota","Ohio","Oklahoma","Oregon","Pennsylvania","Rhode Island","South Carolina","South Dakota","Tennessee","Texas","Utah","Vermont","Virginia","Washington","West Virginia","Wisconsin","Wyoming"];

function step(title, sub, body) {
  return h("div", { class: "ob-step" },
    h("h2", { class: "ob-title" }, title),
    sub ? h("p", { class: "ob-sub" }, sub) : null,
    h("div", { class: "ob-body" }, body));
}

function field(label, control) {
  return h("div", { class: "field" }, h("label", null, label), control);
}

/** Shows the onboarding overlay. Resolves when the user finishes or skips. */
export function showOnboarding() {
  return new Promise((resolve) => {
    const draft = { firstName: "", lastName: "", dob: "", avatar: "", school: "", state: "", grade: "", heardFrom: "", goal: "" };
    let i = 0;

    const root = h("div", { class: "ob-overlay" });
    const card = h("div", { class: "ob-card" });
    root.append(card);
    document.body.append(root);
    requestAnimationFrame(() => root.classList.add("on"));

    const finish = (skipped) => {
      // The mandatory steps (name + avatar) are ALWAYS saved — "Skip the rest"
      // only skips the OPTIONAL steps (school, state, grade, goal…), never the
      // name/avatar the user already filled in to get past the required steps.
      const { firstName, lastName, avatar, ...optional } = draft;
      if (avatar) S.profile.avatar = avatar;
      const full = [firstName, lastName].filter(Boolean).join(" ").trim();
      if (full) S.profile.name = full;
      if (!skipped) Object.assign(S.profile, optional);
      S.profile.onboarded = true;
      save();
      root.classList.remove("on");
      setTimeout(() => root.remove(), 260);
      toast(skipped ? "You can add these anytime in Profile" : "Your workspace is ready");
      resolve();
    };

    // avatar preview shown on the pick step + its live update
    let avatarPreview = null;
    const paintAvatarPreview = () => {
      if (!avatarPreview) return;
      avatarPreview.style.backgroundImage = draft.avatar ? `url("${draft.avatar}")` : "";
      avatarPreview.textContent = draft.avatar ? "" : (draft.firstName?.[0] || "?").toUpperCase();
    };

    const STEPS = [
      // 1 — name
      () => step("Welcome to AevenSpace", "Two minutes and it's yours. Start with your name.",
        h("div", { class: "form-grid" },
          field("First name", h("input", { class: "input", placeholder: "Alex", value: draft.firstName, onInput: (e) => (draft.firstName = e.target.value) })),
          field("Last name", h("input", { class: "input", placeholder: "Johnson", value: draft.lastName, onInput: (e) => (draft.lastName = e.target.value) })))),
      // 2 — age (date of birth)
      () => step(`Hi, ${draft.firstName.trim() || "there"}.`, "Your birthday, so the workload we plan is right for your year.",
        h("div", { class: "stack" },
          field("Date of birth", h("input", { class: "input", type: "date", value: draft.dob, onInput: (e) => (draft.dob = e.target.value) })))),
      // 3 — profile picture (animal avatars)
      () => {
        avatarPreview = h("div", { class: "avatar lg ob-avatar-preview" });
        const grid = h("div", { class: "ob-avatars" }, ANIMALS.map((a) => {
          const src = ANIMAL_SRC(a);
          const b = h("button", { class: "ob-avatar" + (draft.avatar === src ? " on" : ""), type: "button", title: a.name, "aria-label": a.name },
            h("img", { src, alt: a.name, loading: "lazy" }));
          b.addEventListener("click", () => {
            draft.avatar = src;
            grid.querySelectorAll(".ob-avatar").forEach((x) => x.classList.remove("on"));
            b.classList.add("on");
            paintAvatarPreview();
          });
          return b;
        }));
        paintAvatarPreview();
        return step("Pick a face", "Any of them. You can change it whenever you like.",
          h("div", { class: "stack", style: "gap:1rem;align-items:center" }, avatarPreview, grid));
      },
      // 4 — school + state + grade
      () => step("Where do you study?", "Your state decides which courses we can offer you — the rest is optional.",
        h("div", { class: "stack", style: "gap:0.8rem" },
          field("School / institution", h("input", { class: "input", placeholder: "e.g. Lincoln High School", value: draft.school, onInput: (e) => (draft.school = e.target.value) })),
          field("State", h("select", { class: "select", onChange: (e) => (draft.state = e.target.value) },
            h("option", { value: "" }, "Select your state…"),
            US_STATES.map((s) => h("option", { value: s, selected: draft.state === s }, s)))),
          field("Grade / year", h("input", { class: "input", placeholder: "e.g. 11th grade, Sophomore", value: draft.grade, onInput: (e) => (draft.grade = e.target.value) })))),
      // 5 — heard from
      () => step("How did you find us?", "Genuinely useful to know, and the last required thing.",
        h("div", { class: "ob-choices" }, HEARD_FROM.map((src) =>
          h("button", { class: "ob-choice" + (draft.heardFrom === src ? " on" : ""), onClick: (e) => { draft.heardFrom = src; e.currentTarget.parentElement.querySelectorAll(".ob-choice").forEach((b) => b.classList.remove("on")); e.currentTarget.classList.add("on"); render(); } }, src)))),
      // 6 — goal
      () => step("What would make this term go well?", "A sentence is plenty. Aeven reads it when it plans your week.",
        h("div", { class: "stack" },
          field("Your goal", h("textarea", { class: "input", rows: 3, placeholder: "e.g. Stay on top of deadlines and stress less before exams", value: draft.goal, onInput: (e) => (draft.goal = e.target.value) })))),
    ];

    const render = () => {
      card.innerHTML = "";
      /* Progress reads as a filling line rather than a row of dots — see
         .ob-dots in organic.css. The width is the fraction of steps BEHIND
         you, so step one shows an empty track (nothing done yet) and the
         last step shows it nearly full rather than already complete. */
      const dots = h("div", { class: "ob-dots" });
      dots.style.setProperty("--ob-progress", `${Math.round((i / STEPS.length) * 100)}%`);
      const backBtn = i > 0 ? h("button", { class: "btn sm", onClick: () => { i--; render(); } }, iconEl("chevL", 13), "Back") : h("span");
      const isLast = i === STEPS.length - 1;
      // Steps 0–2 (name, birthday, avatar) are required — no skip until after.
      const MANDATORY = 3;
      const next = () => {
        if (i === 0 && !draft.firstName.trim()) { toast("Enter your first name to continue", "error"); return; }
        if (i === 1 && !draft.dob) { toast("Pick your date of birth to continue", "error"); return; }
        if (i === 2 && !draft.avatar) { toast("Choose an avatar to continue", "error"); return; }
        if (isLast) finish(false); else { i++; render(); }
      };
      const nextBtn = h("button", { class: "btn primary sm", onClick: next }, isLast ? "Finish" : "Next", isLast ? null : iconEl("chevR", 13));
      // Skip only appears once the mandatory steps are done.
      const skipLink = i >= MANDATORY
        ? h("button", { class: "ob-skip", onClick: () => finish(true) }, "Skip the rest")
        : h("span");
      // the mark is decorative here — the title says the name — so it stays
      // out of the a11y tree rather than being announced on every step
      const mark = h("span", { class: "ob-mark", "aria-hidden": "true" });
      card.append(mark, dots, STEPS[i](), h("div", { class: "ob-nav" }, backBtn, h("div", { style: "flex:1" }), skipLink, nextBtn));
    };
    render();
  });
}

/** First-run nudge to add real courses, shown once after onboarding + tour.
 *  Offers browsing the catalog or adding a course manually. Resolves when the
 *  user picks an action or dismisses. Reuses the .ob-overlay styling. */
export function showAddCoursesPrompt() {
  return new Promise((resolve) => {
    const name = (S.profile.name || "").trim().split(/\s+/)[0] || "there";
    const root = h("div", { class: "ob-overlay" });
    const card = h("div", { class: "ob-card", style: "text-align:center" });
    root.append(card);
    document.body.append(root);
    requestAnimationFrame(() => root.classList.add("on"));

    const done = (hash) => {
      root.classList.remove("on");
      setTimeout(() => root.remove(), 260);
      if (hash) location.hash = hash;
      resolve();
    };

    card.append(
      h("div", { class: "ac-icon" }, iconEl("book", 26)),
      h("h2", { class: "ob-title" }, `Add your classes, ${name}`),
      h("p", { class: "ob-sub" }, "Add the courses you're taking and everything else falls into place — assignments, deadlines, grades, and study plans all organize around them."),
      h("div", { class: "ac-actions" },
        h("button", { class: "btn primary", onClick: () => done("#/learning/catalog") }, iconEl("grid", 15), "Browse course catalog"),
        h("button", { class: "btn", onClick: () => done("#/course-edit") }, iconEl("plus", 15), "Add one manually")),
      h("button", { class: "ob-skip", style: "margin-top:1rem", onClick: () => done(null) }, "Maybe later"));
  });
}
