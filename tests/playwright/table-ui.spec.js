"use strict";

const { test, expect } = require("@playwright/test");

for (const [theme, hostType] of [["Word", "div"], ["Word", "textarea"], ["Classic", "div"], ["Classic", "textarea"]]) {
  test(`${theme} ${hostType}: table picker, commands, properties and history`, async ({ page }, testInfo) => {
    await page.goto("/index.html");
    await page.waitForFunction(() => document.querySelector("#editra-editor")?.editraInstance);
    await page.evaluate(async ({ theme, hostType }) => {
      document.querySelector("#editra-editor").editraInstance.destroy();
      document.querySelector("#editra-editor").remove();
      const host = document.createElement(hostType);
      host.id = "table-ui-editor";
      document.body.append(host);
      window.tableUIEditor = await Editra.init({ selector: host, theme, toolbar: "table | undo redo" });
      await tableUIEditor.setCode("<p>Before table</p><p>After table</p>");
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const range = document.createRange();
      range.selectNodeContents(tableUIEditor.editor.firstElementChild);
      range.collapse(false);
      tableUIEditor.selection = range;
      tableUIEditor.focus(); tableUIEditor.restoreSelection();
    }, { theme, hostType });

    await page.evaluate(() => tableUIEditor.executeCommand("insertTable"));
    const picker = page.getByRole("dialog", { name: "Choose table size" });
    await expect(picker.getByRole("gridcell")).toHaveCount(100);
    await expect(picker.locator('[data-row="10"][data-column="10"]')).toHaveCount(1);
    await picker.locator('[data-row="3"][data-column="4"]').hover();
    await expect(picker.locator(".is-selected")).toHaveCount(12);
    await expect(picker.locator(".editra-table-status")).toHaveText("4 × 3");
    await picker.locator('[data-row="3"][data-column="4"]').click();
    const table = page.locator(".editra-editor table");
    await expect(table.locator("tr")).toHaveCount(3);
    await expect(table.locator("th, td")).toHaveCount(12);
    await expect(picker).toHaveCount(0);
    await table.locator("td").first().click();
    const toolbar = page.getByRole("toolbar", { name: "Table tools" });
    await expect(toolbar).toBeVisible();
    await expect(toolbar.locator(".editra-table-tools svg")).toHaveCount(6);
    await toolbar.getByRole("button", { name: "Row", exact: true }).click();
    await toolbar.getByRole("menuitem", { name: "Insert row above" }).click();
    await expect(table.locator("tr")).toHaveCount(4);
    await page.evaluate(() => tableUIEditor.undo());
    await expect(table.locator("tr")).toHaveCount(3);
    await page.evaluate(() => tableUIEditor.redo());
    await expect(table.locator("tr")).toHaveCount(4);

    await table.locator("td").first().click();
    await toolbar.getByRole("button", { name: "Column", exact: true }).click();
    await toolbar.getByRole("menuitem", { name: "Insert column left" }).click();
    await expect(table.locator("tr").first().locator("th, td")).toHaveCount(5);

    await toolbar.getByRole("button", { name: "Table properties", exact: true }).click();
    const properties = toolbar.getByRole("dialog", { name: "Table properties", exact: true });
    await page.screenshot({ path: testInfo.outputPath("table-properties.png") });
    const historyBefore = await page.evaluate(() => tableUIEditor.historyIndex);
    await properties.getByLabel("Width", { exact: true }).fill("65%");
    await properties.getByRole("button", { name: "Choose border color", exact: true }).click();
    await properties.getByRole("button", { name: "Red", exact: true }).click();
    await properties.getByLabel("Border color", { exact: true }).fill("#ff0000");
    await properties.getByLabel("Border width").fill("2");
    await properties.getByLabel("Table alignment").selectOption("center");
    await properties.getByRole("button", { name: "Save", exact: true }).click();
    await expect(table).toHaveCSS("border-top-color", "rgb(255, 0, 0)");
    expect(await table.evaluate((el) => el.style.width)).toBe("65%");
    expect(await page.evaluate(() => tableUIEditor.historyIndex)).toBe(historyBefore + 1);
    await page.evaluate(() => tableUIEditor.undo());
    await expect.poll(() => table.evaluate((el) => el.style.width)).not.toBe("65%");
    await page.evaluate(() => tableUIEditor.redo());
    await expect.poll(() => table.evaluate((el) => el.style.width)).toBe("65%");

    await table.locator("td").first().click();
    await toolbar.getByRole("button", { name: "Cell properties", exact: true }).click();
    const cellProperties = toolbar.getByRole("dialog", { name: "Cell properties", exact: true });
    await cellProperties.getByLabel("Padding").fill("14");
    await cellProperties.getByRole("button", { name: "Cancel" }).click();
    await expect(table.locator("td").first()).not.toHaveCSS("padding-top", "14px");
    await toolbar.getByRole("button", { name: "Cell properties", exact: true }).click();
    await cellProperties.getByLabel("Padding").fill("14");
    await cellProperties.getByLabel("Vertical alignment").selectOption("middle");
    await cellProperties.getByLabel("Background", { exact: true }).fill("invalid-color");
    await cellProperties.getByRole("button", { name: "Save", exact: true }).click();
    await expect(cellProperties.getByRole("alert")).toContainText("valid background color");
    await cellProperties.getByLabel("Background", { exact: true }).fill("#ccddff");
    await cellProperties.getByLabel("Apply background to").selectOption("row");
    await cellProperties.getByRole("button", { name: "Save", exact: true }).click();
    await expect(table.locator("td").first()).toHaveCSS("padding-top", "14px");
    await expect(table.locator("td").first()).toHaveCSS("vertical-align", "middle");
    await expect(table.locator("td").first().locator("..").locator("td").last()).toHaveCSS("background-color", "rgb(204, 221, 255)");
    const html = await page.evaluate(() => tableUIEditor.getCode());
    expect(html).toContain("Before table");
    expect(html).toContain("After table");
    expect(html).toContain("65%");
    expect(html).not.toContain("editra-table-balloon");
    expect(html).not.toContain("editra-table-panel");
    await page.evaluate(() => tableUIEditor.destroy());
    await expect(toolbar).toHaveCount(0);
  });
}

test("table grid keyboard navigation and Escape preserve content", async ({ page }) => {
  await page.goto("/index.html");
  await page.waitForFunction(() => document.querySelector("#editra-editor")?.editraInstance);
  await page.evaluate(() => { window.tableUIEditor = document.querySelector("#editra-editor").editraInstance; });
  await page.evaluate(() => tableUIEditor.executeCommand("insertTable"));
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(page.locator(".editra-editor table tr")).toHaveCount(2);
  await expect(page.locator(".editra-editor table th, .editra-editor table td")).toHaveCount(4);
  const before = await page.evaluate(() => tableUIEditor.getCode());
  await page.evaluate(() => tableUIEditor.executeCommand("insertTable"));
  await page.keyboard.press("Escape");
  expect(await page.evaluate(() => tableUIEditor.getCode())).toBe(before);
});

test("context table actions preserve content and follow the active cell", async ({ page }, testInfo) => {
  await page.goto("/index.html");
  await page.waitForFunction(() => document.querySelector("#editra-editor")?.editraInstance);
  await page.evaluate(async () => {
    window.tableUIEditor = document.querySelector("#editra-editor").editraInstance;
    await tableUIEditor.executeCommand("insertTable", { rows: 3, columns: 3 });
  });
  const table = page.locator(".editra-editor table");
  const toolbar = page.getByRole("toolbar", { name: "Table tools" });
  await table.locator("td").first().click({ button: "right" });
  await expect(toolbar).toBeVisible();
  await toolbar.getByRole("button", { name: "Merge cells", exact: true }).click();
  await toolbar.getByRole("menuitem", { name: "Merge cell right" }).click();
  await expect(table.locator("td").first()).toHaveAttribute("colspan", "2");
  await toolbar.getByRole("button", { name: "Merge cells", exact: true }).click();
  await toolbar.getByRole("menuitem", { name: "Split cell" }).click();
  await expect(table.locator("td")).toHaveCount(6);
  await toolbar.getByRole("button", { name: "Column", exact: true }).click();
  await toolbar.getByRole("menuitem", { name: "Delete column" }).click();
  await expect(table.locator("tr").first().locator("th, td")).toHaveCount(2);
  await expect(toolbar).toBeVisible();
  await toolbar.getByRole("button", { name: "Row", exact: true }).click();
  await toolbar.getByRole("menuitem", { name: "Delete row" }).click();
  await expect(table.locator("tr")).toHaveCount(2);
  await page.screenshot({ path: testInfo.outputPath("table-toolbar.png") });
  await page.keyboard.press("Escape");
  await expect(toolbar).toHaveCount(0);
  await page.keyboard.press("Alt+F10");
  await expect(toolbar.getByRole("button", { name: "Column", exact: true })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(toolbar.getByRole("button", { name: "Row", exact: true })).toBeFocused();
  await toolbar.getByRole("button", { name: "Delete table", exact: true }).click();
  await expect(table).toHaveCount(0);
  await expect(toolbar).toHaveCount(0);
  await page.evaluate(() => tableUIEditor.undo());
  await expect(table.locator("tr")).toHaveCount(2);
});

test("menu table insertion works when the toolbar has no table button", async ({ page }) => {
  await page.goto("/index.html");
  await page.waitForFunction(() => document.querySelector("#editra-editor")?.editraInstance);
  await page.evaluate(async () => {
    const original = document.querySelector("#editra-editor");
    original.editraInstance.destroy(); original.remove();
    const host = document.createElement("div");
    document.body.append(host);
    window.tableUIEditor = await Editra.init({ selector: host, theme: "Classic", toolbar: "bold | undo redo", showMenuBar: true });
    tableUIEditor.focus();
  });
  await page.getByRole("button", { name: "Insert", exact: true }).click();
  await page.getByRole("menuitem", { name: "Table", exact: true }).click();
  const picker = page.getByRole("dialog", { name: "Choose table size" });
  await expect(picker).toBeVisible();
  const rect = await picker.boundingBox();
  expect(rect.y).toBeGreaterThanOrEqual(0);
  expect(rect.y + rect.height).toBeLessThanOrEqual(page.viewportSize().height);
  await picker.locator('[data-row="2"][data-column="2"]').click();
  await expect(page.locator(".editra-editor table tr")).toHaveCount(2);
});
