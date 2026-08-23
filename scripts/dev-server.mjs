/* Minimal local dev server: static files from _site + the two /api routes the
   app actually calls (/api/groq, /api/tts).

   Why this exists rather than `vercel dev`: that command runs Eleventy as a
   managed subprocess and proxies to it, and on this machine the socket between
   the two dies seconds after boot — "Error: read ECONNRESET" — taking the whole
   server down with it. The app only needs two endpoints locally, so a single
   process with no subprocess to lose is both simpler and stable.

   Production is unaffected: Vercel still serves api/*.js as real functions. */
import { createServer } from "node:http";
import { readFile, stat, writeFile, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { join, extname, resolve } from "node:path";

const ROOT = resolve("_site");
const PORT = Number(process.env.PORT) || 3000;

const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
  ".webp": "image/webp", ".ico": "image/x-icon", ".woff2": "font/woff2",
  ".woff": "font/woff", ".mp3": "audio/mpeg", ".webmanifest": "application/manifest+json",
  ".txt": "text/plain; charset=utf-8", ".xml": "application/xml",
};

const readBody = (req) => new Promise((res, rej) => {
  let b = ""; req.on("data", (c) => { b += c; if (b.length > 1e6) req.destroy(); });
  req.on("end", () => res(b)); req.on("error", rej);
});

/* api/*.js are Vercel-style (req,res) handlers. Node's ServerResponse lacks the
   .status()/.json() sugar they use, so add just those two. */
function enrich(res) {
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (o) => { res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify(o)); return res; };
  res.send = (d) => { res.end(d); return res; };
  return res;
}

async function serveStatic(req, res, pathname) {
  // cleanUrls: /auth/signin -> /auth/signin.html, /app -> /app/index.html
  const candidates = [pathname, `${pathname}.html`, join(pathname, "index.html")];
  for (const c of candidates) {
    const file = join(ROOT, c);
    if (!file.startsWith(ROOT)) break;              // path traversal guard
    try {
      const s = await stat(file);
      if (!s.isFile()) continue;
      res.writeHead(200, { "Content-Type": TYPES[extname(file)] || "application/octet-stream" });
      res.end(await readFile(file));
      return true;
    } catch { /* try next shape */ }
  }
  return false;
}

const server = createServer(async (req, res) => {
  enrich(res);
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const pathname = decodeURIComponent(url.pathname);

  if (pathname.startsWith("/api/")) {
    const name = pathname.slice(5).split("/")[0];
    try {
      /* api/*.js are ES modules, but package.json cannot carry "type":"module"
         (eleventy.config.js is CommonJS and the build would break), so Node
         parses a .js dynamic import as CommonJS and throws "Cannot use import
         statement outside a module". Vercel's builder handles this; bare Node
         does not.

         So: copy the SOURCE into api/.dev-<name>.mjs, where the .mjs extension
         forces module parsing and sibling specifiers like ./_ratelimit.js still
         resolve because the file sits in the same directory. Written fresh per
         request, so edits to a handler are picked up without a restart. */
      const API = resolve("api");
      /* The handler's siblings need the same treatment — _ratelimit.js is
         itself ESM and is imported by name, so it too must be parsed as a
         module. Shim every api/*.js into a parallel .dev-*.mjs and rewrite the
         relative specifiers to match, so the whole graph loads as ESM. */
      const shims = [];
      const mkShim = async (base) => {
        let code = await readFile(join(API, `${base}.js`), "utf8");
        code = code.replace(/(from\s+["'])\.\/([A-Za-z0-9_-]+)\.js(["'])/g, "$1./.dev-$2.mjs$3");
        const f = join(API, `.dev-${base}.mjs`);
        await writeFile(f, code);
        shims.push(f);
      };
      for (const base of [name, "_ratelimit"]) {
        try { await mkShim(base); } catch { /* sibling may not exist */ }
      }
      let mod;
      try { mod = await import(`${pathToFileURL(join(API, `.dev-${name}.mjs`)).href}?t=${Date.now()}`); }
      finally { shims.forEach((f) => unlink(f).catch(() => {})); }
      req.query = Object.fromEntries(url.searchParams);
      if (req.method === "POST") {
        const raw = await readBody(req);
        try { req.body = JSON.parse(raw); } catch { req.body = raw; }
      }
      await mod.default(req, res);
    } catch (e) {
      console.error(`[api/${name}]`, e.message);
      if (!res.headersSent) res.status(500).json({ error: "Handler failed", detail: e.message });
    }
    return;
  }

  if (await serveStatic(req, res, pathname)) return;
  res.writeHead(404, { "Content-Type": "text/html; charset=utf-8" });
  res.end(await readFile(join(ROOT, "404.html")).catch(() => "404"));
});

server.listen(PORT, () => {
  console.log(`\n  ✅ AevenSpace dev server\n  → http://localhost:${PORT}\n`);
  console.log(`  API: /api/groq, /api/tts   (key ${process.env.GROQ_API_KEY ? "loaded ✅" : "MISSING ❌"})\n`);
});
