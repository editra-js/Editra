// A sandboxed srcdoc has an opaque origin. Bind this demo's two 'self'
// directives to the exact deployed asset URLs before pinning the entry.
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

module.exports = function communityExample(origin) {
  const registry = JSON.parse(fs.readFileSync(path.join(__dirname, "../plugins/registry.json"), "utf8"));
  const manifest = registry.plugins.find(item => item.id === "spell-checker");
  const digest = text => "sha256-" + crypto.createHash("sha256").update(text).digest("base64");
  const html = fs.readFileSync(path.join(__dirname, "../community/spell-checker/index.html"), "utf8");
  if (digest(html) !== manifest.integrity) throw new Error("Unverified spell-checker entry.");
  const base = new URL("/community/spell-checker/", origin);
  const entry = html.replace("script-src 'self'", "script-src " + base + "plugin.js")
    .replace("style-src 'self' 'unsafe-inline'", "style-src " + base + "plugin.css");
  const policy = entry.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
  manifest.integrity = digest(entry);
  return { entry, policy, registry: JSON.stringify(registry) };
};
