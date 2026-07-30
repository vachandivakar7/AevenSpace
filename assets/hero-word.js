/* ============================================================================
   Hero rotating word — "underline sweep" reveal.
   A thin accent underline grows under the current word, then keeps sweeping
   rightward: the same moving edge wipes the outgoing word away (via clip-path)
   while revealing the incoming word behind it. No typing, no bounce, no blur —
   one eased progress value drives everything each frame.

   Usage: HeroWord.mount(el, { words, holdMs, sweepMs, settleMs, easing })
   `el` must contain: .hw-word.hw-a, .hw-word.hw-b, .hw-underline (see index.html).
   Reusable/deterministic: swap the `words` array to add or remove rotations.
   ============================================================================ */
(function (global) {
  "use strict";

  // matches CSS: cubic-bezier(0.22, 1, 0.36, 1)
  function cubicBezier(p1x, p1y, p2x, p2y) {
    function sampleCurveX(t) {
      const cx = 3 * p1x, bx = 3 * (p2x - p1x) - cx, ax = 1 - cx - bx;
      return ((ax * t + bx) * t + cx) * t;
    }
    function sampleCurveY(t) {
      const cy = 3 * p1y, by = 3 * (p2y - p1y) - cy, ay = 1 - cy - by;
      return ((ay * t + by) * t + cy) * t;
    }
    function solveCurveX(x) {
      let t = x;
      for (let i = 0; i < 8; i++) {
        const cx = 3 * p1x, bx = 3 * (p2x - p1x) - cx, ax = 1 - cx - bx;
        const x2 = ((ax * t + bx) * t + cx) * t - x;
        if (Math.abs(x2) < 1e-6) return t;
        const dx = (3 * ax * t + 2 * bx) * t + cx;
        if (Math.abs(dx) < 1e-6) break;
        t -= x2 / dx;
      }
      return t;
    }
    return function (x) {
      if (x <= 0) return 0;
      if (x >= 1) return 1;
      return sampleCurveY(solveCurveX(x));
    };
  }

  function mount(el, opts) {
    if (!el) return null;
    const words = (opts && opts.words) || [];
    if (words.length < 2) return null;

    const holdMs = (opts && opts.holdMs) || 2000; // 1.8–2.2s pause between words
    const sweepMs = (opts && opts.sweepMs) || 400; // 350–450ms total transition
    const settleMs = (opts && opts.settleMs) || 320; // underline fade-out after reveal
    const ease = cubicBezier(0.22, 1, 0.36, 1);

    const wordA = el.querySelector(".hw-a");
    const wordB = el.querySelector(".hw-b");
    const underline = el.querySelector(".hw-underline");
    if (!wordA || !wordB || !underline) return null;

    const reduced = global.matchMedia && global.matchMedia("(prefers-reduced-motion: reduce)").matches;

    // Reserve the box's width to the longest word so the sentence never
    // reflows or shifts baseline/width as words change.
    function sizeToLongestWord() {
      // Probe lives inside .hw itself so it inherits the exact font, size and
      // letter-spacing cascade of the headline — measuring anywhere else
      // (e.g. body) picks up the wrong font stack and under-reserves width.
      const probe = document.createElement("span");
      probe.style.cssText = "position:absolute;visibility:hidden;white-space:nowrap;top:0;left:0;pointer-events:none;";
      el.appendChild(probe);
      let max = 0;
      words.forEach((w) => { probe.textContent = w; max = Math.max(max, probe.getBoundingClientRect().width); });
      el.removeChild(probe);
      el.style.width = Math.ceil(max) + "px";
    }
    sizeToLongestWord();
    // The display webfont usually resolves after first paint; measuring in the
    // fallback face under-reserves the box and the sentence would reflow once
    // Caprasimo swaps in. Re-measure as soon as fonts are ready.
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(sizeToLongestWord);
    global.addEventListener("resize", sizeToLongestWord);

    let index = 0;
    wordA.textContent = words[0];
    wordA.style.clipPath = "inset(0 0 0 0)";
    wordB.style.clipPath = "inset(0 100% 0 0)";

    if (reduced) return { stop() {} }; // static single word, no animation/timers

    let front = wordA, back = wordB; // front = fully visible now, back = queued next
    let timer = null, raf = null, stopped = false;

    function sweepTo(nextWord) {
      back.textContent = nextWord;
      back.style.clipPath = "inset(0 100% 0 0)";
      underline.style.transition = "none";
      underline.style.opacity = "1";
      underline.style.width = "0%";
      // force layout so the next width write animates rather than jumping
      // (reflow is intentional/one-off here, not per-frame)
      // eslint-disable-next-line no-unused-expressions
      underline.offsetWidth;

      const start = performance.now();
      const growMs = sweepMs * 0.55;  // underline reaches full width
      const wipeMs = sweepMs * 0.45;  // then the wipe/reveal finishes
      const total = growMs + wipeMs;

      function frame(now) {
        if (stopped) return;
        const t = Math.min(1, (now - start) / total);
        const eased = ease(t);

        if (now - start <= growMs) {
          // phase 1: underline grows under the still-fully-visible current word
          const p = ease(Math.min(1, (now - start) / growMs));
          underline.style.width = (p * 100).toFixed(2) + "%";
        } else {
          // phase 2: underline (now full-width) keeps acting as the wipe edge;
          // front clips away left-to-right, back reveals along the same edge
          underline.style.width = "100%";
          const p = ease(Math.min(1, (now - start - growMs) / wipeMs));
          const pct = (p * 100).toFixed(2) + "%";
          front.style.clipPath = "inset(0 0 0 " + pct + ")";
          back.style.clipPath = "inset(0 " + (100 - p * 100).toFixed(2) + "% 0 0)";
        }

        if (t < 1) {
          raf = requestAnimationFrame(frame);
        } else {
          front.style.clipPath = "inset(0 100% 0 0)"; // old word fully wiped
          back.style.clipPath = "inset(0 0 0 0)";       // new word fully shown
          el.classList.add("is-settling");
          underline.style.transition = "opacity " + settleMs + "ms cubic-bezier(0.22, 1, 0.36, 1)";
          underline.style.opacity = "0";
          setTimeout(() => { el.classList.remove("is-settling"); }, settleMs);

          const tmp = front; front = back; back = tmp; // swap roles for next cycle
          schedule();
        }
      }
      raf = requestAnimationFrame(frame);
    }

    function schedule() {
      timer = setTimeout(() => {
        index = (index + 1) % words.length;
        sweepTo(words[index]);
      }, holdMs);
    }
    schedule();

    return {
      stop() {
        stopped = true;
        if (timer) clearTimeout(timer);
        if (raf) cancelAnimationFrame(raf);
        global.removeEventListener("resize", sizeToLongestWord);
      },
    };
  }

  global.HeroWord = { mount };
})(window);
