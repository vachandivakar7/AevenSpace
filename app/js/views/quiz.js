/** Quiz — a full-page test (Canvas/Quizlet style) for a Khan Academy unit.
 *  Route: #/quiz?c=<course name>&u=<unit name>&cid=<myCourseId>&k=<khan url>
 *
 *  All questions are laid out on one page. The student selects an answer per
 *  question, submits once, and lands on a graded results view showing each
 *  question with their pick vs. the correct answer + explanation. Score up
 *  top, "add a review assignment" if they struggled, retry, official practice. */
import { Assignments } from "../store.js";
import { h, icon, iconEl, toast, pageHead } from "../ui.js";
import { generateUnitQuiz } from "../ai.js";

const tomorrowISO = () => {
  const d = new Date(Date.now() + 864e5);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

const LETTERS = ["A", "B", "C", "D", "E", "F"];

function renderQuiz(el) {
    const qs = new URLSearchParams(location.hash.split("?")[1] || "");
    const courseName = qs.get("c") || "";
    const unitName = qs.get("u") || courseName;
    const courseId = qs.get("cid") || null;
    const khanUrl = qs.get("k") || "";
    el.innerHTML = "";

    const back = () => (location.hash = `#/learn?c=${encodeURIComponent(courseName)}`);

    el.append(pageHead("Quiz", unitName, `A quick test on ${unitName}, written for you by Aeven AI.`, [
      h("button", { class: "btn", onClick: back }, iconEl("chevL", 14), "Back to course"),
    ]));

    // loading state
    const stage = h("div", { class: "quiz-page" },
      h("div", { class: "card pad quiz-loading-page" },
        h("span", { class: "typing", html: "<i></i><i></i><i></i>" }),
        h("p", null, `Aeven is writing your ${unitName} quiz…`)));
    el.append(stage);

    generateUnitQuiz(courseName, unitName, 8).then((questions) => {
      // one selected index per question; null = unanswered
      const picks = questions.map(() => null);
      renderForm(questions, picks);
    }).catch(() => {
      stage.innerHTML = "";
      stage.append(h("div", { class: "card pad", style: "text-align:center;padding:2.5rem 1.5rem" },
        h("p", { style: "font-family:var(--font-serif);color:var(--slate);margin-bottom:1rem" },
          "Aeven couldn't build a quiz right now — the official exercises are always there."),
        khanUrl ? h("a", { class: "btn primary", href: khanUrl, target: "_blank", rel: "noopener" }, iconEl("edit", 14), "Practice on Khan Academy") : null,
        h("div", { style: "margin-top:0.8rem" },
          h("button", { class: "btn sm", onClick: back }, iconEl("chevL", 13), "Back to course"))));
    });

    /* ── the test: every question on one page ── */
    function renderForm(questions, picks) {
      stage.innerHTML = "";

      const cards = questions.map((q, qi) => {
        const opts = q.options.map((opt, oi) => {
          const optEl = h("button", { class: "quiz-opt", type: "button" },
            h("span", { class: "quiz-opt-key" }, LETTERS[oi] || String(oi + 1)),
            h("span", { class: "quiz-opt-text" }, opt));
          optEl.addEventListener("click", () => {
            picks[qi] = oi;
            card.querySelectorAll(".quiz-opt").forEach((o) => o.classList.remove("picked"));
            optEl.classList.add("picked");
            card.classList.remove("unanswered");
            updateStatus();
          });
          return optEl;
        });
        const card = h("div", { class: "card pad quiz-qcard", dataset: { q: String(qi) } },
          h("div", { class: "quiz-qhead" },
            h("span", { class: "quiz-qnum" }, `Question ${qi + 1}`),
            h("span", { class: "quiz-qof" }, `of ${questions.length}`)),
          h("p", { class: "quiz-q" }, q.q),
          h("div", { class: "quiz-opts" }, opts));
        return card;
      });

      const status = h("span", { class: "quiz-status" }, "");
      const submit = h("button", { class: "btn primary quiz-submit" }, iconEl("check", 14), "Submit test");
      const updateStatus = () => {
        const done = picks.filter((p) => p !== null).length;
        status.textContent = `${done} of ${questions.length} answered`;
      };
      updateStatus();

      submit.addEventListener("click", () => {
        const firstBlank = picks.findIndex((p) => p === null);
        if (firstBlank !== -1) {
          // flag every unanswered question, scroll to the first
          questions.forEach((_, qi) => cards[qi].classList.toggle("unanswered", picks[qi] === null));
          cards[firstBlank].scrollIntoView({ behavior: "smooth", block: "center" });
          toast("Answer every question before submitting");
          return;
        }
        const score = picks.reduce((s, p, qi) => s + (p === questions[qi].correct ? 1 : 0), 0);
        renderResults(questions, picks, score);
      });

      stage.append(
        h("div", { class: "quiz-list" }, cards),
        h("div", { class: "quiz-bar" }, status, submit));
    }

    /* ── graded results: every question reviewed ── */
    function renderResults(questions, picks, score) {
      stage.innerHTML = "";
      const pct = Math.round((score / questions.length) * 100);
      const good = pct >= 80;

      const reviews = questions.map((q, qi) => {
        const mine = picks[qi];
        const correct = q.correct;
        const optRows = q.options.map((opt, oi) => {
          const isCorrect = oi === correct;
          const isMine = oi === mine;
          const cls = "quiz-opt result"
            + (isCorrect ? " right" : "")
            + (isMine && !isCorrect ? " wrong" : "");
          return h("div", { class: cls },
            h("span", { class: "quiz-opt-key" }, LETTERS[oi] || String(oi + 1)),
            h("span", { class: "quiz-opt-text" }, opt),
            isCorrect ? h("span", { class: "quiz-opt-tag", html: icon("check", 12) })
              : isMine ? h("span", { class: "quiz-opt-tag wrong", html: icon("x", 12) }) : null);
        });
        return h("div", { class: "card pad quiz-qcard" },
          h("div", { class: "quiz-qhead" },
            h("span", { class: "quiz-qnum" }, `Question ${qi + 1}`),
            h("span", { class: `quiz-mark ${mine === correct ? "ok" : "no"}` },
              mine === correct ? "Correct" : "Incorrect")),
          h("p", { class: "quiz-q" }, q.q),
          h("div", { class: "quiz-opts" }, optRows),
          q.why ? h("p", { class: "quiz-why show" }, q.why) : null);
      });

      const scoreCard = h("div", { class: "card pad quiz-scorecard" + (good ? " good" : "") },
        h("div", { class: "quiz-score-ring" },
          h("span", { class: "quiz-score-big" }, `${score}/${questions.length}`),
          h("span", { class: "quiz-score-pct" }, `${pct}%`)),
        h("div", { class: "quiz-score-side" },
          h("h2", { class: "quiz-score-verdict" }, good ? "Strong — you're ready for the real thing." : "Good start — a quick review will lock it in."),
          h("div", { class: "quiz-score-actions" },
            !good ? h("button", {
              class: "btn primary sm", onClick: () => {
                Assignments.add({ title: `Review: ${unitName} (${courseName})`, courseId: courseId || null, due: tomorrowISO(), type: "assignment", notes: `Scored ${score}/${questions.length} on the Aeven quiz — rewatch the unit, then practice on Khan Academy` });
                toast("Review assignment added for tomorrow");
              },
            }, iconEl("plus", 13), "Add review assignment") : null,
            h("button", { class: "btn sm", onClick: () => { el.innerHTML = ""; renderQuiz(el); } }, iconEl("reset", 13), "Retake"),
            khanUrl ? h("a", { class: "btn sm", href: khanUrl, target: "_blank", rel: "noopener" }, iconEl("edit", 13), "Official practice") : null,
            h("button", { class: "btn sm", onClick: back }, iconEl("chevL", 13), "Back to course"))));

      stage.append(
        scoreCard,
        h("div", { class: "quiz-review-head" }, iconEl("book", 15), "Review your answers"),
        h("div", { class: "quiz-list" }, reviews),
        h("p", { class: "quiz-credit" }, "Quiz written by Aeven AI."));
      el.scrollTop = 0;
      window.scrollTo?.({ top: 0, behavior: "smooth" });
    }
}

export default {
  id: "quiz", title: "Quiz", icon: "spark",
  render(el) { renderQuiz(el); },
};
