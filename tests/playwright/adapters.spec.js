"use strict";
const { test, expect } = require("@playwright/test");

test("modular assets resolve from dist and lazy commands retain their base", async ({ page }) => {
  const loaded = [];
  page.on("request", request => loaded.push(new URL(request.url()).pathname));
  await page.goto("/examples/modular-loading.html");
  await page.waitForFunction(() => !!window.modularEditor);
  const format = await page.evaluate(async () => {
    modularEditor.destroy();
    const selector = document.createElement("div");
    document.body.append(selector);
    const instance = await Editra.init({ selector, theme: "Classic", toolbar: "", plugins: ["export", "productivity"] });
    const output = await instance.executeCommand("exportDOCX", { download: false });
    instance.destroy();
    return output.format;
  });
  expect(format).toBe("docx");
  expect(loaded).toEqual(expect.arrayContaining(["/dist/plugins/export.js", "/dist/plugins/productivity.js",
    "/dist/core/document-schema.js"]));
});

test("browser package loader and web component synchronize forms and teardown", async ({ page }) => {
  await page.goto("/examples/bold.html");
  await page.waitForFunction(() => !!window.demoEditor);
  const result = await page.evaluate(async () => {
    demoEditor.destroy();
    const { defineEditraElement, mountEditra } = await import("/adapters/index.mjs");
    defineEditraElement();
    const form = document.createElement("form");
    const element = document.createElement("editra-editor");
    element.options = { theme: "Word", toolbar: "", plugins: ["export"], baseUrl: location.origin + "/" };
    element.setAttribute("name", "body");
    element.defaultValue = "<p>Start</p>";
    const events = [];
    for (const name of ["ready", "change", "destroy"]) element.addEventListener("editra-" + name, () => events.push(name));
    document.body.append(form);
    const ready = new Promise((resolve, reject) => {
      element.addEventListener("editra-ready", resolve, { once: true });
      element.addEventListener("editra-error", e => reject(e.detail), { once: true });
    });
    form.append(element);
    await ready;
    const editor = element.editor;
    const wait = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    editor.editor.focus();
    editor.placeCaretAtEnd();
    editor.insertPlaceholder({ key: "Name" });
    await wait();
    const synced = new FormData(form).get("body").includes("data-editra-placeholder");
    element.readOnly = true;
    const blocked = editor.insertPlaceholder({ key: "No" }) === false;
    element.readOnly = false;
    element.value = "<p>Updated</p>";
    await wait();
    const updated = new FormData(form).get("body");
    element.remove();
    const div = mountEditra(form, { host: "div", defaultValue: "<p>Div</p>", options: { theme: "Classic" } });
    const mounted = await div.ready;
    await wait();
    const html = mounted.getCode();
    div.destroy();
    return { synced, blocked, updated, html, destroyed: editor.destroyed && mounted.destroyed, events };
  });
  expect(result).toEqual({ synced: true, blocked: true, updated: "<p>Updated</p>", html: "<p>Div</p>",
    destroyed: true, events: ["ready", "change", "destroy"] });
});

test("ES module base URL loads the core and defers the export plugin", async ({ page }) => {
  const requests = [];
  page.on("request", request => requests.push(new URL(request.url()).pathname));
  await page.goto("/examples/framework.html");
  await page.waitForFunction(() => document.querySelector("editra-editor")?.editor);
  expect(requests).toContain("/core/editor.js");
  expect(requests).not.toContain("/plugins/export.js");
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Export DOCX" }).click()]);
  expect(download.suggestedFilename()).toBe("document.docx");
  expect(requests).toContain("/plugins/export.js");
});

test("CDN script entry initializes a lazy export", async ({ page }) => {
  await page.goto("/examples/classic-textarea-single.html");
  await page.waitForFunction(() => !!window.classicTextareaEditor);
  expect(await page.evaluate(async () => {
    classicTextareaEditor.destroy();
    const editor = await Editra.init({ selector: "#editor", theme: "Classic", plugins: ["export"], toolbar: "" });
    const result = await editor.executeCommand("exportHTML", { returnHTML: true, download: false });
    return !!result?.html && !!document.querySelector('script[src*="dist/editra"]');
  })).toBe(true);
});
