/** Debrief — write down what happened, get it back as something you can study.
 *
 *  The gap this fills: a student finishes an hour of work with the whole thing
 *  still loose in their head, and nowhere to put it. Notes apps want structure
 *  they don't have yet; the check-in wants numbers, not sentences. So it stays
 *  in their head and it's gone by Thursday.
 *
 *  Here they write plainly — what they covered, what clicked, what didn't —
 *  and Aeven hands back a short summary, the points worth keeping, and a deck
 *  of flip cards built out of their own words. The cards are the point: a
 *  debrief you can re-read is a diary, a debrief you can test yourself on is
 *  revision.
 *
 *  Everything is kept (Debriefs in the store), so the deck is still there next
 *  week when the exam is closer than the memory. */
import { Debriefs } from "../store.js";
import { debriefSummary } from "../ai.js";
import { h, pageHead, toast, toastUndo, fmt, iconEl, emptyState, confirmModal } from "../ui.js";

/* Openers, not templates. A blank box is the hardest thing to answer, and a
 * student who clicks one of these has already started writing. */
const PROMPTS = [
  "What did I actually cover?",
  "What finally clicked?",
  "What still doesn't make sense?",
  "What would I tell past me?",
  "How did that session feel?",
];

const MIN_CHARS = 25;   // below this there is nothing to distil

/* One flip card. Same markup and .fc-* styles the Aeven chat already uses for
 * flashcards, so a card looks the same wherever it turns up. */
function flipCard(c) {
  const card = h("div", { class: "fc-card", tabIndex: 0, role: "button",
    "aria-label": `Card: ${c.front}. Activate to reveal the answer.` },
    h("div", { class: "fc-inner" },
      h("div", { class: "fc-face" }, c.front),
      h("div", { class: "fc-face back" }, c.back)));
  const flip = () => card.classList.toggle("flip");
  card.addEventListener("click", flip);
  // Reachable without a mouse: the deck is the useful half of this page.
  card.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); flip(); }
  });
  return card;
}

/* The saved result: summary, what to keep, and the deck. */
function resultCard(d, onDelete) {
  const wrap = h("div", { class: "db-result" });

  const when = h("span", { class: "db-when" }, fmt.ago(d.at));
  // Say plainly which one wrote this. A student deciding whether to trust a
  // summary deserves to know it was assembled on their device because the
  // model was unreachable, rather than being left to guess.
  const badge = d.source === "aeven"
    ? h("span", { class: "db-badge" }, iconEl("spark", 11), "Aeven")
    : h("span", { class: "db-badge local" }, iconEl("list", 11), "Offline summary");

  const del = h("button", { class: "btn sm ghost db-del", "aria-label": "Delete this debrief" }, iconEl("trash", 13));
  del.addEventListener("click", async () => {
    if (!(await confirmModal("Delete this debrief?", "The summary and its cards go with it.", "Delete"))) return;
    onDelete(d);
  });

  wrap.append(h("div", { class: "db-result-head" },
    h("div", { class: "db-meta" }, badge, when), del));

  if (d.summary) wrap.append(h("p", { class: "db-summary" }, d.summary));

  if (d.takeaways?.length) {
    wrap.append(h("div", { class: "db-keep" },
      h("h4", { class: "db-h4" }, "Worth keeping"),
      h("ul", { class: "db-keep-list" }, d.takeaways.map((t) => h("li", null, t)))));
  }

  if (d.cards?.length) {
    wrap.append(h("div", { class: "db-deck" },
      h("div", { class: "db-deck-head" },
        h("h4", { class: "db-h4" }, `${d.cards.length} card${d.cards.length === 1 ? "" : "s"}`),
        h("span", { class: "db-hint" }, "Tap a card to flip it")),
      h("div", { class: "fc-grid" }, d.cards.map(flipCard))));
  }

  // Their own words, folded away. The summary is what you come back for; the
  // original is what you check it against.
  if (d.text) {
    const body = h("p", { class: "db-original" }, d.text);
    const tog = h("button", { class: "btn sm ghost db-orig-btn" }, "Show what I wrote");
    body.hidden = true;
    tog.addEventListener("click", () => {
      body.hidden = !body.hidden;
      tog.textContent = body.hidden ? "Show what I wrote" : "Hide what I wrote";
    });
    wrap.append(h("div", { class: "db-orig" }, tog, body));
  }
  return wrap;
}

export default {
  id: "debrief", title: "Debrief", icon: "oDoc",

  render(el) {
    const rerender = () => this.render(el);
    el.innerHTML = "";
    el.append(pageHead("Reflect", "Debrief",
      "Empty your head about a session or a lesson. Aeven turns it into a summary and a deck of cards you can test yourself on later."));

    /* ── composer ── */
    const ta = h("textarea", {
      class: "input db-input", rows: 7,
      placeholder: "What did you work on? What made sense, and what didn't?\n\nWrite it however it comes out — full sentences aren't required.",
      "aria-label": "Your debrief",
    });

    const chips = h("div", { class: "db-chips" }, PROMPTS.map((p) => {
      const b = h("button", { class: "db-chip", type: "button" }, p);
      b.addEventListener("click", () => {
        // Append rather than replace: a second prompt should extend the
        // thought, never wipe what they already typed.
        ta.value = ta.value.trim() ? `${ta.value.trim()}\n\n${p} ` : `${p} `;
        ta.focus();
        ta.setSelectionRange(ta.value.length, ta.value.length);
      });
      return b;
    }));

    const count = h("span", { class: "db-count" });
    const go = h("button", { class: "btn primary db-go" }, iconEl("spark", 14), "Ask Aeven");

    const paint = () => {
      const n = ta.value.trim().length;
      count.textContent = n < MIN_CHARS ? `${MIN_CHARS - n} more characters` : `${n} characters`;
      count.classList.toggle("ready", n >= MIN_CHARS);
      go.disabled = n < MIN_CHARS;
    };
    ta.addEventListener("input", paint);

    /* A draft survives leaving the page. Losing a paragraph you just typed
     * because you clicked Assignments is the kind of small betrayal that stops
     * people using a thing at all. */
    ta.value = typeof window !== "undefined" && window.__debriefDraft ? window.__debriefDraft : "";
    ta.addEventListener("input", () => { window.__debriefDraft = ta.value; });
    paint();

    go.addEventListener("click", async () => {
      const text = ta.value.trim();
      if (text.length < MIN_CHARS) { toast("Write a little more first", "error"); return; }
      go.disabled = true;
      go.classList.add("loading");
      go.textContent = "Thinking…";
      try {
        const r = await debriefSummary(text);
        if (!r.cards.length) { toast("Couldn't make cards from that — try adding a bit more", "error"); return; }
        Debriefs.add({ text, summary: r.summary, takeaways: r.takeaways, cards: r.cards, source: r.source });
        ta.value = "";
        window.__debriefDraft = "";
        toast(r.source === "aeven"
          ? `Aeven made ${r.cards.length} card${r.cards.length === 1 ? "" : "s"}`
          : `${r.cards.length} card${r.cards.length === 1 ? "" : "s"} — built offline, Aeven wasn't reachable`);
        rerender();
      } catch (e) {
        console.warn("[Debrief] summarize failed:", e);
        toast("Something went wrong summarizing that — your writing is still here", "error");
      } finally {
        go.classList.remove("loading");
        go.innerHTML = "";
        go.append(iconEl("spark", 14), document.createTextNode("Ask Aeven"));
        paint();
      }
    });

    el.append(h("section", { class: "card db-composer" },
      chips,
      ta,
      h("div", { class: "db-actions" }, count, go)));

    /* ── everything written before ── */
    const past = Debriefs.list();
    const list = h("section", { class: "db-list" });
    if (!past.length) {
      list.append(emptyState("oDoc", "Nothing debriefed yet",
        "After your next study session, write a few lines here. The cards Aeven makes from it will still be waiting the week of the exam."));
    } else {
      list.append(h("div", { class: "db-list-head" },
        h("h3", { class: "db-h3" }, "Earlier debriefs"),
        h("span", { class: "db-hint" }, `${past.length} saved`)));
      past.forEach((d) => list.append(resultCard(d, (victim) => {
        const at = Debriefs.list().indexOf(victim);
        Debriefs.remove(victim.id);
        rerender();
        // Put it back exactly where it was — deleting the wrong one is easy
        // and the writing is not recoverable from anywhere else.
        toastUndo("Debrief deleted", () => { Debriefs.restore(victim, at); rerender(); });
      })));
    }
    el.append(list);
  },
};
