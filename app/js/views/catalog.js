/** Course Catalog — browse the standard high-school courses (with any
 *  state-specific extras for the student's state) and add them to your own
 *  Courses in one tap. Every course carries a Khan Academy help link.
 *
 *  Layout follows the "Aevenspace Catalog" Organic design template: a hero
 *  with an inline search, subject filter chips + a Standard/AP segmented
 *  control, then one card grid per subject. Each card wears a tinted cover
 *  (soft subject blobs + course initials), an AP/Required tag, its Khan
 *  label, and an Add-to-schedule toggle beside a round Khan launch link.
 *  Filtering happens in place (no re-render) so typing never loses focus. */
import { S, Courses } from "../store.js";
import { h, icon, iconEl, toast, pageHead } from "../ui.js";
import { catalogForState } from "../catalog.js";
import { learnFor } from "../learnContent.js";

/* Per-subject cover palette, lifted from the design template's DATA. Keyed by
   subject name so state-specific extras inherit their group's colours.
   bg = cover wash · mid = blob + tag · color = accent dot. */
const SUBJECT_COLOR = {
  "Mathematics":               { bg: "var(--acc-100)",  mid: "var(--acc-500)",  color: "var(--acc-500)" },
  "Science":                   { bg: "var(--sage-100)", mid: "var(--sage-600)", color: "var(--sage-600)" },
  "English":                   { bg: "var(--acc-200)",  mid: "var(--acc-700)",  color: "var(--acc-700)" },
  "History & Social Studies":  { bg: "var(--acc-100)",  mid: "var(--acc-400)",  color: "var(--acc-400)" },
  "Computer Science":          { bg: "var(--sage-200)", mid: "var(--sage-800)", color: "var(--sage-800)" },
  "World Languages":           { bg: "var(--acc-200)",  mid: "var(--acc-600)",  color: "var(--acc-600)" },
  "Arts & Electives":          { bg: "var(--sage-100)", mid: "var(--sage-400)", color: "var(--sage-400)" },
};
const FALLBACK_COLOR = { bg: "var(--acc-100)", mid: "var(--acc-500)", color: "var(--acc-500)" };

const LEVEL_SWATCH = ["#9BCB4B", "#6FB7E8", "#E8A33D", "#B48CE0", "#E57B9A", "#5BC9B1", "#E5744B", "#8A9BB8"];

// Have we already added a course with this catalog name?
function alreadyAdded(name) {
  return Courses.list().some((c) => c.name.toLowerCase() === name.toLowerCase());
}

// Two/three-letter initials for the cover glyph (matches the template).
function initialsFor(name) {
  const w = name.replace(/[^A-Za-z0-9 ]/g, " ").split(/\s+/).filter(Boolean);
  return (w.length === 1 ? w[0].slice(0, 2) : w.slice(0, 3).map((x) => x[0]).join("")).toUpperCase();
}

// Short Khan label — "khanacademy.org/<first-segment>", falling back to bare host.
function khanLabelFor(url) {
  if (!url) return "khanacademy.org";
  const m = url.match(/khanacademy\.org\/([^/?#]+)/i);
  return m ? `khanacademy.org/${m[1]}` : "khanacademy.org";
}

/* One course card — the template's `article.ccard`. */
function courseCard(entry, palette, onAdd) {
  const added = alreadyAdded(entry.name);
  const kind = entry.level === "ap" ? "ap" : entry.stateReq ? "req" : "";
  const seed = entry.name.length;

  // — tinted cover: two soft subject blobs + the course initials —
  const cover = h("div", { class: "catc-cover", style: `background:${palette.bg}` },
    h("span", { class: "catc-blob", "data-blob": "1",
      style: `right:${-26 + (seed % 7) * 4}px;top:${-34 + (seed % 5) * 6}px;width:104px;height:104px;background:${palette.mid};opacity:.32` }),
    h("span", { class: "catc-blob", "data-blob": "1",
      style: `right:${34 + (seed % 4) * 9}px;bottom:-42px;width:72px;height:72px;background:${palette.color};opacity:.2` }),
    h("span", { class: "catc-initials", style: `color:${palette.mid}` }, initialsFor(entry.name)));

  // — Add / In-my-schedule toggle —
  const addBtn = h("button", {
    type: "button",
    class: "catc-add" + (added ? " on" : ""),
    title: added ? "Already in your courses" : "Add to my courses",
  }, added ? "✓ In my schedule" : "+ Add to schedule");

  // — round Khan launch link —
  const khanLink = h("a", {
    class: "catc-khan", href: entry.khan, target: "_blank", rel: "noopener",
    title: "Open the matching Khan Academy course",
    html: icon("arrowUpRight", 15),
  });

  const card = h("article", { class: "catc" },
    cover,
    h("div", { class: "catc-body" },
      h("div", { class: "catc-head" },
        h("p", { class: "catc-name" }, entry.name),
        kind ? h("span", { class: "catc-tag " + (kind === "ap" ? "t-ap" : "t-req") }, kind === "ap" ? "AP" : "Required") : null),
      h("div", { class: "catc-meta" },
        h("span", { class: "catc-dot", style: `background:${palette.color}` }),
        h("span", { class: "catc-khanlabel" }, khanLabelFor(entry.khan))),
      h("div", { class: "catc-foot" }, addBtn, khanLink)));

  if (!added) addBtn.addEventListener("click", (e) => { e.stopPropagation(); onAdd(entry, addBtn, palette); });
  khanLink.addEventListener("click", (e) => e.stopPropagation());

  // Watchable courses (full content inside AevenSpace) — cover opens the lesson.
  if (learnFor(entry.name)) {
    cover.style.cursor = "pointer";
    cover.title = `Open ${entry.name} — full course inside AevenSpace`;
    cover.addEventListener("click", () => (location.hash = `#/learn?c=${encodeURIComponent(entry.name)}`));
  }
  card.dataset.name = entry.name.toLowerCase();
  card.dataset.level = kind;
  return card;
}

export default {
  id: "catalog", title: "Course Catalog", icon: "grid",
  render(el) {
    const state = S.profile.state || "";
    const groups = catalogForState(state);
    el.innerHTML = "";

    const total = groups.reduce((n, g) => n + g.courses.length, 0);
    const sub = state ? `${total} courses · ${state}` : `${total} courses`;

    el.append(pageHead("Course catalog", "Every course you'd actually take.",
      `${total} standard, honors and AP courses across ${groups.length} subjects — each one already wired to the closest Khan Academy course, so “I need extra help” never means opening a new tab.${state ? " Tailored to " + state + "." : ""}`,
      [h("button", { class: "btn", onClick: () => (location.hash = "#/courses") }, iconEl("chevL", 14), "My courses")]));

    if (!state) {
      el.append(h("div", { class: "cat-nostate" },
        h("p", null, "Set your state in your profile to see courses tailored to where you study — for now, here's the common core catalog."),
        h("button", { class: "btn sm", onClick: () => (location.hash = "#/profile") }, "Set my state")));
    }

    /* ── toolbar: search · subject chips · level segmented control ── */
    const searchInp = h("input", { class: "catc-search-inp", type: "search", placeholder: "Search courses", "aria-label": "Search courses" });
    const chipsWrap = h("div", { class: "catc-chips" });
    const levelWrap = h("div", { class: "catc-seg" });
    el.append(h("div", { class: "catc-toolbar" },
      h("div", { class: "catc-searchwrap" },
        h("span", { class: "catc-search-ico", html: icon("search", 16) }),
        searchInp)));
    el.append(h("div", { class: "catc-filters" }, chipsWrap, levelWrap));

    const emptyNote = h("div", { class: "catc-empty", hidden: "" },
      h("p", { class: "catc-empty-title" }, "Nothing under that name."),
      h("p", { class: "catc-empty-sub" }, "Try the subject it lives under, or add it by hand — a course doesn't have to be in the catalog to sit on your Today list."),
      h("button", { class: "btn sm", onClick: () => (location.hash = "#/courses") }, "Add a course manually"));
    el.append(emptyNote);

    const onAdd = (entry, btn) => {
      const color = LEVEL_SWATCH[Courses.list().length % LEVEL_SWATCH.length];
      Courses.add({ name: entry.name, color, level: entry.level || "standard", khan: entry.khan });
      toast(`Added “${entry.name}” to your courses`);
      btn.classList.add("on");
      btn.textContent = "✓ In my schedule";
    };

    /* ── one card grid per subject ── */
    const sections = groups.map((g) => {
      const palette = SUBJECT_COLOR[g.subject] || FALLBACK_COLOR;
      const cards = g.courses.map((c) => courseCard(c, palette, onAdd));
      const countEl = h("span", { class: "catc-section-count" }, `${g.courses.length} courses`);
      const section = h("section", { class: "catc-section" },
        h("div", { class: "catc-section-head" },
          h("span", { class: "catc-section-dot", style: `background:${palette.color}` }),
          h("h2", { class: "catc-section-title" }, g.subject),
          countEl,
          h("span", { class: "catc-section-rule" })),
        h("div", { class: "catc-grid" }, cards));
      el.append(section);
      return { section, cards, subject: g.subject, countEl };
    });

    /* ── in-place filtering (search × subject chip × level) ── */
    let activeSubject = "";   // "" = all
    let activeLevel = "all";  // "all" | "standard" | "ap"
    const applyFilter = () => {
      const q = searchInp.value.trim().toLowerCase();
      let any = false;
      sections.forEach((s) => {
        if (activeSubject && s.subject !== activeSubject) { s.section.hidden = true; return; }
        let shown = 0;
        s.cards.forEach((c) => {
          const isAp = c.dataset.level === "ap";
          const lvlHit = activeLevel === "all" || (activeLevel === "ap" ? isAp : !isAp);
          const hit = lvlHit && (!q || c.dataset.name.includes(q));
          c.hidden = !hit;
          if (hit) shown++;
        });
        s.section.hidden = shown === 0;
        s.countEl.textContent = `${shown} courses`;
        if (shown) any = true;
      });
      emptyNote.hidden = any;
    };
    searchInp.addEventListener("input", applyFilter);

    /* subject chips */
    const chips = [h("button", { type: "button", class: "catc-chip on" }, "All"),
      ...groups.map((g) => h("button", { type: "button", class: "catc-chip" }, g.subject))];
    chips.forEach((chip, i) => {
      chip.addEventListener("click", () => {
        chips.forEach((c) => c.classList.toggle("on", c === chip));
        activeSubject = i === 0 ? "" : groups[i - 1].subject;
        applyFilter();
      });
      chipsWrap.append(chip);
    });

    /* level segmented control */
    const segs = [["all", "All"], ["standard", "Standard"], ["ap", "AP only"]]
      .map(([val, label], i) => h("button", { type: "button", class: "catc-segbtn" + (i === 0 ? " on" : ""), "data-lvl": val }, label));
    segs.forEach((seg) => {
      seg.addEventListener("click", () => {
        segs.forEach((s) => s.classList.toggle("on", s === seg));
        activeLevel = seg.dataset.lvl;
        applyFilter();
      });
      levelWrap.append(seg);
    });

    /* ── footer note ── */
    el.append(h("div", { class: "catc-footnote" },
      h("p", null, "Course content is Khan Academy's, used under their terms. AevenSpace links to it — your school still owns grades, submissions and attendance."),
      h("a", { href: "#/courses" }, "My courses →")));
  },
};
