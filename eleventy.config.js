/* AevenSpace static site build.
   Outputs plain HTML — no client framework, no hydration. Every URL the site
   served before the build step exists is reproduced exactly: root pages stay at
   the root, directory pages keep their directory, and Vercel's cleanUrls turns
   `about/index.html` into `/about` as it always did. */
const fs = require("node:fs");

module.exports = function (eleventyConfig) {
  // Static directories that are not templated. The product (app/), the admin
  // console and the auth screens keep their own markup and are copied verbatim.
  ["assets", "app", "admin", "auth"].forEach(function (dir) {
    eleventyConfig.addPassthroughCopy({ [dir]: dir });
  });
  eleventyConfig.addPassthroughCopy({ "robots.txt": "robots.txt" });
  // Google's favicon crawler falls back to /favicon.ico at the site root, and
  // their guidance is to have one there. Without it that request 404s, which
  // is one more reason for a stale cached icon to stick around in search
  // results. The <link rel="icon"> tags still point at the PNG/SVG marks.
  eleventyConfig.addPassthroughCopy({ "assets/brand/favicon.ico": "favicon.ico" });

  eleventyConfig.addWatchTarget("./src/css/");

  // Reads a file verbatim. Used to assemble the stylesheet from src/css/ without
  // Nunjucks trying to interpret the CSS as template syntax.
  eleventyConfig.addFilter("readFile", function (p) {
    return fs.readFileSync(p, "utf8");
  });

  // Eleventy's page.url carries a trailing slash ("/mission/"). The site's
  // canonical URLs and sitemap have always used the bare form ("/mission"),
  // which is also what vercel.json's trailingSlash:false enforces. Strip it so
  // the generated metadata is byte-identical to what shipped before.
  eleventyConfig.addFilter("bare", function (url) {
    return url === "/" ? "/" : String(url).replace(/\/$/, "");
  });

  eleventyConfig.addFilter("isoDate", function (d) {
    return new Date(d).toISOString().slice(0, 10);
  });

  return {
    dir: { input: "src", output: "_site", includes: "_includes", data: "_data" },
    htmlTemplateEngine: "njk",
    markdownTemplateEngine: "njk",
  };
};
