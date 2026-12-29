"use strict";

const { test, expect } = require("@playwright/test");
const { createHash } = require("node:crypto");
const { entry } = require("../../tools/community-example")("http://127.0.0.1:8200");
const digest = html => "sha256-" + createHash("sha256").update(html).digest("base64");
const selector = "iframe.editra-community-plugin-frame";

test.beforeEach(async ({ page }) => {
  await page.goto("/examples/plugin-marketplace.html");
  await page.waitForFunction(() => !!window.marketplaceEditor);
  await page.evaluate(async () => {
    const core = window.core = marketplaceEditor;
    window.manifest = (await (await fetch("/plugins/registry.json")).json()).plugins.find(item => item.type === "community");
    window.violations = [];
    window.notifications = [];
    window.responses = [];
    window.sessions = [];
    core.options.onSecurityViolation = event => violations.push(event.message);
    core.editor.addEventListener("editra:community-plugin-notify", e => notifications.push(e.detail.message));
    const post = MessagePort.prototype.postMessage;
    MessagePort.prototype.postMessage = function (data, ...rest) {
      if (data?.source === "editra-host" && data.type === "response") responses.push(data);
      return post.call(this, data, ...rest);
    };
    window.addEventListener("message", event => {
      if (event.data?.source === "editra-plugin" && event.data.type === "ready") {
        sessions.push({ source: event.source, origin: event.origin, token: event.data.token });
      }
    });
    window.send = (patch = {}, session = sessions.at(-1)) => {
      const { source, origin, token } = session;
      const event = new MessageEvent("message", { origin, data: {
        source: "editra-plugin", type: "request", pluginId: manifest.id, token,
        requestId: crypto.randomUUID(), capability: "ui.notify", payload: { message: "ok" }, ...patch,
      } });
      // Firefox rejects opaque WindowProxy objects in synthetic MessageEventInit.
      Object.defineProperty(event, "source", { value: source });
      window.dispatchEvent(event);
    };
  });
});

test("one verified fetch, opaque sandbox, pinned assets and working document read", async ({ page }) => {
  let hits = 0;
  await page.route("**/community/spell-checker/index.html", route =>
    route.fulfill({ contentType: "text/html", body: ++hits === 1 ? entry : "<p>changed</p>" }));
  const result = await page.evaluate(async () => {
    core.setCode("<p>repeat repeat</p>");
    await new Promise(requestAnimationFrame);
    await core.installCommunityPlugin(manifest);
    const frame = document.querySelector(".editra-community-plugin-frame");
    return { origin: sessions[0].origin, same: sessions[0].source === frame.contentWindow,
      sandbox: frame.sandbox.value, html: frame.srcdoc, inaccessible: frame.contentDocument === null };
  });
  expect(result).toEqual({ origin: "null", same: true, sandbox: "allow-scripts", html: entry, inaccessible: true });
  const sandbox = page.frameLocator(selector);
  await expect(sandbox.locator("body")).toHaveCSS("display", "flex");
  await sandbox.locator("#check").click();
  await expect(sandbox.locator("#result")).toHaveText("Possible repeated words: repeat");
  expect(hits).toBe(1);
});

test("bad integrity and redirects leave no install, listener or object URL", async ({ page }) => {
  const result = await page.evaluate(async () => {
    await core.ensurePlugin("ecosystem");
    let retained = 0;
    const add = window.addEventListener;
    window.addEventListener = function (name, ...args) {
      if (name === "message") retained++;
      return add.call(this, name, ...args);
    };
    URL.createObjectURL = () => { retained++; throw new Error("Unexpected URL"); };
    const errors = [];
    for (const patch of [{ integrity: "sha256-" + "A".repeat(43) + "=" }, { entry: "/tests/security/redirect-entry" },
      { entry: "https://outside.invalid/entry" }, { allowedCommands: [42] }]) {
      try { await core.installCommunityPlugin({ ...manifest, ...patch }); }
      catch (error) { errors.push(error.message); }
    }
    return { errors, retained, installed: await core.getInstalledCommunityPlugins(), sessions: sessions.length };
  });
  expect(result.errors).toHaveLength(4);
  expect(result.errors[0]).toContain("Integrity verification failed");
  expect(result).toMatchObject({ retained: 0, installed: [], sessions: 0 });
  await expect(page.locator(selector)).toHaveCount(0);
});

test("sender, envelope, shape and payload checks run before host effects", async ({ page }) => {
  const result = await page.evaluate(async () => {
    await core.installCommunityPlugin(manifest);
    const session = sessions[0];
    send({}, { ...session, source: window });
    send({ source: "other" });
    send({}, { ...session, origin: location.origin });
    const cycle = {};
    cycle.self = cycle;
    for (const patch of [
      { token: "wrong" }, { pluginId: "other" }, { type: "init" }, { type: "ready" },
      { requestId: 42 }, { requestId: "" }, { requestId: "x".repeat(101) },
      { payload: { message: "x".repeat(65537) } }, { payload: cycle }, { payload: [] },
      { payload: { message: 9 } }, { payload: { message: "ok", extra: true } },
      { extra: new Uint8Array(3) }, { capability: "document.readHTML", payload: {} },
      { capability: "commands.execute", payload: { command: "undo" } },
    ]) send(patch);
    const before = notifications.length;
    send();
    return { before, notifications, count: violations.length, denied: responses.filter(r => r.error === "Capability denied").length };
  });
  expect(result).toEqual({ before: 0, notifications: ["ok"], count: 18, denied: 2 });
});

test("commands require exact approval, hide internal results and bound large responses", async ({ page }) => {
  const result = await page.evaluate(async () => {
    await core.installCommunityPlugin({ ...manifest, permissions: ["commands.execute", "document.readText"],
      allowedCommands: ["approved", "fail"] });
    let executed = 0;
    core.registerCommand("approved", () => { executed++; return { secret: "internal" }; });
    core.registerCommand("fail", () => { throw new Error("private-error"); });
    for (const command of ["Approved", "approved ", "approved", "fail"]) {
      send({ capability: "commands.execute", payload: { command } });
    }
    core.getText = () => "x".repeat(6 * 1024 * 1024);
    send({ capability: "document.readText", payload: {} });
    await Promise.resolve();
    return { executed, replies: responses.map(({ result, error }) => result ?? error) };
  });
  expect(result.executed).toBe(1);
  expect(result.replies).toEqual(expect.arrayContaining(["Command denied", true, "Community operation failed", "Response unavailable"]));
  expect(result.replies).toHaveLength(5);
});

test("replacement, uninstall and destroy invalidate old senders and late replies", async ({ page }) => {
  const result = await page.evaluate(async () => {
    await core.installCommunityPlugin({ ...manifest, permissions: ["commands.execute"], allowedCommands: ["wait"] });
    let finish;
    core.registerCommand("wait", () => new Promise(resolve => { finish = resolve; }));
    send({ capability: "commands.execute", payload: { command: "wait" } });
    await core.installCommunityPlugin({ ...manifest, version: "2.0.0" });
    finish(true);
    await Promise.resolve();
    const late = responses.length;
    send({}, sessions[0]);
    send({ token: sessions[0].token });
    send();
    await core.uninstallCommunityPlugin(manifest.id);
    send({}, sessions[1]);
    await core.installCommunityPlugin(manifest);
    core.destroy();
    send({}, sessions[2]);
    return { late, notifications, unique: new Set(sessions.map(item => item.token)).size };
  });
  expect(result).toEqual({ late: 0, notifications: ["ok"], unique: 3 });
  await expect(page.locator(selector)).toHaveCount(0);
});

test("aborting a pending handshake removes the listener and preserves the prior installation on failed update", async ({ page }) => {
  const html = "<p>no handshake</p>";
  await page.route("**/no-handshake", route => route.fulfill({ contentType: "text/html", body: html }));
  const result = await page.evaluate(async integrity => {
    await core.installCommunityPlugin(manifest);
    const update = { ...manifest, version: "2.0.0" };
    try { await core.installCommunityPlugin({ ...update, integrity }); }
    catch (error) { if (!error.message.includes("Integrity")) throw error; }
    send();
    const add = window.addEventListener;
    let signal;
    window.addEventListener = function (name, handler, options) {
      if (name === "message") signal = options.signal;
      return add.call(this, name, handler, options);
    };
    const pending = core.installCommunityPlugin({ ...update, entry: "/no-handshake", integrity })
      .then(() => false, error => error.name === "AbortError");
    while (!signal) await new Promise(requestAnimationFrame);
    await core.uninstallCommunityPlugin(manifest.id);
    return { notifications, aborted: await pending, removed: signal.aborted, installed: await core.getInstalledCommunityPlugins() };
  }, digest(html));
  expect(result).toEqual({ notifications: ["ok"], aborted: true, removed: true, installed: [] });
  await expect(page.locator(selector)).toHaveCount(0);
});

test("a second editor shares HTML conversion but has its own session and rate budget", async ({ page }) => {
  const result = await page.evaluate(async () => {
    await core.installCommunityPlugin(manifest);
    const selector = document.createElement("textarea");
    document.body.append(selector);
    const second = await Editra.init({ selector, theme: "Classic", plugins: ["bold"], security: { maxCommandsPerSecond: 5 } });
    const errors = [];
    second.options.onSecurityViolation = e => errors.push(e.message);
    await second.installCommunityPlugin(manifest);
    for (let i = 0; i < 10; i++) send();
    send({}, sessions[0]);
    const bold = second.commands.has("bold") && core.plugins.has("formatting");
    second.destroy();
    return { errors, notifications, bold };
  });
  expect(result.errors).toContain("Community message rate exceeded.");
  expect(result.notifications).toEqual(["ok"]);
  expect(result.bold).toBe(true);
  await expect(page.locator(selector)).toHaveCount(1);
});

test("CSP restrictions, unpinned scripts and ambiguous relative paths fail before mounting", async ({ page }) => {
  const cases = [
    { body: entry, headers: { "Content-Security-Policy": "script-src 'none'" } },
    { body: entry.replace(/ integrity="[^"]+"/g, "") },
    { body: entry.replace('src="/community/spell-checker/plugin.js"', 'src="./plugin.js"') },
  ];
  for (const [index, item] of cases.entries()) {
    await page.route("**/candidate/" + index, route => route.fulfill({ contentType: "text/html", ...item }));
    const message = await page.evaluate(async patch => {
      try { await core.installCommunityPlugin({ ...manifest, ...patch }); }
      catch (error) { return error.message; }
    }, { entry: "/candidate/" + index, integrity: digest(item.body) });
    expect(message).toMatch(index === 0 ? /CSP/ : /stable paths/);
  }
  await expect(page.locator(selector)).toHaveCount(0);
});

test("a repeated request ID is rejected before a second effect", async ({ page }) => {
  const result = await page.evaluate(async () => {
    await core.installCommunityPlugin(manifest);
    send({ requestId: "single" });
    send({ requestId: "single" });
    return { notifications, violations };
  });
  expect(result.notifications).toEqual(["ok"]);
  expect(result.violations).toHaveLength(1);
});

test("a script digest mismatch prevents initialization and timeout releases the frame", async ({ page }) => {
  await page.clock.install();
  const body = entry.replace(/(<script [^>]*integrity=")sha256-[^"]+"/, (_, start) => start + digest("different") + '"');
  expect(body).not.toBe(entry);
  await page.route("**/candidate-bad-script", route => route.fulfill({ contentType: "text/html", body }));
  await page.evaluate(integrity => {
    window.installResult = core.installCommunityPlugin({ ...manifest, entry: "/candidate-bad-script", integrity })
      .then(() => "unexpected success", error => error.message);
  }, digest(body));
  const button = page.frameLocator(selector).locator("#check");
  await expect.poll(() => button.evaluate(node => node.ownerDocument.readyState)).toBe("complete");
  await expect(button).toBeDisabled();
  await page.clock.fastForward(11000);
  expect(await page.evaluate(() => installResult)).toContain("timed out");
  await expect(page.locator(selector)).toHaveCount(0);
  expect(await page.evaluate(() => core.getInstalledCommunityPlugins())).toEqual([]);
});
