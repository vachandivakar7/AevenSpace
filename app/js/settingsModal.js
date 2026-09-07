/** Settings — a large, category-driven settings surface (macOS/Notion style)
 *  shown as an ~80%-screen modal. A left rail of categories drives a
 *  scrollable content pane on the right. Every control saves instantly and
 *  applies live via applyPrefs(). */
import { S, save, resetDemo, clearAllData } from "./store.js";
import { h, icon, iconEl, toast, switchEl, seg, confirmModal } from "./ui.js";
import { applyPrefs } from "./views/account.js";
import { signOutUser, changePassword, saveDisplayName } from "./session.js";
import { AEVEN_VOICES, setAevenVoice, speak, stopSpeaking } from "./voice.js";

const US_STATES = ["Alabama","Alaska","Arizona","Arkansas","California","Colorado","Connecticut","Delaware","Florida","Georgia","Hawaii","Idaho","Illinois","Indiana","Iowa","Kansas","Kentucky","Louisiana","Maine","Maryland","Massachusetts","Michigan","Minnesota","Mississippi","Missouri","Montana","Nebraska","Nevada","New Hampshire","New Jersey","New Mexico","New York","North Carolina","North Dakota","Ohio","Oklahoma","Oregon","Pennsylvania","Rhode Island","South Carolina","South Dakota","Tennessee","Texas","Utah","Vermont","Virginia","Washington","West Virginia","Wisconsin","Wyoming"];
const initials = (name) => { const n = (name || "You").trim().split(/\s+/); return ((n[0]?.[0] || "A") + (n[1]?.[0] || "")).toUpperCase(); };

/* Two real themes plus follow-the-OS. The old six (Sky, Space, Forest, Sunset,
   Night) were tiles you could click that changed nothing — the Organic
   re-theme overrode every one of them back to cream. */
const THEME_TILES = [
  { v: "light",  label: "Light",  bg: "#f5ead8" },
  { v: "dark",   label: "Dark",   bg: "#17150f" },
  { v: "system", label: "System", bg: "#f5ead8", split: "#17150f" },
];

let activeCat = "appearance";

/* The open settings overlay's own close(). ui.js's closeModal() only closes
   openModal()-built dialogs (the confirm sheet), so it could never dismiss
   this one — Reset/Erase left the board sitting open over a store that
   resetDemo()/clearAllData() had already REPLACED, leaving every control in
   it bound to a detached settings object that nothing reads. */
let closeSettings = null;

/* small helpers shared across panes */
function row(title, sub, control) {
  return h("div", { class: "sm-row" },
    h("div", { class: "sm-row-body" }, h("b", null, title), sub ? h("span", null, sub) : null),
    h("div", { class: "sm-row-ctl" }, control));
}
function group(title, ...rows) {
  return h("div", { class: "sm-group" }, h("div", { class: "sm-group-title" }, title), ...rows);
}
function selectCtl(value, options, onChange) {
  const sel = h("select", { class: "select sm-select" }, options.map(([v, l]) => h("option", { value: v, selected: String(value) === String(v) }, l)));
  sel.addEventListener("change", () => onChange(sel.value));
  return sel;
}
function stepCtl(value, min, max, step, unit, onChange) {
  const val = h("b", { class: "sm-step-val" }, `${value}${unit || ""}`);
  const clamp = (v) => Math.max(min, Math.min(max, v));
  const set = (v) => { const c = clamp(v); val.textContent = `${c}${unit || ""}`; onChange(c); };
  return h("div", { class: "sm-step" },
    h("button", { class: "sm-step-btn", onClick: () => set((+val.textContent.replace(unit || "", "")) - step) }, "−"),
    val,
    h("button", { class: "sm-step-btn", onClick: () => set((+val.textContent.replace(unit || "", "")) + step) }, "+"));
}

/* ── category panes ── */
function paneProfile(st, rerender) {
  const p = S.profile;

  // avatar + photo controls
  const avatar = h("div", { class: "avatar lg", style: p.avatar ? `background-image:url("${p.avatar}");color:transparent` : "" }, initials(p.name));
  const file = h("input", { type: "file", accept: "image/*", style: "display:none" });
  file.addEventListener("change", () => {
    const f = file.files[0]; if (!f) return;
    const r = new FileReader();
    r.onload = () => { p.avatar = r.result; save(); toast("Photo updated"); rerender(); };
    r.readAsDataURL(f);
  });
  const photo = h("div", { class: "sm-profile-photo" },
    avatar,
    h("div", { class: "sm-profile-photo-btns" },
      h("button", { class: "btn sm", onClick: () => file.click() }, iconEl("camera", 13), "Change photo"),
      p.avatar ? h("button", { class: "btn sm danger", onClick: () => { p.avatar = ""; save(); rerender(); } }, "Remove") : null),
    file);

  // a labeled text field bound to a profile key
  const field = (label, key, placeholder, control) => {
    const inp = control || h("input", { class: "input", value: p[key] || "", placeholder });
    if (!control) inp.addEventListener("change", () => { p[key] = inp.value.trim(); save(); if (key === "name") saveDisplayName(p.name); toast("Saved"); });
    return h("div", { class: "field" }, h("label", null, label), inp);
  };
  const stateSel = h("select", { class: "select" },
    h("option", { value: "" }, "Select state…"),
    US_STATES.map((s) => h("option", { value: s, selected: p.state === s }, s)));
  stateSel.addEventListener("change", () => { p.state = stateSel.value; save(); toast("Saved"); });
  const emailInp = h("input", { class: "input", value: p.email || "", placeholder: "you@university.edu", disabled: !!p.email, title: p.email ? "Managed by your sign-in account" : "" });

  // password change
  const curPw = h("input", { class: "input", type: "password", placeholder: "Current password", autocomplete: "current-password" });
  const newPw = h("input", { class: "input", type: "password", placeholder: "New password (min 6 chars)", autocomplete: "new-password" });
  const pwBtn = h("button", { class: "btn" }, iconEl("lock", 14), "Change password");
  pwBtn.addEventListener("click", async () => {
    if ((newPw.value || "").length < 6) { toast("New password needs at least 6 characters", "error"); return; }
    pwBtn.classList.add("loading");
    try { await changePassword(curPw.value, newPw.value); toast("Password changed"); curPw.value = newPw.value = ""; }
    catch (e) { toast(e.message, "error"); }
    finally { pwBtn.classList.remove("loading"); }
  });

  return h("div", null,
    group("Photo", h("div", { class: "sm-row" }, photo)),
    group("Identity",
      h("div", { class: "form-grid" },
        field("Full name", "name", "Alex Johnson"),
        field("Username", "username", "alex"),
        h("div", { class: "field span2" }, h("label", null, "Email"), emailInp),
        field("School", "school", "Riverside University"),
        field("State", "state", "", stateSel),
        field("Grade / Year", "grade", "Sophomore"))),
    group("Password",
      h("div", { class: "form-grid" }, h("div", { class: "field" }, curPw), h("div", { class: "field" }, newPw)),
      h("div", { style: "margin-top:0.7rem" }, pwBtn)),
    group("Session",
      row("Sign out", "End your session on this device", h("button", { class: "btn danger", onClick: signOutUser }, iconEl("logout", 14), "Sign out"))));
}

function paneAppearance(st, rerender) {
  const sw = (key, cb) => switchEl(st[key], (v) => { st[key] = v; save(); applyPrefs(); cb?.(v); });

  const current = (st.theme && st.theme !== "dusk") ? st.theme : "light";
  const themeTiles = h("div", { class: "theme-tiles", role: "radiogroup", "aria-label": "Color theme" }, THEME_TILES.map(({ v, label, bg, split }) => {
    const prev = h("div", { class: "tt-prev", style: `background:${bg}` });
    // System shows both grounds as two flat halves rather than a blended swatch
    if (split) prev.append(h("i", { class: "tt-prev-split", style: `background:${split}` }));
    const t = h("button", { class: "theme-tile" + (current === v ? " on" : ""), role: "radio", "aria-checked": String(current === v) },
      prev, h("span", null, label));
    t.addEventListener("click", () => { st.theme = v; save(); applyPrefs(); rerender(); });
    return t;
  }));
  // The accent picker (meadow/sky/amber/lavender) is gone. Organic pins the
  // palette to terracotta + sage in its own :root block, which loads after
  // app.css and so beat every [data-accent] rule — the swatches had not
  // changed a pixel since that redesign, and the lavender one sat there as a
  // purple button that did nothing.
  return h("div", null,
    group("Theme",
      row("Color theme", "Pick the whole app's mood", themeTiles)),
    group("Text & density",
      row("Text size", `${st.fontScale}% of default`, stepCtl(st.fontScale, 85, 125, 5, "%", (v) => { st.fontScale = v; save(); applyPrefs(); })),
      row("Larger text", "Bump the base font a notch", sw("largeText")),
      row("Density", "How tightly content is packed", selectCtl(st.density, [["compact", "Compact"], ["cozy", "Cozy"], ["roomy", "Roomy"]], (v) => { st.density = v; save(); applyPrefs(); }))),
    group("Motion & performance",
      row("Reduce motion", "Calms animations across the app", sw("reduceMotion")),
      // The four decor toggles (grass, vines, sketches, corner sun) were
      // removed with the Organic redesign: organic.css hides every one of
      // those elements with `display:none !important`, so the switches moved
      // nothing. Two of them had no element left to hide at all.
      row("Performance mode", "Turns off background effects for smoother scrolling on older machines", sw("perfLite"))),
    // "Default state" (collapsed / expanded) is gone for the same reason the
    // decor toggles were: the Organic rail is one fixed 84px width in both
    // states, so the choice changed nothing anyone could see. The stored
    // preference is left alone rather than migrated — nothing reads it into a
    // visible difference any more.
    group("Navigation",
      row("Position", "Floating orbit dock, side rail, or a bottom bar", selectCtl(st.navPosition, [["orbit", "Orbit dock"], ["left", "Left side"], ["bottom", "Bottom bar"]], (v) => { st.navPosition = v; save(); applyPrefs(); rerender(); }))));
}

function paneNotifications(st) {
  const sw = (key) => switchEl(st[key], (v) => { st[key] = v; save(); });
  const breakSel = selectCtl(st.breakEvery, [[0, "Off"], [30, "Every 30 min"], [45, "Every 45 min"], [60, "Every hour"]], (v) => { st.breakEvery = +v; save(); toast(+v ? "Break reminders on" : "Break reminders off"); });
  return h("div", null,
    // Deadline / wellness / Aeven-suggestion toggles are gone: nothing in the
    // app ever read them, so they promised alerts that could not arrive.
    // Streak reminders stay because main.js genuinely checks notifStreak
    // before showing the streak toast.
    group("Alerts",
      row("Streak reminders", "Keep your study streak alive", sw("notifStreak"))),
    group("Study nudges",
      row("Break reminders", "Gentle screen breaks while studying", breakSel)),
    group("Feedback",
      row("Timer chime", "A soft sound when a focus block or break ends", sw("sounds"))));
}

function paneFocus(st) {
  const sw = (key) => switchEl(st[key], (v) => { st[key] = v; save(); });
  const timeInput = (key) => { const i = h("input", { class: "input sm-time", type: "time", value: st[key] }); i.addEventListener("change", () => { st[key] = i.value; save(); }); return i; };
  return h("div", null,
    group("Planning window",
      row("Day starts", "When Aeven begins scheduling your day", timeInput("dayStart")),
      row("Day ends", "When your study day wraps up", timeInput("dayEnd"))),
    group("Pomodoro timer",
      row("Focus length", "Default focus block", stepCtl(st.focusMin, 10, 90, 5, "m", (v) => { st.focusMin = v; save(); })),
      row("Short break", "Break between focus blocks", stepCtl(st.shortBreakMin, 3, 20, 1, "m", (v) => { st.shortBreakMin = v; save(); })),
      row("Long break", "After a few focus blocks", stepCtl(st.longBreakMin, 10, 40, 5, "m", (v) => { st.longBreakMin = v; save(); })),
      row("Auto-start breaks", "Breaks begin automatically", sw("autoStartBreaks"))));
}

function paneCalendar(st) {
  return h("div", null,
    group("Calendar",
      row("Week starts on", "First day of the week", selectCtl(st.weekStart, [["sunday", "Sunday"], ["monday", "Monday"]], (v) => { st.weekStart = v; save(); })),
      row("Time format", "How times are displayed", selectCtl(st.timeFormat, [["12", "12-hour (2:30 pm)"], ["24", "24-hour (14:30)"]], (v) => { st.timeFormat = v; save(); })),
      row("Default view", "The calendar view you land on", selectCtl(st.defaultCalView, [["month", "Month"], ["week", "Week"], ["day", "Day"]], (v) => { st.defaultCalView = v; save(); }))));
}

function paneAeven(st) {
  const sw = (key) => switchEl(st[key], (v) => { st[key] = v; save(); });

  // Voice picker: a dropdown of real ElevenLabs voices + a Preview button that
  // actually speaks a sample in the selected voice so the choice is verifiable.
  const curVoice = st.aiVoice || AEVEN_VOICES[0].id;
  const voiceSel = selectCtl(
    curVoice,
    AEVEN_VOICES.map((v) => [v.id, `${v.name} — ${v.desc}`]),
    (v) => { st.aiVoice = v; setAevenVoice(v); save(); }
  );
  const previewBtn = h("button", { class: "btn sm", type: "button" }, iconEl("play", 13), "Preview");
  previewBtn.addEventListener("click", () => {
    setAevenVoice(voiceSel.value); // ensure the just-picked voice is active
    stopSpeaking();
    const name = AEVEN_VOICES.find((v) => v.id === voiceSel.value)?.name || "Aeven";
    previewBtn.disabled = true;
    // speak() re-enables via onEnd, but a cancelled speechSynthesis utterance
    // can fire neither onend nor onerror — which would leave Preview disabled
    // for good. Release it on a ceiling no sample can outlast.
    let released = false;
    const release = () => { if (!released) { released = true; previewBtn.disabled = false; } };
    const guard = setTimeout(release, 20000);
    const ok = speak(`Hi, I'm ${name}. This is how I'll sound when we talk.`, {
      onEnd: () => { clearTimeout(guard); release(); },
    });
    if (!ok) { clearTimeout(guard); release(); toast("Voice isn't available in this browser", "error"); }
  });
  const voiceRow = h("div", { class: "sm-voice-row", style: "display:flex;gap:0.5rem;align-items:center" }, voiceSel, previewBtn);

  return h("div", null,
    group("Personality",
      row("Tone", "How Aeven talks to you", seg([{ label: "Friendly", value: "friendly" }, { label: "Direct", value: "direct" }], st.aiTone, (v) => { st.aiTone = v; save(); }))),
    group("Voice",
      row("Aeven's voice", "The voice used in voice mode and read-aloud replies", voiceRow)),
    group("Behavior",
      row("Use my data", "Let Aeven reference your real courses & deadlines", sw("aiContext")),
      row("Speak replies aloud", "Aeven reads answers out loud by default", sw("autoSpeak"))));
}

/* paneDashboard is gone. It reordered and toggled `settings.widgets` for the
   old dashboard homepage — but Organic replaced that screen with Today, the
   #/dashboard route now redirects there, and nothing anywhere reads
   settings.widgets. Every switch and arrow in it moved a value no renderer
   would ever look at. */

function paneData(st) {
  const exportData = () => {
    const blob = new Blob([JSON.stringify(S, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `aevenspace-backup-${new Date().toISOString().slice(0, 10)}.json`;
    // Firefox only downloads an anchor that is actually in the document, and
    // revoking the blob url in the same tick can beat the download to it.
    // Chrome tolerated both; the button did nothing elsewhere.
    a.style.display = "none";
    document.body.append(a);
    a.click();
    setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 1000);
    toast("Backup downloaded");
  };
  return h("div", null,
    group("Your data",
      h("p", { class: "sm-note" }, "Your assignments, check-ins and journals live in your own storage. Nothing is shared or sold — ever."),
      row("Export a backup", "Download all your data as a JSON file", h("button", { class: "btn sm", onClick: exportData }, iconEl("arrowDn", 13), "Export"))),
    group("Reset",
      row("Reset demo data", "Replace everything with fresh sample data", h("button", { class: "btn sm", onClick: async () => { if (await confirmModal("Reset demo data?", "Replaces everything with fresh sample data.", "Reset")) { resetDemo(); applyPrefs(); closeSettings?.(); toast("Demo data restored"); location.hash = "#/dashboard"; } } }, "Reset")),
      row("Erase all data", "Permanently delete everything on this device", h("button", { class: "btn sm danger", onClick: async () => { if (await confirmModal("Erase everything?", "All courses, assignments, check-ins and settings will be permanently deleted from this device.", "Erase all")) { clearAllData(); applyPrefs(); closeSettings?.(); toast("All data erased"); location.hash = "#/dashboard"; } } }, "Erase all"))),
    group("Session",
      row("Sign out", "End your session on this device", h("button", { class: "btn sm danger", onClick: signOutUser }, iconEl("logout", 13), "Sign out"))));
}

function paneAbout() {
  return h("div", null,
    group("About AevenSpace",
      h("div", { class: "sm-about" },
        h("div", { class: "sm-about-logo" }, h("img", { src: "/assets/brand/mark.svg", alt: "" })),
        h("div", null,
          h("b", null, "AevenSpace"),
          h("p", { class: "sm-note" }, "Your AI-powered Student Operating System — organize, learn, focus, and grow."),
          h("p", { class: "sm-note", style: "margin-top:0.3rem" }, "Version 1.0 · Built with care.")))));
}

/* Each category renders as one stacked section on the board — `desc` is the
   one-liner under the sticky section title (the Organic template's voice). */
const CATEGORIES = [
  { id: "profile", label: "Profile", desc: "Who you are inside AevenSpace.", pane: paneProfile },
  { id: "appearance", label: "Appearance", desc: "How the paper looks at 7 am and at 11 pm.", pane: paneAppearance },
  { id: "aeven", label: "Aeven AI", desc: "The one section worth reading twice.", pane: paneAeven },
  { id: "notifications", label: "Notifications", desc: "Alerts and nudges — no more than needed.", pane: paneNotifications },
  { id: "focus", label: "Study & Focus", desc: "What Aeven assumes when it plans your day.", pane: paneFocus },
  { id: "calendar", label: "Calendar", desc: "The shape of your week.", pane: paneCalendar },
  { id: "data", label: "Privacy & Data", desc: "Yours, and portable.", pane: paneData },
  { id: "about", label: "About", desc: "Version and credits.", pane: paneAbout },
];

/** Opens the big settings modal. */
export function openSettings(catId) {
  if (catId) activeCat = catId;

  const root = h("div", { class: "sm-overlay" });
  const card = h("div", { class: "sm-card", role: "dialog", "aria-modal": "true" });
  root.append(card);

  const close = () => {
    root.classList.remove("on"); setTimeout(() => root.remove(), 220);
    document.removeEventListener("keydown", onEsc);
    if (closeSettings === close) closeSettings = null;
  };
  closeSettings = close;
  const onEsc = (e) => { if (e.key === "Escape") close(); };
  document.addEventListener("keydown", onEsc);
  root.addEventListener("mousedown", (e) => { if (e.target === root) close(); });

  /* The Organic settings board: every category renders as one stacked
     section (sticky Times New Roman title on the left, rows on the right); the
     rail is a jump list that scroll-spies as you move through the board. */
  const render = () => {
    card.innerHTML = "";

    /* ── rail: user card · category jump list · footer note ── */
    const p = S.profile;
    const railItems = CATEGORIES.map((c) =>
      h("button", { class: "sm-cat" + (c.id === activeCat ? " on" : ""), "data-cat": c.id }, c.label));
    const rail = h("div", { class: "sm-rail" },
      h("div", { class: "sm-rail-user" },
        h("span", { class: "sm-rail-avatar", style: p.avatar ? `background-image:url("${p.avatar}");color:transparent` : "" }, initials(p.name)),
        h("div", { class: "sm-rail-who" },
          h("p", { class: "sm-rail-name" }, p.name || "You"),
          h("p", { class: "sm-rail-grade" }, p.grade || p.school || "Student"))),
      h("div", { class: "sm-rail-list" }, railItems),
      h("p", { class: "sm-rail-foot" }, "AevenSpace · everything saves as you change it"));

    /* ── board: hero (title · sub · search · close) + stacked sections ── */
    const searchInp = h("input", { class: "sm-search-inp", type: "search", placeholder: "Find a setting", "aria-label": "Find a setting" });
    const body = h("div", { class: "sm-pane-body" });
    const sections = CATEGORIES.map((c) => {
      const section = h("section", { class: "smb-section", "data-cat": c.id },
        h("div", { class: "smb-side" },
          h("h3", { class: "smb-title" }, c.label),
          h("p", { class: "smb-desc" }, c.desc)),
        h("div", { class: "smb-content" }, c.pane(S.settings, render)));
      body.append(section);
      return section;
    });

    /* Search filters in place; groups and sections with no hits collapse.
       A "unit" is one searchable thing — a .sm-row OR a .field, because
       Profile's settings (name, username, school, password) are form fields,
       not rows. Indexing rows alone meant a search for "password" or "name"
       matched nothing and hid the whole Profile section, putting Change
       photo / Change password / Sign out out of reach. Placeholders and the
       group title join the haystack so unlabelled inputs are findable. */
    const UNIT = ".sm-row, .field";
    const haystack = (el, groupTitle) => [
      el.textContent,
      groupTitle,
      ...[...el.querySelectorAll("input, select, textarea")].map((i) => i.placeholder || ""),
    ].join(" ").toLowerCase();

    searchInp.addEventListener("input", () => {
      const q = searchInp.value.trim().toLowerCase();
      sections.forEach((sec) => {
        let shown = 0;
        sec.querySelectorAll(".sm-group").forEach((g) => {
          const title = g.querySelector(".sm-group-title")?.textContent || "";
          const units = [...g.querySelectorAll(UNIT)];
          let gShown = 0;
          units.forEach((u) => {
            const hit = !q || haystack(u, title).includes(q);
            u.hidden = !hit;
            if (hit) gShown++;
          });
          // A group with no units of its own (a bare note or button) rides on
          // its title alone rather than vanishing.
          if (!units.length) gShown = !q || title.toLowerCase().includes(q) || g.textContent.toLowerCase().includes(q) ? 1 : 0;
          g.hidden = !!q && gShown === 0;
          shown += gShown;
        });
        sec.hidden = q ? shown === 0 : false;
      });
    });

    /* rail click → smooth-scroll to the section; scroll-spy highlights */
    const setActive = (id) => {
      activeCat = id;
      railItems.forEach((b) => b.classList.toggle("on", b.dataset.cat === id));
    };
    /* The last section (About) is too short to ever reach the top of the
       scroller, so scrollIntoView stops early and the scroll-spy immediately
       re-selected whatever *was* at the top — clicking "About" left the rail
       highlighting "Privacy & Data". Two fixes: the click owns the highlight
       until its smooth scroll settles, and once the board is scrolled to the
       bottom the spy picks the last section rather than the topmost one. */
    let spyLock = 0;
    railItems.forEach((b) => b.addEventListener("click", () => {
      setActive(b.dataset.cat);
      spyLock = Date.now() + 800;
      sections.find((s) => s.dataset.cat === b.dataset.cat)?.scrollIntoView({ behavior: "smooth", block: "start" });
    }));
    body.addEventListener("scroll", () => {
      if (Date.now() < spyLock) return;
      const atEnd = body.scrollTop + body.clientHeight >= body.scrollHeight - 4;
      const visible = sections.filter((s) => !s.hidden);
      const top = body.getBoundingClientRect().top + 90;
      const cur = atEnd
        ? visible[visible.length - 1]
        : ([...visible].reverse().find((s) => s.getBoundingClientRect().top <= top) || visible[0]);
      if (cur && cur.dataset.cat !== activeCat) setActive(cur.dataset.cat);
    }, { passive: true });

    const pane = h("div", { class: "sm-pane" },
      h("div", { class: "sm-pane-head" },
        h("div", { class: "sm-pane-heading" },
          h("h2", { class: "sm-pane-title" }, "Settings"),
          h("p", { class: "sm-pane-sub" }, "Nothing here leaves your account. Changes take effect immediately.")),
        h("label", { class: "sm-search" }, h("span", { class: "sm-search-ico", html: icon("search", 15) }), searchInp),
        h("button", { class: "sm-close", "aria-label": "Close", html: icon("x", 16), onClick: close })),
      body);

    card.append(rail, pane);
    // land on the remembered category
    if (activeCat && activeCat !== CATEGORIES[0].id) {
      requestAnimationFrame(() => sections.find((s) => s.dataset.cat === activeCat)?.scrollIntoView({ block: "start" }));
    }
  };
  render();

  document.body.append(root);
  requestAnimationFrame(() => root.classList.add("on"));
}
