"use strict";

const { test, expect } = require("@playwright/test");

async function setup(page, options = {}) {
  await page.goto("/examples/bold.html");
  await page.waitForFunction(() => !!globalThis.demoEditor);
  await page.evaluate(async ({ type = "div", theme = "Word", ...options }) => {
    demoEditor.destroy();
    const host = document.createElement(type);
    document.body.append(host);
    const core = globalThis.core = await Editra.init({
      selector: host, theme, plugins: ["bold", "image"], toolbar: "bold", ...options,
    });
    globalThis.settle = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    core.setCode("<p>one target three</p><p>other</p>");
    await settle();
    globalThis.select = (node, start, end) => {
      getSelection().setBaseAndExtent(node, start, node, end);
      core.captureSelection();
    };
    select(core.editor.firstChild.firstChild, 4, 10);
    const index = core.historyIndex;
    let hooks = 0;
    let changes = 0;
    const violations = [];
    core.options.onChange = () => changes++;
    core.options.onSecurityViolation = event => violations.push(event.type);
    core.editor.addEventListener("editra:paste", () => hooks++);
    globalThis.paste = ({ text, html, file } = {}) => {
      const clipboardData = new DataTransfer();
      if (text !== undefined) clipboardData.setData("text/plain", text);
      if (html !== undefined) clipboardData.setData("text/html", html);
      if (file) clipboardData.items.add(file);
      const event = new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData });
      // Firefox creates an empty transfer for synthetic clipboard events.
      if (event.clipboardData !== clipboardData) Object.defineProperty(event, 'clipboardData', { value: clipboardData });
      core.editor.dispatchEvent(event);
      return event.defaultPrevented;
    };
    globalThis.imageFile = () => new File([Uint8Array.from(atob(
      "R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==",
    ), c => c.charCodeAt(0))], "sample.gif", { type: "image/gif" });
    globalThis.report = async () => {
      await settle();
      const html = core.getCode();
      return {
        html, changes, hooks, violations, steps: core.historyIndex - index,
        synced: host === core.editor || host.value === html,
      };
    };
  }, options);
}

for (const [theme, type] of [["Word", "div"], ["Classic", "textarea"]]) {
  test(theme + " " + type + " inserts literal text at the selection saved before toolbar focus", async ({ page }) => {
    await setup(page, { theme, type });
    const result = await page.evaluate(async () => {
      core.toolbar.element.querySelector('[data-command="bold"]').focus();
      getSelection().removeAllRanges();
      const prevented = paste({ text: "<b>literal</b> & more" });
      return { prevented, ...await report() };
    });
    expect(result).toMatchObject({ prevented: true, steps: 1, changes: 1, hooks: 1, synced: true });
    expect(result.html).toContain("one &lt;b&gt;literal&lt;/b&gt; &amp; more three");
  });
}

test("sanitized HTML wins over text, normalizes tables and nested lists, then undoes once", async ({ page }) => {
  await setup(page, { theme: "Classic", type: "div", sanitizePaste: false });
  const result = await page.evaluate(async () => {
    let seen;
    core.options.onPaste = payload => { seen = payload.html; };
    paste({
      html: '<table><tr><td onclick="bad()">cell</td></tr></table>' +
        '<ul><li>outer</li><ol>inner</ol></ul><a href="javascript:bad()">safe</a><script>bad()</script>',
      text: "fallback",
    });
    const edit = await report();
    const valid = !!core.editor.querySelector("table > tbody > tr > td") &&
      !!core.editor.querySelector("ul > li > ol > li") && !core.editor.querySelector("p table,p ul");
    core.undo();
    await settle();
    return { edit, valid, seen, restored: core.getCode() };
  });
  expect(result.edit).toMatchObject({ changes: 1, hooks: 1, steps: 1 });
  expect(result.valid).toBe(true);
  expect(result.seen + result.edit.html).not.toMatch(/javascript:|onclick|bad\(|fallback|<script/);
  expect(result.restored).toBe("<p>one target three</p><p>other</p>");
});

test("both hooks transform the saved range and their final HTML is sanitized", async ({ page }) => {
  await setup(page, { type: "textarea" });
  const result = await page.evaluate(async () => {
    core.editor.addEventListener("editra:paste", event => {
      event.detail.html = "<strong>event</strong>";
    });
    core.options.onPaste = async ({ html }) => {
      select(core.editor.lastChild.firstChild, 0, 5);
      await settle();
      return { html: html + '<em onclick="bad()">callback</em>' };
    };
    paste({ html: "<i>initial</i>" });
    await settle();
    return report();
  });
  expect(result).toMatchObject({ changes: 1, hooks: 1, steps: 1, synced: true });
  expect(result.html).toBe("<p>one <strong>event</strong><em>callback</em> three</p><p>other</p>");
});

test("event cancellation, callback cancellation and rejected asynchronous HTML leave the new selection alone", async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const before = core.getCode();
    core.editor.addEventListener("editra:paste", e => e.preventDefault(), { once: true });
    paste({ text: "cancelled" });
    core.options.onPaste = payload => payload.cancel();
    paste({ html: "<i>cancelled</i>" });
    core.options.onPaste = () => false;
    paste({ text: "cancelled" });
    core.options.onPaste = async () => {
      select(core.editor.lastChild.firstChild, 0, 5);
      return '<script>bad()</script>';
    };
    paste({ html: "<b>replace</b>" });
    const status = await report();
    return { ...status, before, selected: getSelection().toString() };
  });
  expect(result).toMatchObject({ html: result.before, selected: "other", changes: 0, steps: 0, hooks: 4 });
});

test("empty, malformed, unsafe-only and oversized transfers cannot delete selected text", async ({ page }) => {
  await setup(page, { security: { maxDocumentBytes: 512 } });
  const result = await page.evaluate(async () => {
    const before = core.getCode();
    paste();
    paste({ file: new File(["x"], "note.txt", { type: "text/plain" }) });
    paste({ html: '<img src="javascript:bad()" onerror="bad()">' });
    paste({ text: "x".repeat(513) });
    paste({ html: "<b>" + "x".repeat(513) + "</b>" });
    const malformed = new Event("paste", { cancelable: true, bubbles: true });
    Object.defineProperty(malformed, "clipboardData", {
      value: { getData() { throw new DOMException("unavailable"); } },
    });
    core.editor.dispatchEvent(malformed);
    const status = await report();
    return { ...status, before, selected: getSelection().toString(), prevented: malformed.defaultPrevented };
  });
  expect(result).toMatchObject({ html: result.before, changes: 0, steps: 0, selected: "target", prevented: true });
  expect(result.violations).toContain("size-limit");
});

test("rejected HTML falls back to plain text and the disabled plugin keeps its text-only path", async ({ page }) => {
  for (const disabled of [false, true]) {
    await setup(page, { theme: "Word", type: "textarea", disabledPlugins: disabled ? ["paste"] : [] });
    const result = await page.evaluate(disabled => {
      paste({ html: disabled ? "<strong>rich</strong>" : "<script>bad()</script>", text: "plain" });
      return report();
    }, disabled);
    expect(result).toMatchObject({
      html: "<p>one plain three</p><p>other</p>", steps: 1, changes: 1, hooks: disabled ? 0 : 1, synced: true,
    });
  }
});

for (const disabled of [false, true]) {
  test("lazy image file insertion keeps the original range with paste " + (disabled ? "disabled" : "enabled"), async ({ page }) => {
    await setup(page, { disabledPlugins: disabled ? ["paste"] : [] });
    const lazy = await page.evaluate(() => {
      const unloaded = !core.plugins.get("image").action;
      paste({ file: imageFile() });
      select(core.editor.lastChild.firstChild, 0, 5);
      return unloaded;
    });
    expect(lazy).toBe(true);
    await expect(page.locator(".editra-editor .editra-media-frame img")).toHaveCount(1);
    const result = await page.evaluate(() => report());
    expect(result).toMatchObject({ changes: 1, steps: 1, hooks: disabled ? 0 : 1 });
    expect(result.html).toContain("data:image/gif;base64,");
    expect(result.html).not.toContain("target");
    expect(result.html).toContain("<p>other</p>");
  });
}

test("oversized image files are rejected before insertion in paste-only configurations", async ({ page }) => {
  await setup(page, { plugins: ["bold"], security: { maxMediaBytes: 8 } });
  const result = await page.evaluate(async () => {
    const rejected = new Promise(resolve => core.editor.addEventListener("editra:security-violation", resolve, { once: true }));
    const before = core.getCode();
    paste({ file: imageFile() });
    select(core.editor.lastChild.firstChild, 0, 5);
    await rejected;
    return { ...await report(), before, selected: getSelection().toString() };
  });
  expect(result).toMatchObject({ html: result.before, selected: "other", violations: ["media-size"], changes: 0, steps: 0 });
});

test("combined document limits reject a transformed paste without restoring focus", async ({ page }) => {
  await setup(page, { security: { maxDocumentBytes: 64 } });
  const result = await page.evaluate(async () => {
    const before = core.getCode();
    core.options.onPaste = async () => {
      select(core.editor.lastChild.firstChild, 0, 5);
      return { text: "x".repeat(48) };
    };
    paste({ text: "ok" });
    return { ...await report(), before, selected: getSelection().toString() };
  });
  expect(result).toMatchObject({ html: result.before, selected: "other", changes: 0, steps: 0, violations: ["size-limit"] });
});

test("rejected paste commands leave an outside selection alone", async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const before = core.getCode();
    const outside = document.createElement("p");
    outside.textContent = "outside";
    document.body.append(outside);
    getSelection().setBaseAndExtent(outside.firstChild, 0, outside.firstChild, 7);
    const results = ["paste", "pasteHTML"].map(name => core.executeCommand(name, "<script>bad()</script>"));
    return { ...await report(), before, results, selected: getSelection().toString() };
  });
  expect(result).toMatchObject({ html: result.before, results: [false, false], selected: "outside", changes: 0, steps: 0 });
});
