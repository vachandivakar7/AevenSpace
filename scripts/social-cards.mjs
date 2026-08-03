/* Generate a 1200x630 social card per page.
 *
 * Every page shared the same card, so a link to /pricing and a link to
 * /for-schools unfurled identically. This renders one per page carrying that
 * page's own eyebrow and headline, read from the built HTML so the card and the
 * page can never disagree.
 *
 * Run with `npm run cards` after a build, then commit the output. It is not
 * part of `npm run build`: the deploy environment has no browser, and these
 * only change when a page's headline does.
 */
import { chromium } from "playwright";
import { readFileSync, writeFileSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const OUT_DIR = "assets/brand/cards";
const SITE = "_site";
mkdirSync(OUT_DIR, { recursive: true });

function walk(dir, out = []) {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (n.endsWith(".html")) out.push(p);
  }
  return out;
}

const strip = (s) => s.replace(/<[^>]*>/g, "").replace(/\s+/g, " ")
  .replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/&quot;/g, '"')
  .replace(/&ldquo;|&rdquo;/g, '"').replace(/&ndash;/g, "–").replace(/&mdash;/g, "—")
  .replace(/&hellip;/g, "…").trim();

const pages = walk(SITE)
  .filter((p) => !/_site\/(app|admin|auth)\//.test(p))
  .map((p) => {
    const html = readFileSync(p, "utf8");
    if (/name="robots" content="noindex/.test(html)) return null;
    const url = "/" + relative(SITE, p).replace(/index\.html$/, "").replace(/\.html$/, "");
    const h1 = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/);
    const eyebrow = html.match(/class="[^"]*(?:pg-eyebrow|ms-eyebrow|pr-eyebrow|feyebrow|fkicker)[^"]*"[^>]*>([\s\S]*?)<\/span>/);
    const desc = html.match(/<meta name="description" content="([^"]*)"/);
    return {
      slug: url === "/" ? "home" : url.replace(/^\//, "").replace(/\/$/, "").replace(/\//g, "-"),
      eyebrow: eyebrow ? strip(eyebrow[1]) : "AevenSpace",
      title: h1 ? strip(h1[1]) : "AevenSpace",
      desc: desc ? strip(desc[1]) : "",
    };
  })
  .filter(Boolean);

const FONT = (f) => readFileSync(`assets/fonts/${f}`).toString("base64");
const fig = FONT("figtree-400-latin.woff2");

/* Headings match the site's Times New Roman. Nothing to embed — but this
   renders in headless Chromium, so whether the card gets true Times depends on
   what the rendering box has installed. On a bare Linux CI image none of these
   exist and the cards fall back to Chromium's default serif (DejaVu/Liberation
   metrics), which is close but not identical to a browser on Windows/macOS.
   Install a msttcorefonts or liberation-fonts package there to match exactly. */
const SERIF = `"Times New Roman", Times, "Liberation Serif", "Nimbus Roman", serif`;

const b = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium" });
const page = await b.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });

for (const p of pages) {
  // Long headlines get a smaller size rather than overflowing the card.
  const size = p.title.length > 46 ? 62 : p.title.length > 30 ? 72 : 86;
  await page.setContent(`<!doctype html><meta charset="utf-8"><style>
    @font-face{font-family:Figtree;src:url(data:font/woff2;base64,${fig}) format('woff2');font-weight:400 700}
    *{margin:0;box-sizing:border-box}
    body{width:1200px;height:630px;background:#f5ead8;color:#201e1d;font-family:Figtree,sans-serif;
         padding:72px 80px;display:flex;flex-direction:column}
    .brand{display:flex;align-items:center;gap:15px;font-family:${SERIF};font-size:34px;letter-spacing:-.01em}
    .eyebrow{margin-top:auto;font-weight:600;font-size:19px;letter-spacing:.14em;text-transform:uppercase;color:#8c491a}
    h1{font-family:${SERIF};font-size:${size}px;line-height:1.03;letter-spacing:-.035em;margin:20px 0 0;max-width:17ch}
    p{font-size:25px;line-height:1.45;color:rgba(32,30,29,.72);margin:24px 0 0;max-width:46ch;
      display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
    .foot{margin-top:auto;padding-top:30px;font-weight:600;font-size:20px;color:rgba(32,30,29,.65);
          display:flex;align-items:center;gap:13px}
    .dot{width:9px;height:9px;border-radius:999px;background:#7a8a5e}
  </style>
  <div class="brand">
    <svg width="46" height="46" viewBox="0 0 48 48"><defs><clipPath id="c"><circle cx="16.5" cy="24" r="15.5"/></clipPath></defs>
      <circle cx="16.5" cy="24" r="15.5" fill="#c67139"/><circle cx="31.5" cy="24" r="15.5" fill="#7a8a5e"/>
      <g clip-path="url(#c)"><circle cx="31.5" cy="24" r="15.5" fill="#3d472b"/></g></svg>
    <span>aevenspace</span>
  </div>
  <div class="eyebrow">${p.eyebrow}</div>
  <h1>${p.title}</h1>
  <p>${p.desc}</p>
  <div class="foot"><span class="dot"></span>Free for students, forever</div>`);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(120);
  await page.screenshot({ path: `${OUT_DIR}/${p.slug}.png` });
  console.log(`  ${p.slug.padEnd(22)} ${p.title.slice(0, 52)}`);
}

writeFileSync("src/_data/cards.json",
  JSON.stringify(Object.fromEntries(pages.map((p) => [p.slug, true])), null, 2) + "\n");
console.log(`\n${pages.length} cards written to ${OUT_DIR}`);
await b.close();
