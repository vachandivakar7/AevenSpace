/** Learn — a full Khan Academy course experience inside AevenSpace.
 *  Route: #/learn?c=<course name>
 *
 *  Videos play right here through YouTube's privacy-enhanced embed of the
 *  official Khan Academy playlists (verified channel-owned — see
 *  learnContent.js). Units switch the playlist; the player's own playlist
 *  button jumps between lessons. Exercises can't be embedded (khanacademy.org
 *  blocks framing), so practice links out to the matching KA course. */
import { S, Courses, Assignments } from "../store.js";
import { h, icon, iconEl, toast, pageHead } from "../ui.js";
import { catalogForState } from "../catalog.js";
import { learnFor } from "../learnContent.js";

function catalogEntry(name) {
  for (const g of catalogForState(S.profile.state || "")) {
    const c = g.courses.find((c) => c.name === name);
    if (c) return { ...c, group: g };
  }
  return null;
}

function embedUrl(playlistId) {
  return `https://www.youtube-nocookie.com/embed/videoseries?list=${playlistId}&rel=0&color=white`;
}

export default {
  id: "learn", title: "Learn", icon: "book",
  render(el) {
    const qs = new URLSearchParams(location.hash.split("?")[1] || "");
    const name = qs.get("c") || "";
    const units = learnFor(name);
    const entry = catalogEntry(name);
    const tint = entry?.group?.tint || "#5B8A2E";
    el.innerHTML = "";

    if (!name || !units) {
      el.append(
        pageHead("Learning", name || "Course", "This course doesn't have an in-app Khan Academy course yet."),
        h("div", { class: "card pad", style: "text-align:center;padding:2.5rem 1.5rem" },
          h("p", { style: "font-family:var(--font-serif);color:var(--slate);margin-bottom:1rem" },
            entry ? "Khan Academy has no official video course for this subject — open it on their site instead." : "Course not found in the catalog."),
          entry ? h("a", { class: "btn primary", href: entry.khan, target: "_blank", rel: "noopener" }, iconEl("book", 14), "Open on Khan Academy") : null,
          h("div", { style: "margin-top:0.8rem" },
            h("button", { class: "btn sm", onClick: () => (location.hash = "#/learning/catalog") }, iconEl("chevL", 13), "Back to catalog"))));
      return;
    }

    const added = Courses.list().some((c) => c.name.toLowerCase() === name.toLowerCase());

    /* ── hero ── */
    const addBtn = h("button", { class: "btn sm" + (added ? "" : " primary"), disabled: added ? "" : null },
      iconEl(added ? "check" : "plus", 13), added ? "In my courses" : "Add to my courses");
    if (!added) addBtn.addEventListener("click", () => {
      Courses.add({ name, color: tint, level: entry?.level || "standard", khan: entry?.khan });
      toast(`Added “${name}” to your courses`);
      addBtn.disabled = true; addBtn.classList.remove("primary");
      addBtn.innerHTML = ""; addBtn.append(iconEl("check", 13), "In my courses");
    });

    const hero = h("div", { class: "learn-hero", style: `--tint:${tint}` },
      h("button", { class: "learn-back", onClick: () => (location.hash = "#/learning/catalog") }, iconEl("chevL", 14), "Catalog"),
      h("div", { class: "learn-hero-main" },
        h("span", { class: "learn-subject" }, entry?.group?.subject || "Course"),
        h("h1", { class: "learn-title" }, name),
        h("p", { class: "learn-sub" },
          "Full video course by ", h("b", null, "Khan Academy"), " — playing right here. ",
          "Use the playlist button inside the player to jump between lessons.")),
      h("div", { class: "learn-hero-actions" }, addBtn,
        entry ? h("a", { class: "btn sm", href: entry.khan, target: "_blank", rel: "noopener", title: "Exercises and quizzes live on khanacademy.org" },
          iconEl("edit", 13), "Practice & exercises") : null));
    el.append(hero);

    /* ── unit tabs (only when a course has more than one unit) ── */
    let activeUnit = 0;
    const player = h("iframe", {
      class: "learn-player", src: embedUrl(units[0].p),
      title: `${name} — Khan Academy videos`,
      allow: "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share",
      allowfullscreen: "", loading: "lazy", referrerpolicy: "strict-origin-when-cross-origin",
    });

    if (units.length > 1) {
      const tabs = units.map((u, i) =>
        h("button", { class: "learn-unit" + (i === 0 ? " on" : ""), style: `--tint:${tint}` },
          h("span", { class: "learn-unit-n" }, String(i + 1)), u.t));
      tabs.forEach((tab, i) => tab.addEventListener("click", () => {
        if (i === activeUnit) return;
        activeUnit = i;
        tabs.forEach((t, j) => t.classList.toggle("on", j === i));
        player.src = embedUrl(units[i].p);
      }));
      el.append(h("div", { class: "learn-units" }, tabs));
    }

    /* ── the player ── */
    el.append(h("div", { class: "learn-stage" }, player));

    /* ── study tools + attribution ── */
    const studyBtn = h("button", { class: "btn sm" }, iconEl("plus", 13), "Make it an assignment");
    studyBtn.addEventListener("click", () => {
      const course = Courses.list().find((c) => c.name.toLowerCase() === name.toLowerCase());
      const due = new Date(Date.now() + 3 * 864e5);
      const dueISO = `${due.getFullYear()}-${String(due.getMonth() + 1).padStart(2, "0")}-${String(due.getDate()).padStart(2, "0")}`;
      Assignments.add({
        title: `Study: ${name}${units.length > 1 ? ` — ${units[activeUnit].t}` : ""}`,
        courseId: course?.id || null, due: dueISO, type: "assignment",
        notes: "Khan Academy video unit — watch in Learning → Course Catalog",
      });
      toast("Study assignment added — due in 3 days");
    });
    el.append(h("div", { class: "learn-foot" },
      h("div", { class: "learn-tools" },
        studyBtn,
        h("button", { class: "btn sm", onClick: () => (location.hash = "#/aeven") }, iconEl("spark", 13), "Ask Aeven about this")),
      h("p", { class: "learn-credit" },
        "Videos © ", h("a", { href: "https://www.khanacademy.org", target: "_blank", rel: "noopener" }, "Khan Academy"),
        ", streamed from their official YouTube channel. Exercises, quizzes and mastery tracking are free on khanacademy.org.")));
  },
};
