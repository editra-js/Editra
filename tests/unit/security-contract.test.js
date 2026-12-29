"use strict";

const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");

const root = path.resolve(__dirname, "../..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const security = read("core/security.js");
const core = read("core/editor.js");
const paste = read("plugins/paste.js");
const exportPlugin = read("plugins/export.js");
const ecosystem = read("plugins/ecosystem.js");
const collaboration = read("plugins/collaboration.js");
const toolbar = read("ui/toolbar.js");
const server = read("serve.js");
const securityWorkflow = read(".github/workflows/security.yml");
const releaseWorkflow = read(".github/workflows/release-security.yml");
const licenseValidator = read("tools/validate-dependency-licenses.js");
const packageMetadata = JSON.parse(read("package.json"));
const lockMetadata = JSON.parse(read("package-lock.json"));
const runtimeIntegrity = JSON.parse(read("plugins/runtime-integrity.json"));

for (const token of [
  "DOMPurify",
  "SANITIZE_NAMED_PROPS",
  "FORBID_TAGS",
  "maxDocumentBytes",
  "maxNodes",
  "maxDepth",
  "maxMediaBytes",
  "allowedPluginOrigins",
  "requirePluginIntegrity",
  "requireCommunityPluginIntegrity",
  "allowCommunityPlugins",
  "allowedUrlOrigins",
  "allowedConnectionOrigins",
  "regulated-profile-lock",
  "validateWebSocketURL",
  "trustedUIHTML",
  "MAX_SANITIZER_PASSES",
  "csrfToken",
  "editra:security-violation",
]) {
  assert.ok(security.includes(token), `Missing security control: ${token}`);
}

assert.ok(core.includes('loadScript("vendor/purify.min.js",'));
assert.ok(core.includes('loadScript("core/security.js",'));
assert.ok(core.includes("regulatedRequested"));
assert.ok(core.includes("cachedRuntimeAsset"));
assert.ok(security.includes("parseXML(value)"));
assert.ok(security.includes("inspectHTMLImport(value)"));
assert.ok(core.includes("this.security.trustedHTML"));
assert.ok(core.includes("this.security?.destroy()"));
assert.ok(paste.includes("core.sanitizeHTML"));
assert.ok(exportPlugin.includes("core.sanitizeHTML"));
assert.ok(ecosystem.includes('frame.sandbox = "allow-scripts"'));
assert.ok(ecosystem.includes("allowedPluginOrigins"));
assert.ok(ecosystem.includes("crypto.subtle.digest"));
assert.ok(ecosystem.includes("CAPABILITIES"));
assert.ok(ecosystem.includes("allowCommunityPlugins"));
assert.ok(collaboration.includes("validateWebSocketURL"));
assert.ok(!ecosystem.includes("allow-same-origin"));
assert.ok(!exportPlugin.includes("frameDocument.write"));
assert.ok(toolbar.includes("../assets/icons/"));
assert.ok(toolbar.includes('document.createElement("img")'));
assert.ok(!toolbar.includes("svg.innerHTML"));
assert.ok(server.includes("font-src 'self'"));
for (const workflow of [securityWorkflow, releaseWorkflow]) {
  for (const [, ref] of workflow.matchAll(/\buses:\s+(\S+)/g)) {
    assert.match(ref, /@[a-f0-9]{40}$/, "Pin GitHub Actions to a full commit SHA");
  }
}
assert.match(securityWorkflow, /actions\/dependency-review-action@[a-f0-9]{40} # v5/);
assert.ok(securityWorkflow.includes("npm run security:sbom:check"));
assert.ok(!securityWorkflow.includes("run: npm run security:sbom\n"));
assert.ok(securityWorkflow.includes("needs: browser-tests"));
assert.ok(securityWorkflow.includes('test "${{ needs.browser-tests.result }}" = success'));
assert.ok(securityWorkflow.includes("npm run security:licenses"));
assert.match(releaseWorkflow, /actions\/attest-build-provenance@[a-f0-9]{40} # v4/);
assert.ok(!securityWorkflow.includes("ACTIONS_ALLOW_USE_UNSECURE_NODE_VERSION"));
assert.ok(!releaseWorkflow.includes("ACTIONS_ALLOW_USE_UNSECURE_NODE_VERSION"));
assert.ok(licenseValidator.includes("AGPL-3.0-or-later"));
assert.equal(packageMetadata.dependencies.dompurify, "3.5.2");
assert.equal(packageMetadata.dependencies["qrcode-generator"], "2.0.4");
assert.equal(packageMetadata.dependencies.jsbarcode, "3.11.6");
assert.equal(packageMetadata.devDependencies["@fontsource/libre-barcode-128"], "5.3.0");
assert.equal(packageMetadata.devDependencies["@fontsource/libre-barcode-39"], "5.3.0");
assert.equal(
  packageMetadata.devDependencies["@fontsource/libre-barcode-ean13-text"],
  "5.3.0",
);
for (const dependency of ["webpack", "webpack-cli"]) {
  const declared = packageMetadata.devDependencies[dependency];
  assert.match(
    declared,
    /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/,
    `${dependency} must use an exact version`,
  );
  assert.equal(
    declared,
    lockMetadata.packages[""].devDependencies[dependency],
    `${dependency} must match the root lockfile declaration`,
  );
  assert.equal(
    declared,
    lockMetadata.packages[`node_modules/${dependency}`].version,
    `${dependency} must match the installed lockfile version`,
  );
}
assert.equal(runtimeIntegrity.schemaVersion, "1.0.0");
assert.equal(runtimeIntegrity.algorithm, "sha256");
for (const asset of [
  "core/editor.js",
  "core/security.js",
  "plugins/ecosystem.js",
  "plugins/paste.js",
  "ui/toolbar.js",
  "vendor/purify.min.js",
]) {
  assert.match(
    runtimeIntegrity.integrity[asset],
    /^sha256-[A-Za-z0-9+/]+={0,2}$/,
    `Missing regulated runtime integrity for ${asset}`,
  );
}

for (const icon of [
  "bold.svg",
  "italic.svg",
  "underline.svg",
  "table.svg",
  "image.svg",
  "video.svg",
  "undo.svg",
  "redo.svg",
]) {
  assert.ok(
    fs.existsSync(path.join(root, "assets", "icons", icon)),
    `Missing toolbar icon asset: ${icon}`,
  );
}

for (const removedAsset of ["plugins/rendering.js", "vendor/qrcode.min.js"]) {
  assert.ok(
    !fs.existsSync(path.join(root, removedAsset)),
    `Removed QR/barcode asset still exists: ${removedAsset}`,
  );
}

for (const asset of [
  "vendor/jsbarcode.min.js",
  "vendor/qrcode.js",
  "vendor/qrcode_UTF8.js",
  "assets/fonts/editra-code128.woff2",
  "assets/fonts/editra-code39.woff2",
  "assets/fonts/editra-ean13.woff2",
  "assets/fonts/OFL-1.1.txt",
]) {
  assert.ok(
    fs.existsSync(path.join(root, asset)),
    `Missing embedded code resource: ${asset}`,
  );
}

for (const asset of ["assets/icons/qr-code.svg", "assets/icons/barcode.svg"]) {
  assert.ok(
    fs.existsSync(path.join(root, asset)),
    `Missing QR/barcode asset: ${asset}`,
  );
}

assert.ok(read("plugins/codes.js").includes("global.JsBarcode"));
assert.ok(read("plugins/codes.js").includes("global.qrcode"));

const executableFiles = [
  "core/editor.js",
  "core/security.js",
  ...fs
    .readdirSync(path.join(root, "plugins"))
    .filter((file) => file.endsWith(".js"))
    .map((file) => `plugins/${file}`),
];
for (const file of executableFiles) {
  const source = read(file);
  assert.ok(!/\beval\s*\(/.test(source), `${file} uses eval`);
  assert.ok(!/\bnew\s+Function\s*\(/.test(source), `${file} uses new Function`);
  assert.ok(!/document\.write\s*\(/.test(source), `${file} uses document.write`);
  source.split(/\r?\n/).forEach((line, index) => {
    if (!line.includes("innerHTML =")) return;
    assert.ok(
      line.includes("trustedHTML") || line.includes("trustedUIHTML"),
      `${file}:${index + 1} assigns innerHTML outside a Trusted Types boundary`,
    );
  });
}

console.log("Enterprise security contract passed.");
