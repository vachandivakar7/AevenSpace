/** Notes — the Organic Notes screen (design S9). A calm list of notes with
 *  an inline editor; each note can belong to a course, and Aeven can turn a
 *  note into a study guide or flashcards (routes into the chat with the
 *  note as context). New in the Organic redesign — backed by Notes in store. */
import { Notes, Courses } from "../store.js";
import { h, iconEl, fmt, toast, confirmModal, debounce } from "../ui.js";

let openId = null;

export default {
  id: "notes", title: "Notes", icon: "oDoc",
  render(el) {
    const rerender = () => this.render(el);
    el.innerHTML = "";

    const list = Notes.list();
    const open = openId ? Notes.get(openId) : null;

    /* ── editor mode ── */
    if (open) {
      const title = h("input", { class: "o-note-title-inp", value: open.title, placeholder: "Untitled note" });
      const body = h("textarea", { placeholder: "Write. Aeven can turn this into a study guide, flashcards, or a three-line summary." }, open.body || "");
      const saveNow = debounce(() => Notes.update(open.id, { title: title.value.trim() || "Untitled note", body: body.value }), 400);
      title.addEventListener("input", saveNow);
      body.addEventListener("input", saveNow);

      const courseSel = h("select", { class: "select", style: "max-width:220px" },
        h("option", { value: "" }, "No course"),
        Courses.list().map((c) => h("option", { value: c.id, selected: c.id === open.courseId }, c.name)));
      courseSel.addEventListener("change", () => Notes.update(open.id, { courseId: courseSel.value }));

      const toAeven = (ask) => {
        const excerpt = (body.value || "").slice(0, 900);
        sessionStorage.setItem("aeven:prefill", `${ask}:\n\n"${title.value}"\n${excerpt}`);
        location.hash = "#/aeven";
      };

      el.append(
        h("div", { class: "o-top" },
          h("button", { class: "o-btn s", onClick: () => { openId = null; rerender(); } }, "← All notes"),
          h("span", { class: "o-context" }, `edited ${fmt.ago(open.ts)}`),
          courseSel,
          h("button", { class: "o-btn s", onClick: async () => {
            if (await confirmModal("Delete note?", `“${open.title}” will be removed.`)) { Notes.remove(open.id); openId = null; toast("Note deleted"); rerender(); }
          } }, "Delete")),
        h("div", { class: "o-note-editor" }, title, body),
        h("div", { style: "display:flex;gap:8px;margin-top:18px;align-items:center" },
          h("span", { style: "font:600 10px/1 var(--font-ui);letter-spacing:.14em;text-transform:uppercase;color:var(--sage-700)" }, "Made from this note"),
          h("button", { class: "o-btn s", onClick: () => toAeven("Turn this note into a study guide") }, "Study guide"),
          h("button", { class: "o-btn s", onClick: () => toAeven("Make flashcards from this note") }, "Flashcards"),
          h("button", { class: "o-btn s", onClick: () => toAeven("Summarize this note in three lines") }, "In three lines")));
      setTimeout(() => (open.body ? body : title).focus(), 60);
      return;
    }

    /* ── list mode ── */
    el.append(
      h("div", { class: "o-top" },
        h("span", { class: "o-context", style: "margin-left:0" }, `${list.length} note${list.length === 1 ? "" : "s"}`),
        h("button", { class: "o-btn p", style: "margin-left:auto", onClick: () => { const n = Notes.create(); openId = n.id; rerender(); } }, "＋ New note")),
      h("p", { class: "o-eyebrow" }, "Everything you wrote down"),
      h("h1", { class: "o-display" }, "Notes"),
      h("p", { class: "o-lede" }, "Class notes, lab procedures, half-thoughts. Aeven reads them when you ask."));

    if (!list.length) {
      el.append(h("p", { class: "o-quiet", style: "font-size:15px" }, "No notes yet — start one and it saves as you type."));
      return;
    }
    const wrap = h("div", { class: "o-note-list", style: "border-top:1px solid rgba(32,30,29,.14)" });
    list.forEach((n) => {
      const c = Courses.get(n.courseId);
      wrap.append(h("div", { class: "o-note-row", onClick: () => { openId = n.id; rerender(); } },
        h("span", { class: "on-title" }, n.title),
        c ? h("span", { class: "o-tag t-neutral" }, c.name) : null,
        h("span", { class: "on-meta" }, fmt.ago(n.ts))));
    });
    el.append(wrap);
  },
};
