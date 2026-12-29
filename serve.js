"use strict";

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");

const root = __dirname;
const port = Number(process.env.EDITRA_PORT) || 8080;
const examples = new Map(["localhost", "127.0.0.1"].map(host => [
  host + ":" + port, require("./tools/community-example")("http://" + host + ":" + port),
]));
const mimeTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
};
const standardCsp =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self'; media-src 'self' blob: https:; frame-src 'self' blob: https:; connect-src 'self' https: wss:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'; trusted-types default dompurify editra-loader; require-trusted-types-for 'script'";
const regulatedCsp =
  "default-src 'self'; script-src 'self'; style-src 'self'; style-src-attr 'none'; img-src 'self' data: blob:; font-src 'self'; media-src 'self' blob:; frame-src 'none'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'; trusted-types default dompurify editra-loader; require-trusted-types-for 'script'";
const isolatedHostCsp =
  "default-src 'self'; script-src 'self'; style-src 'self'; style-src-attr 'none'; img-src 'self' data: blob:; font-src 'self'; media-src 'self' blob:; frame-src http://localhost:*; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'; trusted-types default dompurify editra-loader; require-trusted-types-for 'script'";
const isolatedFrameCsp =
  "default-src 'self'; script-src 'self'; style-src 'self'; style-src-attr 'none'; img-src 'self' data: blob:; font-src 'self'; media-src 'self' blob:; frame-src 'none'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors http://127.0.0.1:*; trusted-types default dompurify editra-loader; require-trusted-types-for 'script'";

const server = http.createServer((request, response) => {
  const isHttps = Boolean(request.socket?.encrypted);
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
  } catch {
    response.writeHead(400).end("Bad request");
    return;
  }

  if (pathname === "/tests/security/redirect-entry") {
    response.writeHead(302, { Location: "/community/spell-checker/index.html" }).end();
    return;
  }
  const relativePath = pathname === "/" ? "index.html" : pathname.slice(1);
  const filePath = path.resolve(root, relativePath);
  if (filePath !== root && !filePath.startsWith(`${root}${path.sep}`)) {
    response.writeHead(403).end("Forbidden");
    return;
  }

  fs.stat(filePath, (statError, stats) => {
    if (statError || !stats.isFile()) {
      response.writeHead(404).end("Not found");
      return;
    }

    const headers = {
      "Content-Type":
        mimeTypes[path.extname(filePath).toLowerCase()] ||
        "application/octet-stream",
      "Cache-Control": "no-cache",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "Permissions-Policy":
        "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
      "Cross-Origin-Opener-Policy": "same-origin",
      "Content-Security-Policy": pathname === "/tests/security/regulated-profile.html"
        ? regulatedCsp
        : pathname === "/tests/security/isolated-host.html"
          ? isolatedHostCsp
          : pathname === "/isolation/frame.html"
            ? isolatedFrameCsp
            : standardCsp,
    };
    // SRI in the opaque sandbox needs anonymous CORS for these public assets.
    if (["/community/spell-checker/plugin.js", "/community/spell-checker/plugin.css"].includes(pathname)) {
      headers["Access-Control-Allow-Origin"] = "*";
    }
    if (pathname !== "/isolation/frame.html") {
      headers["X-Frame-Options"] = "SAMEORIGIN";
    }
    if (isHttps) {
      headers["Strict-Transport-Security"] =
        "max-age=31536000; includeSubDomains";
    }

    const sample = examples.get(request.headers.host);
    // WebKit also checks the inherited policy with an opaque srcdoc origin.
    // Spell out only the two paths already covered by this host's 'self'.
    if (sample && pathname.endsWith(".html") && headers["Content-Security-Policy"] === standardCsp) {
      const base = "http://" + request.headers.host + "/community/spell-checker/plugin.";
      headers["Content-Security-Policy"] = standardCsp
        .replace("script-src 'self'", "script-src 'self' " + base + "js")
        .replace("style-src 'self' 'unsafe-inline'", "style-src 'self' 'unsafe-inline' " + base + "css");
    }
    if (sample && pathname === "/community/spell-checker/index.html") {
      headers["Content-Security-Policy"] = sample.policy + "; frame-ancestors 'self'";
      response.writeHead(200, headers).end(sample.entry);
      return;
    }
    if (sample && pathname === "/plugins/registry.json") {
      response.writeHead(200, headers).end(sample.registry);
      return;
    }
    response.writeHead(200, headers);
    fs.createReadStream(filePath).pipe(response);
  });
});

server.on("error", (error) => {
  if (error.code === "EADDRINUSE") {
    console.error(`Port ${port} is already in use.`);
  } else {
    console.error(error.message);
  }
  process.exitCode = 1;
});

server.listen(port, "127.0.0.1", () => {
  console.log(`Editra is running at http://localhost:${port}`);
});
