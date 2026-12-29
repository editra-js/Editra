"use strict";
const { test, expect } = require("@playwright/test");
const fs = require("node:fs/promises");
const path = require("node:path");

test("API reference template and JavaScript examples run together", async ({ page }) => {
  const markdown = await fs.readFile(path.join(__dirname, "../../docs/API_REFERENCE.md"), "utf8");
  const section = markdown.split("## Repeated-row templates")[1].split("## Document exchange")[0];
  const host = section.match(/```html\r?\n([\s\S]*?)```/)[1];
  const snippets = [...section.matchAll(/```js\r?\n([\s\S]*?)```/g)].map(match => match[1]);
  expect(snippets).toHaveLength(3);
  // Run the documented calls against the browser entry. The package imports are
  // covered by tests/types/editra.test.ts and the package dry run.
  const script = snippets.join("\n").replace(/^import .*;$/gm, "");
  await page.route("**/examples/reference-test.js", route => route.fulfill({
    contentType: "text/javascript",
    body: "try {\n" + script + "\ndocument.body.dataset.done = String(result.valid);" +
      "} catch (error) { document.body.dataset.done = error.message; }",
  }));
  await page.route("**/examples/reference-test.html", route => route.fulfill({
    contentType: "text/html",
    body: '<!doctype html><link rel="stylesheet" href="../themes/word.css">' + host +
      '<script src="../core/editor.js"></script><script type="module" src="./reference-test.js"></script>',
  }));
  const warnings = [], output = [];
  page.on("console", message => {
    if (message.type() === "warning" && message.location().url.endsWith("reference-test.js")) warnings.push(message.text());
    if (message.type() === "log" && message.location().url.endsWith("reference-test.js")) output.push(message.text());
  });
  await page.goto("/examples/reference-test.html");
  await expect(page.locator("body")).toHaveAttribute("data-done", "true");
  expect(warnings).toEqual([]);
  expect(output).toHaveLength(6);
  await expect(page.locator('tr[data-editra-repeat-row="items"]')).toHaveCount(1);
});

async function download(page, control, extension, text) {
  const pending = page.waitForEvent("download");
  await control.click();
  const file = await pending;
  expect(file.suggestedFilename()).toMatch(new RegExp("\\." + extension + "$"));
  const data = await fs.readFile(await file.path());
  if (extension === "docx") expect(data.subarray(0, 2).toString()).toBe("PK");
  // The existing DOCX writer stores its XML entries without compression.
  expect(data.toString()).toContain(text);
  expect(data.toString()).not.toContain("{description}");
}

for (const [sample, first, second] of [
  ["invoice", "Design review", "Hill Press"],
  ["report", "Lighting", "South workshop"],
]) {
  test(sample + " demo previews and downloads one record and both batch formats", async ({ page }) => {
    await page.goto("/examples/document-templates.html?sample=" + sample);
    const button = name => page.getByRole("button", { name, exact: true });
    const status = page.locator("#result");
    await expect(status).toContainText("Template ready");
    const source = page.locator("#source");
    const original = await source.textContent();
    expect(original).toContain('data-editra-repeat-row="items"');
    await button("Preview first record").click();
    await expect(page.getByLabel("Generated document preview")).toContainText(first);
    await expect(status).toContainText("Source unchanged");
    await download(page, button("Download HTML"), "html", first);
    await download(page, button("Download DOCX"), "docx", first);
    await button("Return to template").click();
    await expect(page.locator("#template tr[data-editra-repeat-row]")).toHaveCount(1);
    for (const format of ["HTML", "DOCX"]) {
      await button("Batch " + format).click();
      await expect(status).toHaveText("2 files ready. Source unchanged.");
      const files = page.locator("#files a");
      await expect(files).toHaveCount(2);
      await download(page, files.last(), format.toLowerCase(), second);
    }
    expect(await source.textContent()).toBe(original);
    await page.getByText("Advanced batch data", { exact: true }).click();
    const input = page.getByLabel("Records (JSON array)");
    const records = JSON.parse(await input.inputValue());
    delete records[1].rows.items[0].description;
    await input.fill(JSON.stringify(records));
    await expect(page.locator("#files a")).toHaveCount(0);
    await button("Batch HTML").click();
    await expect(status).toContainText("Record 2 - missing-value (rows.items[0].description)");
    await expect(page.locator("#files a")).toHaveCount(1);
    await input.fill("{");
    await button("Preview first record").click();
    await expect(status).toHaveText("Check the JSON syntax.");
  });
}

for (const theme of ["Word", "Classic"]) for (const host of ["div", "textarea"]) {
  const sample = host === "div" ? "invoice" : "report";
  test(`${theme} ${host} first record form edits ${sample} without changing the template`, async ({ page }) => {
    await page.goto(`/examples/document-templates.html?sample=${sample}&theme=${theme}&host=${host}`);
    await expect(page.locator("#result")).toContainText("Template ready");
    const snapshot = () => page.evaluate(() => {
      const core = document.getElementById("template").editraInstance;
      return JSON.stringify([core.getCode(), core.historyIndex, core.history, core.host.value]);
    });
    const before = await snapshot();
    const button = name => page.getByRole("button", { name, exact: true });
    await expect(page.locator("#records")).toBeHidden();
    const title = page.getByLabel("Title *", { exact: true });
    await title.fill("");
    await button("Preview first record").click();
    await expect(title).toBeFocused();
    await expect(title).toHaveAccessibleDescription("Enter a value.");
    await title.fill("Revised document");
    await button("Remove item 2").click();
    await button("Remove item 1").click();
    await button("Generate first HTML").click();
    await expect(button("Add item")).toBeFocused();
    await expect(button("Add item")).toHaveAccessibleDescription("Add at least one item.");
    await page.keyboard.press("Enter");
    const item = page.getByRole("group", { name: "Item 1", exact: true });
    const description = item.getByLabel("Description *");
    await expect(description).toBeFocused();
    await description.fill("Special service");
    await page.keyboard.press("Tab");
    const value = item.getByLabel("Value *");
    await expect(value).toBeFocused();
    await value.fill("x".repeat(4097));
    await button("Preview first record").click();
    await expect(value).toHaveAttribute("aria-invalid", "true");
    await expect(value).toHaveAccessibleDescription("Enter nonblank text of up to 4,096 characters.");
    await value.fill("Revised amount");
    await button("Preview first record").click();
    const view = page.getByLabel("Generated document preview");
    await expect(view).toContainText("Revised document");
    await expect(view).toContainText("Special service");
    await expect(view.locator("tbody tr")).toHaveCount(1);
    await expect(title).toBeDisabled();
    await button("Return to template").click();
    for (const format of ["HTML", "DOCX"]) {
      await button("Generate first " + format).click();
      await expect(page.locator("#files a")).toHaveCount(1);
      await download(page, page.locator("#files a"), format.toLowerCase(), "Revised amount");
    }
    expect(await snapshot()).toBe(before);
  });
}
