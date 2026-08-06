/* Legal documents, read straight out of assets/legal.js at build time.
 *
 * There is exactly one copy of this text and it lives in assets/legal.js,
 * which the browser lazy-loads for the footer modals. Eleventy needs the same
 * text to render the standalone /legal/* pages, and the obvious shortcut —
 * pasting the documents into templates — would leave two copies to drift
 * apart, which for a privacy policy is a real problem rather than a tidiness
 * one.
 *
 * So instead we evaluate the DOCS literal out of that file. It is written as
 * a browser IIFE with no exports, so it cannot simply be require()d; the
 * slice between `var UPDATED` and the modal section is plain declarations and
 * runs safely on its own. If that file is ever restructured this throws at
 * build time rather than silently emitting empty pages. */
const fs = require("fs");
const path = require("path");

module.exports = function () {
  const src = fs.readFileSync(path.join(__dirname, "../../assets/legal.js"), "utf8");
  const start = src.indexOf("var UPDATED");
  const end = src.indexOf("/* ── modal");
  if (start === -1 || end === -1 || end <= start) {
    throw new Error("legal.js: could not locate the DOCS block — the standalone /legal pages would be empty. Check assets/legal.js structure.");
  }
  const chunk = src.slice(start, end);
  // eslint-disable-next-line no-new-func
  const { UPDATED, DOCS } = new Function(`${chunk}; return { UPDATED: UPDATED, DOCS: DOCS };`)();

  const keys = ["privacy", "terms", "promise", "accessibility"];
  const missing = keys.filter((k) => !DOCS[k] || !DOCS[k].body);
  if (missing.length) throw new Error(`legal.js: missing documents: ${missing.join(", ")}`);

  return {
    updated: UPDATED,
    docs: keys.map((key) => ({ key, slug: key, title: DOCS[key].title, body: DOCS[key].body })),
  };
};
