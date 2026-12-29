"use strict";

const { test, expect } = require("@playwright/test");
const fixtures = require("../fixtures/placeholder-templates.json");

async function setup(page, theme = "Classic", type = "div") {
  await page.goto("/examples/bold.html");
  await page.waitForFunction(() => !!window.demoEditor);
  await page.evaluate(async ({ theme, type }) => {
    demoEditor.destroy();
    const selector = document.createElement(type);
    document.body.append(selector);
    const core = window.core = await Editra.init({ selector, theme, toolbar: "bold",
      plugins: ["bold", "export", "productivity", "codeview", "paste"] });
    window.reset = async html => {
      core.setCode(html);
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      core.editor.focus();
      core.placeCaretAtEnd();
    };
    window.field = () => core.editor.querySelector("[data-editra-placeholder]");
  }, { theme, type });
}

for (const theme of ["Classic", "Word"]) for (const type of ["div", "textarea"]) {
  test(theme + " " + type + " typed fields remain atomic through edits and history", async ({ page }) => {
    await setup(page, theme, type);
    const result = await page.evaluate(async () => {
      await reset("<p>Before</p>");
      core.placeCaret(core.editor.firstChild, 1);
      const added = core.insertPlaceholder({ key: "City", label: "Home city", required: true });
      const edited = core.editPlaceholder("City", { label: "Town" });
      const code = core.getCode();
      await reset(code);
      const label = core.getPlaceholders()[0].label;
      const range = document.createRange();
      range.setStart(field().firstChild, 2);
      range.collapse(true);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      const blocked = !core.editor.dispatchEvent(new InputEvent("beforeinput",
        { cancelable: true, inputType: "deleteContentBackward" }));
      core.selectObject(field());
      const fragment = getSelection().getRangeAt(0).cloneContents();
      const wrapper = document.createElement("div");
      wrapper.append(fragment);
      const copied = wrapper.innerHTML;
      core.editor.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true, cancelable: true }));
      const removed = !field();
      core.undo();
      const restored = field()?.contentEditable;
      core.redo();
      const redone = !field();
      core.placeCaretAtEnd();
      await core.pasteContent({ html: copied });
      return { added, edited, label, blocked, removed, restored, redone, pasted: field()?.textContent };
    });
    expect(result).toEqual({ added: true, edited: true, label: "Town", blocked: true,
      removed: true, restored: "false", redone: true, pasted: "{City}" });
  });
}

test("preview and merge are read-only and keep patient data out of templates", async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async html => {
    await reset(html);
    const original = core.getCode();
    const missing = core.validatePlaceholders().errors;
    const invalid = core.mergePlaceholders({ PatientName: "A", Review: "2025-02-29" });
    const saved = core.setPlaceholderValue("PatientName", "<img src=x onerror=alert(1)>");
    const preview = core.previewPlaceholders({ Review: "2026-01-01" });
    const view = document.querySelector('[data-editra-view="preview"]');
    const text = view?.textContent;
    const tags = view?.querySelectorAll("img").length;
    const blocked = core.executeCommand("bold");
    const exited = core.exitPreviewMode();
    const merged = core.mergePlaceholders({ PatientName: "Ada" });
    const preserved = core.getCode() === original && !core.undo();
    core.destroy();
    return { missing, invalid, saved, preview, text, tags, blocked, exited, merged, preserved,
      cleared: !document.querySelector("[data-editra-view]") };
  }, fixtures.patient);
  expect(result).toEqual({ missing: ["PatientName"], invalid: false, saved: true, preview: true,
    text: "Patient reportPatientName: <img src=x onerror=alert(1)>Review on 2026-01-01",
    tags: 0, blocked: false, exited: true, merged: true, preserved: true, cleared: true });
});

test("code view and all export paths preserve invoice structure and escape values", async ({ page }) => {
  await setup(page);
  const results = await page.evaluate(async html => {
    await reset(html);
    await core.executeCommand("toggleCodeView", { enabled: true });
    await core.executeCommand("toggleCodeView", { enabled: false });
    const merged = core.mergePlaceholders({ Total: 23.5 });
    const results = [merged];
    for (const command of ["exportHTML", "exportWord", "exportPDF"]) {
      const value = await core.executeCommand(command, { download: false, print: false, returnHTML: true });
      results.push(value.html.includes("$23.50") && value.html.includes("<td") && !value.html.includes("{Total}"));
    }
    return results;
  }, fixtures.invoice);
  expect(results).toEqual([true, true, true, true]);
});

test("invalid imports and protected keys fail closed", async ({ page }) => {
  await setup(page);
  expect(await page.evaluate(async () => {
    await reset('<p><span data-editra-placeholder="constructor">X</span>' +
      '<span data-editra-placeholder="Locked" data-editra-placeholder-read-only="true">old</span></p>');
    return [core.getPlaceholders().length, field().textContent, core.mergePlaceholders({ Locked: "no" }),
      core.setPlaceholderValues(JSON.parse('{"__proto__":"bad"}')), core.insertPlaceholder({ key: "Bad", type: "html" })];
  })).toEqual([1, "{Locked}", false, false, false]);
});

test("merge dialog inserts at the saved caret and supports keyboard movement", async ({ page }) => {
  await setup(page, "Word");
  await page.evaluate(async () => {
    await reset("<p>Before after</p>");
    core.placeCaret(core.editor.firstChild.firstChild, 6);
    window.events = [];
    core.editor.addEventListener("editra:command-executed", e => events.push(e.detail.command));
    await core.executeCommand("insertMergeField");
  });
  await page.getByLabel("Custom field name").fill("City");
  await page.getByLabel("Field type").selectOption({ label: "text" });
  await page.getByRole("dialog").getByRole("button", { name: "Insert", exact: true }).click();
  await expect(page.locator("[data-editra-placeholder]")).toHaveCount(1, { timeout: 2000 });
  expect(await page.evaluate(() => {
    const before = core.editor.textContent;
    core.selectObject(field());
    core.editor.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", altKey: true, shiftKey: true }));
    return [before, core.editor.textContent, events.filter(name => name === "insertPlaceholder").length];
  })).toEqual(["Before{City} after", "Before after{City}", 1]);
  await page.evaluate(async () => { await core.executeCommand("insertMergeField"); });
  await page.getByLabel("Custom field name").fill("Town");
  await page.getByRole("dialog").getByRole("button", { name: "Update" }).click({ timeout: 2500 });
  await expect(page.locator("[data-editra-placeholder]")).toHaveText("{Town}");
  expect(await page.evaluate(() => core.undo() && field()?.textContent)).toBe("{City}");
});

test("repeated keys render consistently and stale exports fail", async ({ page }) => {
  await setup(page);
  expect(await page.evaluate(async () => {
    await reset("<p>Item </p>");
    const options = { key: "Item", repeatable: true, type: "list", allowedValues: ["A", "B"] };
    core.insertPlaceholder(options);
    core.insertPlaceholder(options);
    const invalid = core.setPlaceholderValue("Item", ["A", "C"]);
    const ok = core.mergePlaceholders({ Item: ["A", "B"] });
    const view = document.querySelector("[data-editra-view]");
    const text = view.textContent;
    view.append("changed");
    try { await core.executeCommand("exportHTML", { download: false }); }
    catch (error) { return [invalid, ok, text, error.message]; }
    return false;
  })).toEqual([false, true, "Item A, BA, B", "Stale placeholder preview"]);
});
