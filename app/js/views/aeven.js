/** Aeven AI — premium chat workspace: conversation history, a personalized
 *  greeting, typing animation, and rich tool cards (plans, steps,
 *  flashcards, quizzes) generated from the student's real data. */
import { S, Convos, Courses } from "../store.js";
import { h, icon, iconEl, toast, confirmModal, fmt, esc } from "../ui.js";
import { aevenRespond } from "../ai.js";
import { canListen, canSpeak, speak } from "../voice.js";
import { openVoiceMode } from "../voiceMode.js";

let activeId = null;
// Spoken replies: this device's explicit toggle wins; otherwise the
// Settings → Aeven AI → "Speak replies aloud" default applies.
const savedVoicePref = localStorage.getItem("aeven:voiceReply");
let voiceReplyOn = savedVoicePref ? savedVoicePref === "1" : !!S.settings.autoSpeak;

// The history panel's outside-click-to-close listener is attached ONCE at
// module load (not per render()) — render() runs on every conversation
// switch/new-chat, and a fresh document listener each time would stack up
// forever. These two refs let that one listener always act on whichever
// panel/toggle the current render produced.
let currentSidePanel = null, currentHistoryToggle = null;
document.addEventListener("click", (e) => {
  if (!currentSidePanel || !currentSidePanel.classList.contains("open")) return;
  if (!currentSidePanel.contains(e.target) && e.target !== currentHistoryToggle) currentSidePanel.classList.remove("open");
});

/* markdown-lite: **bold**, newlines, bullets */
function md(text) {
  let s = esc(text);
  s = s.replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/\*(.+?)\*/g, "<i>$1</i>");
  s = s.split("\n").map((line) => (line.startsWith("• ") ? `<div style="padding-left:0.9rem;text-indent:-0.6rem">${line}</div>` : line)).join("<br>").replace(/<br>(<div)/g, "$1").replace(/(<\/div>)<br>/g, "$1");
  return s;
}

/* render a structured tool block */
function blockEl(b) {
  const head = (ic, label) => h("div", { class: "ai-block-head", html: `${icon(ic, 12)} <span>${esc(label)}</span>` });
  const body = h("div", { class: "ai-block-body" });
  const wrap = h("div", { class: "ai-block" });

  if (b.type === "steps") {
    wrap.append(head("spark", `Breakdown · ${b.title}`), body);
    b.steps.forEach((s, i) => body.append(h("div", { class: "ai-step" }, h("span", { class: "n" }, String(i + 1)), h("span", { class: "t" }, s.text), h("span", { class: "time" }, fmt.mins(s.mins)))));
  } else if (b.type === "ranked") {
    wrap.append(head("flag", "Suggested order"), body);
    b.items.forEach((r, i) => {
      const c = Courses.get(r.a.courseId);
      body.append(h("div", { class: "ai-step" },
        h("span", { class: "n" }, String(i + 1)),
        h("span", { class: "t" }, h("b", { style: "color:var(--ink)" }, r.a.title), h("span", { style: "color:var(--slate-light);font-size:0.7rem" }, `  — ${r.why.join(", ")}`)),
        c ? h("span", { class: "time" }, c.code) : null));
    });
  } else if (b.type === "plan") {
    wrap.append(head("calendar", "Week plan"), body);
    b.days.forEach((d) => {
      if (!d.items.length) return;
      body.append(h("div", { class: "ai-step" },
        h("span", { class: "t" },
          h("b", { style: "color:var(--acc-deep);font-family:var(--font-mono);font-size:0.68rem;text-transform:uppercase;letter-spacing:0.06em" }, fmt.date(d.date)),
          h("div", { style: "margin-top:2px" }, d.items.map((a) => a.title).join(" · "))),
        h("span", { class: "time" }, fmt.mins(d.mins))));
    });
    if (!b.days.some((d) => d.items.length)) body.append(h("div", { class: "ai-step" }, h("span", { class: "t" }, "Nothing to schedule — the week is clear.")));
  } else if (b.type === "slots") {
    wrap.append(head("sun", "Today's shape"), body);
    b.slots.forEach((s) => body.append(h("div", { class: "ai-step" },
      h("span", { class: "time", style: "order:-1" }, fmt.time12(s.time)),
      h("span", { class: "t", style: "display:inline-flex;align-items:center;gap:0.4rem" },
        iconEl(s.kind === "break" ? "coffee" : "checkSquare", 13), s.label),
      h("span", { class: "time" }, fmt.mins(s.mins)))));
  } else if (b.type === "workload") {
    wrap.append(head("chart", "Workload radar"), body);
    b.weeks.forEach((w) => body.append(h("div", { class: "ai-step" },
      h("span", { class: "t" }, h("b", { style: "color:var(--ink)" }, w.label)),
      h("span", { class: "time" }, `${w.count} items · ~${fmt.mins(w.mins)}`))));
  } else if (b.type === "quiz") {
    wrap.append(head("target", `Quick quiz · ${b.topic}`), body);
    b.questions.forEach((q, i) => {
      const ans = h("div", { style: "display:none;font-size:0.74rem;color:var(--acc-deep);margin-top:0.3rem" }, q.a);
      body.append(h("div", { class: "ai-step", style: "flex-direction:column;align-items:stretch" },
        h("div", { style: "display:flex;gap:0.55rem" }, h("span", { class: "n" }, String(i + 1)), h("span", { class: "t" }, q.q)),
        h("button", { class: "btn sm", style: "align-self:flex-start;margin-top:0.4rem", onClick: (e) => { ans.style.display = ans.style.display === "none" ? "block" : "none"; e.currentTarget.textContent = ans.style.display === "none" ? "Reveal hint" : "Hide hint"; } }, "Reveal hint"),
        ans));
    });
  } else if (b.type === "flashcards") {
    wrap.append(head("grid", `Flashcards · ${b.topic}`), body);
    const grid = h("div", { class: "fc-grid" });
    b.cards.forEach((c) => {
      const card = h("div", { class: "fc-card" }, h("div", { class: "fc-inner" },
        h("div", { class: "fc-face" }, c.front), h("div", { class: "fc-face back" }, c.back)));
      card.addEventListener("click", () => card.classList.toggle("flip"));
      grid.append(card);
    });
    body.append(grid);
  } else if (b.type === "list") {
    wrap.append(head("list", b.title || "Notes"), body);
    b.items.forEach((it) => body.append(h("div", { class: "ai-step" }, h("span", { class: "t" }, it))));
  } else return null;
  return wrap;
}

// The Aeven page's own mark: two outlined rings (terracotta + sage) with a
// small rotating sparkle badge — distinct from the filled green/orange mark
// used everywhere else in the app. Built inline so it can carry the same
// beating/sizing classes the old <img> mark used.
function markEl(extraClass) {
  return h("span", { class: "aeven-mark2" + (extraClass ? ` ${extraClass}` : "") },
    h("span", { class: "am2-rings", html: '<svg viewBox="0 0 48 48"><circle cx="16.5" cy="24" r="14.5" fill="none" stroke="#c67139" stroke-width="2.5"/><circle cx="31.5" cy="24" r="14.5" fill="none" stroke="#7a8a5e" stroke-width="2.5"/></svg>' }),
    h("span", { class: "am2-spark", html: icon("spark", 13) }));
}

/* Type a reply out progressively, word by word (chunked so markdown like
   **bold** stays intact), then append any structured tool blocks and call
   done(). Keeps the view scrolled to the newest text. Honors reduced motion
   by rendering instantly. */
function typeOut(bubble, text, blocks, done, scroll) {
  const finish = () => {
    bubble.innerHTML = md(text);
    (blocks || []).forEach((b) => { const be = blockEl(b); if (be) bubble.append(be); });
    if (scroll) scroll.scrollTop = scroll.scrollHeight;
    done && done();
  };
  const reduced = document.documentElement.dataset.motion === "reduced"
    || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reduced || !text) { finish(); return; }

  const words = text.split(/(\s+)/); // keep whitespace tokens so spacing is preserved
  let i = 0;
  // ~28ms per word feels like brisk, confident typing; cap total so long
  // replies don't drag (fall back to instant past a threshold).
  if (words.length > 260) { finish(); return; }
  const tick = () => {
    if (i >= words.length) { finish(); return; }
    // reveal a few words per frame for a natural cadence
    i += 2;
    bubble.innerHTML = md(words.slice(0, i).join(""));
    if (scroll) scroll.scrollTop = scroll.scrollHeight;
    setTimeout(tick, 28);
  };
  tick();
}
function msgEl(m, opts = {}) {
  const bubble = h("div", { class: "msg-bubble" });
  bubble.innerHTML = md(m.text || "");
  (m.blocks || []).forEach((b) => { const be = blockEl(b); if (be) bubble.append(be); });
  // Aeven replies get a Copy + Reply action row beneath them. User messages
  // no longer show a profile avatar — the text sits in a bordered pill.
  if (m.role === "aeven") {
    const body = h("div", { class: "msg-body" }, bubble, msgActions(m, opts));
    return h("div", { class: "msg aeven" },
      h("div", { class: "msg-avatar" }, markEl()),
      body);
  }
  return h("div", { class: "msg user" }, bubble);
}

/* Copy + Reply actions shown beneath each Aeven reply. Copy puts the plain
   text on the clipboard; Reply focuses the composer and quotes the message
   so the student can respond to that specific answer. */
function msgActions(m, opts = {}) {
  const copyBtn = h("button", { class: "msg-act", type: "button", title: "Copy", "aria-label": "Copy message" },
    iconEl("copy", 13), h("span", null, "Copy"));
  copyBtn.addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(m.text || ""); } catch { /* clipboard blocked */ }
    copyBtn.classList.add("done");
    copyBtn.querySelector("span").textContent = "Copied";
    setTimeout(() => { copyBtn.classList.remove("done"); copyBtn.querySelector("span").textContent = "Copy"; }, 1600);
  });
  const replyBtn = h("button", { class: "msg-act", type: "button", title: "Reply", "aria-label": "Reply to this message" },
    iconEl("reply", 13), h("span", null, "Reply"));
  replyBtn.addEventListener("click", () => opts.onReply && opts.onReply(m));
  return h("div", { class: "msg-actions" }, copyBtn, replyBtn);
}
function initials() {
  const n = (S.profile.name || "You").trim().split(/\s+/);
  return ((n[0]?.[0] || "Y") + (n[1]?.[0] || "")).toUpperCase();
}
function firstName() {
  const n = (S.profile.name || "").trim().split(/\s+/)[0];
  return n || "there";
}
// A short rotating set of casual, name-first greetings so the empty state
// feels like Aeven talking to you, not a generic app header. Picked once
// per render, not re-rolled on typing.
const GREETING_LINES = (name) => [
  `What's the moves, ${name}?`,
  `What are we getting into, ${name}?`,
  `Hey ${name} — what's up?`,
  `Alright ${name}, what's the plan?`,
];

export default {
  id: "aeven", title: "Aeven AI", icon: "spark",
  render(el) {
    // Fresh open of Aeven (a new mount by the router, not an internal
    // re-render): always start a brand-new empty chat. Past chats stay in
    // the history panel. We detect "first render for this mount" with a
    // marker on the container — internal re-renders reuse the same element
    // and keep the active chat.
    const freshOpen = el.dataset.aevenMounted !== "1";
    el.dataset.aevenMounted = "1";
    if (freshOpen) {
      // Reuse an existing empty chat if one's already at the top (avoids
      // piling up blank conversations); otherwise leave activeId null so the
      // empty state shows and a chat is created lazily on the first message.
      const top = Convos.list()[0];
      activeId = (top && top.messages.length === 0) ? top.id : null;
    } else if (activeId && !Convos.get(activeId)) {
      activeId = null;
    }

    el.innerHTML = "";
    const scroll = h("div", { class: "chat-scroll" });
    const input = h("textarea", { placeholder: "Ask Aeven anything…", rows: 1 });
    const sendBtn = h("button", { class: "chat-send", "aria-label": "Send", html: icon("send", 17) });

    // Conversation history lives in a small floating panel pinned to the
    // top-left, minimized to a single icon by default — the chat itself
    // owns the whole screen instead of sharing it with a permanent column.
    const convList = h("div", { class: "stack", style: "gap:2px" });
    const side = h("div", { class: "aeven-side" },
      h("button", { class: "btn primary sm", style: "width:100%;margin-bottom:0.5rem", onClick: () => { const c = Convos.create(); activeId = c.id; this.render(el); } }, iconEl("plus", 13), "New chat"),
      convList);
    const historyToggle = h("button", { class: "aeven-history-toggle", "aria-label": "Chat history", title: "Chat history", html: icon("clock", 16) });
    const newChatBtn = h("button", { class: "aeven-history-toggle", "aria-label": "New chat", title: "New chat", onClick: () => { const c = Convos.create(); activeId = c.id; this.render(el); } }, iconEl("plus", 16));
    const sidePanel = h("div", { class: "aeven-side-panel" }, side);
    historyToggle.addEventListener("click", () => sidePanel.classList.toggle("open"));
    currentSidePanel = sidePanel; currentHistoryToggle = historyToggle;

    const paintConvos = () => {
      convList.innerHTML = "";
      Convos.list().forEach((c) => {
        const item = h("button", { class: "conv-item" + (c.id === activeId ? " on" : "") }, c.title);
        item.addEventListener("click", () => { activeId = c.id; this.render(el); });
        item.addEventListener("contextmenu", async (e) => {
          e.preventDefault();
          if (await confirmModal("Delete conversation?", `“${c.title}” will be removed.`)) { Convos.remove(c.id); if (activeId === c.id) activeId = null; this.render(el); }
        });
        convList.append(item);
      });
      if (!Convos.list().length) convList.append(h("p", { style: "font-size:0.72rem;color:var(--slate-light);padding:0.5rem;font-family:var(--font-serif)" }, "Right-click a chat to delete it."));
    };

    // Reply to a specific Aeven message: quote it in the composer and focus,
    // so the student's next message responds to that exact answer.
    const onReply = (m) => {
      const quoted = (m.text || "").replace(/\s+/g, " ").trim();
      const snippet = quoted.length > 120 ? quoted.slice(0, 120) + "…" : quoted;
      input.value = `> ${snippet}\n\n`;
      input.dispatchEvent(new Event("input"));
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
      input.scrollIntoView({ block: "nearest" });
    };

    const paintMessages = () => {
      scroll.innerHTML = "";
      const c = activeId && Convos.get(activeId);
      const empty = !c || !c.messages.length;
      // Empty state: greeting + input bar float centered in the middle of
      // the screen. Once a message exists, the layout flips to a normal
      // chat — messages fill the scroll area, input bar pins to the bottom.
      main.classList.toggle("is-empty", empty);
      if (!empty) c.messages.forEach((m) => scroll.append(msgEl(m, { onReply })));
      scroll.scrollTop = scroll.scrollHeight;
    };

    const send = async () => {
      const text = input.value.trim();
      if (!text) return;
      if (!activeId) { const c = Convos.create(text.slice(0, 34) + (text.length > 34 ? "…" : "")); activeId = c.id; }
      const convo = Convos.get(activeId);
      if (convo.messages.length === 0) Convos.rename(activeId, text.slice(0, 34) + (text.length > 34 ? "…" : ""));
      Convos.push(activeId, { role: "user", text });
      input.value = ""; input.style.height = "44px";
      paintConvos(); paintMessages();

      // typing indicator, then answer with a gentle "thinking" delay —
      // the logo beats like a heartbeat while Aeven is composing a reply.
      const typing = h("div", { class: "msg aeven" },
        h("div", { class: "msg-avatar" }, markEl("beating")),
        h("div", { class: "msg-bubble" }, h("span", { class: "typing" }, h("i"), h("i"), h("i"))));
      scroll.append(typing); scroll.scrollTop = scroll.scrollHeight;
      // aevenRespond is async: it may call the LLM proxy over the network,
      // falling back to local logic if that's unavailable. The typing
      // indicator stays until the reply resolves.
      const started = Date.now();
      let reply;
      try {
        // Pass THIS conversation's own prior messages (excluding the one we
        // just pushed) so Gemini gets the real, active thread — not a guess
        // at "any conversation with messages" from across all chats. The
        // confirm gate lets Aeven's actions ask before deleting anything.
        reply = await aevenRespond(text, convo.messages.slice(0, -1), { confirm: confirmModal });
      } catch {
        reply = { text: "I hit a snag answering that — try again in a moment." };
      }
      // Aeven "thinks" for about a second before answering (never less —
      // an instant local reply still gets the deliberate beat), then types
      // the answer out progressively instead of dropping it in whole.
      const thinkFor = 1000;
      const wait = Math.max(0, thinkFor - (Date.now() - started));
      setTimeout(() => {
        typing.remove();
        // Persist the full reply now (so history/re-renders have it), but
        // render THIS one with a typewriter reveal.
        Convos.push(activeId, { role: "aeven", text: reply.text, blocks: reply.blocks || [] });
        const m = { role: "aeven", text: reply.text, blocks: reply.blocks || [] };
        const el2 = msgEl(m, { onReply });
        // hide the action row until the type-out finishes
        const actions = el2.querySelector(".msg-actions");
        if (actions) actions.style.visibility = "hidden";
        const bubble = el2.querySelector(".msg-bubble");
        scroll.append(el2);
        typeOut(bubble, reply.text, m.blocks, () => {
          if (actions) actions.style.visibility = "";
        }, scroll);
        if (reply.offline) toast("Aeven's daily AI limit is reached — replying in offline mode", "error");
        if (voiceReplyOn) speak(reply.text);
      }, wait);
    };

    sendBtn.addEventListener("click", send);
    input.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } });
    input.addEventListener("input", () => { input.style.height = "44px"; input.style.height = Math.min(input.scrollHeight, 130) + "px"; });

    const lines = GREETING_LINES(firstName());
    // Tappable capability chips — a modern AI-product suggestion grid. Each
    // fills the composer and sends, so the empty state teaches what Aeven does
    // with the student's real data instead of showing a blank box.
    const STARTERS = [
      ["calendar", "Plan my week", "Plan my week around what's due"],
      ["spark", "Break down a task", "Break down my next assignment into steps"],
      ["target", "Quiz me", "Quiz me on my hardest course"],
      ["chart", "What should I do first?", "What should I prioritize today?"],
    ];
    const starterGrid = h("div", { class: "aeven-starters" }, STARTERS.map(([ic, label, prompt]) =>
      h("button", { class: "starter-chip", type: "button", onClick: () => { input.value = prompt; send(); } },
        h("span", { class: "starter-ico", html: icon(ic, 15) }),
        h("span", { class: "starter-label" }, label))));
    const greeting = h("div", { class: "aeven-greeting" },
      h("div", { class: "aeven-orb" }, markEl("beating")),
      h("h1", { class: "aeven-greet-title" }, lines[Math.floor(Math.random() * lines.length)]),
      h("div", { class: "aeven-greet-sub" },
        h("span", { class: "live-dot" }),
        h("span", null, "AEVEN"),
        h("span", { class: "gs-sep" }, "·"),
        h("span", null, "connected to your courses, work & focus data")),
      starterGrid);

    // Voice mode — the full-screen orb conversation (only when speech works)
    const voiceModeBtn = (canListen() && canSpeak())
      ? h("button", { class: "chat-ghost-btn vm-entry", "aria-label": "Enter voice mode", title: "Talk with Aeven — voice mode", onClick: () => openVoiceMode() },
          h("span", { class: "vm-entry-orb" }))
      : null;
    const inputWrap = h("div", { class: "chat-input-wrap" }, h("div", { class: "chat-box" }, input, voiceModeBtn, sendBtn));
    const main = h("div", { class: "aeven-main" }, greeting, scroll, inputWrap);

    el.append(h("div", { class: "aeven-wrap" },
      h("div", { class: "aeven-toolbar" }, historyToggle, newChatBtn), sidePanel,
      main));
    paintConvos(); paintMessages();
    // Hand-off from the Today rail / Notes actions: a prefilled ask that
    // sends itself on arrival, so "Ask Aeven about today…" really asks.
    const prefill = sessionStorage.getItem("aeven:prefill");
    if (prefill) {
      sessionStorage.removeItem("aeven:prefill");
      input.value = prefill;
      setTimeout(send, 120);
    }
    setTimeout(() => input.focus(), 80);
  },
};
