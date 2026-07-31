/* AevenSpace static site build.
   Outputs plain HTML — no client framework, no hydration. Every URL the site
   served before the build step exists is reproduced exactly: root pages stay at
   the root, directory pages keep their directory, and Vercel's cleanUrls turns
   `about/index.html` into `/about` as it always did. */
module.exports = function (eleventyConfig) {
  // Static directories that are not templated. The product (app/), the admin
  // console and the auth screens keep their own markup and are copied verbatim.
  ["assets", "app", "admin", "auth"].forEach(function (dir) {
    eleventyConfig.addPassthroughCopy({ [dir]: dir });
  });
  eleventyConfig.addPassthroughCopy({ "robots.txt": "robots.txt" });
  // The auth screens are not templated yet and still load the old stylesheet.
  // It stays until they move onto the shared shell.
  eleventyConfig.addPassthroughCopy({ "site.css": "site.css" });

  eleventyConfig.addWatchTarget("./assets/css/");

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
