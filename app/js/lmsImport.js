/** The assignment-import pipeline, shared by every route that brings work
 *  into AevenSpace: the LMS connectors on the Integrations screen and the
 *  paste importer for students whose school blocks both API tokens and
 *  calendar-event creation.
 *
 *  Takes a normalized list of items and merges them into the store, creating
 *  courses as needed. Work already held is UPDATED rather than skipped: a
 *  source that reports an assignment handed in marks it done here, and a
 *  deadline the teacher moved moves the row instead of duplicating it.
 *
 *  Item shape (everything but `title` optional):
 *    { title, course, due: "YYYY-MM-DD", time: "HH:MM", kind: "todo"|…,
 *      done, priority, points, notes, url, sourceId }
 *
 *  `sourceId` is the source's own id for the thing (a Canvas assignment id, an
 *  iCalendar UID). It is what makes a re-sync able to find the row it wrote
 *  last time; without one the importer falls back to title + course + due.
 *
 *  It lives in its own module rather than inside the Integrations view so both
 *  callers can reach it without importing each other in a circle. */
import { Assignments, Courses, nextCourseColor, save } from "./store.js";

export function importItems(items, sourceLabel) {
  let added = 0, skipped = 0, updated = 0;
  const courseByName = new Map(Courses.list().map((c) => [c.name.toLowerCase(), c]));
  const nameById = new Map(Courses.list().map((c) => [c.id, c.name.toLowerCase()]));

  // Dedup on title + course + due date, NOT title alone — two different
  // courses can each have a "Reading Response", and a weekly "Lab Quiz"
  // recurs on many dates. Keying on title alone silently dropped those.
  const dedupKey = (title, courseName, due) => `${(title || "").toLowerCase()}|${(courseName || "").toLowerCase()}|${due || ""}`;

  /* Two ways to recognise work already held.
   *
   * The source's own id is the reliable one. It survives a renamed assignment
   * and a deadline the teacher moved, which is what lets a re-sync UPDATE the
   * row we hold — mark it done, move its date — instead of leaving a stale
   * copy and adding a second one beside it.
   *
   * The title+course+due key is the fallback: rows imported before ids were
   * recorded, and the paste importer, which has no ids to give. A row matched
   * that way has its id filled in, so the next sync matches it directly. */
  const bySourceId = new Map();
  const byKey = new Map();
  for (const a of Assignments.list()) {
    if (a.sourceId) bySourceId.set(a.sourceId, a);
    byKey.set(dedupKey(a.title, nameById.get(a.courseId) || "", a.due), a);
  }

  const markDone = [];   // ids to flip in one batch, so the log gets one line
  let touched = false;   // any direct field write needs a save() at the end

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

    const byId = it.sourceId ? bySourceId.get(it.sourceId) : null;
    const existing = byId || byKey.get(key);
    if (existing) {
      let changed = false;
      // Remember the id so the next sync recognises this row without relying
      // on the title and date still matching.
      if (it.sourceId && existing.sourceId !== it.sourceId) {
        existing.sourceId = it.sourceId;
        bySourceId.set(it.sourceId, existing);
        changed = true;
      }
      /* A deadline the teacher moved should move the row we already hold.
       * Only when the id matched: a match on the fallback key means the due
       * date is part of what matched, so it cannot have changed. */
      if (byId && it.due && it.due !== existing.due) {
        existing.due = it.due;
        existing.time = it.time || "";
        changed = true;
      }
      /* The source is authoritative about whether the work was handed in, and
       * this is what carries a Canvas submission through to the assignment
       * list, the course page and the calendar — all of which read the one
       * `status` field.
       *
       * Only ever marks done, never reopens: a student who ticked something
       * off here should not have it come back because their LMS publishes no
       * submission state (no calendar feed does). */
      if (it.done && existing.status !== "done") { markDone.push(existing.id); changed = true; }
      if (changed) { touched = true; updated++; } else { skipped++; }
      return;
    }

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
    const row = Assignments.add({
      title: it.title,
      courseId: course?.id || null,
      sourceId: it.sourceId || "",  // so the next sync can find this row again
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
    byKey.set(key, row);
    if (it.sourceId) bySourceId.set(it.sourceId, row);
    added++;
    if (isTodo) todos++;
  });

  // One write and one activity line for the whole batch, rather than one of
  // each per assignment — a first sync can carry hundreds.
  if (touched) save();
  if (markDone.length) Assignments.setStatusMany(markDone, "done");
  return { added, skipped, updated, todos };
}
