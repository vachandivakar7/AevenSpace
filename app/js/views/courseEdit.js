/** Course add / edit — a full, dedicated page (not a cramped modal) for
 *  creating a course or editing an existing one. Reached at
 *  #/course-edit  (new)  or  #/course-edit?id=<id>  (edit). Reads the id
 *  straight from the hash; on save it routes back to the detail page. */
import { Courses, COURSE_LEVELS, letterFromPercent } from "../store.js";
import { h, icon, iconEl, toast, seg } from "../ui.js";

const SWATCHES = ["#9BCB4B", "#6FB7E8", "#E8A33D", "#B48CE0", "#E57B9A", "#5BC9B1", "#E5744B", "#8A9BB8"];
const GRADES = ["", "A", "B", "C", "D", "F"];

function idFromHash() {
  const qs = (location.hash.split("?")[1] || "");
  return new URLSearchParams(qs).get("id");
}

export default {
  id: "course-edit", title: "Course", icon: "book",
  render(el) {
    const id = idFromHash();
    const existing = id ? Courses.get(id) : null;
    const c = existing || { name: "", code: "", color: SWATCHES[Courses.list().length % SWATCHES.length], teacher: "", room: "", grade: "", percent: "", level: "standard" };
    let color = c.color, level = c.level || "standard";
    el.innerHTML = "";

    const name = h("input", { class: "input", value: c.name, placeholder: "e.g. English Literature", maxlength: 60 });
    const code = h("input", { class: "input", value: c.code, placeholder: "e.g. ENG 401", maxlength: 16 });
    const teacher = h("input", { class: "input", value: c.teacher, placeholder: "e.g. Dr. Rivera" });
    const room = h("input", { class: "input", value: c.room, placeholder: "e.g. H-204" });
    const levelSeg = seg(COURSE_LEVELS.map((l) => ({ label: l.label, value: l.v })), level, (v) => (level = v));

    // Grade entry: type a number (%) and the letter is derived on the fly
    // (simple 10-point scale). Or pick a letter directly if that's all you
    // know. The letter — typed or derived — is what drives GPA.
    const percent = h("input", { class: "input", type: "number", min: 0, max: 100, step: 1, value: c.percent ?? "", placeholder: "e.g. 94" });
    const grade = h("select", { class: "select" }, GRADES.map((g) => h("option", { value: g, selected: g === c.grade }, g || "None")));
    const derived = h("span", { class: "ce-derived" });
    const paintDerived = () => {
      const p = percent.value.trim();
      if (p !== "" && !isNaN(p)) {
        const L = letterFromPercent(p);
        derived.textContent = `= ${L}`;
        derived.style.display = "";
      } else {
        derived.style.display = "none";
      }
    };
    // Typing a % clears any manually-picked letter (the % now owns the grade);
    // picking a letter clears the % (the letter now owns it) — they don't fight.
    percent.addEventListener("input", () => { if (percent.value.trim() !== "") grade.value = ""; paintDerived(); });
    grade.addEventListener("change", () => { if (grade.value) { percent.value = ""; } paintDerived(); });
    paintDerived();

    const swWrap = h("div", { class: "color-swatches" }, SWATCHES.map((col) => {
      const s = h("button", { class: "swatch" + (col === color ? " on" : ""), style: `background:${col}`, "aria-label": col });
      s.addEventListener("click", () => { color = col; swWrap.querySelectorAll(".swatch").forEach((x) => x.classList.remove("on")); s.classList.add("on"); preview(); });
      return s;
    }));

    // live preview chip so the color/level choice feels tangible
    const pvBand = h("div", { class: "ce-preview-band" });
    const pvName = h("div", { class: "ce-preview-name" });
    const pvCode = h("div", { class: "ce-preview-code" });
    const pvLevel = h("span", { class: "chip" });
    const previewCard = h("div", { class: "card ce-preview" }, pvBand,
      h("div", { class: "ce-preview-body" }, h("div", { style: "flex:1;min-width:0" }, pvName, pvCode), pvLevel));
    const preview = () => {
      pvBand.style.background = `linear-gradient(90deg, ${color}, color-mix(in srgb, ${color} 55%, transparent))`;
      pvName.textContent = name.value.trim() || "Course name";
      pvCode.textContent = code.value.trim() || "CODE";
      pvLevel.textContent = COURSE_LEVELS.find((l) => l.v === level)?.label || "Standard";
      pvLevel.style.color = color;
      pvLevel.style.background = `color-mix(in srgb, ${color} 18%, transparent)`;
    };
    name.addEventListener("input", preview);
    code.addEventListener("input", preview);
    levelSeg.addEventListener("click", () => setTimeout(preview, 0));
    preview();

    const cancel = () => { location.hash = existing ? `#/course?id=${existing.id}` : "#/courses"; };
    const submit = () => {
      if (!name.value.trim()) { name.classList.add("invalid"); name.focus(); return; }
      const pctVal = percent.value.trim();
      const data = {
        name: name.value.trim(),
        code: code.value.trim() || name.value.trim().slice(0, 8).toUpperCase(),
        color, teacher: teacher.value.trim(), room: room.value.trim(),
        grade: grade.value,
        percent: pctVal === "" ? "" : Math.max(0, Math.min(100, Math.round(+pctVal))),
        level,
      };
      if (existing) { Courses.update(existing.id, data); toast("Course updated"); location.hash = `#/course?id=${existing.id}`; }
      else { const created = Courses.add(data); toast("Course added"); location.hash = `#/course?id=${created.id}`; }
    };
    name.addEventListener("keydown", (e) => { if (e.key === "Enter") submit(); });

    const back = h("button", { class: "cd-back", onClick: cancel }, iconEl("chevL", 15), existing ? "Course" : "Courses");

    const form = h("div", { class: "card pad ce-form" },
      h("h1", { class: "ce-title" }, existing ? "Edit course" : "New course"),
      h("p", { class: "ce-sub" }, "Set up the essentials — you can add assignments once it's created."),
      h("div", { class: "form-grid ce-grid" },
        h("div", { class: "field span2" }, h("label", null, "Course name"), name),
        h("div", { class: "field" }, h("label", null, "Course code"), code),
        h("div", { class: "field" }, h("label", null, "Number grade (%)"),
          h("div", { class: "ce-grade-row" }, percent, derived)),
        h("div", { class: "field span2" }, h("label", null, "Or pick a letter"), grade,
          h("p", { class: "ce-hint" }, "Type a % and the letter is set automatically (90+ A, 80+ B, 70+ C, 60+ D). GPA always uses the letter.")),
        h("div", { class: "field span2" }, h("label", null, "Level"), levelSeg,
          h("p", { class: "ce-hint" }, "Honors adds +0.5 and AP adds +1.0 to your weighted GPA.")),
        h("div", { class: "field" }, h("label", null, "Teacher"), teacher),
        h("div", { class: "field" }, h("label", null, "Room"), room),
        h("div", { class: "field span2" }, h("label", null, "Color"), swWrap)),
      h("div", { class: "ce-actions" },
        h("button", { class: "btn", onClick: cancel }, "Cancel"),
        h("button", { class: "btn primary", onClick: submit }, existing ? "Save changes" : "Create course")));

    el.append(back,
      h("div", { class: "ce-layout" },
        form,
        h("div", { class: "ce-side" },
          h("div", { class: "ce-side-label" }, "Preview"),
          previewCard)));
  },
};
