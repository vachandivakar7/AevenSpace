/** Projects & Extracurriculars — ongoing activities the student fits into
 *  their day (chess, swim, a science-fair project, an instrument). Each one
 *  reserves a daily time block that the Today planner slots into the schedule.
 *
 *  Unlike assignments (one-off, a single due date), these recur: you set what
 *  it's about, how many minutes a day it takes, and which days it happens. */
import { Extracurriculars, todayStr } from "../store.js";
import { h, icon, iconEl, pageHead, emptyState, toast, toastUndo, fmt, openModal, closeModal, confirmModal } from "../ui.js";

const DAYS = [["Su", 0], ["Mo", 1], ["Tu", 2], ["We", 3], ["Th", 4], ["Fr", 5], ["Sa", 6]];

function daysLabel(days) {
  if (!days || days.length === 0 || days.length === 7) return "Every day";
  const set = [...days].sort((a, b) => a - b);
  if (set.join() === "1,2,3,4,5") return "Weekdays";
  if (set.join() === "0,6") return "Weekends";
  return set.map((d) => DAYS[d][0]).join(" · ");
}

/* Add / edit modal — asks name, what it's about, minutes/day, and days. */
function openActivityModal(existing = null, onSaved = null) {
  const e = existing || { name: "", about: "", minutesPerDay: 45, days: [] };
  let days = [...(e.days || [])];

  const name = h("input", { class: "input", value: e.name, placeholder: "e.g. Chess club, Swim practice", maxlength: 60 });
  const about = h("textarea", { class: "input", placeholder: "What is it? Any goal you're working toward…" }, e.about || "");
  const minutes = h("input", { class: "input", type: "number", min: 5, step: 5, value: e.minutesPerDay, style: "max-width:96px" });

  // minutes/day quick presets
  const MIN_PRESETS = [[30, "30m"], [45, "45m"], [60, "1h"], [90, "1.5h"], [120, "2h"]];
  const minChips = h("div", { class: "est-chips" });
  const syncMinChips = () => minChips.querySelectorAll("button").forEach((b) => b.classList.toggle("on", +b.dataset.mins === +minutes.value));
  MIN_PRESETS.forEach(([m, label]) => {
    const chip = h("button", { class: "est-chip", type: "button", dataset: { mins: String(m) } }, label);
    chip.addEventListener("click", () => { minutes.value = m; syncMinChips(); });
    minChips.append(chip);
  });
  minutes.addEventListener("input", syncMinChips);
  syncMinChips();

  // day toggles — none selected means "every day"
  const dayWrap = h("div", { class: "ec-days" });
  DAYS.forEach(([label, idx]) => {
    const btn = h("button", { class: "ec-day" + (days.includes(idx) ? " on" : ""), type: "button" }, label);
    btn.addEventListener("click", () => {
      if (days.includes(idx)) days = days.filter((d) => d !== idx);
      else days.push(idx);
      btn.classList.toggle("on");
    });
    dayWrap.append(btn);
  });

  const submit = () => {
    const nm = name.value.trim();
    if (!nm) { name.focus(); name.classList.add("invalid"); return; }
    const data = { name: nm, about: about.value.trim(), minutesPerDay: Math.max(5, +minutes.value || 45), days: [...days].sort((a, b) => a - b) };
    if (existing) { Extracurriculars.update(existing.id, data); toast("Activity updated"); }
    else { Extracurriculars.add(data); toast("Activity added — it'll show in Today's plan"); }
    closeModal();
    onSaved?.();
  };
  const submitBtn = h("button", { class: "btn primary", onClick: submit }, existing ? "Save changes" : "Add activity");

  openModal({
    title: existing ? "Edit activity" : "New activity",
    wide: true,
    body: [
      h("div", { class: "field" }, h("label", null, "Name"), name),
      h("div", { class: "field" }, h("label", null, "What's it about?"), about),
      h("div", { class: "form-grid" },
        h("div", { class: "field span2" }, h("label", null, "Time per day"),
          h("div", { class: "est-wrap" }, minChips, h("div", { class: "est-num" }, minutes, h("span", { class: "est-unit" }, "min")))),
        h("div", { class: "field span2" }, h("label", null, "Which days?"),
          h("div", null, dayWrap, h("div", { class: "field-hint" }, "Leave all off for every day")))),
    ],
    footer: [h("button", { class: "btn", onClick: () => closeModal() }, "Cancel"), submitBtn],
  });
  name.addEventListener("keydown", (ev) => ev.key === "Enter" && submit());
}

function activityCard(e, rerender) {
  const today = Extracurriculars.onDate(todayStr()).some((x) => x.id === e.id);
  return h("div", { class: "card ec-card", style: `--ec:${e.color}` },
    h("div", { class: "ec-band" }),
    h("div", { class: "ec-body" },
      h("div", { class: "ec-top" },
        h("div", { class: "ec-name" }, e.name),
        h("span", { class: "ec-time" }, fmt.mins(e.minutesPerDay), "/day")),
      e.about ? h("p", { class: "ec-about" }, e.about) : null,
      h("div", { class: "ec-foot" },
        h("span", { class: "ec-days-label" }, iconEl("calendar", 12), daysLabel(e.days)),
        today ? h("span", { class: "ec-today" }, "Today") : null),
      h("div", { class: "ec-actions" },
        h("button", { class: "mini-btn", title: "Edit", html: icon("edit", 14), onClick: () => openActivityModal(e, rerender) }),
        h("button", { class: "mini-btn danger", title: "Remove", html: icon("trash", 14), onClick: async () => {
          if (await confirmModal("Remove activity?", `“${e.name}” will be removed from your schedule.`, "Remove")) { const snap = { ...e }; Extracurriculars.remove(e.id); toastUndo("Activity removed", () => { Extracurriculars.restore(snap); rerender(); }); rerender(); }
        } }))));
}

export default {
  id: "projects", title: "Projects & Activities", icon: "target",
  render(el) {
    const rerender = () => this.render(el);
    const list = Extracurriculars.list();
    el.innerHTML = "";

    el.append(pageHead("", "Projects & Activities", list.length ? `${list.length} ongoing` : "Ongoing activities you fit into your day", [
      h("button", { class: "btn primary", onClick: () => openActivityModal(null, rerender) }, iconEl("plus", 15), "New activity"),
    ]));

    el.append(
      list.length
        ? h("div", { class: "grid g3 ec-grid" }, list.map((e) => activityCard(e, rerender)))
        : emptyState("target", "No activities yet", "Add ongoing things like chess, swim, or a project — Aeven fits the time into your daily plan.", { label: "Add an activity", onClick: () => openActivityModal(null, rerender) }));
  },
};
