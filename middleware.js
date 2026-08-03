/* ============================================================================
   Pre-launch gate.

   Until the release instant, every URL on the domain serves /coming-soon and
   nothing else — the marketing site, the app, the auth screens, the admin
   console, the sitemap, the stylesheets. Runs at the edge, ahead of the cache,
   so it applies to the static build without rebuilding it.

   It comes off by itself. After RELEASE_AT the first line returns and the file
   is a no-op forever; there is nothing to remember to undo on the day.

   ── Getting in while it is shut ───────────────────────────────────────────
   Visit any URL with ?key=<PREVIEW_KEY> once. That sets a cookie and drops the
   key from the address bar; the browser is let through for 30 days after.

   ── Both values are overridable from the Vercel dashboard ─────────────────
   Project → Settings → Environment Variables, no deploy needed:
     RELEASE_AT   ISO 8601 instant. Default below is 25 Aug 2026, 00:00 US
                  Eastern (EDT = UTC-4). Change the offset if you meant a
                  different midnight — 2026-08-25T00:00:00Z is UTC.
     PREVIEW_KEY  The bypass key. The default is committed to this repo, so
                  treat it as a doorbell rather than a lock and set a real one
                  in the dashboard if it matters.

   This hides the site; it is not authentication. Anyone with the key gets in,
   and the gate is only as good as the deployment it runs on. If you need a
   guarantee rather than a good default, turn on Vercel's own Deployment
   Protection (Project → Settings → Deployment Protection), which sits in front
   of this and cannot be talked past.
   ========================================================================= */
import { next, rewrite } from "@vercel/functions";

/* Everything except Vercel's own internals. Assets are matched too, on purpose:
   /assets/hero-sim.js and the stylesheet describe the product as clearly as any
   page does, so they are behind the gate with the rest of it. */
export const config = {
  matcher: "/((?!_vercel).*)",
};

const RELEASE_AT = process.env.RELEASE_AT || "2026-08-25T04:00:00Z";
const PREVIEW_KEY = process.env.PREVIEW_KEY || "aeven-early-2026";
const COOKIE = "aeven_preview";
const THIRTY_DAYS = 60 * 60 * 24 * 30;

/* The holding page is deliberately self-contained, so this is the whole of what
   has to reach a locked-out visitor: the page, and the fonts and favicons it
   asks for. */
const OPEN_PATHS = new Set(["/coming-soon", "/coming-soon/", "/site.webmanifest", "/favicon.ico"]);
const OPEN_PREFIXES = ["/assets/fonts/", "/assets/brand/"];

/* Read straight from the header rather than request.cookies, which is an
   enrichment the runtime adds and not something to depend on for the one check
   that decides whether the site is visible. */
function cookie(request, name) {
  const jar = request.headers.get("cookie");
  if (!jar) return null;
  for (const part of jar.split(";")) {
    const raw = part.trim();
    if (raw.startsWith(name + "=")) return raw.slice(name.length + 1);
  }
  return null;
}

export default function middleware(request) {
  /* An unparseable RELEASE_AT gives NaN, and every comparison against NaN is
     false — so a typo in the dashboard leaves the site shut rather than
     throwing it open. That is the right way round for this to fail. */
  const released = Date.now() >= Date.parse(RELEASE_AT);
  if (released) return next();

  const url = new URL(request.url);
  const { pathname } = url;

  /* Arriving with the key: remember this browser, then bounce to the clean URL
     so the key is not left sitting in the address bar to be screenshotted,
     shared or pasted into a bug report. */
  if (url.searchParams.get("key") === PREVIEW_KEY) {
    url.searchParams.delete("key");
    return new Response(null, {
      status: 302,
      headers: {
        Location: url.pathname + url.search,
        "Set-Cookie": `${COOKIE}=${PREVIEW_KEY}; Path=/; Max-Age=${THIRTY_DAYS}; HttpOnly; Secure; SameSite=Lax`,
        "Cache-Control": "no-store",
      },
    });
  }

  if (cookie(request, COOKIE) === PREVIEW_KEY) return next();

  /* Crawlers get told the whole domain is closed, and get told it from here so
     it reverts on release day along with everything else. A disallow committed
     to robots.txt would have to be remembered and undone by hand. */
  if (pathname === "/robots.txt") {
    return new Response("User-agent: *\nDisallow: /\n", {
      headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
    });
  }

  if (OPEN_PATHS.has(pathname) || OPEN_PREFIXES.some((p) => pathname.startsWith(p))) return next();

  return rewrite(new URL("/coming-soon", request.url), {
    headers: {
      "x-robots-tag": "noindex, nofollow",
      /* No shared cache should hold the holding page — the moment the release
         instant passes, the next request has to reach the real site. */
      "cache-control": "no-store, must-revalidate",
    },
  });
}
