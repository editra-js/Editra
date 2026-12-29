"use strict";
const { test, expect } = require("@playwright/test");

async function setup(page, theme, tag) {
  await page.goto("/examples/bold.html");
  await page.waitForFunction(() => !!window.demoEditor);
  await page.evaluate(async ({ theme, tag }) => {
    demoEditor.destroy();
    const host = document.createElement(tag);
    document.body.replaceChildren(host);
    const core = window.core = await Editra.init({ selector: host, theme, direction: "rtl",
      plugins: ["export", "productivity"], toolbar: "undo redo" });
    core.setCode('<table><tbody><tr data-editra-repeat-row="items"><td><span data-editra-placeholder="item" data-editra-placeholder-required="true">{item}</span></td></tr></tbody></table>');
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    window.record = item => ({ fields: {}, rows: { items: [{ item }] } });
    window.snapshot = () => JSON.stringify([core.getCode(), core.history, core.historyIndex, host.value]);
    window.before = snapshot();
    core.editor.focus();
  }, { theme, tag });
}

for (const theme of ["Word", "Classic"]) for (const tag of ["div", "textarea"]) {
  test(`${theme} ${tag} RTL preview keeps focus, respects composing Escape and reports results`, async ({ page }) => {
    await page.setViewportSize(tag === "textarea" ? { width: 390, height: 800 } : { width: 1280, height: 850 });
    await setup(page, theme, tag);
    const status = page.locator('[role="status"][aria-live="polite"]').first();
    await page.evaluate(() => core.previewRenderedTemplate(record(null)));
    await expect(status).toContainText("Preview unavailable");
    await page.evaluate(() => core.previewRenderedTemplate(record("مرحبا 日本語")));
    const view = page.getByLabel("Generated document preview");
    await expect(view).toBeFocused();
    await expect(view).toHaveAttribute("aria-readonly", "true");
    await expect(view).toHaveCSS("direction", "rtl");
    await expect(view).toContainText("مرحبا 日本語");
    await view.dispatchEvent("keydown", { key: "Escape", isComposing: true });
    await expect(view).toBeFocused();
    await page.evaluate(() => core.executeCommand("exportHTML", { download: false }));
    await expect(status).toContainText("HTML export ready");
    await expect(view).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(view).toHaveCount(0);
    await page.evaluate(() => core.renderTemplateBatch([record("A"), null]));
    await expect(status).toContainText("1 of 2 documents generated");
    expect(await page.evaluate(() => document.activeElement === core.editor && before === snapshot())).toBe(true);
  });
}

test("keyboard opens the repeat dialog and returns focus to the selected row", async ({ page }) => {
  await page.goto("/examples/bold.html");
  await page.waitForFunction(() => !!window.demoEditor);
  await page.evaluate(async () => {
    demoEditor.destroy();
    const host = document.createElement("div");
    document.body.replaceChildren(host);
    const core = window.core = await Editra.init({ selector: host, plugins: ["table"], toolbar: "table" });
    await core.ensurePlugin("table");
    core.setCode("<table><tbody><tr><td>Example</td><td>Next</td></tr></tbody></table>");
  });
  await page.locator(".editra-editor td").first().click();
  for (const key of ["Alt+F10", "ArrowRight", "Enter", "End", "ArrowUp"]) await page.keyboard.press(key);
  await expect(page.getByRole("menuitem", { name: "Repeat row" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "Repeat row" }).getByLabel("Section key")).toBeFocused();
  await page.keyboard.type("items");
  await page.keyboard.press("Enter");
  await expect(page.locator('tr[data-editra-repeat-row="items"]')).toHaveCount(1);
  expect(await page.evaluate(() => core.editor === document.activeElement &&
    core.editor.querySelector("td").contains(getSelection().anchorNode))).toBe(true);
});

test("generated data stays inert, validation is private and stale exports fail", async ({ page }) => {
  await setup(page, "Word", "div");
  const result = await page.evaluate(async () => {
    const attack = '<img src=x onerror="window.executed=1"><script>alert(1)</script>';
    const bad = core.renderTemplate({ ...record("ok"), fields: { confidentialName: attack } });
    const preview = core.previewRenderedTemplate(record(attack));
    const inert = core.placeholderView.textContent.includes(attack) && !core.placeholderView.querySelector("img,script");
    core.placeholderView.append("tampered");
    let stale = false;
    try { await core.executeCommand("exportHTML", { download: false }); }
    catch (error) { stale = /Stale/.test(error.message); }
    core.exitPreviewMode();
    const preserved = before === snapshot();
    core.editor.querySelector("span[data-editra-placeholder]").dataset.editraPlaceholder = "constructor";
    return [bad, preview, inert, stale, preserved, core.renderTemplate(record("X")).errors[0].code];
  });
  expect(result).toEqual([{ valid: false, errors: [{ code: "unknown-field", path: "fields" }] },
    true, true, true, true, "invalid-field"]);
});

test("generated byte, depth, batch and command limits fail closed", async ({ page }) => {
  await setup(page, "Classic", "textarea");
  const result = await page.evaluate(async () => {
    const big = { fields: {}, rows: { items: Array(1400).fill({ item: "x".repeat(4096) }) } };
    const oversized = core.renderTemplate(big);
    const batch = await core.renderTemplateBatch([big, record("later")]);
    const preserved = before === snapshot();
    const root = core.editor.appendChild(document.createElement("div"));
    let parent = root;
    for (let i = 0; i < 101; i++) parent = parent.appendChild(document.createElement("div"));
    const deep = core.renderTemplate(record("A"));
    root.remove();
    core.security.commandWindowStartedAt = performance.now();
    core.security.commandCount = core.security.config.maxCommandsPerSecond;
    const blocked = await core.renderTemplateBatch([record("A")]);
    return [preserved, ...[oversized, ...batch.results, deep, blocked].map(r => r.errors[0].code)];
  });
  expect(result).toEqual([true, "resource-limit", "resource-limit", "batch-limit", "resource-limit", "command-limit"]);
});
