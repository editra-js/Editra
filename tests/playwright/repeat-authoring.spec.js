"use strict";
const { test, expect } = require("@playwright/test");

for (const theme of ["Word", "Classic"]) for (const tag of ["div", "textarea"]) {
  test(theme + " " + tag + " authors a repeated row, edits fields and exports", async ({ page }) => {
    await page.goto("/examples/bold.html");
    await page.waitForFunction(() => !!window.demoEditor);
    await page.evaluate(async ({ theme, tag }) => {
      demoEditor.destroy();
      const selector = document.createElement(tag);
      document.body.replaceChildren(selector);
      const core = window.core = await Editra.init({ selector, theme, toolbar: "table undo redo",
        plugins: ["table", "productivity", "export"] });
      await core.ensurePlugin("table");
      core.setCode('<p><span data-editra-placeholder="Name">{Name}</span></p><table><tbody><tr><td>First</td></tr><tr><td>Other</td></tr></tbody></table>');
    }, { theme, tag });
    const cells = page.locator(".editra-editor td");
    const marked = page.locator("tr[data-editra-repeat-row]");
    const row = page.getByRole("button", { name: "Row", exact: true });
    const action = name => page.getByRole("menuitem", { name, exact: true });
    await cells.first().click();
    await row.click();
    await action("Repeat row").click();
    const input = page.getByLabel("Section key");
    for (const key of ["bad key", "constructor", "1invalid"]) {
      await input.fill(key);
      await input.press("Enter");
      await expect(input).toBeVisible();
      await expect(input).toHaveAttribute("aria-invalid", "true");
      await expect(page.locator('[role="status"][aria-live="polite"]').first()).toContainText("Use a unique key");
      await expect(marked).toHaveCount(0);
    }
    await input.fill("lines");
    await input.press("Enter");
    await expect(marked).toHaveAttribute("data-editra-repeat-row", "lines");
    await row.click();
    await action("Edit repeated row").click();
    await input.fill("entries");
    await input.press("Enter");
    await expect(marked).toHaveAttribute("data-editra-repeat-row", "entries");
    await page.evaluate(() => core.undo());
    await expect(marked).toHaveAttribute("data-editra-repeat-row", "lines");
    await cells.last().click();
    await row.click();
    await expect(action("Repeat row")).toBeDisabled();
    expect(await page.evaluate(() => ["lines", "other"].map(sectionKey =>
      core.executeCommand("setRepeatRow", { cell: core.editor.querySelectorAll("td")[1], sectionKey })))).toEqual([false, false]);
    await page.keyboard.press("Escape");
    await cells.first().click();
    await row.click();
    await action("Insert placeholder").click();
    const key = page.getByLabel("Custom field name");
    await key.fill("Name");
    await key.press("Enter");
    await expect(marked.locator("[data-editra-placeholder]")).toHaveCount(1);
    await cells.first().click({ position: { x: 140, y: 14 } });
    await row.click();
    await action("Edit Name").click();
    await key.fill("Item");
    await key.press("Enter");
    await expect(marked.locator('[data-editra-placeholder="Item"]')).toHaveCount(1);
    await expect(page.locator('p [data-editra-placeholder="Name"]')).toHaveCount(1);
    const result = await page.evaluate(async () => {
      const source = core.getCode();
      const preview = core.previewRenderedTemplate({ fields: { Name: "Owner" },
        rows: { lines: [{ Item: "Alpha" }, { Item: "Beta" }] } });
      const { html } = await core.executeCommand("exportHTML", { download: false, returnHTML: true });
      core.exitPreviewMode();
      return [preview, html.includes("Alpha"), html.includes("Beta"), html.includes("Owner"),
        !html.includes("data-editra-repeat-row"), source === core.getCode()];
    });
    expect(result).toEqual([true, true, true, true, true, true]);
    await cells.first().click({ position: { x: 140, y: 14 } });
    await row.click();
    await action("Remove repetition").click();
    await expect(marked).toHaveCount(0);
    await page.evaluate(() => core.undo());
    await expect(marked).toHaveAttribute("data-editra-repeat-row", "lines");
    await page.evaluate(() => core.redo());
    await expect(marked).toHaveCount(0);
    await expect(cells.first().locator('[data-editra-placeholder="Item"]')).toHaveCount(1);
  });
}
