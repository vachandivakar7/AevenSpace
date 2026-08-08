/* Demo 01 — the Aeven conversation.
 *
 * Replays one exchange on a loop: the mark resolves, the greeting settles in
 * word by word, a question types itself, and the answer streams back.
 *
 * Ported from a standalone prototype. Three things differ, all so it behaves
 * as part of a long marketing page rather than as a page of its own:
 *
 *   · It is gated on visibility. The prototype started on load and looped
 *     forever; here it sits well below the fold, so an IntersectionObserver
 *     starts it when it is actually on screen and halts it when it is not.
 *     A demo animating to nobody is just battery.
 *   · Clicking does not restart it. On a full-screen prototype that is a nice
 *     touch; inside a page it means a stray tap silently resets what someone
 *     was reading.
 *   · The abort token is checked after every await, so a halt takes effect
 *     immediately rather than after the current timeline finishes.
 */
(function () {
  "use strict";

  var stage = document.getElementById("aeven-demo");
  if (!stage) return;

  var CONFIG = {
    name: "Sam",
    prompt: "hey aeven im having trouble understanding the pythagorean theorem, can you explain it to me?",
    reply: "no stress, {name}. the pythagorean theorem is actually pretty simple once you get it. it's a² + b² = c², where a and b are the lengths of the two shorter sides of a right triangle, and c is the length of the hypotenuse (the longest side). think of it like a puzzle piece that helps you figure out the missing side of a triangle 📐",
    typeSpeed: 30,
    streamSpeed: 52,
    holdEnd: 4600
  };

  var q = function (sel) { return stage.querySelector(sel); };
  var hero = q(".ad-hero"), headline = q(".ad-headline"), composer = q(".ad-composer"),
      ghost = q(".ad-ghost"), typed = q(".ad-typed"), caret = q(".ad-caret"),
      pip = q(".ad-pip"), send = q(".ad-send"),
      bubble = q(".ad-bubble"), reply = q(".ad-reply"), replyText = q(".ad-reply p");

  var REDUCE = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  var greeting = "Alright " + CONFIG.name + ", what's the plan?";
  var replyCopy = CONFIG.reply.replace("{name}", CONFIG.name.toLowerCase());

  function splitInto(el, text, cls) {
    el.textContent = "";
    var parts = text.split(" ");
    var out = [];
    parts.forEach(function (w, i) {
      var s = document.createElement("span");
      s.className = cls;
      s.textContent = w;
      el.appendChild(s);
      if (i < parts.length - 1) el.appendChild(document.createTextNode(" "));
      out.push(s);
    });
    return out;
  }

  var words = splitInto(headline, greeting, "ad-w");
  var replyWords = splitInto(replyText, replyCopy, "ad-w");

  /* The composer rests centred under the greeting, then docks to the bottom
     once the conversation starts. Measuring beats hard-coding: the distance
     depends on the stage's height, which is an aspect-ratio of its column. */
  var DY = 0;
  function measure() {
    var wasCentered = composer.classList.contains("is-centered");
    composer.style.setProperty("--ad-dy", "0px");
    composer.classList.remove("is-centered");
    var r = composer.getBoundingClientRect();
    var dockedCenter = r.top + r.height / 2;
    var restCenter = stage.getBoundingClientRect().top + stage.clientHeight * 0.635;
    DY = Math.round(restCenter - dockedCenter);
    if (wasCentered) composer.classList.add("is-centered");
    composer.style.setProperty("--ad-dy", DY + "px");
  }

  var resizeTimer;
  window.addEventListener("resize", function () {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () {
      measure();
      if (!docked) composer.style.setProperty("--ad-dy", DY + "px");
    }, 140);
  }, { passive: true });

  var docked = false;
  var runId = 0;

  function wait(ms) {
    var id = runId;
    return new Promise(function (res, rej) {
      setTimeout(function () { id === runId ? res() : rej("abort"); }, ms);
    });
  }

  function reset() {
    docked = false;
    hero.classList.remove("is-gone", "is-lit");
    words.forEach(function (w) { w.classList.remove("is-in"); });
    composer.classList.remove("is-in");
    composer.classList.add("is-centered");
    composer.style.setProperty("--ad-dy", DY + "px");
    ghost.classList.remove("is-hidden");
    typed.textContent = "";
    caret.classList.remove("is-on");
    pip.classList.remove("is-live");
    send.classList.remove("is-pressed", "is-fired");
    bubble.classList.remove("is-in");
    bubble.textContent = CONFIG.prompt;
    reply.classList.remove("is-in", "is-thinking");
    replyWords.forEach(function (w) { w.classList.remove("is-in"); });
    void stage.offsetWidth;
  }

  /* Typing rhythm: spaces and punctuation get a longer beat, everything else
     is jittered, so it reads as a person rather than a metronome. */
  function pause(ch) {
    var j = CONFIG.typeSpeed;
    if (ch === " ") return j * 1.7;
    if (",.?".indexOf(ch) > -1) return j * 5;
    return j * (0.6 + Math.random() * 0.9);
  }

  function staticState() {
    reset();
    hero.classList.add("is-gone");
    composer.classList.remove("is-centered");
    composer.classList.add("is-in");
    composer.style.setProperty("--ad-dy", "0px");
    bubble.classList.add("is-in");
    reply.classList.add("is-in");
    replyWords.forEach(function (w) { w.classList.add("is-in"); });
  }

  function play() {
    var id = ++runId;
    var alive = function () { return id === runId; };
    reset();

    (async function () {
      try {
        await wait(500);
        if (!alive()) return;

        hero.classList.add("is-lit");
        await wait(620);

        words.forEach(function (w, i) {
          setTimeout(function () { if (alive()) w.classList.add("is-in"); }, i * 78);
        });
        await wait(words.length * 78 + 340);

        composer.classList.add("is-in");
        await wait(620);

        caret.classList.add("is-on");
        pip.classList.add("is-live");
        await wait(520);
        ghost.classList.add("is-hidden");

        for (var i2 = 0; i2 < CONFIG.prompt.length; i2++) {
          typed.textContent += CONFIG.prompt[i2];
          await wait(pause(CONFIG.prompt[i2]));
        }
        await wait(420);

        send.classList.add("is-pressed");
        await wait(120);
        send.classList.remove("is-pressed");
        send.classList.add("is-fired");
        caret.classList.remove("is-on");

        hero.classList.add("is-gone");
        docked = true;
        composer.classList.remove("is-centered");
        composer.style.setProperty("--ad-dy", "0px");
        typed.textContent = "";
        await wait(180);
        ghost.classList.remove("is-hidden");
        bubble.classList.add("is-in");
        await wait(300);
        send.classList.remove("is-fired");

        reply.classList.add("is-in", "is-thinking");
        await wait(1000);
        reply.classList.remove("is-thinking");

        replyWords.forEach(function (w, i3) {
          setTimeout(function () { if (alive()) w.classList.add("is-in"); }, i3 * CONFIG.streamSpeed);
        });
        await wait(replyWords.length * CONFIG.streamSpeed + 400);

        await wait(CONFIG.holdEnd);
        if (alive()) play();
      } catch (e) {
        /* aborted — a newer run owns the stage, or the demo scrolled away */
      }
    })();
  }

  function halt() { runId++; }

  if (REDUCE) { staticState(); return; }

  measure();
  // measure again once fonts have settled: the composer's height depends on
  // the line-box of a webfont that may not have loaded on first paint.
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(measure);

  if (!("IntersectionObserver" in window)) { play(); return; }
  var io = new IntersectionObserver(function (entries) {
    entries.forEach(function (e) {
      if (e.isIntersecting) { measure(); play(); }
      else halt();
    });
  }, { threshold: 0.35 });
  io.observe(stage);
})();
