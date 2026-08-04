/* ============================================================================
   Hero rotating word — per-letter "writes itself" reveal.

   The outgoing word erases letter-by-letter (right to left), then the incoming
   word writes itself in letter-by-letter (left to right), with a thin accent
   caret tracking the write position. Letters appear instantly, one after the
   other, so the sequence reads as writing rather than fading in.

   Usage: HeroWord.mount(el, { words, holdMs, letterMs, eraseMs })
   `el` must contain: .hw-word.hw-a, .hw-word.hw-b, .hw-underline (see index.html).
   Reusable/deterministic: swap the `words` array to add or remove rotations.
   ============================================================================ */
(function (global) {
  "use strict";

  function mount(el, opts) {
    if (!el) return null;
    const words = (opts && opts.words) || [];
    if (words.length < 2) return null;

    const o = opts || {};
    const holdMs = o.holdMs || 2000;        // pause on a finished word
    // How long the FIRST word sits before the rotation starts. Deliberately
    // short so the effect is visible on load; `0` starts erasing immediately.
    const firstHoldMs = o.firstHoldMs != null ? o.firstHoldMs : 300;
    const letterMs = o.letterMs || 46;      // per-letter cadence while writing
    const eraseMs = o.eraseMs || 26;        // per-letter cadence while erasing (faster)
    // Each word writes itself in the next colour. Cycled independently of the
    // word list length so the pairing stays even if words are added/removed.
    const colors = o.colors || null;

    const wordA = el.querySelector(".hw-a");
    const wordB = el.querySelector(".hw-b");
    const caret = el.querySelector(".hw-underline");
    if (!wordA || !wordB || !caret) return null;

    const reduced = global.matchMedia && global.matchMedia("(prefers-reduced-motion: reduce)").matches;

    // Takes the slot off its no-JS layout: until this attribute is set the
    // first word sits in the flow so the headline has a width (see 50-nav.css),
    // and from here on both words are absolute and the box is measured below.
    el.setAttribute("data-hw-live", "");

    // The second layer is unused in the per-letter approach: one live span is
    // rebuilt in place. Keep it in the DOM (markup is shared) but inert.
    wordB.style.display = "none";

    // Width of one word in the headline's own face, measured off-screen.
    function measure(word) {
      const probe = document.createElement("span");
      probe.style.cssText = "position:absolute;visibility:hidden;white-space:nowrap;top:0;left:0;pointer-events:none;";
      probe.textContent = word;
      el.appendChild(probe);
      const w = probe.getBoundingClientRect().width;
      el.removeChild(probe);
      return Math.ceil(w);
    }

    // The box tracks the word currently on screen rather than reserving room
    // for the longest one. In a centred headline a fixed box would leave a
    // visible gap after every word shorter than "Confident"; sizing per word
    // keeps the line optically centred throughout. The sentence still never
    // reflows mid-write, because the width is set before the word is drawn.
    let sizedFor = null;
    function sizeTo(word) {
      sizedFor = word;
      el.style.width = measure(word) + "px";
    }
    // Named rather than inline so stop() can actually take it off again.
    const onResize = () => { if (sizedFor) sizeTo(sizedFor); };
    sizeTo(words[0]);
    // The webfont resolves after first paint; measuring in the fallback face
    // under-reserves the box, so re-measure once the real face is in.
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => { if (sizedFor) sizeTo(sizedFor); });
    }
    global.addEventListener("resize", onResize);

    // Build a word as individual letter spans so each can ease in on its own.
    // Letters keep their layout slot at all times (visibility via opacity only),
    // so nothing reflows mid-animation and the caret can measure real offsets.
    function colorAt(i) {
      return colors && colors.length ? colors[i % colors.length] : null;
    }

    function render(word, visibleCount, color) {
      wordA.textContent = "";
      if (color) wordA.style.color = color;
      const frag = document.createDocumentFragment();
      for (let i = 0; i < word.length; i++) {
        const s = document.createElement("span");
        s.className = "hw-l";
        s.textContent = word[i];
        s.style.opacity = i < visibleCount ? "1" : "0";
        frag.appendChild(s);
      }
      wordA.appendChild(frag);
    }

    function letters() { return wordA.querySelectorAll(".hw-l"); }

    // Park the caret just after the last visible letter.
    function moveCaret(count) {
      const ls = letters();
      let x = 0;
      if (count > 0 && ls.length) {
        const last = ls[Math.min(count, ls.length) - 1];
        x = last.offsetLeft + last.offsetWidth;
      }
      caret.style.transform = "translateX(" + x + "px)";
    }

    let index = 0;
    render(words[0], words[0].length, colorAt(0));
    caret.style.width = "1.5px";
    caret.style.opacity = "0";
    if (colorAt(0)) caret.style.background = colorAt(0);

    if (reduced) return { stop() {} }; // one static word, no timers

    let timers = [];
    let stopped = false;
    const wait = (ms) => new Promise((res) => { timers.push(setTimeout(res, ms)); });

    async function cycle() {
      // The first switch runs on load rather than after a full hold: the word
      // is the headline's one moving part, and a 2s pause reads as a static
      // page to anyone who scrolls in that window. A short beat still lets the
      // first word land as words, not as motion mid-read.
      let first = true;
      while (!stopped) {
        await wait(first ? firstHoldMs : holdMs);
        first = false;
        if (stopped) return;

        const current = words[index];
        const next = words[(index + 1) % words.length];

        // caret appears at the end of the current word
        caret.style.transition = "transform 90ms cubic-bezier(0.22, 1, 0.36, 1)";
        moveCaret(current.length);
        caret.style.opacity = "1";
        await wait(160);
        if (stopped) return;

        // erase right-to-left
        for (let n = current.length; n >= 0; n--) {
          if (stopped) return;
          const ls = letters();
          for (let i = 0; i < ls.length; i++) ls[i].style.opacity = i < n ? "1" : "0";
          moveCaret(n);
          await wait(eraseMs);
        }

        // swap in the new word, all letters hidden, then write left-to-right.
        // The colour changes here, while nothing is visible, so the switch is
        // never seen as a flash on already-drawn letters.
        const nextColor = colorAt((index + 1) % words.length);
        render(next, 0, nextColor);
        // Resize the box to the incoming word while every letter is still
        // hidden, so the sentence settles to its new width before anything is
        // drawn into it and the change is never seen as a jump mid-word.
        sizeTo(next);
        if (nextColor) caret.style.background = nextColor;
        moveCaret(0);
        await wait(70);
        if (stopped) return;

        const ls = letters();
        for (let i = 0; i < ls.length; i++) {
          if (stopped) return;
          ls[i].style.opacity = "1";
          moveCaret(i + 1);
          await wait(letterMs);
        }

        // caret lingers a beat, then disappears
        await wait(240);
        if (stopped) return;
        caret.style.opacity = "0";

        index = (index + 1) % words.length;
      }
    }
    cycle();

    return {
      stop() {
        stopped = true;
        timers.forEach(clearTimeout);
        timers = [];
        // Was sizeToLongestWord, a name that stopped existing when the box
        // started tracking the current word instead of the longest one — so
        // stop() threw a ReferenceError before it could remove anything, and
        // the listener stayed on regardless. Both fixed by holding the handle.
        global.removeEventListener("resize", onResize);
      },
    };
  }

  global.HeroWord = { mount };
})(window);
