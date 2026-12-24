"use strict";

const { test, expect } = require("@playwright/test");

test.beforeEach(async ({ page }) => {
  await page.goto("/examples/bold.html");
  await page.waitForFunction(() => !!globalThis.demoEditor);
  await page.evaluate(() => {
    demoEditor.destroy();
    globalThis.hostFor = type => {
      const host = document.createElement(type);
      document.body.append(host);
      return host;
    };
    globalThis.create = (options = {}) => Editra.init({
      selector: hostFor("div"), theme: "Classic", plugins: ["bold"], toolbar: "bold", ...options,
    });
  });
});

for (const [theme, type] of [["Word", "div"], ["Classic", "textarea"]]) {
  test(theme + " " + type + " installs legacy hooks once per editor and isolates commands and UI", async ({ page }) => {
    const result = await page.evaluate(async ({ theme, type }) => {
      const action = EditraPlugins.bold;
      let installs = 0;
      action.install = action.hydrate = core => {
        installs++;
        let clicks = 0;
        const remove = core.registerCommand("countClicks", () => ++clicks, { plugin: "bold" });
        core.registerCleanup(remove);
      };
      const make = () => create({ theme, selector: hostFor(type), plugins: ["bold", "bold", "fonts"] });
      const first = await make();
      const next = await make();
      first.rehydrate();
      await first.ensurePlugin("bold");
      first.plugins.get("fonts").toolbarItems[0].options[0][0] = "changed";
      const controls = first.toolbar.element.querySelectorAll('[data-command="bold"]').length;
      const clicks = [first.executeCommand("countClicks"), first.executeCommand("countClicks")];
      first.destroy();
      clicks.push(next.executeCommand("countClicks"));
      const unregister = next.registerCommand("custom", value => value + 1);
      const custom = next.executeCommand("custom", 2);
      unregister();
      return { installs, controls, clicks, custom, removed: !next.commands.has("custom"),
        isolated: next.plugins.get("fonts").toolbarItems[0].options[0][0] !== "changed" };
    }, { theme, type });
    expect(result).toEqual({ installs: 2, controls: 1, clicks: [1, 2, 1], custom: 3, removed: true, isolated: true });
  });
}

test("concurrent lazy requests share one install and distinct hydration still runs after replacement", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const core = await create({ plugins: ["bold", "image"], toolbar: "bold image" });
    const definition = core.plugins.get("image");
    const unloaded = !definition.action;
    await core.loadRuntimeScript("plugins/image.js");
    let installs = 0;
    let hydrations = 0;
    EditraPlugins.image.install = editor => {
      installs++;
      editor.registerCommand("insertImage", value => value + 1);
    };
    EditraPlugins.image.hydrate = () => hydrations++;
    const [value, a, b] = await Promise.all([
      core.executeCommand("insertImage", 4), core.ensurePlugin("image"), core.ensurePlugin("image"),
    ]);
    core.rehydrate();
    const count = el => el.querySelectorAll('[data-command="insertImage"]').length;
    return { unloaded, value, same: a === b && a === definition, installs, hydrations,
      toolbar: count(core.toolbar.element), menu: count(core.menubar.element) };
  });
  expect(result).toEqual({ unloaded: true, value: 5, same: true, installs: 1, hydrations: 2, toolbar: 1, menu: 1 });
});

test("disabled and excluded plugins contribute no controls, commands or export fallback", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const core = await create({ plugins: ["bold", "image"], disabledPlugins: ["image"], toolbar: "bold image" });
    return { loaded: await core.ensurePlugin("image"), command: await core.executeCommand("insertImage"),
      export: await core.ensureHeavyCommand("exportHTML"), registered: core.commands.has("image"),
      controls: core.toolbar.card.querySelectorAll('[data-command="insertImage"]').length };
  });
  expect(result).toEqual({ loaded: false, command: false, export: false, registered: false, controls: 0 });
});

test("lazy failure rolls back registered resources and overwritten commands before retry", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const core = await create({ plugins: ["bold", "image"] });
    await core.loadRuntimeScript("plugins/image.js");
    const image = EditraPlugins.image;
    const original = image.install;
    let released = 0;
    core.registerCommand("custom", () => 42);
    image.install = editor => {
      editor.registerCommand("custom", () => 0);
      editor.registerCommand("partial", () => true);
      editor.registerCleanup(() => released++);
      editor.scheduleUpdate("partial", () => released++);
      throw new Error("interrupted");
    };
    let error;
    try { await core.ensurePlugin("image"); } catch (failure) { error = failure.message; }
    const clean = !core.commands.has("image") && !core.commands.has("partial") && !core.pendingTasks.has("partial");
    image.install = original;
    await core.ensurePlugin("image");
    return { clean, released, error, custom: core.executeCommand("custom"), retry: core.commands.has("insertImage") };
  });
  expect(result).toEqual({ clean: true, released: 1, error: expect.stringMatching(/image.*interrupted/), custom: 42, retry: true });
});

test("invalid metadata fails before changing the host", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const selector = hostFor("textarea");
    EditraPlugins.bold.plugin = { name: "image" };
    let error;
    try { await create({ selector }); } catch (failure) { error = failure.message; }
    return { error, hidden: selector.hidden, cards: document.querySelectorAll(".editra-card").length };
  });
  expect(result).toEqual({ error: expect.stringMatching(/bold.*name/), hidden: false, cards: 0 });
});

test("failed startup releases installed resources and restores the textarea", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const selector = hostFor("textarea");
    selector.value = "original";
    let released = 0;
    EditraPlugins.bold.install = core => core.registerCleanup(() => released++);
    EditraPlugins.theme.install = () => { throw new Error("theme failed"); };
    let error;
    try { await create({ selector }); } catch (failure) { error = failure.message; }
    return { error, released, value: selector.value, hidden: selector.hidden, attached: !!selector.editraInstance,
      cards: document.querySelectorAll(".editra-card").length };
  });
  expect(result).toEqual({ error: expect.stringMatching(/theme.*failed/), released: 1, value: "original",
    hidden: false, attached: false, cards: 0 });
});

test("destroy reports failures after releasing listeners, observers, timers and UI", async ({ page }) => {
  const result = await page.evaluate(async () => {
    let calls = 0;
    const tick = () => calls++;
    const panel = hostFor("aside");
    EditraPlugins.bold.install = core => {
      const observer = new MutationObserver(tick);
      observer.observe(document.body, { attributes: true });
      window.addEventListener("plugin-test", tick);
      const timer = setInterval(tick, 5);
      core.registerCleanup(() => { throw new Error("cleanup failed"); });
      core.registerCleanup(() => {
        clearInterval(timer);
        observer.disconnect();
        window.removeEventListener("plugin-test", tick);
        panel.remove();
      });
    };
    const core = await create();
    let error;
    try { core.destroy(); } catch (failure) { error = failure.errors[0].message; }
    core.destroy();
    calls = 0;
    document.body.dataset.probe = "1";
    window.dispatchEvent(new Event("plugin-test"));
    await new Promise(resolve => setTimeout(resolve, 30));
    return { error, calls, ui: panel.isConnected || core.toolbar.card.isConnected, commands: core.commands.size };
  });
  expect(result).toEqual({ error: "cleanup failed", calls: 0, ui: false, commands: 0 });
});

test("late configuration failure tears down the editor and allows a fresh initialization", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const selector = hostFor("textarea");
    selector.value = "<p>original</p>";
    let error;
    try { await create({ selector, communityPlugins: [null] }); }
    catch (failure) { error = failure.message; }
    const clean = !selector.editraInstance && !selector.hidden && !document.querySelector(".editra-card");
    const retry = await create({ selector });
    return { error, clean, html: retry.getCode() };
  });
  expect(result).toEqual({ error: expect.stringMatching(/community plugin metadata/i), clean: true, html: "<p>original</p>" });
});

test("destroy before lazy resolution prevents installation on a detached instance", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const core = await create({ plugins: ["bold", "image"] });
    const loading = core.ensurePlugin("image");
    core.destroy();
    return { loaded: await loading, commands: core.commands.size, resources: core.cleanups.size };
  });
  expect(result).toEqual({ loaded: false, commands: 0, resources: 0 });
});
