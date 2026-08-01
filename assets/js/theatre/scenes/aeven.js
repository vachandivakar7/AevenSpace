/* ============================================================================
   Scene — Aeven answers   (/features/aeven-ai)

   The page claims Aeven has already read your week. This shows it: the cursor
   opens the panel, Aeven names a problem nobody asked it about, and the Today
   screen visibly changes underneath as a result.

   Two beats rather than the landing page's seven — a feature page wants one
   idea demonstrated, not a tour.
   ============================================================================ */

export default function aevenScenes(ctx) {
  var wait = ctx.wait, rand = ctx.rand;
  var cursor = ctx.cursor, ai = ctx.ai, aeven = ctx.aeven, today = ctx.today;
  var goToPage = ctx.goToPage, resetToday = ctx.resetToday;

  /* It notices — the insight arrives unprompted, from context it already has. */
  async function seqNotices() {
    await goToPage("today"); resetToday(); await wait(300);

    var head = aeven.querySelector(".hs-aeven-head");
    await cursor.toEl(head); await wait(rand(180, 320)); await cursor.press();
    await wait(240);

    await ai.type("Thursday has three things landing at once.");
    await wait(320);
    await ai.type("Your write-up doesn't need to be one of them — I've moved it to today.");

    today.querySelector(".hs-aeven-slot").classList.add("show");
    var coming = today.querySelector(".hs-coming");
    var row = coming.querySelectorAll(".hs-coming-row")[0];
    if (row) {
      row.style.opacity = "0"; row.style.transform = "translateY(6px)";
      await wait(320);
      row.style.opacity = ""; row.style.transform = "";
    }
    await ai.insight();
    await wait(1500);
  }

  /* It plans — the change is a proposal against the real day, not a nag. */
  async function seqPlans() {
    var rows = today.querySelectorAll(".hs-prio");
    if (rows.length) {
      await cursor.toEl(rows[0], { oy: 0, dur: 420 });
      rows[0].classList.add("now");
      await wait(rand(400, 620));
    }
    await ai.type("That leaves you forty-five minutes before practice. Enough for the outline.");
    await wait(1700);
  }

  return [seqNotices, seqPlans];
}
