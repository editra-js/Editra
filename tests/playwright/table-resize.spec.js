"use strict";

const { test, expect } = require("@playwright/test");

async function dragRowBorder(page, row, deltaY, x) {
  await row.scrollIntoViewIfNeeded();
  const box = await row.boundingBox();
  const frameBox = await row.locator("xpath=ancestor::div[contains(@class, 'editra-table-frame')]").boundingBox();
  const startX = x ?? frameBox.x + frameBox.width / 2;
  const startY = box.y + box.height;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX, startY + deltaY, { steps: 8 });
  await page.mouse.up();
}

for (const [theme, hostType] of [["Word", "div"], ["Word", "textarea"], ["Classic", "div"], ["Classic", "textarea"]]) {
  test(`${theme} ${hostType}: row borders resize after scrolling and reloading`, async ({ page }) => {
    await page.goto("/index.html");
    await page.waitForFunction(() => document.querySelector("#editra-editor")?.editraInstance);
    await page.evaluate(async ({ theme, hostType }) => {
      const original = document.querySelector("#editra-editor");
      original.editraInstance.destroy();
      original.remove();
      const host = document.createElement(hostType);
      document.body.append(host);
      window.resizeEditor = await Editra.init({ selector: host, theme, toolbar: "table | undo redo" });
      await resizeEditor.setCode('<table style="width: 1400px"><tbody><tr><td>A</td><td>B</td><td>C</td></tr><tr><td>D</td><td>E</td><td>F</td></tr><tr><td>G</td><td>H</td><td>I</td></tr></tbody></table>');
    }, { theme, hostType });
    const frame = page.locator(".editra-table-frame");
    await expect(frame.locator('[data-editra-table-axis="row"]')).toHaveCount(3);
    const rows = frame.locator("tr");
    const row = rows.nth(1);
    const height = () => row.evaluate((el) => el.getBoundingClientRect().height);
    const before = await height();
    await dragRowBorder(page, row, 60);
    await expect.poll(height).toBeCloseTo(before + 60, 0);
    await page.evaluate(() => resizeEditor.undo());
    await expect.poll(height).toBeCloseTo(before, 0);
    await page.evaluate(() => resizeEditor.redo());
    await expect.poll(height).toBeCloseTo(before + 60, 0);

    // Rehydration must place every handle in scrollable content coordinates.
    await frame.evaluate((el) => { el.scrollLeft = 250; });
    await page.evaluate(() => resizeEditor.rehydrate());
    expect(await frame.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
    const frameBox = await frame.boundingBox();
    const visibleRight = frameBox.x + frameBox.width - 30;
    await dragRowBorder(page, row, 45, visibleRight);
    await expect.poll(height).toBeCloseTo(before + 105, 0);
    const saved = await page.evaluate(() => resizeEditor.getCode());
    expect(saved).not.toContain("data-editra-table-handle");
    await page.evaluate(async (html) => { await resizeEditor.setCode(html); }, saved);
    await expect.poll(height).toBeCloseTo(before + 105, 0);
  });

  test(`${theme} ${hostType}: shrinking a row preserves the other row heights`, async ({ page }) => {
    await page.goto("/index.html");
    await page.waitForFunction(() => document.querySelector("#editra-editor")?.editraInstance);
    await page.evaluate(async ({ theme, hostType }) => {
      const original = document.querySelector("#editra-editor");
      original.editraInstance.destroy();
      original.remove();
      const host = document.createElement(hostType);
      document.body.append(host);
      window.resizeEditor = await Editra.init({ selector: host, theme, toolbar: "table | undo redo" });
      await resizeEditor.setCode('<table style="height: 300px"><tbody><tr style="height: 100px"><td>A</td><td>B</td></tr><tr style="height: 100px"><td>C</td><td>D</td></tr><tr style="height: 100px"><td>E</td><td>F</td></tr></tbody></table>');
    }, { theme, hostType });
    await expect(page.locator('[data-editra-table-axis="row"]')).toHaveCount(3);
    const rows = page.locator(".editra-editor table tr");
    const heights = () => rows.evaluateAll((items) => items.map((el) => el.getBoundingClientRect().height));
    const before = await heights();
    await dragRowBorder(page, rows.nth(1), -35);
    await expect.poll(async () => (await heights())[1]).toBeCloseTo(before[1] - 35, 0);
    const after = await heights();
    expect(after[0]).toBeCloseTo(before[0], 0);
    expect(after[2]).toBeCloseTo(before[2], 0);
  });
}
