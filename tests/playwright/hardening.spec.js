"use strict";
const { test, expect } = require("@playwright/test");
const { setup } = require("../production/setup");

for (const theme of ["Classic", "Word"]) for (const tag of ["div", "textarea"]) {
  test(theme + " " + tag + " keyboard focus, named objects and live feedback", async ({ page }) => {
    await setup(page, theme, tag);
    const surface = page.getByRole("textbox", { name: "Report editor" });
    const field = surface.getByRole("group", { name: "Patient name, required" });
    await expect(surface).toHaveAttribute("aria-multiline", "true");
    await expect(field).toBeVisible();
    const toolbar = page.getByRole("toolbar", { name: "Editor toolbar" });
    const bold = toolbar.locator('[data-command="bold"]');
    await bold.focus();
    await page.keyboard.press("ArrowRight");
    await expect(toolbar.locator('[data-command="italic"]')).toBeFocused();
    await page.keyboard.press("Home");
    await expect(bold).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(surface).toBeFocused();
    const trigger = page.locator(".editra-menu-trigger").first();
    await trigger.focus();
    await page.keyboard.press("ArrowDown");
    await expect(page.locator(".editra-menu-item:focus")).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
    await field.focus();
    await page.keyboard.press("Delete");
    await expect(field).toHaveCount(0);
    await page.evaluate(() => core.undo());
    await expect(field).toBeVisible();
    await page.evaluate(() => { core.editor.focus(); core.placeCaret(core.editor.querySelector("td")); });
    await page.keyboard.press("Tab");
    await expect(page.locator('[role="status"][aria-live="polite"]').first()).toHaveText("Row 2, column 2");
    await expect(surface).toBeFocused();
  });
}

test.describe("narrow touch viewport", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });
  test("touch selection, object actions, table tools and reflow", async ({ page }) => {
    await setup(page);
    const field = page.locator("[data-editra-placeholder]");
    await field.tap();
    const remove = page.getByRole("button", { name: "Delete object" });
    await expect(remove).toBeVisible();
    await remove.tap();
    await expect(field).toHaveCount(0);
    await page.locator(".editra-editor td").first().tap();
    await expect(page.getByRole("toolbar", { name: "Table tools" })).toBeVisible();
    await page.keyboard.press("Escape");
    await page.locator(".editra-media-frame img").tap();
    await expect(page.locator(".editra-resize-se")).toHaveCSS("opacity", "1");
    if (page.context().browser().browserType().name() === "chromium") {
      // CDP sends actual touch pointers, so pointer capture and default actions run.
      const session = await page.context().newCDPSession(page);
      const frame = page.locator(".editra-media-frame");
      const start = await frame.boundingBox();
      const handle = await page.locator(".editra-resize-se").boundingBox();
      const x = handle.x + handle.width / 2, y = handle.y + handle.height / 2;
      for (const [type, dx] of [["touchStart", 0], ["touchMove", -30], ["touchMove", -60], ["touchEnd", -60]]) {
        await session.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x: x + dx, y }] });
      }
      await session.detach();
      await expect.poll(async () => (await frame.boundingBox()).width).toBeLessThan(start.width - 30);
    }
    await page.setViewportSize({ width: 320, height: 640 });
    await page.evaluate(async () => { await core.executeCommand("zoom", 200); await settle(); });
    expect(await page.evaluate(() => {
      const bar = core.toolbar.element;
      return [document.documentElement.scrollWidth <= innerWidth, bar.scrollWidth > bar.clientWidth,
        getComputedStyle(bar).overflowX, core.editor.getBoundingClientRect().width <= innerWidth];
    })).toEqual([true, true, "auto", true]);
    const last = page.locator('.editra-toolbar button:not(:disabled)').last();
    await last.focus();
    await expect(last).toBeInViewport();
    const trigger = page.locator(".editra-menu-trigger").first();
    await trigger.scrollIntoViewIfNeeded();
    await page.evaluate(() => settle());
    await trigger.tap();
    const menu = await page.locator(".editra-menu-list:visible").boundingBox();
    expect(menu.x).toBeGreaterThanOrEqual(0);
    expect(menu.x + menu.width).toBeLessThanOrEqual(320);
  });
});

test("native input burst has one frame notification and teardown cancels remaining tasks", async ({ page }) => {
  await setup(page);
  const outcome = await page.evaluate(async () => {
    let changes = 0, late = 0;
    core.options.onChange = () => changes++;
    const node = core.editor.firstChild.firstChild;
    for (const char of "ABC") {
      node.appendData(char);
      core.editor.dispatchEvent(new InputEvent("input", { inputType: "insertReplacementText" }));
    }
    await settle();
    core.scheduleUpdate("dispose", () => core.destroy());
    core.scheduleUpdate("late", () => late++);
    await settle();
    return [changes, late, core.pendingTasks.size, core.frameId];
  });
  expect(outcome).toEqual([1, 0, 0, null]);
});

for (const mode of ["light", "dark"]) {
  test(mode + " report, field and dialog contrast", async ({ page }) => {
    await setup(page, "Classic", "textarea", mode);
    await page.getByRole("button", { name: "Insert", exact: true }).click();
    await page.getByRole("menuitem", { name: "Image", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Insert image" })).toBeVisible();
    const ratios = await page.evaluate(() => {
      const luminance = rgb => rgb.match(/[\d.]+/g).slice(0, 3).map(n => {
        const c = Number(n) / 255;
        return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4;
      }).reduce((sum, c, i) => sum + c * [.2126, .7152, .0722][i], 0);
      return [".editra-editor", "[data-editra-placeholder]", ".editra-media-dialog", ".editra-media-dialog button[type=submit]"].map(selector => {
        const style = getComputedStyle(document.querySelector(selector));
        const a = luminance(style.color), b = luminance(style.backgroundColor);
        return { selector, fg: style.color, bg: style.backgroundColor, ratio: (Math.max(a, b) + .05) / (Math.min(a, b) + .05) };
      });
    });
    for (const sample of ratios) expect(sample.ratio, JSON.stringify(sample)).toBeGreaterThanOrEqual(4.5);
  });
}

test("a late table wrapper retains a cell selection", async ({ page }) => {
  await setup(page);
  expect(await page.evaluate(() => {
    const table = document.createElement("table");
    const cell = table.insertRow().insertCell();
    cell.textContent = "Select me";
    core.editor.append(table);
    core.editor.focus();
    getSelection().selectAllChildren(cell);
    core.captureSelection();
    core.rehydrate();
    return [getSelection().toString(), core.selection.toString(), core.isRangeInside(core.selection)];
  })).toEqual(["Select me", "Select me", true]);
});

test("input bursts stay ordered across a synchronous edit", async ({ page }) => {
  await setup(page, "Classic", "textarea");
  const result = await page.evaluate(async () => {
    const values = [];
    core.options.onChange = ({ html }) => values.push(html);
    const text = core.editor.firstChild.firstChild;
    for (const ch of "abcd") {
      text.appendData(ch);
      if (ch === "c") core.commitEdit();
      else core.editor.dispatchEvent(new InputEvent("input", { inputType: "insertText", data: ch }));
    }
    await settle();
    return [values.map(html => html.split("</h2>")[0]), core.host.value === core.getCode()];
  });
  expect(result).toEqual([["<h2>Visit summaryab", "<h2>Visit summaryabc", "<h2>Visit summaryabcd"], true]);
});

for (const [theme, host] of [["Classic", "textarea"], ["Word", "div"]]) {
  test(theme + " native caret advances, navigates and types in place", async ({ page }) => {
    await setup(page, theme, host);
    await page.evaluate(() => {
      core.editor.focus();
      core.placeCaret(core.editor.firstChild.firstChild, 5);
    });
    await page.keyboard.type("AB");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.type("x");
    await page.evaluate(() => settle());
    expect(await page.evaluate(() => {
      const selection = getSelection();
      return [core.editor.firstChild.textContent, selection.isCollapsed,
        selection.anchorNode === core.editor.firstChild.firstChild, selection.anchorOffset,
        selection.getRangeAt(0).getBoundingClientRect().height > 0];
    })).toEqual(["VisitAxB summary", true, true, 7, true]);
  });
}
