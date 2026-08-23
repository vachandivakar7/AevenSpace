/** Aeven Voice Mode — a full-screen conversational experience centred on a
 *  living orb. The orb is canvas-rendered: a soft blob whose silhouette,
 *  colors, glow and motion respond to real audio — the user's microphone
 *  while listening, Aeven's actual speech output while speaking — with a calm
 *  internal swirl while thinking and a gentle breathing float when idle.
 *
 *  Palette: Organic's terracotta/sage duo (the Aeven AI mark's two ring
 *  colors), softened and blended. States are also announced in text
 *  (+ colored dot) so the experience stays accessible, and reduced-motion
 *  users get a serene, near-still orb with full functionality. */
import { h, icon, confirmModal } from "./ui.js";
import { S } from "./store.js";
import { aevenRespond } from "./ai.js";
import {
  canListen, startListening, stopListening, speak, stopSpeaking,
  enableOutputAnalysis, disableOutputAnalysis, getOutputAnalyser,
} from "./voice.js";

/* Organic-brand hues: terracotta + sage, in two shades each */
const HUES = [[198, 113, 57], [122, 138, 94], [214, 145, 95], [93, 107, 69]];
const STATE_TINT = { idle: "184,168,140", listening: "198,113,57", thinking: "214,145,95", speaking: "122,138,94", muted: "150,150,150", error: "196,90,74" };
const STATE_LABEL = { idle: "Tap the orb to talk", listening: "Listening…", thinking: "Thinking…", speaking: "Speaking", muted: "Muted — tap the mic to resume", error: "Didn't catch that — tap the orb to retry" };

let vm = null; // singleton session

export function openVoiceMode() {
  if (vm) return;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches || S.settings.reduceMotion;

  /* ── DOM ── */
  const canvas = h("canvas", { class: "vm-canvas", "aria-hidden": "true" });
  const markBadge = h("div", { class: "vm-mark", "aria-hidden": "true" },
    h("span", { class: "am2-rings", html: '<svg viewBox="0 0 48 48"><circle cx="16.5" cy="24" r="14.5" fill="none" stroke="#c67139" stroke-width="2.5"/><circle cx="31.5" cy="24" r="14.5" fill="none" stroke="#7a8a5e" stroke-width="2.5"/></svg>' }),
    h("span", { class: "am2-spark", html: icon("spark", 11) }));
  const statusDot = h("span", { class: "vm-dot" });
  const statusEl = h("div", { class: "vm-status", "aria-live": "polite" }, markBadge, statusDot, h("span", { class: "vm-status-text" }, STATE_LABEL.idle));
  const lineEl = h("div", { class: "vm-line" }); // transcript / reply snippet
  const muteBtn = h("button", { class: "vm-btn", "aria-label": "Mute microphone", title: "Mute microphone", html: icon("mic", 19) });
  const closeBtn = h("button", { class: "vm-btn vm-close", "aria-label": "Exit voice mode", title: "Exit voice mode", html: icon("x", 19) });
  const root = h("div", { class: "vm-overlay", role: "dialog", "aria-label": "Aeven voice mode" },
    h("div", { class: "vm-bg", "aria-hidden": "true" }),
    h("div", { class: "vm-stage" }, canvas),
    statusEl, lineEl,
    h("div", { class: "vm-controls" }, muteBtn, closeBtn));
  document.body.append(root);
  requestAnimationFrame(() => root.classList.add("on"));

  /* ── session state ── */
  vm = {
    state: "idle", muted: false, closed: false,
    raf: 0, t: 0, level: 0, // smoothed 0..1 amplitude driving the orb
    thread: [], // {role:'user'|'aeven', text}
    micStream: null, micAnalyser: null, micCtx: null,
    micError: null, // getUserMedia rejection name, when the mic is unavailable
  };
  const buf = new Uint8Array(256);

  const setState = (s, msg) => {
    if (vm.closed) return;
    vm.state = s;
    statusEl.querySelector(".vm-status-text").textContent = msg || STATE_LABEL[vm.muted && s === "idle" ? "muted" : s];
    statusDot.style.background = `rgb(${STATE_TINT[s]})`;
    statusDot.style.boxShadow = `0 0 10px rgba(${STATE_TINT[s]},0.8)`;
    root.dataset.state = s;
  };
  const setLine = (text, who) => {
    lineEl.textContent = text || "";
    lineEl.className = "vm-line" + (who ? ` ${who}` : "") + (text ? " show" : "");
  };

  /* ── microphone amplitude (analysis only — recognition is separate) ── */
  (async () => {
    try {
      vm.micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      vm.micCtx = new (window.AudioContext || window.webkitAudioContext)();
      const src = vm.micCtx.createMediaStreamSource(vm.micStream);
      vm.micAnalyser = vm.micCtx.createAnalyser();
      vm.micAnalyser.fftSize = 512;
      vm.micAnalyser.smoothingTimeConstant = 0.7;
      src.connect(vm.micAnalyser); // analysis only — never to speakers
    } catch (err) {
      /* The orb can fall back to synthetic motion, so this is not fatal on its
         own — but it is the single best predictor of why recognition is about
         to fail, and swallowing it silently meant a denied mic produced two
         separate invisible failures and one misleading label ("Didn't catch
         that"). NotAllowedError is the student having blocked the mic, which no
         amount of retrying the orb will fix, so it is worth saying plainly. */
      vm.micError = err?.name || "unknown";
      console.warn("[VoiceMode] microphone unavailable:", vm.micError, err?.message || "");
      if (!vm.closed && (err?.name === "NotAllowedError" || err?.name === "SecurityError")) {
        setState("error", "Microphone is blocked — allow mic access in your browser's site settings.");
      }
    }
  })();
  enableOutputAnalysis(); // Aeven's speech drives the orb too

  const readLevel = (analyser) => {
    if (!analyser) return 0;
    analyser.getByteTimeDomainData(buf);
    let sum = 0;
    for (let i = 0; i < buf.length; i++) { const v = (buf[i] - 128) / 128; sum += v * v; }
    return Math.min(1, Math.sqrt(sum / buf.length) * 3.2);
  };

  /* ── conversation loop ── */
  const listen = () => {
    if (vm.closed || vm.muted) return;
    setState("listening");
    setLine("");
    const ok = startListening({
      onResult: (text) => { if (!vm.closed) handleUtterance(text); },
      /* Surface the REASON. startListening() hands us a specific message —
         "check microphone permissions", "Voice input error: not-allowed",
         "isn't supported in this browser" — and this callback used to discard
         the argument entirely, collapsing every distinct failure into the same
         "Didn't catch that", which reads as "Aeven misheard you" no matter what
         actually went wrong. A denied mic permission and a network drop are not
         the same problem and must not look the same. Logged too, because the
         label is one line and some of these want the console. */
      onError: (msg) => {
        if (vm.closed || vm.state !== "listening") return;
        console.warn("[VoiceMode] speech recognition:", msg || "(no detail)");
        setState("error", msg || undefined);
      },
      onEnd: () => { if (!vm.closed && vm.state === "listening") setState("idle"); }, // ended with no final text
    });
    if (!ok && vm.state === "listening") setState("error", canListen() ? undefined : "Voice input isn't supported in this browser");
  };

  async function handleUtterance(text) {
    setLine(`“${text}”`, "user");
    setState("thinking");
    vm.thread.push({ role: "user", text });
    let reply;
    /* Deletes still go through a real confirm dialog here, exactly as they do
       in the chat bubble. This used to pass `async () => true`, which made
       voice the ONE path where "delete Calculus" executed unprompted — and
       deleting a course takes its assignments with it, permanently. That the
       student cannot see the screen mid-utterance is an argument for a
       confirmation step, not against one.

       Speech is stopped first so Aeven is not talking over its own dialog, and
       the orb is parked in `thinking` while the student decides. */
    const voiceConfirm = async (title, message) => {
      stopSpeaking();
      setState("thinking");
      return confirmModal(title, message);
    };
    try { reply = await aevenRespond(text, vm.thread.slice(0, -1), { confirm: voiceConfirm, voice: true }); }
    catch { reply = { text: "Sorry — I lost my train of thought. Try that again?" }; }
    if (vm.closed) return;
    vm.thread.push({ role: "aeven", text: reply.text });
    setState("speaking");
    /* The offline reply is written for a chat bubble — markdown emphasis, a
       bulleted menu of commands, a blank line. Spoken verbatim that is a
       mouthful of asterisks. Voice gets a single plain sentence instead, and
       the dot turns amber via the status line so the degraded state is visible
       as well as audible. */
    const spokenText = reply.offline
      ? "My full AI isn't reachable right now, so I'm on offline mode. I can still plan your week, break something down, or quiz you."
      : reply.text;
    setLine(spokenText.length > 300 ? spokenText.slice(0, 297) + "…" : spokenText, "aeven");
    const spoke = speak(spokenText, { onEnd: () => { if (!vm.closed) { setLine(""); vm.muted ? setState("idle") : listen(); } } });
    if (!spoke) { setState("idle"); }
  }

  /* orb tap: idle/error → listen · listening → commit · speaking → interrupt */
  canvas.parentElement.addEventListener("click", () => {
    if (vm.state === "idle" || vm.state === "error") { vm.muted = false; syncMuteBtn(); listen(); }
    else if (vm.state === "listening") stopListening();
    else if (vm.state === "speaking") { stopSpeaking(); listen(); }
  });

  const syncMuteBtn = () => {
    muteBtn.innerHTML = icon(vm.muted ? "micOff" : "mic", 19);
    muteBtn.classList.toggle("muted", vm.muted);
    muteBtn.setAttribute("aria-label", vm.muted ? "Unmute microphone" : "Mute microphone");
    if (vm.micStream) vm.micStream.getAudioTracks().forEach((t) => (t.enabled = !vm.muted));
  };
  muteBtn.addEventListener("click", () => {
    vm.muted = !vm.muted;
    syncMuteBtn();
    if (vm.muted) { stopListening(); if (vm.state === "listening") setState("idle", STATE_LABEL.muted); }
    else if (vm.state === "idle") listen();
  });

  const close = () => {
    if (vm.closed) return;
    vm.closed = true;
    cancelAnimationFrame(vm.raf);
    stopListening(); stopSpeaking(); disableOutputAnalysis();
    vm.micStream?.getTracks().forEach((t) => t.stop());
    vm.micCtx?.close?.().catch?.(() => {});
    document.removeEventListener("keydown", onKey);
    root.classList.remove("on");
    setTimeout(() => root.remove(), 480);
    vm = null;
  };
  const onKey = (e) => { if (e.key === "Escape") close(); };
  document.addEventListener("keydown", onKey);
  closeBtn.addEventListener("click", close);

  /* ══════════ THE ORB (canvas) ══════════ */
  const ctx = canvas.getContext("2d");
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  // Responsive stage: 460px on desktop, but never wider than the viewport
  // (with room for side padding) — phones would otherwise get an overflowing,
  // oversized canvas that also wastes GPU work and causes visible lag.
  const SIZE = Math.min(460, window.innerWidth - 64, window.innerHeight * 0.5);
  canvas.width = SIZE * dpr; canvas.height = SIZE * dpr;
  canvas.style.width = canvas.style.height = SIZE + "px";
  ctx.scale(dpr, dpr);
  const CX = SIZE / 2, CY = SIZE / 2, R0 = SIZE * 0.235; // proportional radius, was fixed 108 on the old 460 stage

  // particles: slow orbiting motes of the brand hues
  const parts = Array.from({ length: 14 }, (_, i) => ({
    a: Math.random() * Math.PI * 2, r: R0 * (0.45 + Math.random() * 0.9),
    sp: 0.1 + Math.random() * 0.25, sz: 1 + Math.random() * 2.2,
    hue: HUES[i % 4], ph: Math.random() * Math.PI * 2,
  }));
  const rings = []; // expanding voice rings {r, a}
  let lastRing = 0;
  // per-state motion targets, all lerped so transitions are seamless
  const P = { scale: 1, wobble: 0.014, glow: 0.4, swirl: 1, tint: STATE_TINT.idle.split(",").map(Number) };
  const lerp = (a, b, k) => a + (b - a) * k;

  const draw = (now) => {
    if (vm?.closed) return;
    vm.raf = requestAnimationFrame(draw);
    const t = (vm.t = now / 1000);

    /* live amplitude: mic while listening, speech output while speaking */
    let target = 0;
    if (vm.state === "listening") target = readLevel(vm.micAnalyser);
    else if (vm.state === "speaking") {
      const a = getOutputAnalyser();
      target = a ? readLevel(a) : 0.3 + 0.22 * Math.abs(Math.sin(t * 6.3) * Math.sin(t * 2.1)); // browser-TTS fallback pulse
    }
    vm.level = lerp(vm.level, target, target > vm.level ? 0.3 : 0.07); // fast attack, slow release
    const L = vm.level;

    /* state motion targets */
    const st = vm.state;
    const k = 0.055; // easing between states
    P.scale = lerp(P.scale, st === "thinking" ? 0.965 : 1 + (st === "listening" ? 0.15 : st === "speaking" ? 0.2 : 0) * L, k);
    P.wobble = lerp(P.wobble, reduced ? 0 : st === "listening" ? 0.02 + 0.05 * L : st === "speaking" ? 0.018 + 0.045 * L : st === "thinking" ? 0.016 : 0.012, k);
    P.glow = lerp(P.glow, (vm.muted && st === "idle") ? 0.18 : st === "listening" ? 0.5 + 0.45 * L : st === "speaking" ? 0.55 + 0.4 * L : st === "thinking" ? 0.5 : 0.35, k);
    P.swirl = lerp(P.swirl, st === "thinking" ? 3.1 : st === "speaking" ? 1.6 : 1, k);
    const tintT = STATE_TINT[st === "idle" && vm.muted ? "muted" : st].split(",").map(Number);
    for (let i = 0; i < 3; i++) P.tint[i] = lerp(P.tint[i], tintT[i], k);

    ctx.clearRect(0, 0, SIZE, SIZE);
    const floatY = reduced ? 0 : Math.sin(t * 0.55) * 6 + Math.sin(t * 0.23) * 3;
    const cy = CY + floatY;
    const R = R0 * P.scale;

    /* ambient glow (soft, state-tinted, breathing) */
    const breathe = reduced ? 1 : 1 + 0.06 * Math.sin(t * 0.9);
    const glowR = R * 2.1 * breathe;
    const glow = ctx.createRadialGradient(CX, cy, R * 0.4, CX, cy, glowR);
    glow.addColorStop(0, `rgba(${P.tint.map(Math.round)},${0.22 * P.glow})`);
    glow.addColorStop(0.55, `rgba(${P.tint.map(Math.round)},${0.1 * P.glow})`);
    glow.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, SIZE, SIZE);

    /* expanding voice rings while speaking */
    if (!reduced && st === "speaking" && L > 0.32 && t - lastRing > 0.55) { rings.push({ r: R * 1.02, a: 0.32 }); lastRing = t; }
    for (let i = rings.length - 1; i >= 0; i--) {
      const g = rings[i];
      g.r += 1.35; g.a *= 0.965;
      if (g.a < 0.015) { rings.splice(i, 1); continue; }
      ctx.beginPath(); ctx.arc(CX, cy, g.r, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(${P.tint.map(Math.round)},${g.a})`;
      ctx.lineWidth = 1.4; ctx.stroke();
    }

    /* organic silhouette: radius modulated by drifting sine harmonics */
    const blob = () => {
      ctx.beginPath();
      for (let i = 0; i <= 72; i++) {
        const th = (i / 72) * Math.PI * 2;
        const w = 1 + P.wobble * (Math.sin(3 * th + t * 1.1) * 0.55 + Math.sin(5 * th - t * 0.8) * 0.3 + Math.sin(8 * th + t * 1.7) * 0.15);
        const r = R * w;
        const x = CX + Math.cos(th) * r, y = cy + Math.sin(th) * r * 0.985;
        i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
      }
      ctx.closePath();
    };

    ctx.save();
    blob(); ctx.clip();
    /* base volume: light core falling to a deeper edge */
    const base = ctx.createRadialGradient(CX - R * 0.25, cy - R * 0.32, R * 0.1, CX, cy, R * 1.05);
    base.addColorStop(0, "rgba(255,255,255,0.95)");
    base.addColorStop(0.45, "rgba(245,234,216,0.9)");
    base.addColorStop(1, "rgba(224,205,176,0.95)");
    ctx.fillStyle = base; ctx.fillRect(CX - R * 1.2, cy - R * 1.2, R * 2.4, R * 2.4);
    /* four brand-color plumes drifting inside (soft, blurred, blended) */
    const sat = vm.muted && st === "idle" ? 0.35 : 1;
    HUES.forEach((hue, i) => {
      const ph = t * 0.32 * P.swirl + (i * Math.PI) / 2;
      const bx = CX + Math.cos(ph) * R * 0.42;
      const by = cy + Math.sin(ph * 1.18 + i) * R * 0.42;
      const br = R * (0.62 + 0.12 * Math.sin(t * 0.7 + i * 2));
      const g = ctx.createRadialGradient(bx, by, 0, bx, by, br);
      g.addColorStop(0, `rgba(${hue},${0.5 * sat})`);
      g.addColorStop(1, `rgba(${hue},0)`);
      ctx.fillStyle = g;
      ctx.fillRect(CX - R * 1.2, cy - R * 1.2, R * 2.4, R * 2.4);
    });
    /* inner particle circulation (thinking = visible energy) */
    if (!reduced) {
      parts.forEach((p) => {
        p.a += p.sp * P.swirl * 0.016;
        const pr = p.r * P.scale * (0.92 + 0.08 * Math.sin(t * 0.9 + p.ph));
        const px = CX + Math.cos(p.a) * pr * 0.72, py = cy + Math.sin(p.a) * pr * 0.6;
        ctx.beginPath(); ctx.arc(px, py, p.sz, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(255,255,255,${0.16 + 0.14 * Math.sin(t * 1.4 + p.ph)})`;
        ctx.fill();
      });
    }
    /* depth: soft shade toward the lower rim, then a specular kiss up top */
    const shade = ctx.createRadialGradient(CX + R * 0.3, cy + R * 0.45, R * 0.2, CX, cy, R * 1.08);
    shade.addColorStop(0, "rgba(60,48,32,0.16)");
    shade.addColorStop(0.6, "rgba(60,48,32,0.05)");
    shade.addColorStop(1, "rgba(60,48,32,0)");
    ctx.fillStyle = shade; ctx.fillRect(CX - R * 1.2, cy - R * 1.2, R * 2.4, R * 2.4);
    const spec = ctx.createRadialGradient(CX - R * 0.34, cy - R * 0.48, 0, CX - R * 0.34, cy - R * 0.48, R * 0.55);
    spec.addColorStop(0, "rgba(255,255,255,0.5)");
    spec.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = spec; ctx.fillRect(CX - R * 1.2, cy - R * 1.2, R * 2.4, R * 2.4);
    ctx.restore();

    /* crisp rim + faint drop shadow beneath (grounds the float) */
    blob();
    ctx.strokeStyle = `rgba(${P.tint.map(Math.round)},0.25)`;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(CX, CY + R0 * 1.42, R * 0.52, R * 0.09, 0, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(50,40,28,0.10)";
    ctx.fill();
  };
  vm.raf = requestAnimationFrame(draw);

  /* open into listening after the entrance settles */
  setState("idle");
  syncMuteBtn();
  setTimeout(() => { if (vm && !vm.closed && !vm.muted) listen(); }, 900);
}
