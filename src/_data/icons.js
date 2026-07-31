const fs = require("node:fs");
const path = require("node:path");

/* Every file in src/icons/ becomes a <symbol> in the generated sprite.
   Dropping an .svg in that directory is all it takes to add an icon. */
const DIR = path.join(__dirname, "..", "icons");

module.exports = function () {
  return fs.readdirSync(DIR)
    .filter((f) => f.endsWith(".svg"))
    .sort()
    .map((f) => ({
      name: path.basename(f, ".svg"),
      // strip the wrapper — the sprite supplies its own <symbol viewBox>
      body: fs.readFileSync(path.join(DIR, f), "utf8")
        .replace(/^[\s\S]*?<svg[^>]*>/, "")
        .replace(/<\/svg>\s*$/, "")
        .trim(),
    }));
};
