/** Floating Aeven bubble — a small logo button (bottom-right of the
 *  dashboard) that opens a compact chat popup. You can chat with Aeven and
 *  run actions (add/remove courses & assignments, change due dates, etc.)
 *  right from the homepage. Deletes go through the confirm gate.
 *
 *  Kept ephemeral: the bubble holds its own short in-memory thread; the full
 *  Aeven page remains the place for saved conversations. */
import { S } from "./store.js";
import { h, icon, confirmModal, esc, toast } from "./ui.js";
import { aevenRespond } from "./ai.js";

// Matches the Aeven AI page: the Google 4-color / Gemini-themed mark.
const LOGO = "/assets/brand/mark.svg";

// tiny markdown: **bold**, newlines
function md(t) {
  return esc(t).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/\n/g, "<br>");
}

let thread = []; // {role:'user'|'aeven', text} — in-memory for the session

export function mountAevenBubble() {
  if (document.getElementById("aeven-bubble")) return; // once

  const fab = h("button", { id: "aeven-bubble", class: "aeven-fab", title: "Ask Aeven", "aria-label": "Ask Aeven" },
    h("img", { src: LOGO, alt: "", class: "aeven-fab-mark" }));

  const scroll = h("div", { class: "abub-scroll" });
  const input = h("textarea", { class: "abub-input", rows: 1, placeholder: "Ask Aeven, or “add a course…”" });
  const sendBtn = h("button", { class: "abub-send", "aria-label": "Send", html: icon("send", 16) });

  const panel = h("div", { id: "aeven-bubble-panel", class: "abub-panel" },
    h("div", { class: "abub-head" },
      h("div", { class: "abub-head-id" },
        h("img", { src: LOGO, alt: "", class: "abub-head-mark" }),
        h("div", null,
          h("div", { class: "abub-head-name" }, "Aeven"),
          h("div", { class: "abub-head-sub" }, "Ask, add, or change anything"))),
      h("div", { class: "abub-head-actions" },
        h("button", { class: "abub-icon", title: "Open full chat", html: icon("message", 15), onClick: () => { close(); location.hash = "#/aeven"; } }),
        h("button", { class: "abub-icon", title: "Close", html: icon("x", 15), onClick: () => close() }))),
    scroll,
    h("div", { class: "abub-inputwrap" }, input, sendBtn));

  const paint = () => {
    scroll.innerHTML = "";
    if (!thread.length) {
      scroll.append(h("div", { class: "abub-empty" },
        h("p", { class: "abub-empty-title" }, `Hey ${(S.profile.name || "there").split(" ")[0]}`),
        h("p", { class: "abub-empty-sub" }, "Try “add a course Chemistry”, “new assignment lab report due Friday”, or ask me anything."),
        h("div", { class: "abub-chips" },
          ...["Add a course", "What's due soon?", "Plan my week"].map((s) =>
            h("button", { class: "abub-chip", onClick: () => { input.value = s; send(); } }, s)))));
      return;
    }
    thread.forEach((m) => {
      const b = h("div", { class: `abub-msg ${m.role}` });
      if (m.role === "aeven") b.append(h("img", { src: LOGO, alt: "", class: "abub-msg-mark" }));
      const bubble = h("div", { class: "abub-bubble" });
      bubble.innerHTML = md(m.text || "");
      b.append(bubble);
      scroll.append(b);
    });
    scroll.scrollTop = scroll.scrollHeight;
  };

  let busy = false;
  const send = async () => {
    const text = input.value.trim();
    if (!text || busy) return;
    busy = true;
    thread.push({ role: "user", text });
    input.value = ""; input.style.height = "auto";
    paint();

    const typing = h("div", { class: "abub-msg aeven" },
      h("img", { src: LOGO, alt: "", class: "abub-msg-mark beating" }),
      h("div", { class: "abub-bubble" }, h("span", { class: "typing" }, h("i"), h("i"), h("i"))));
    scroll.append(typing); scroll.scrollTop = scroll.scrollHeight;

    let reply;
    try {
      reply = await aevenRespond(text, thread.slice(0, -1), { confirm: confirmModal });
    } catch {
      reply = { text: "I hit a snag — try again in a moment." };
    }
    typing.remove();
    thread.push({ role: "aeven", text: reply.text });
    paint();
    /* `offline` now covers every reason the model was unreachable, not just a
       quota hit, so the message has to match the actual cause — telling a
       student their "daily limit is reached" when the API key was never
       configured sends them off waiting for a reset that will never come. */
    if (reply.offline) {
      toast(
        reply.quota
          ? "Aeven's daily AI limit is reached — offline mode"
          : "Aeven's full AI is unreachable — offline mode",
        "error"
      );
    }
    // If Aeven changed data, refresh whatever's behind the bubble.
    if (reply.didAct) window.dispatchEvent(new Event("aeven:refresh"));
    busy = false;
  };

  sendBtn.addEventListener("click", send);
  input.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } });
  input.addEventListener("input", () => { input.style.height = "auto"; input.style.height = Math.min(input.scrollHeight, 96) + "px"; });

  const open = () => {
    panel.classList.add("on"); fab.classList.add("open");
    paint();
    setTimeout(() => input.focus(), 60);
  };
  const close = () => { panel.classList.remove("on"); fab.classList.remove("open"); };
  const toggle = () => (panel.classList.contains("on") ? close() : open());
  fab.addEventListener("click", toggle);

  document.body.append(fab, panel);
}

/** Remove the bubble (called when navigating away from the dashboard). */
export function unmountAevenBubble() {
  document.getElementById("aeven-bubble")?.remove();
  document.getElementById("aeven-bubble-panel")?.remove();
}
