/* Content-hash the build's own assets and rewrite every reference to them.
 *
 * Runs after Eleventy. Turns /assets/css/aeven.css into
 * /assets/css/aeven.4f3a91c2.css and updates the HTML, CSS and manifest that
 * point at it. Because the filename changes whenever the bytes change, the
 * files can be served with a one-year immutable cache — a returning visitor
 * re-downloads only what actually changed, and never sees a stale asset.
 *
 * This replaces the hand-maintained ?v=20260731c query strings, which had the
 * opposite failure mode in both directions: forget to bump one and visitors
 * keep a stale file; bump the shared one and everybody re-downloads everything.
 *
 * Deliberately NOT hashed, because things outside the build reference them by
 * a stable path: the brand icons and social cards (linked from other sites and
 * from cached social-network crawls), the web manifest, robots.txt and
 * sitemap.xml.
 */
import { createHash } from "node:crypto";
import {
  readFileSync, writeFileSync, renameSync, readdirSync, statSync,
} from "node:fs";
import { join, dirname, basename, extname, relative } from "node:path";

const OUT = "_site";
const HASHABLE = new Set([".css", ".js", ".woff2", ".svg", ".png", ".jpg", ".jpeg", ".webp"]);
const KEEP_STABLE = [
  // Brand assets are linked externally (social crawls, the manifest, other
  // sites), so their paths have to stay put — EXCEPT the integration logos,
  // which only ever appear inside our own pages. Those were getting the
  // one-year immutable header with no hash to break it, so fixing a logo left
  // every returning visitor on the old one for up to a year.
  /^\/assets\/brand\/(?!integrations\/)/,
  /^\/site\.webmanifest$/,
  /^\/robots\.txt$/,
  /^\/sitemap\.xml$/,
];

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

const all = walk(OUT);
const urlOf = (p) => "/" + relative(OUT, p).split("\\").join("/");

// The app, admin and auth screens are copied verbatim and maintain their own
// versioning; rewriting their references is out of scope for the site build.
const assets = all.filter((p) => {
  const url = urlOf(p);
  if (!HASHABLE.has(extname(p))) return false;
  if (KEEP_STABLE.some((re) => re.test(url))) return false;
  return url.startsWith("/assets/");
});

const rename = new Map(); // old url -> new url
for (const p of assets) {
  const buf = readFileSync(p);
  const hash = createHash("sha256").update(buf).digest("hex").slice(0, 8);
  const ext = extname(p);
  const next = join(dirname(p), `${basename(p, ext)}.${hash}${ext}`);
  renameSync(p, next);
  rename.set(urlOf(p), urlOf(next));
}

// Rewrite references. Text files only, and the query-string form too so any
// remaining ?v= is swallowed rather than left pointing at a missing file.
const TEXT = new Set([".html", ".css", ".js", ".xml", ".webmanifest", ".svg", ".txt"]);
let edits = 0;
for (const p of walk(OUT)) {
  if (!TEXT.has(extname(p))) continue;
  let s = readFileSync(p, "utf8");
  const before = s;
  for (const [from, to] of rename) {
    if (!s.includes(from)) continue;
    s = s.split(`${from}?v=`).join(`${to}?v=`); // normalise first
    s = s.split(from).join(to);
  }
  s = s.replace(/(\/assets\/[^"')\s]+?)\?v=[\w.]+/g, "$1"); // hashed names make ?v= redundant
  if (s !== before) { writeFileSync(p, s); edits++; }
}

console.log(`[hash] ${rename.size} assets hashed, ${edits} files rewritten`);
