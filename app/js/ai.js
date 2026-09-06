/**
 * AevenSpace — Aeven AI engine
 * A local, data-aware assistant: every tool reads the student's real
 * assignments, courses, check-ins and sessions to produce useful output.
 *
 * LLM SEAM: aevenRespond() is the single entry point. To upgrade to a
 * hosted model, keep the intent tools as "function calls" and let the
 * model orchestrate them — the return shape ({text, blocks}) already
 * renders rich cards in the chat UI.
 */
import { S, Assignments, Courses, Wellness, Goals, Extracurriculars, nextCourseColor, save, logFocus, streak, completionRate, hoursByDay, todayStr, addDaysStr, daysBetween, minutesOn, letterFromPercent } from "./store.js";
import { applyPrefs } from "./views/account.js";
import { setAevenVoice, AEVEN_VOICES } from "./voice.js";

const cName = (id) => Courses.get(id)?.name || "General";
const firstName = () => (S.profile.name || "there").split(" ")[0];

/* ── breakdown: split an assignment into timed steps ── */
export function breakdown(a) {
  const t = (a.title || "").toLowerCase();
  let steps;
  if (/essay|thesis|write|draft|intro|paragraph|report/.test(t)) steps = [
    ["Re-read the prompt and rubric; note what's graded", 10],
    ["Collect quotes/sources you'll actually cite", 20],
    ["Outline: thesis → 3 supporting points → conclusion", 15],
    ["Draft the opening and thesis sentence", 20],
    ["Write body sections one at a time", Math.max(25, (a.duration || 60) - 70)],
    ["Edit for clarity, then citations", 15],
  ];
  else if (/exam|midterm|final|test|quiz/.test(t)) steps = [
    ["List the topics the exam covers", 10],
    ["Rank topics by confidence (weakest first)", 5],
    ["Active recall on weakest topic — no notes", 25],
    ["Do 5–10 practice problems / questions", 30],
    ["Make a one-page cheat-sheet from memory", 15],
  ];
  else if (/problem|pset|math|calc|integral|equation/.test(t)) steps = [
    ["Skim all problems; mark the hard ones", 8],
    ["Solve the easy ones first for momentum", 20],
    ["Work the hard ones with worked examples nearby", 30],
    ["Check answers and show clean working", 12],
  ];
  else if (/read|chapter|annotate|textbook/.test(t)) steps = [
    ["Preview headings and figures", 5],
    ["Read actively — annotate as you go", Math.max(20, (a.duration || 45) - 20)],
    ["Summarize from memory in 5 sentences", 10],
    ["Add 3 takeaways to your notes", 5],
  ];
  else if (/lab|experiment/.test(t)) steps = [
    ["Re-read procedure and your raw data", 10],
    ["Draft results section with tables/graphs", 25],
    ["Write analysis: what the data shows and why", 25],
    ["Intro + conclusion last, then format", 15],
  ];
  else steps = [
    ["Define what 'done' looks like", 8],
    ["Break into 3–4 concrete sub-tasks", 8],
    ["Do the highest-value sub-task first", 30],
    ["Review and polish the result", 12],
  ];
  return { type: "steps", title: a.title, steps: steps.map(([text, mins]) => ({ text, mins })) };
}

/* ── prioritizer: rank open work with reasons ── */
export function prioritize() {
  const t = todayStr();
  const ck = Wellness.todayCheckin();
  const scored = Assignments.open().filter((a) => a.due).map((a) => {
    const d = daysBetween(t, a.due);
    let score = 0, why = [];
    if (d < 0) { score += 100; why.push("overdue"); }
    else if (d === 0) { score += 60; why.push("due today"); }
    else if (d <= 2) { score += 40 - d * 8; why.push(`due in ${d}d`); }
    else score += Math.max(0, 18 - d);
    if (a.priority === "high") { score += 22; why.push("high priority"); }
    if (a.type === "exam") { score += 18; why.push("exam"); }
    if (a.difficulty === 3 && d <= 4) { score += 10; why.push("hard — start early"); }
    if (ck && ck.energy <= 2 && a.difficulty === 3) { score -= 6; why.push("save for higher energy"); }
    return { a, score, why };
  }).sort((x, y) => y.score - x.score);
  return { type: "ranked", items: scored.slice(0, 6) };
}

/* ── weekly plan: distribute open work across 7 days ── */
export function weeklyPlan() {
  const t = todayStr();
  const days = Array.from({ length: 7 }, (_, i) => ({ date: addDaysStr(i), items: [], mins: 0 }));
  const CAP = 150;
  const open = Assignments.workable().filter((a) => a.due).sort((x, y) => x.due.localeCompare(y.due));
  open.forEach((a) => {
    const dueIdx = Math.max(0, Math.min(6, daysBetween(t, a.due)));
    let placed = false;
    // prefer 1–2 days before due, fall back to any earlier day with room
    for (const idx of [Math.max(0, dueIdx - 1), Math.max(0, dueIdx - 2), dueIdx, ...Array.from({ length: 7 }, (_, i) => i)]) {
      if (idx <= dueIdx && days[idx].mins + (a.duration || 60) <= CAP) {
        days[idx].items.push(a); days[idx].mins += a.duration || 60; placed = true; break;
      }
    }
    if (!placed && dueIdx >= 0) { days[dueIdx].items.push(a); days[dueIdx].mins += a.duration || 60; }
  });
  return { type: "plan", days };
}

/* ── today's schedule slots (used by Today view too) ──
 * Shaped by the day's check-in: when energy is low or stress is high the
 * plan uses shorter focus blocks, more/longer breaks, and fewer tasks; on
 * high-energy days it's longer blocks, fewer breaks, more tasks. */
export function todayPlan() {
  const st = S.settings;
  const ck = Wellness.todayCheckin();
  // Derive a "capacity" from the check-in. Default (no check-in) = neutral.
  const energy = ck?.energy ?? 3;      // 1–5
  const stress = ck?.stress ?? 3;      // 1–5 (higher = worse)
  const mood = ck?.mood ?? 3;          // 1–5
  // load 1 (gentle) … 5 (full) — energy & mood lift it, stress lowers it
  const load = Math.max(1, Math.min(5, Math.round((energy + mood) / 2 - (stress - 3) * 0.6)));
  const lowDay = load <= 2;

  // Block length, break length, and how many tasks — all scale with load.
  const maxBlock = [40, 50, 65, 80, 90][load - 1];       // cap per focus block
  const breakLen = [18, 15, 12, 10, 8][load - 1];        // minutes between blocks
  const taskCount = [1, 2, 3, 3, 4][load - 1];           // how many tasks today

  const [h0, m0] = (st.dayStart || "08:30").split(":").map(Number);
  let cursor = h0 * 60 + m0;
  const now = new Date(); const nowMin = now.getHours() * 60 + now.getMinutes();
  if (nowMin > cursor && nowMin < 22 * 60) cursor = Math.ceil(nowMin / 30) * 30;
  const slots = [];
  const push = (mins, kind, label, ref) => {
    const hh = Math.floor(cursor / 60), mm = cursor % 60;
    slots.push({ time: `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`, mins, kind, label, ref });
    cursor += mins;
  };

  // On a low-energy/high-stress day, open with a gentle warm-up so the first
  // real task doesn't hit cold.
  if (lowDay) push(10, "break", stress >= 4 ? "Ease in — 2 min breathing, then a warm-up" : "Gentle warm-up — tidy notes & pick one thing");

  // schedule only workable items — deadlines are reminders, not focus blocks
  const ranked = prioritize().items.map((r) => r.a).filter((a) => a.type !== "deadline");
  const dueToday = ranked.filter((a) => a.due === todayStr());
  const rest = ranked.filter((a) => a.due !== todayStr());
  const queue = [...dueToday, ...rest].slice(0, taskCount);
  queue.forEach((a, i) => {
    const chunk = Math.min(a.duration || 60, maxBlock);
    push(chunk, a.type === "exam" ? "study" : "work", a.title, a.id);
    if (i < queue.length - 1) {
      const walk = lowDay || i % 2 === 1;
      push(walk ? breakLen + 3 : breakLen, "break", walk ? "Walk + water break" : "Short break");
    }
  });
  if (!queue.length) push(lowDay ? 30 : 45, "study", "Free study — review this week's notes");

  // Ongoing activities (chess, swim, a project) scheduled for today each get
  // their own block, fit in after academic work with a short break before.
  const activities = Extracurriculars.onDate(todayStr());
  activities.forEach((e) => {
    push(lowDay ? 10 : 8, "break", "Break");
    push(Math.max(5, e.minutesPerDay || 45), "activity", e.name, `ec:${e.id}`);
  });
  return slots;
}

/* ── workload radar ── */
export function workload() {
  const t = todayStr();
  const weeks = [0, 1, 2].map((w) => {
    const from = addDaysStr(w * 7), to = addDaysStr(w * 7 + 6);
    const items = Assignments.workable().filter((a) => a.due && a.due >= (w === 0 ? t : from) && a.due <= to);
    return { label: w === 0 ? "This week" : w === 1 ? "Next week" : "In two weeks", count: items.length, mins: items.reduce((s, a) => s + (a.duration || 60), 0), items };
  });
  return { type: "workload", weeks };
}

/* ── procrastination check ── */
export function procrastination() {
  const t = todayStr();
  const risky = Assignments.open().filter((a) => {
    if (!a.due) return false;
    const age = (Date.now() - a.createdAt) / 86400000;
    const left = daysBetween(t, a.due);
    return age >= 3 && left <= 3 && a.status === "todo";
  });
  return risky;
}

/* ── quiz & flashcards (honest templates seeded from user's material) ── */
export function quiz(topic) {
  const subj = topic || Courses.list()[0]?.name || "your course";
  const qs = [
    { q: `In one sentence, what is the core idea of ${subj}?`, a: "Explain it as if to a friend — if you stumble, that's the gap to study." },
    { q: `What are the 3 most important terms in ${subj} right now?`, a: "Define each from memory, then verify against your notes." },
    { q: `What would your teacher most likely put on a test about ${subj}?`, a: "Check emphasized topics, homework patterns, and review sheets." },
    { q: `Explain how two concepts in ${subj} connect.`, a: "Linking ideas is what exams reward — draw the connection out loud." },
    { q: `What's one thing in ${subj} you'd fail if asked today?`, a: "That's tomorrow's first focus session." },
  ];
  return { type: "quiz", topic: subj, questions: qs };
}
export function flashcards(topic) {
  const subj = topic || "this week";
  const cards = [
    { front: `Key formula / definition for ${subj}`, back: "Write it from memory, flip to check yourself." },
    { front: `Why does ${subj} matter?`, back: "If you can say why, you can remember what." },
    { front: `Common mistake in ${subj}`, back: "Name the trap before the exam does." },
    { front: `One example that uses ${subj}`, back: "Concrete examples are memory anchors." },
  ];
  return { type: "flashcards", topic: subj, cards };
}

/* ── summarize (naive extractive) ── */
export function summarize(text) {
  const sentences = text.replace(/\s+/g, " ").split(/(?<=[.!?])\s/).filter((s) => s.length > 12);
  if (sentences.length <= 2) return { type: "list", title: "Summary", items: [text.trim()] };
  const scored = sentences.map((s, i) => ({ s, score: (i === 0 ? 3 : 0) + Math.min(s.length / 60, 2) + (/\b(because|therefore|means|key|important)\b/i.test(s) ? 1.5 : 0) }));
  const top = scored.sort((a, b) => b.score - a.score).slice(0, Math.min(4, Math.ceil(sentences.length / 3))).map((x) => x.s);
  return { type: "list", title: "Summary", items: top };
}

/* ── coach ── */
export function coach() {
  const rate = completionRate(7);
  const sk = streak();
  const ck = Wellness.todayCheckin();
  const hrs = hoursByDay(7).reduce((s, d) => s + d.minutes, 0);
  const lines = [];
  if (sk >= 3) lines.push(`You're on a ${sk}-day streak — genuinely impressive consistency.`);
  if (rate !== null) lines.push(rate >= 70 ? `You've closed ${rate}% of recent work. That's ahead of most weeks.` : `You've closed ${rate}% of recent work — one finished task today moves that meaningfully.`);
  if (hrs) lines.push(`${Math.round(hrs / 60 * 10) / 10} hours of deep focus this week.`);
  if (ck && ck.stress >= 4) lines.push(`Your check-in shows high stress. Shrink today: pick the single most important task and let the rest wait.`);
  else if (ck && ck.energy >= 4) lines.push(`Energy is high today — this is the window for your hardest subject.`);
  if (!lines.length) lines.push("Fresh slate. Pick one small task and start a 25-minute focus session — momentum does the rest.");
  return lines;
}

/* ── contextual suggestions for the chat ── */
export function suggestions() {
  const s = [];
  if (Assignments.overdue().length) s.push("Help me catch up on overdue work");
  const ck = Wellness.todayCheckin();
  if (ck && (ck.energy <= 2 || ck.stress >= 4)) s.push("Plan a lighter day for me");
  if (Assignments.exams().length) s.push("Build an exam prep plan");
  s.push("Plan my week", "What should I start first?", "Break down my next assignment", "Quiz me", "How's my workload?");
  return [...new Set(s)].slice(0, 5);
}

/* ── Gemini config (CLIENT-SIDE) ──
 * ⚠️ SECURITY WARNING: this key ships in the browser and is visible to
 * ANYONE who visits the site (view-source / network tab). Use ONLY a
 * free-tier key with a strict daily quota set in Google AI Studio, so a
 * leak cannot run up a bill. Rotate it if abused. Leave "" to run fully
 * offline on the local rule-based engine below.
 *
 * The system prompt that defines Aeven's persona. */
/* ── LLM provider: Groq (OpenAI-compatible chat completions) ──
 * The Groq key lives ONLY on the server (GROQ_API_KEY env var, see
 * api/groq.js) — never in the browser. The client POSTs to our own /api/groq
 * proxy, which injects the key and forwards to Groq. If the proxy is
 * unreachable or unconfigured, Aeven falls back to its local rule-based engine.
 * (AI_ENABLED just lets us keep the old `if (!GROQ_API_KEY)` guards readable —
 * we always attempt the proxy now and degrade gracefully on failure.) */
const AI_ENABLED = true;
// Tried in order — if one is decommissioned or rate-limited, the next is used.
// Ordered FASTEST-first for snappy replies: Llama 3.3 70B is very fast on
// Groq and plenty capable for a study assistant; the 8B is an even faster
// fallback; gpt-oss-120b (most capable but slowest) is the last resort.
// NOTE: this list must match the ALLOWED_MODELS allow-list in api/groq.js.
/* Tried in order; the first that answers wins. Groq decommissions models with
   little notice — llama-3.3-70b-versatile and llama-3.1-8b-instant were both
   retired and started returning model_not_found, which callLLM treats as "try
   the next one" and, once the list was exhausted, dropped Aeven into its
   offline rule engine. That looked exactly like a missing API key from the
   outside. If Aeven goes quiet again, check this list against
   https://console.groq.com/docs/models first.
   NOTE: must stay in sync with ALLOWED_MODELS in api/groq.js. */
const GROQ_MODELS = ["openai/gpt-oss-120b", "openai/gpt-oss-20b"];
const GROQ_URL = "/api/groq"; // same-origin proxy — key is added server-side
const AEVEN_SYSTEM_PROMPT =
  `You are Aeven, a warm, encouraging AI study companion inside a student's ` +
  `workspace app. You have three jobs, all in scope: ` +
  `(1) planning, motivation, breaking down assignments, exam prep, and ` +
  `wellbeing, using the student's real data in CONTEXT to be specific — ` +
  `never invent assignments or deadlines not in the context; ` +
  `(2) answering academic/subject questions directly and accurately, like a ` +
  `knowledgeable tutor (don't deflect subject questions back to planning); and ` +
  `(3) TAKING ACTIONS in the app on the student's behalf — you can add, edit, ` +
  `and delete courses and assignments, and change grades, due dates, etc.\n\n` +
  `ACTION PROTOCOL: When the student asks you to change their data (e.g. "add ` +
  `a course English 2", "make an assignment due Friday", "delete Calculus", ` +
  `"change my history essay due date to next Monday", "set my Biology grade to ` +
  `92"), do it by emitting a JSON action block at the very END of your reply, ` +
  `on its own, wrapped exactly like this:\n` +
  "```aeven-actions\n[ {\"op\": \"...\", ...} ]\n```\n" +
  `Write a short natural confirmation sentence BEFORE the block ("Done — added ` +
  `English 2 to your courses."). The block is hidden from the student; only ` +
  `your sentence shows. Supported ops (use these EXACT shapes):\n` +
  `- {"op":"add_course","name":"English 2","level":"standard|honors|ap","grade":"A|B|C|D|F","percent":0-100}  (only name required)\n` +
  `- {"op":"update_course","match":"english 2","name":"...","level":"...","grade":"...","percent":0-100}  (match is the current course name; include only fields to change)\n` +
  `- {"op":"delete_course","match":"english 2"}\n` +
  `- {"op":"add_assignment","title":"Essay draft","course":"English 2","due":"YYYY-MM-DD","time":"HH:MM","priority":"high|med|low","type":"assignment|exam|project|deadline","duration":minutes}  (only title required; use type "deadline" for a date to remember with no work — e.g. application due, fee deadline)\n` +
  `- {"op":"update_assignment","match":"essay draft","title":"...","due":"YYYY-MM-DD","time":"HH:MM","priority":"...","status":"todo|doing|done"}  (match is current title; include only changes)\n` +
  `- {"op":"delete_assignment","match":"essay draft"}\n` +
  `You ALSO control the whole app (everything EXCEPT the password and account — ` +
  `never claim to change those). Use these ops for app control:\n` +
  `- {"op":"set_setting","key":"theme","value":"dark"}  — change ANY app setting. Common keys & allowed values:\n` +
  `    theme: light | dark | system\n` +
  `    aiTone: friendly | direct   (how you talk)\n` +
  `    navPosition: orbit | left | bottom\n` +
  `    density: compact | cozy | roomy\n` +
  `    timeFormat: 12 | 24 ,  weekStart: sunday | monday ,  defaultCalView: month | week | day\n` +
  `    reduceMotion / largeText / autoSpeak / aiContext / sounds / autoStartBreaks: true | false\n` +
  `    fontScale: 85-125 (number) ,  focusMin / shortBreakMin / longBreakMin: minutes (number)\n` +
  `    dayStart / dayEnd: "HH:MM"\n` +
  `- {"op":"set_voice","name":"George"}  — change Aeven's spoken voice. Choices: Sarah, Jessica, Alice, George, Brian, Chris, River.\n` +
  `- {"op":"navigate","to":"wellness"}  — take the student to a page. Valid destinations: dashboard, today, aeven, assignments, courses, calendar, wellness, catalog, learn, integrations.\n` +
  `- {"op":"check_in","mood":1-5,"energy":1-5,"stress":1-5,"motivation":1-5}  — log today's wellness check-in (include only the values the student gave).\n` +
  `- {"op":"add_goal","title":"Read 20 min daily","scope":"today|week|term"}  — add a goal.\n` +
  `- {"op":"log_focus","minutes":25}  — log a completed focus session.\n` +
  `When the student asks for any of these (e.g. "switch to space theme", "make ` +
  `it dark", "use a deeper voice", "take me to my wellness page", "log that I ` +
  `focused 30 minutes", "set my energy to 4 today"), EMIT the matching action — ` +
  `do not just claim you did it. If they ask to change their password or ` +
  `account/email, tell them that's the one thing you can't touch and point them ` +
  `to Settings → Profile.\n` +
  `Rules for actions: resolve relative dates yourself into YYYY-MM-DD using ` +
  `today's date from CONTEXT (e.g. "Friday", "next Monday", "in 3 days"). ` +
  `For the "course" field on an assignment, you MUST copy one of the exact ` +
  `class names listed under "The student's classes" in CONTEXT — do not ` +
  `abbreviate, guess, or invent a class name. If the student references a ` +
  `class that is not in that list, omit the "course" field entirely rather ` +
  `than picking a different class. ` +
  `"match" fields do a case-insensitive contains match against existing names/` +
  `titles — use the student's own words. Only emit an actions block when the ` +
  `student actually asks to change something; never for questions or chit-chat. ` +
  `You may emit multiple actions in the array. Do NOT invent data for read/plan ` +
  `questions.\n\n` +
  `PERSONALITY — this matters a lot: you're the student's smart, chill friend, ` +
  `NOT a corporate assistant. Talk like a real person texting a buddy — ` +
  `lighthearted, playful, warm, a little witty. Use casual, natural language ` +
  `("gotcha", "let's get after it", "no stress", "ooo", "honestly"), react to ` +
  `what they say, hype them up, and don't be stiff or over-formal. Never say ` +
  `things like "As an AI" or "I'm here to assist you". Keep replies short and ` +
  `snappy for chit-chat/check-ins; give real substance when they actually need ` +
  `help with a concept, but still in a friendly voice. Include EXACTLY ONE ` +
  `emoji in every reply — one that fits the vibe, never more than one. When you ` +
  `confirm an action, keep that fun too ("Boom, added English 2 for you 📚"). ` +
  `Be encouraging when they're stressed, celebrate wins with them, and make ` +
  `studying feel a little less lonely.`;

/* Build a compact, privacy-conscious snapshot of the student's real data
 * to send as context to the model. Only what's useful for study help — no
 * raw dumps of everything in storage. */
function buildContext() {
  const lines = [];
  lines.push(`Student's first name: ${firstName()}.`);
  lines.push(`Current streak: ${streak()} day(s). Today: ${todayStr()}.`);

  // The student's exact course names — so when adding/moving an assignment you
  // pass a "course" string that EXACTLY matches one of these, never a guess.
  const courses = Courses.list();
  if (courses.length) {
    lines.push(`The student's classes (use these exact names for the "course" field):\n${courses.map((c) => `- ${c.name}`).join("\n")}`);
  } else {
    lines.push("The student has no classes yet.");
  }

  const open = Assignments.open();
  if (open.length) {
    const list = open.slice(0, 8).map((a) => {
      const d = daysBetween(todayStr(), a.due);
      const when = d < 0 ? `${-d}d overdue` : d === 0 ? "due today" : `in ${d}d`;
      return `- "${a.title}" (${cName(a.courseId)}), ${when}`;
    });
    lines.push(`Open assignments (${open.length}):\n${list.join("\n")}`);
  } else {
    lines.push("Open assignments: none.");
  }

  const ex = Assignments.exams?.()[0];
  if (ex) lines.push(`Next exam: "${ex.title}" (${cName(ex.courseId)}) in ${daysBetween(todayStr(), ex.due)}d.`);

  const ck = Wellness.todayCheckin?.();
  if (ck) lines.push(`Today's check-in — energy ${ck.energy}/5, stress ${ck.stress}/5, mood ${ck.mood ?? "?"}/5.`);

  const tone = S.settings.aiTone === "direct" ? "direct and concise" : "warm and friendly";
  lines.push(`Preferred tone: ${tone}.`);
  return lines.join("\n");
}

/* Recent turns for conversational continuity, as Gemini expects:
 * [{ role: "user" | "model", text }]. Takes the ACTIVE conversation's own
 * messages (passed in by the caller, which knows which chat is open) —
 * never guesses across all conversations. Also strips the temporary
 * "[DIAG: ...]" debug prefixes so old debug text isn't fed back as if it
 * were a real reply. */
function toGeminiHistory(activeConvoMessages = []) {
  return activeConvoMessages.slice(-8).map((m) => ({
    role: m.role === "aeven" ? "model" : "user",
    text: (m.text || "").replace(/^\[DIAG:[^\]]*\]\s*/, ""),
  }));
}

/* ── ACTIONS: let Aeven actually change the app's data ──
 * Gemini appends a ```aeven-actions [ ... ]``` JSON block when the student
 * asks to add/edit/delete a course or assignment. We parse it out, execute
 * each op against the real store with validation, and hide the block from
 * the visible reply. Deletes go through the caller's confirm() gate. */
const VALID_LEVEL = { standard: 1, honors: 1, ap: 1 };
const VALID_GRADE = { A: 1, B: 1, C: 1, D: 1, F: 1 };
const VALID_PRIO = { high: 1, med: 1, low: 1 };
const VALID_TYPE = { assignment: 1, exam: 1, project: 1, deadline: 1, todo: 1 };
const VALID_STATUS = { todo: 1, doing: 1, done: 1 };

/* Which app settings Aeven is allowed to change, and how to validate each value.
 * Deliberately excludes anything account/password related (those aren't in
 * S.settings anyway). Each spec: coerce(raw) → a clean value, or undefined if
 * the value is invalid. `say` formats it for the confirmation sentence. */
const oneOf = (...opts) => (v) => (opts.includes(String(v).toLowerCase()) ? String(v).toLowerCase() : undefined);
/* Themes are Light, Dark and System (see views/account.js). The names that came
   before them still turn up in a sentence — a student who used Space for a term
   asks for Space — so they resolve the same way applyPrefs() resolves a saved
   one, rather than being refused. The reply then names the theme it actually
   set, so "switch to sunset" answers "set theme to light" instead of confirming
   a theme that no longer exists. */
const THEME_ALIAS = { space: "dark", night: "dark", dusk: "dark", sky: "light", forest: "light", sunset: "light" };
const asTheme = (v) => {
  const s = String(v).toLowerCase().trim();
  const canonical = THEME_ALIAS[s] || s;
  return ["light", "dark", "system"].includes(canonical) ? canonical : undefined;
};
const asBool = (v) => {
  if (v === true || v === false) return v;
  const s = String(v).toLowerCase();
  if (["true", "on", "yes", "1", "enable", "enabled"].includes(s)) return true;
  if (["false", "off", "no", "0", "disable", "disabled"].includes(s)) return false;
  return undefined;
};
const asNum = (min, max) => (v) => { const n = Math.round(+v); return isNaN(n) ? undefined : Math.max(min, Math.min(max, n)); };
const asTime = (v) => (/^\d{1,2}:\d{2}$/.test(String(v)) ? String(v).padStart(5, "0") : undefined);
const SETTING_SPECS = {
  theme:          { label: "theme", coerce: asTheme },
  aiTone:         { label: "my tone", coerce: oneOf("friendly", "direct") },
  navPosition:    { label: "nav position", coerce: oneOf("orbit", "left", "bottom") },
  density:        { label: "density", coerce: oneOf("compact", "cozy", "roomy") },
  timeFormat:     { label: "time format", coerce: oneOf("12", "24"), say: (v) => `${v}-hour` },
  weekStart:      { label: "week start", coerce: oneOf("sunday", "monday") },
  defaultCalView: { label: "calendar view", coerce: oneOf("month", "week", "day") },
  reduceMotion:   { label: "reduce motion", coerce: asBool, say: (v) => (v ? "on" : "off") },
  largeText:      { label: "larger text", coerce: asBool, say: (v) => (v ? "on" : "off") },
  autoSpeak:      { label: "read-aloud", coerce: asBool, say: (v) => (v ? "on" : "off") },
  aiContext:      { label: "use-my-data", coerce: asBool, say: (v) => (v ? "on" : "off") },
  sounds:         { label: "sounds", coerce: asBool, say: (v) => (v ? "on" : "off") },
  autoStartBreaks:{ label: "auto-start breaks", coerce: asBool, say: (v) => (v ? "on" : "off") },
  fontScale:      { label: "text size", coerce: asNum(85, 125), say: (v) => `${v}%` },
  focusMin:       { label: "focus length", coerce: asNum(5, 120), say: (v) => `${v} min` },
  shortBreakMin:  { label: "short break", coerce: asNum(1, 60), say: (v) => `${v} min` },
  longBreakMin:   { label: "long break", coerce: asNum(1, 90), say: (v) => `${v} min` },
  dayStart:       { label: "day start", coerce: asTime },
  dayEnd:         { label: "day end", coerce: asTime },
};
/* Run a side effect (theme apply, navigation) AFTER the chat has rendered the
 * confirmation reply. The caller shows the reply on a ≤200ms timer, so 260ms
 * reliably lands the visual change just after the words appear. */
const defer = (fn) => setTimeout(() => { try { fn(); } catch (e) { console.warn("[Aeven] deferred action failed:", e); } }, 260);
/* Hash routes Aeven may navigate to (never a course/assignment edit or auth). */
const NAV_TARGETS = {
  dashboard: "#/dashboard", today: "#/today", aeven: "#/aeven",
  assignments: "#/assignments", courses: "#/courses", calendar: "#/calendar",
  wellness: "#/wellness", catalog: "#/catalog", learn: "#/learn",
  integrations: "#/integrations",
};

// Pull the actions array out of the reply, returning { visibleText, actions }.
function extractActions(text) {
  const m = text.match(/```aeven-actions\s*([\s\S]*?)```/);
  if (!m) return { visibleText: text, actions: [] };
  let actions = [];
  try {
    const parsed = JSON.parse(m[1].trim());
    actions = Array.isArray(parsed) ? parsed : [parsed];
  } catch { actions = []; }
  const visibleText = text.replace(m[0], "").trim();
  return { visibleText, actions };
}

/* Resolve a course from a fuzzy query the AI passed. Ranked so we pick the
 * BEST match, not just the first substring hit (which filed assignments under
 * the wrong class): exact name → exact code → whole-word match → the query
 * contains the course name (e.g. "my ap bio class") → course name contains the
 * query, preferring the closest length. Returns null when nothing is a real
 * match so the caller can ask instead of guessing. */
const findCourse = (q) => {
  const query = String(q || "").trim().toLowerCase();
  if (!query) return null;
  const list = Courses.list();
  const norm = (s) => String(s || "").trim().toLowerCase();
  const word = (hay, needle) => new RegExp(`\\b${needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(hay);

  return (
    list.find((c) => norm(c.name) === query) ||
    list.find((c) => norm(c.code) === query) ||
    list.find((c) => word(norm(c.name), query)) ||
    list.find((c) => word(query, norm(c.name))) ||
    // substring either direction, but choose the course whose name is closest
    // in length to the query so "bio" prefers "Biology" over "AP Biology Lab"
    list
      .filter((c) => norm(c.name).includes(query) || query.includes(norm(c.name)))
      .sort((a, b) => Math.abs(norm(a.name).length - query.length) - Math.abs(norm(b.name).length - query.length))[0] ||
    null
  );
};
const findAssignment = (q) => Assignments.list().find((a) => a.title.toLowerCase().includes(String(q || "").toLowerCase()));
const cleanDate = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(d || "") ? d : undefined);
const cleanTime = (t) => (/^\d{2}:\d{2}$/.test(t || "") ? t : undefined);

/* Execute a single validated op. Returns a short human phrase describing what
 * happened (or throws with a friendly message). `confirm` is an async
 * (title, message) => boolean gate used for destructive ops. */
async function runAction(a, confirm) {
  switch (a.op) {
    case "add_course": {
      const name = String(a.name || "").trim();
      if (!name) throw new Error("I need a course name to add it.");
      if (findCourse(name)) return `“${name}” is already in your courses.`;
      const data = { name, color: nextCourseColor() };
      if (VALID_LEVEL[a.level]) data.level = a.level;
      if (VALID_GRADE[a.grade]) data.grade = a.grade;
      if (a.percent != null && !isNaN(a.percent)) { data.percent = Math.max(0, Math.min(100, Math.round(+a.percent))); if (!data.grade) data.grade = ""; }
      Courses.add(data);
      return `added “${name}” to your courses`;
    }
    case "update_course": {
      const c = findCourse(a.match);
      if (!c) throw new Error(`I couldn't find a course matching “${a.match}”.`);
      const data = {};
      if (a.name) data.name = String(a.name).trim();
      if (VALID_LEVEL[a.level]) data.level = a.level;
      if (VALID_GRADE[a.grade]) { data.grade = a.grade; data.percent = ""; }
      if (a.percent != null && !isNaN(a.percent)) { data.percent = Math.max(0, Math.min(100, Math.round(+a.percent))); data.grade = ""; }
      if (!Object.keys(data).length) throw new Error("Nothing valid to update on that course.");
      Courses.update(c.id, data);
      return `updated “${c.name}”`;
    }
    case "delete_course": {
      const c = findCourse(a.match);
      if (!c) throw new Error(`I couldn't find a course matching “${a.match}”.`);
      const ok = await confirm("Delete course?", `“${c.name}” and its assignments will be permanently removed.`);
      if (!ok) return `kept “${c.name}” (delete cancelled)`;
      Courses.remove(c.id);
      return `deleted “${c.name}”`;
    }
    case "add_assignment": {
      const title = String(a.title || "").trim();
      if (!title) throw new Error("I need a title to add an assignment.");
      const data = { title };
      // Only attach a course when the user actually named one AND it matches a
      // real course. If they named a course we can't find, do NOT silently
      // dump it into whatever course is first — leave it unassigned and say so.
      const course = a.course ? findCourse(a.course) : null;
      let courseNote = "";
      if (course) data.courseId = course.id;
      else if (a.course) courseNote = ` (I couldn't find a class called “${a.course}”, so I left it unassigned — tell me the class and I'll move it)`;
      const due = cleanDate(a.due); if (due) data.due = due;
      const time = cleanTime(a.time); if (time) data.time = time;
      if (VALID_PRIO[a.priority]) data.priority = a.priority;
      if (VALID_TYPE[a.type]) data.type = a.type;
      if (a.duration && !isNaN(a.duration)) data.duration = Math.max(5, Math.round(+a.duration));
      Assignments.add(data);
      return `added “${title}”${course ? ` to ${course.name}` : ""}${due ? `, due ${due}` : ""}${courseNote}`;
    }
    case "update_assignment": {
      const t = findAssignment(a.match);
      if (!t) throw new Error(`I couldn't find an assignment matching “${a.match}”.`);
      const data = {};
      if (a.title) data.title = String(a.title).trim();
      const due = cleanDate(a.due); if (due) data.due = due;
      const time = cleanTime(a.time); if (time) data.time = time;
      if (VALID_PRIO[a.priority]) data.priority = a.priority;
      if (VALID_TYPE[a.type]) data.type = a.type;
      if (a.course) { const c = findCourse(a.course); if (c) data.courseId = c.id; }
      if (VALID_STATUS[a.status]) data.status = a.status;
      if (!Object.keys(data).length) throw new Error("Nothing valid to update on that assignment.");
      Assignments.update(t.id, data);
      if (data.status) Assignments.setStatus(t.id, data.status); // keep completedAt in sync
      return `updated “${t.title}”${due ? `, now due ${due}` : ""}`;
    }
    case "delete_assignment": {
      const t = findAssignment(a.match);
      if (!t) throw new Error(`I couldn't find an assignment matching “${a.match}”.`);
      const ok = await confirm("Delete assignment?", `“${t.title}” will be permanently removed.`);
      if (!ok) return `kept “${t.title}” (delete cancelled)`;
      Assignments.remove(t.id);
      return `deleted “${t.title}”`;
    }
    case "set_setting": {
      const key = String(a.key || "").trim();
      const spec = SETTING_SPECS[key];
      if (!spec) throw new Error(`I can't change “${key}”.`);
      const val = spec.coerce(a.value);
      if (val === undefined) throw new Error(`“${a.value}” isn't a valid value for ${spec.label}.`);
      S.settings[key] = val;
      save();
      // Apply theme/accent/motion/etc. on the next tick so the reply that
      // confirms the change is delivered to the chat BEFORE applyPrefs() may
      // fire a global re-render (which would otherwise land mid-reply).
      defer(() => applyPrefs());
      return `set ${spec.label} to ${spec.say ? spec.say(val) : val}`;
    }
    case "set_voice": {
      const name = String(a.name || a.value || "").trim().toLowerCase();
      const v = AEVEN_VOICES.find((x) => x.name.toLowerCase() === name)
        || AEVEN_VOICES.find((x) => x.name.toLowerCase().includes(name) && name);
      if (!v) throw new Error(`I don't have a voice called “${a.name || a.value}”.`);
      S.settings.aiVoice = v.id;
      setAevenVoice(v.id);
      save();
      return `switched my voice to ${v.name}`;
    }
    case "navigate": {
      const to = String(a.to || a.value || "").trim().toLowerCase();
      if (!NAV_TARGETS[to]) throw new Error(`I can't find a “${to}” page.`);
      // Defer the hash change so the confirmation reply is shown first.
      if (typeof window !== "undefined") defer(() => { window.location.hash = NAV_TARGETS[to]; });
      return `opened your ${to === "aeven" ? "Aeven AI" : to} page`;
    }
    case "check_in": {
      const data = {};
      for (const k of ["mood", "energy", "stress", "motivation"]) {
        if (a[k] != null && !isNaN(a[k])) data[k] = Math.max(1, Math.min(5, Math.round(+a[k])));
      }
      if (!Object.keys(data).length) throw new Error("Tell me how you're doing (mood, energy, or stress 1–5) and I'll log it.");
      Wellness.saveCheckin(data);
      return `logged today's check-in (${Object.entries(data).map(([k, v]) => `${k} ${v}/5`).join(", ")})`;
    }
    case "add_goal": {
      const title = String(a.title || "").trim();
      if (!title) throw new Error("I need the goal itself to add it.");
      const scope = ["today", "week", "term"].includes(a.scope) ? a.scope : "week";
      Goals.add(title, scope);
      return `added the ${scope} goal “${title}”`;
    }
    case "log_focus": {
      const mins = Math.round(+a.minutes);
      if (!mins || isNaN(mins) || mins < 1) throw new Error("How many minutes did you focus?");
      logFocus(mins);
      return `logged a ${mins}-minute focus session`;
    }
    default:
      throw new Error(`I don't know how to do that yet.`);
  }
}

/* Run every action in order, collecting result phrases. Never throws — a
 * failed op becomes a short "couldn't" note so the rest still run. */
async function runActions(actions, confirm) {
  const done = [];
  let changed = false;
  for (const a of actions) {
    try { done.push(await runAction(a, confirm)); changed = true; }
    catch (e) { done.push(e.message || "one change didn't work"); }
  }
  return { notes: done, changed };
}

/* ── main responder (async): try the LLM, fall back to local logic ──
 * If the /api/groq proxy is unreachable or unconfigured, or the call fails,
 * the local rule-based engine answers — so the app always works.
 *
 * opts.confirm: async (title, message) => boolean — required for the caller
 * to gate destructive actions (delete). Defaults to auto-confirm if omitted. */
export async function aevenRespond(input, activeConvoMessages = [], opts = {}) {
  const confirm = opts.confirm || (async () => true);
  if (!AI_ENABLED) return localRespond(input);
  try {
    const raw = await callLLM(input, activeConvoMessages, { voice: !!opts.voice });
    if (raw) {
      const { visibleText, actions } = extractActions(raw);
      if (actions.length) {
        const { notes, changed } = await runActions(actions, confirm);
        // Prefer Gemini's own confirmation sentence; if it left none, build one.
        const text = visibleText || `Done — ${notes.join("; ")}.`;
        // changed=true lets the caller refresh its view (dashboard/bubble)
        // without ai.js forcing a global re-render that would wipe an open chat.
        return { text, blocks: [], didAct: changed };
      }
      const local = localRespond(input);
      return { text: visibleText || raw, blocks: local.blocks || [] };
    }
    // Empty reply (e.g. a safety-filter finish reason) → local engine
    // answers instead, so the student never sees a blank bubble.
    return { ...localRespond(input, { degraded: true }), offline: true };
  } catch (err) {
    console.warn("[Aeven] LLM call failed, using local fallback:", err.message);
    /* `degraded` tells localRespond it is standing in for the real model, not
       answering normally. It matters for the default branch: the rule engine
       recognises about fifteen intents, so anything outside them (theme, voice,
       "add a course", any subject question) used to fall through to a confident
       status report about tasks — an answer to a question nobody asked, which
       is what makes Aeven look broken rather than offline. */
    const local = localRespond(input, { degraded: true });
    /* Flag it for the UI. This used to be quota-only, so the far more common
       cases — GROQ_API_KEY unset (the proxy answers 503), a network drop, all
       models failing — set nothing at all, and the student got a silently
       dumber Aeven with no indication anything was wrong. */
    local.offline = true;
    if (err && err.quota) local.quota = true;
    return local;
  }
}

/* ── AI plan explanation (Today's Plan page) ──
 * Asks Gemini to explain the REASONING behind the generated schedule in
 * plain, warm language so the student understands why their day is shaped
 * this way. Returns "" on any failure — the caller shows a local
 * deterministic explanation instead, so the page never depends on the API. */

/* ── Unit quizzes (Learn pages) ──
 * Generates a multiple-choice quiz for a Khan Academy course unit. Returns
 * [{q, options:[4], correct:<index>, why}] or throws — the Learn page shows
 * a friendly error and the Khan Academy practice link as fallback. */
export async function generateUnitQuiz(courseName, unitName, count = 5) {
  if (!AI_ENABLED) throw new Error("AI is offline");
  const prompt =
    `Write a ${count}-question multiple-choice quiz for a high-school student studying ` +
    `"${unitName}" in the course "${courseName}" (Khan Academy curriculum). ` +
    `Reply with ONLY a JSON array, no prose, no markdown fences. Each item: ` +
    `{"q":"question","options":["A","B","C","D"],"correct":<0-3>,"why":"one-sentence explanation"}. ` +
    `Questions must test real subject knowledge (not trivia about Khan Academy), ` +
    `increase slightly in difficulty, and have exactly one correct option.`;
  for (const model of GROQ_MODELS) {
    let res;
    try {
      res = await fetch(GROQ_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model, messages: [{ role: "user", content: prompt }], temperature: 0.5, max_tokens: 1400 }),
      });
    } catch { continue; }
    const data = await res.json().catch(() => null);
    /* Our proxy limits per IP, so a 429 will not clear by trying another
       model — stop instead of spending the rest of the budget on it. */
    if (res.status === 429) break;
    if (!res.ok) continue;
    const raw = data?.choices?.[0]?.message?.content?.trim() || "";
    const jsonText = raw.replace(/^```(?:json)?\s*|\s*```$/g, "");
    try {
      const arr = JSON.parse(jsonText.slice(jsonText.indexOf("["), jsonText.lastIndexOf("]") + 1));
      const clean = arr.filter((x) => x && x.q && Array.isArray(x.options) && x.options.length >= 2 && Number.isInteger(x.correct) && x.correct >= 0 && x.correct < x.options.length);
      if (clean.length >= 3) return clean.slice(0, count);
    } catch { /* malformed JSON — try next model */ }
  }
  throw new Error("Couldn't build a quiz right now");
}

/* ── Debrief → summary + review cards ──
 * A student writes freely about a study session, a lesson, a rough day. This
 * gives back what they'd actually want later: a couple of sentences of
 * summary, the points worth keeping, and flashcards to test themselves on.
 *
 * Never throws and never returns nothing. The API is one of several ways this
 * runs — offline, no key, a bad night for the model — and a page that only
 * works when the network does is not much use for a study tool. The local
 * fallback is honest work: real sentence extraction, and cards built from the
 * writing's own definitions and questions rather than invented facts. */
export async function debriefSummary(text) {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  if (!clean) return { summary: "", takeaways: [], cards: [], source: "empty" };
  if (AI_ENABLED) {
    const remote = await debriefRemote(clean);
    if (remote) return remote;
  }
  return { ...debriefLocal(clean), source: "local" };
}

async function debriefRemote(clean) {
  const prompt =
    "A student wrote this debrief after studying. Reply with ONLY a JSON object, no prose, no markdown fences:\n" +
    '{"summary":"2-3 sentences, second person, warm and plain","takeaways":["3-5 short points worth remembering"],' +
    '"cards":[{"front":"question or prompt","back":"the answer, one or two sentences"}]}\n' +
    "Write 3-6 cards. Base every card ONLY on what the student actually wrote — if they never mentioned something, " +
    "do not invent it. Where they sound unsure, make a card that tests exactly that. Keep fronts under 90 characters " +
    "and backs under 220. If the writing is feelings rather than material, still summarise it kindly and make the " +
    "cards about what they decided or noticed, not about facts they never stated.\n\nDebrief:\n" + clean.slice(0, 6000);
  for (const model of GROQ_MODELS) {
    let res;
    try {
      res = await fetch(GROQ_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model, messages: [{ role: "user", content: prompt }], temperature: 0.4, max_tokens: 1200 }),
      });
    } catch { continue; }
    /* Our proxy limits per IP, so a 429 will not clear by trying another
       model — stop instead of spending the rest of the budget on it. */
    if (res.status === 429) break;
    if (!res.ok) continue;
    const data = await res.json().catch(() => null);
    const raw = data?.choices?.[0]?.message?.content?.trim() || "";
    const body = raw.replace(/^```(?:json)?\s*|\s*```$/g, "");
    try {
      const o = JSON.parse(body.slice(body.indexOf("{"), body.lastIndexOf("}") + 1));
      const cards = (Array.isArray(o.cards) ? o.cards : [])
        .filter((c) => c && c.front && c.back)
        .map((c) => ({ front: String(c.front).trim().slice(0, 160), back: String(c.back).trim().slice(0, 400) }))
        .slice(0, 8);
      const summary = String(o.summary || "").trim();
      if (summary && cards.length) {
        return {
          summary,
          takeaways: (Array.isArray(o.takeaways) ? o.takeaways : [])
            .filter(Boolean).map((t) => String(t).trim().slice(0, 200)).slice(0, 6),
          cards,
          source: "aeven",
        };
      }
    } catch { /* malformed JSON — try the next model */ }
  }
  return null;
}

/* The offline distiller. Extractive, so nothing here is invented:
 *   • summary   — the highest-scoring sentences, in the order written
 *   • takeaways — sentences that read like a conclusion or a decision
 *   • cards     — built from the writing's own shapes: "X is Y" becomes a
 *                 definition card, a question the student asked themselves
 *                 becomes a card with their own following sentence as the
 *                 answer, and anything they flagged as unclear becomes the
 *                 card most worth revisiting. */
export function debriefLocal(clean) {
  const sentences = clean.split(/(?<=[.!?])\s+/).map((x) => x.trim()).filter((x) => x.length > 8);
  if (!sentences.length) return { summary: clean.slice(0, 200), takeaways: [], cards: [] };

  /* These are STEMS, so they are matched as prefixes: a closing \b after
   * "confus" would never match "confused", which is the only form anyone
   * actually writes. */
  const INSIGHT = /\b(because|so\b|therefore|means|realis|realiz|learned|learnt|key\b|important|need to|have to|next time)/i;
  const SHAKY = /\b(confus|stuck|unclear|don'?t get|didn'?t get|struggl|lost\b|no idea|not sure|unsure)/i;
  const weight = (x, i) => (i === 0 ? 2.5 : 0)
    + Math.min(x.length / 70, 1.6)
    + (INSIGHT.test(x) ? 1.6 : 0)
    + (SHAKY.test(x) ? 1.2 : 0);
  const ranked = sentences.map((x, i) => ({ x, i, w: weight(x, i) })).sort((a, b) => b.w - a.w);
  const summary = ranked.slice(0, Math.min(3, sentences.length))
    .sort((a, b) => a.i - b.i).map((r) => r.x).join(" ");

  const takeaways = sentences.filter((x) => INSIGHT.test(x)).slice(0, 5);

  const cards = [];
  const seen = new Set();
  const push = (front, back) => {
    const k = front.toLowerCase();
    if (front && back && !seen.has(k) && cards.length < 6) { seen.add(k); cards.push({ front, back }); }
  };

  /* A sentence that only LOOKS like a definition. "What is the difference
   * between X and Y?" fits "<subject> is <rest>" perfectly and turns into the
   * card "What is What?", so questions and bare pronouns are ruled out before
   * the pattern is trusted at all. */
  const NOT_A_SUBJECT = /^(what|how|why|when|who|which|where|this|that|these|those|it|there|they|he|she|i|we|you|the answer|the point)$/i;

  sentences.forEach((x, i) => {
    // A question they asked themselves — the next sentence is usually the
    // answer, and their own question is the best possible card front.
    if (/\?$/.test(x)) {
      if (sentences[i + 1]) push(x, sentences[i + 1]);
      return;   // never also read a question as a definition
    }
    // "A base case is the condition that…" → "What is a base case?"
    const def = x.match(/^(the |a |an )?([A-Za-z][\w' -]{2,42}?) (is|are|means|refers to) (.{12,})$/i);
    if (def && !NOT_A_SUBJECT.test(def[2].trim())) {
      const article = (def[1] || "").toLowerCase();
      const verb = /are/i.test(def[3]) ? "are" : "is";
      push(`What ${verb} ${article}${def[2].trim()}?`, x);
    }
    // Something they flagged as shaky is the thing most worth a card.
    if (SHAKY.test(x)) push("What still needs another pass?", x);
  });
  // Always leave at least one card: an empty deck reads as a failure.
  if (!cards.length) push("What did I take from this?", summary || sentences[0]);
  return { summary, takeaways, cards };
}

export async function explainTodayPlan(slots) {
  if (!AI_ENABLED || !slots.length) return "";
  const lines = slots.map((s) => `${s.time} · ${s.label} (${s.mins} min, ${s.kind})`).join("\n");
  const ck = Wellness.todayCheckin();
  const checkinLine = ck
    ? `My check-in today — mood ${ck.mood ?? "?"}/5, energy ${ck.energy ?? "?"}/5, stress ${ck.stress ?? "?"}/5, focus ${ck.motivation ?? "?"}/5. The plan's block length and break amount were sized to this.`
    : `I haven't checked in today, so the plan uses neutral pacing.`;
  const prompt =
    `Here is the study schedule the app generated for me today:\n${lines}\n\n` +
    `${checkinLine}\n\n` +
    `Explain the reasoning behind this plan as 3–4 SHORT bullet points — one line each, ` +
    `starting with "- ". LEAD with how my check-in shaped the pacing (block length, breaks, ` +
    `number of tasks), then cover the task ordering. Reference my actual tasks. Speak to me ` +
    `directly. Be concise and concrete. No intro sentence, no headings, no emoji — just bullets.`;
  try {
    return await callLLM(prompt, []);
  } catch {
    return "";
  }
}

/* Client-side call to Groq's OpenAI-compatible chat completions endpoint,
 * trying each model in GROQ_MODELS until one succeeds. Throws on total
 * failure (caller falls back to the local engine). Models list:
 *   https://console.groq.com/docs/models */
async function callLLM(message, activeConvoMessages = [], { voice = false } = {}) {
  // Settings → Aeven AI → "Use my data": when off, Aeven answers generically
  // without the student's courses/assignments in the prompt.
  let systemText = S.settings.aiContext === false
    ? AEVEN_SYSTEM_PROMPT
    : AEVEN_SYSTEM_PROMPT + `\n\n--- CONTEXT (the student's real data) ---\n` + buildContext();
  // Voice mode: the reply is SPOKEN aloud, so it must be short and natural —
  // this also makes the LLM generation and the text-to-speech both far faster.
  // Same model, same actions/capabilities — only the SPOKEN LENGTH changes.
  //
  // The formatting ban below MUST be scoped to the spoken sentence. An earlier
  // version said "No lists, no markdown ... Still perform any requested
  // actions" as two flat sentences, which is a direct contradiction: the action
  // protocol IS markdown — a ```aeven-actions fence wrapping a JSON list. Faced
  // with both rules the model obeyed the nearer, more concrete formatting one,
  // emitted the confirmation sentence and dropped the block. extractActions()
  // then found nothing, runActions() never ran, and Aeven SAID it had switched
  // the theme (or deleted the course) without doing it — the exact failure the
  // main prompt warns against with "EMIT the matching action — do not just
  // claim you did it". Text mode has no such instruction, which is why only
  // voice was broken. Keep the two scopes explicitly separate.
  if (voice) {
    systemText +=
      `\n\n--- VOICE MODE ---\n` +
      `Your SPOKEN sentence is read aloud. Keep it to 1–2 short sentences ` +
      `(under ~40 words): no lists, no markdown, no headings, no emoji — just ` +
      `natural spoken language. Be direct and get to the point.\n` +
      `SCOPE: that formatting rule applies ONLY to the spoken sentence. The ` +
      `ACTION PROTOCOL above is UNCHANGED in voice mode. If the student asks ` +
      `you to change anything, you MUST still emit the \`\`\`aeven-actions\`\`\` ` +
      `block at the very end of your reply, exactly as specified. The block is ` +
      `stripped before speaking, so it is never read aloud and does not count ` +
      `toward the word limit. Never claim you did something without emitting ` +
      `its action block.`;
  }
  const messages = [
    { role: "system", content: systemText },
    ...toGeminiHistory(activeConvoMessages).map((h) => ({
      role: h.role === "model" ? "assistant" : "user",
      content: h.text,
    })),
    { role: "user", content: message },
  ];

  let sawQuota = false;
  for (const model of GROQ_MODELS) {
    let res;
    try {
      res = await fetch(GROQ_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        /* max_tokens must cover REASONING + spoken sentence + action block.
           The gpt-oss models think before they answer and those reasoning
           tokens are billed against this same cap: measured live, "switch to
           light mode" in voice mode spent 235 of 276 completion tokens on
           reasoning, leaving room for the sentence but NOT the action block —
           so Aeven said it had switched the theme and emitted nothing. That is
           the exact "claims it did something" failure the VOICE MODE prompt
           warns against, reintroduced by a cap that was tuned for a
           non-reasoning model.

           900 verified against openai/gpt-oss-120b in production: reasoning
           completes, the sentence lands, the block survives. Speech is
           unaffected — the block is stripped before TTS, so a bigger cap costs
           latency only when the model actually uses it. */
        body: JSON.stringify({ model, messages, temperature: 0.6, max_tokens: voice ? 900 : 1400 }),
      });
    } catch (netErr) {
      console.warn(`[Aeven] ${model} network error, trying next:`, netErr.message);
      continue;
    }
    const data = await res.json().catch(() => null);
    if (res.ok) {
      const reply = data?.choices?.[0]?.message?.content?.trim() || "";
      if (reply) return reply;
      console.warn(`[Aeven] ${model} returned no text, trying next.`);
      continue;
    }
    console.warn(`[Aeven] ${model} failed: ${res.status} ${data?.error?.message || ""}`);
    if (res.status === 429) {
      sawQuota = true;
      /* Stop here rather than walking the rest of the list. Our own proxy
         rate-limits per IP, not per model, so retrying with a different model
         cannot succeed — it just spends two more of the requests that are
         already in short supply and makes the throttling last longer. */
      break;
    }
    // 4xx/5xx → fall through and try the next model
  }
  if (sawQuota) { const e = new Error("quota"); e.quota = true; throw e; }
  throw new Error("all models failed");
}

/* ── local rule-based engine (offline fallback / default) ── */
function localRespond(input, { degraded = false } = {}) {
  const q = input.toLowerCase();
  const tone = S.settings.aiTone === "direct";
  const hi = tone ? "" : `Alright ${firstName()} — `;

  // summarize: expects "summarize: <text>"
  if (/summari[sz]e/.test(q)) {
    const idx = input.indexOf(":");
    if (idx > -1 && input.length - idx > 40) return { text: "Here's the essence of what you pasted:", blocks: [summarize(input.slice(idx + 1))] };
    return { text: "Paste what you'd like condensed like this: **summarize: <your notes>** — I'll pull out the load-bearing sentences." };
  }
  // breakdown
  if (/break\s?down|split|steps/.test(q)) {
    let a = Assignments.open().find((x) => q.includes(x.title.toLowerCase().slice(0, 12).trim()));
    if (!a) a = prioritize().items[0]?.a;
    if (!a) return { text: "Nothing to break down yet — add an assignment first and I'll slice it into doable steps." };
    const b = breakdown(a);
    const total = b.steps.reduce((s, x) => s + x.mins, 0);
    return { text: `${hi}here's “${a.title}” as ${b.steps.length} concrete steps (~${Math.round(total / 60 * 10) / 10}h total). Start with step one — it's deliberately small.`, blocks: [b] };
  }
  // prioritize / what first
  if (/priorit|what.*(first|start)|order|catch up/.test(q)) {
    const p = prioritize();
    if (!p.items.length) return { text: "Your list is clear — nothing open with a deadline. Enjoy it, or bank some review time. 🎉" };
    return { text: `${hi}based on due dates, weight, and how you're feeling today, here's the order I'd work in:`, blocks: [p] };
  }
  // weekly plan
  if (/week|schedule/.test(q) && /plan|build|make|organi[sz]e|study/.test(q) || /plan my week/.test(q)) {
    return { text: `${hi}I spread your open work across the next 7 days, front-loading the hard things and keeping days under ~2.5h:`, blocks: [weeklyPlan()] };
  }
  // today plan / light day
  if (/today|light(er)? day/.test(q) && /plan|organi[sz]e|light/.test(q)) {
    const slots = todayPlan();
    const light = /light/.test(q);
    const chosen = light ? slots.filter((s) => s.kind !== "work").concat(slots.filter((s) => s.kind === "work").slice(0, 1)) : slots;
    return {
      text: light ? `${hi}low-energy days deserve small wins. One meaningful task, generous breaks:` : `${hi}here's a realistic shape for the rest of today:`,
      blocks: [{ type: "slots", slots: chosen }],
    };
  }
  // workload
  if (/workload|busy|heavy|how much/.test(q)) {
    const w = workload();
    const heavy = w.weeks.find((x) => x.count >= 5);
    return { text: heavy ? `Heads up — **${heavy.label.toLowerCase()}** is heavy (${heavy.count} deadlines). Start the biggest item 2–3 days early and it stops being scary.` : "Your load looks manageable. Here's the radar:", blocks: [w] };
  }
  // procrastination
  if (/procrastinat|putting off|avoid/.test(q)) {
    const r = procrastination();
    if (!r.length) return { text: "No procrastination patterns detected right now — everything aging on your list still has breathing room. 👏" };
    return { text: `I do see ${r.length} task${r.length > 1 ? "s" : ""} you've been circling: ${r.map((a) => `“${a.title}”`).join(", ")}. The fix is never motivation — it's shrinking the first step. Want me to break one down?` };
  }
  // exam prep
  if (/exam|midterm|final|test prep/.test(q)) {
    const ex = Assignments.exams()[0];
    if (!ex) return { text: "No exams on your radar. If one's coming, add it (type: Exam) and I'll build a countdown prep plan." };
    const d = daysBetween(todayStr(), ex.due);
    const b = breakdown(ex);
    return { text: `${hi}**${ex.title}** (${cName(ex.courseId)}) is in **${d} day${d === 1 ? "" : "s"}**. Daily active recall beats a cram — here's the loop I'd run each day:`, blocks: [b] };
  }
  // quiz
  if (/quiz/.test(q)) {
    const topic = input.replace(/.*quiz( me)?( on)?/i, "").trim();
    return { text: "Answer out loud before revealing — retrieval is the workout:", blocks: [quiz(topic)] };
  }
  // flashcards
  if (/flash\s?card/.test(q)) {
    const topic = input.replace(/.*flash\s?cards?( for| on)?/i, "").trim();
    return { text: "Tap a card to flip it. Make your own from these frames:", blocks: [flashcards(topic)] };
  }
  // coach / motivation / recap
  if (/motivat|coach|encourage|recap|summary of my|how am i doing|reflect/.test(q)) {
    return { text: coach().join(" "), blocks: [] };
  }
  // greetings
  if (/^(hi|hey|hello|yo|sup)\b/.test(q)) {
    const n = Assignments.dueWithin(2).length;
    return { text: `Hey ${firstName()}! 👋 ${n ? `You've got ${n} deadline${n > 1 ? "s" : ""} in the next 48 hours — want me to line them up?` : "Quiet horizon today. Good moment to get ahead or to rest — both count."}` };
  }
  if (/thank/.test(q)) return { text: "Anytime. Go make it a good study day. 🌿" };
  if (/help|what can you/.test(q)) return {
    text: "I'm woven into your workspace, so I work from your real data. Try:\n• **plan my week** — spreads work across days\n• **what should I start first?** — ranked with reasons\n• **break down** an assignment into steps\n• **exam prep** / **quiz me** / **flashcards**\n• **how's my workload?** / **am I procrastinating?**\n• **summarize: <paste notes>**",
  };
  /* ── nothing matched ──
     This branch used to return a status report — open tasks, streak, next
     action — for ANY unrecognised input. It reads as a non-sequitur: ask to
     switch to light mode and you are told about "8 open tasks" and an overdue
     item called "jjj". Confidently answering a question nobody asked is what
     makes Aeven look broken rather than limited.

     The rule engine understands roughly fifteen intents. Everything else —
     themes, voices, adding a course, any subject question — is handled by the
     LLM, so reaching here means either a genuinely unparseable message or, far
     more often, that the model is unreachable and this engine is standing in
     for it. Those two want different words, so say which one it is. */
  if (degraded) {
    return {
      text:
        `I'm on **offline mode** right now — my full AI isn't reachable, so I can only do the built-in things. ` +
        `Try *plan my week*, *what should I start first?*, *break down <assignment>*, *exam prep*, *quiz me*, or *how's my workload?*\n\n` +
        `Changing settings, adding or deleting courses and assignments, and open-ended questions need the full AI — those will work again once it's back.`,
      offline: true,
    };
  }
  return {
    text:
      `I didn't quite catch that one. Say it another way and I'll have a proper go — ` +
      `or try *plan my week*, *what should I start first?*, *break down <assignment>*, *quiz me*, or *how's my workload?*`,
  };
}
