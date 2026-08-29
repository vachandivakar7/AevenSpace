/** The assignment-import pipeline, shared by every route that brings work
 *  into AevenSpace: the LMS connectors on the Integrations screen and the
 *  paste importer for students whose school blocks both API tokens and
 *  calendar-event creation.
 *
 *  Takes a normalized list of items and merges them into the store, creating
 *  courses as needed and skipping duplicates. Item shape (everything but
 *  `title` optional):
 *    { title, course, due: "YYYY-MM-DD", time: "HH:MM", kind: "todo"|…,
 *      done, priority, points, notes, url }
 *
 *  It lives in its own module rather than inside the Integrations view so both
 *  callers can reach it without importing each other in a circle. */
import { Assignments, Courses, nextCourseColor } from "./store.js";

export function importItems(items, sourceLabel) {
  let added = 0, skipped = 0;
  const courseByName = new Map(Courses.list().map((c) => [c.name.toLowerCase(), c]));
  const nameById = new Map(Courses.list().map((c) => [c.id, c.name.toLowerCase()]));

  // Dedup on title + course + due date, NOT title alone — two different
  // courses can each have a "Reading Response", and a weekly "Lab Quiz"
  // recurs on many dates. Keying on title alone silently dropped those.
  const dedupKey = (title, courseName, due) => `${(title || "").toLowerCase()}|${(courseName || "").toLowerCase()}|${due || ""}`;
  const seen = new Set(Assignments.list().map((a) => dedupKey(a.title, nameById.get(a.courseId) || "", a.due)));

  let todos = 0;
  items.forEach((it) => {
    if (!it.title) return;
    let course = it.course ? courseByName.get(it.course.toLowerCase()) : null;
    if (it.course && !course) {
      course = Courses.add({ name: it.course, code: it.course.slice(0, 8).toUpperCase(), color: nextCourseColor() });
      courseByName.set(it.course.toLowerCase(), course);
      nameById.set(course.id, it.course.toLowerCase());
    }
    const courseName = course?.name || it.course || "";
    const key = dedupKey(it.title, courseName, it.due || null);
    if (seen.has(key)) { skipped++; return; }

    // A student-written To-Do (Canvas calendar "My To Do", Google/Outlook
    // tasks) is its own kind of work: usually a short errand rather than a
    // graded task, so it gets its own type, a shorter default estimate, and
    // it keeps whatever the source said about priority and completion.
    const isTodo = it.kind === "todo";
    const note = [
      it.notes ? it.notes.replace(/\s+/g, " ").slice(0, 280) : "",
      it.points ? `Worth ${it.points} points` : "",
      `Imported from ${sourceLabel}`,
    ].filter(Boolean).join(" · ");
    Assignments.add({
      title: it.title,
      courseId: course?.id || null,
      due: it.due || null,
      time: it.time || "",
      status: it.done ? "done" : "todo",
      completedAt: it.done ? Date.now() : null,
      priority: it.priority || "med",
      type: isTodo ? "todo"
        : /exam|midterm|final|quiz|test/i.test(it.title) ? "exam" : "assignment",
      duration: isTodo ? 30 : 60,
      notes: note,
      source: sourceLabel,   // provenance badge in the Organic assignments rows
      sourceUrl: it.url || "", // "Open in Canvas" on the row, when the feed gives one
    });
    seen.add(key);
    added++;
    if (isTodo) todos++;
  });
  return { added, skipped, todos };
}
