"use strict";
const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");

async function editor(page, theme = "Word", showMenuBar = true) {
  await page.goto("/index.html");
  await page.waitForFunction(() => document.querySelector("#editra-editor")?.editraInstance);
  await page.evaluate(async ({ theme, showMenuBar }) => {
    const host = document.querySelector("#editra-editor");
    host.editraInstance.destroy();
    window.overlayEditor = await Editra.init({ selector: host, theme, showMenuBar });
    overlayEditor.setCode("<p>Selected words</p>");
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const range = document.createRange();
    range.selectNodeContents(overlayEditor.editor.querySelector("p"));
    overlayEditor.selection = range;
    overlayEditor.focus(); overlayEditor.restoreSelection();
  }, { theme, showMenuBar });
}

for (const theme of ["Word", "Classic"]) {
  for (const showMenuBar of [true, false]) {
    test(`${theme} menu=${showMenuBar}: toolbar dropdowns preserve formatting selections`, async ({ page }) => {
      await editor(page, theme, showMenuBar);
      const font = page.locator('.editra-toolbar select[data-command="setFontFamily"]');
      await font.click();
      const menu = page.getByRole("listbox", { name: "Font family", exact: true });
      await expect(menu).toBeVisible();
      const controlRect = await font.boundingBox();
      const menuRect = await menu.boundingBox();
      expect(Math.abs(controlRect.x - menuRect.x)).toBeLessThan(2);
      expect(Math.abs(controlRect.y + controlRect.height - menuRect.y)).toBeLessThan(4);
      await menu.getByRole("option", { name: "Georgia", exact: true }).click();
      await expect(menu).toHaveCount(0);
      await expect.poll(() => page.evaluate(() => getComputedStyle(overlayEditor.editor.querySelector("span") || overlayEditor.editor.querySelector("p")).fontFamily)).toContain("Georgia");
      expect(await page.evaluate(() => overlayEditor.getCode())).toContain("Selected words");
      await page.locator('.editra-toolbar .editra-color-tool[data-command="setForeColor"]').click();
      const colors = page.getByRole("dialog", { name: "Text color", exact: true });
      await expect(colors).toBeVisible();
      await colors.getByRole("button", { name: "#e64c4c", exact: true }).click();
      await expect(colors).toHaveCount(0);
      expect(await page.evaluate(() => overlayEditor.getCode())).toContain("rgb(230, 76, 76)");
      await font.focus();
      await page.keyboard.press("ArrowDown");
      await expect(menu).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(menu).toHaveCount(0);
      await expect(font).toBeFocused();
    });
  }

  test(`${theme}: table submenus do not move the toolbar, including on mobile`, async ({ page }, testInfo) => {
    await editor(page, theme);
    await page.evaluate(() => overlayEditor.executeCommand("insertTable", { rows: 3, columns: 3 }));
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 800 });
      await page.locator(".editra-editor td").first().click();
      const toolbar = page.getByRole("toolbar", { name: "Table tools" });
      const before = await toolbar.boundingBox();
      const button = toolbar.getByRole("button", { name: "Row", exact: true });
      await button.click();
      const submenu = toolbar.getByRole("menu", { name: "Row actions", exact: true });
      await expect(submenu).toBeVisible();
      const after = await toolbar.boundingBox();
      expect(Math.abs(before.x - after.x)).toBeLessThan(1);
      expect(Math.abs(before.y - after.y)).toBeLessThan(1);
      const anchorRect = await button.boundingBox();
      const submenuRect = await submenu.boundingBox();
      expect(Math.abs(submenuRect.y - (anchorRect.y + anchorRect.height))).toBeLessThan(4);
      expect(submenuRect.x + submenuRect.width).toBeLessThanOrEqual(width - 7);
      await page.screenshot({ path: testInfo.outputPath(`table-submenu-${width}.png`) });
      await submenu.getByRole("menuitem", { name: "Insert row below" }).click();
      await expect(submenu).toHaveCount(0);
      await expect(toolbar).toBeVisible();
      expect(Math.abs((await toolbar.boundingBox()).y - before.y)).toBeLessThan(1);
    }
  });
}

test("menu dialogs are linked submenus and keyboard returns to their parent", async ({ page }, testInfo) => {
  await editor(page);
  await page.getByRole("button", { name: "Insert", exact: true }).click();
  const parent = page.locator('.editra-menu-list:not([hidden])');
  const item = page.getByRole("menuitem", { name: "Image", exact: true });
  await item.click();
  const dialog = page.getByRole("dialog", { name: "Insert image", exact: true });
  await expect(dialog).toBeVisible();
  await expect(parent).toBeVisible();
  const parentRect = await parent.boundingBox();
  const itemRect = await item.boundingBox();
  const rect = await dialog.boundingBox();
  expect(Math.abs(rect.x - (parentRect.x + parentRect.width))).toBeLessThan(2);
  expect(Math.abs(rect.y - itemRect.y)).toBeLessThan(2);
  await page.screenshot({ path: testInfo.outputPath("image-submenu.png") });
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(parent).toBeVisible();
  await expect(item).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(parent).toHaveCount(0);
});

test("toolbar tool dialogs share the table theme and stay attached to their trigger", async ({ page }) => {
  await editor(page);
  for (const command of ["insertImage", "insertVideo", "link", "insertHeader", "insertFooter", "insertEmoji", "special-characters", "insertBarcode", "insertQrCode"]) {
    await page.evaluate(() => {
      const range = document.createRange(); range.selectNodeContents(overlayEditor.editor.querySelector("p")); range.collapse(false);
      overlayEditor.selection = range; overlayEditor.focus(); overlayEditor.restoreSelection();
    });
    const button = page.locator(`.editra-toolbar button[data-command="${command}"]`);
    if (await button.count()) await button.click();
    else {
      await page.getByRole("button", { name: "Insert", exact: true }).click();
      await page.locator(`.editra-menu-list:not([hidden]) [data-command="${command}"]`).click();
    }
    const popup = page.locator(".editra-anchored-popup");
    await expect(popup, command).toHaveCount(1);
    await expect(popup).toBeVisible();
    await expect(popup).toHaveCSS("border-radius", "2px");
    const rect = await popup.boundingBox();
    expect(rect.x).toBeGreaterThanOrEqual(7);
    expect(rect.y).toBeGreaterThanOrEqual(7);
    expect(rect.y + rect.height).toBeLessThanOrEqual(page.viewportSize().height - 7);
    await page.evaluate(() => overlayEditor.toolbar.closePopup());
    await expect(popup).toHaveCount(0);
  }
  await page.evaluate(() => overlayEditor.destroy());
  await expect(page.locator(".editra-anchored-popup")).toHaveCount(0);
});

test("every shipped example loads the shared dropdown theme", async ({ page }) => {
  test.setTimeout(180000);
  const examples = fs.readdirSync(path.join(__dirname, "../../examples")).filter((file) => file.endsWith(".html"));
  for (const example of examples) {
    await page.goto(`/examples/${example}`);
    const toolbar = page.locator(".editra-toolbar").first();
    await expect(toolbar, example).toBeVisible();
    const styles = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--editra-ui-border").trim());
    expect(styles, example).toBe("#c4c4c4");
  }
});

test("Zoom uses a menu submenu without a browser prompt", async ({ page }) => {
  await editor(page);
  const dialogs = [];
  page.on("dialog", async (dialog) => { dialogs.push(dialog.type()); await dialog.dismiss(); });
  await page.getByRole("button", { name: "View", exact: true }).click();
  await page.getByRole("menuitem", { name: "Zoom", exact: true }).click();
  const submenu = page.getByRole("dialog", { name: "Zoom", exact: true });
  await submenu.getByRole("button", { name: "150%", exact: true }).click();
  expect(await page.evaluate(() => overlayEditor.toolbar.card.dataset.zoom)).toBe("150");
  await page.getByRole("menuitem", { name: "Zoom", exact: true }).click();
  await expect(submenu.getByRole("button", { name: "150%", exact: true })).toHaveAttribute("aria-pressed", "true");
  expect(dialogs).toEqual([]);
});

test("whole-table selection keeps the toolbar and row actions return to cell editing", async ({ page }) => {
  await editor(page);
  await page.evaluate(() => overlayEditor.executeCommand("insertTable", { rows: 3, columns: 3 }));
  // The selection handle is transparent until the pointer enters the frame.
  const frame = page.locator(".editra-editor .editra-table-frame");
  const handle = frame.getByRole("button", { name: "Select entire table", exact: true });
  await frame.hover();
  await expect(handle).toHaveCSS("opacity", "1");
  await handle.click();
  await expect(frame).toHaveClass(/\bis-table-selected\b/);
  expect(await page.evaluate(() => overlayEditor.state.tableSelected)).toBe(true);
  const toolbar = page.getByRole("toolbar", { name: "Table tools" });
  await expect(toolbar).toBeVisible();
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect(toolbar).toBeVisible();
  const row = toolbar.getByRole("button", { name: "Row", exact: true });
  await row.click();
  await expect(row).toHaveAttribute("aria-expanded", "true");
  const insert = toolbar.getByRole("menuitem", { name: "Insert row below" });
  await expect(insert).toBeVisible();
  await insert.click();
  expect(await page.evaluate(() => overlayEditor.state.tableSelected)).toBe(false);
  await expect(page.locator(".editra-editor tr")).toHaveCount(4);
});

test.describe("menu activation and scroll anchoring", () => {
  test.use({ hasTouch: true });
  for (const theme of ["Word", "Classic"]) {
    test(theme + " chooser follows its menu and closes when clipped", async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 900 });
      await editor(page, theme);
      await page.evaluate(() => {
        document.body.style.paddingTop = "120px";
        document.body.style.paddingBottom = "1600px";
        window.scrollTo(0, 0);
      });
      const trigger = page.getByRole("button", { name: "Format", exact: true });
      const list = page.locator(".editra-menu-list:visible");
      const item = list.locator('[data-command="setForeColor"]');
      const chooser = page.locator(".editra-menu-chooser");
      await trigger.hover();
      await expect(list).toHaveCount(0);
      await trigger.tap();
      await item.hover();
      await expect(chooser).toHaveCount(0);
      await item.tap();
      await expect(chooser).toBeVisible();
      await page.mouse.move(1, 1);
      await page.evaluate(() => window.scrollBy(0, 80));
      await expect.poll(() => page.evaluate(() => {
        const { openMenu, openMenuList, chooser, chooserParent } = overlayEditor.menubar;
        const anchor = openMenu.querySelector("button").getBoundingClientRect();
        return Math.max(Math.abs(openMenuList.getBoundingClientRect().top - anchor.bottom - 4),
          Math.abs(chooser.getBoundingClientRect().top - chooserParent.getBoundingClientRect().top));
      })).toBeLessThan(2);
      await item.click();
      await expect(chooser).toHaveCount(0);
      await item.focus();
      await page.keyboard.press("ArrowRight");
      await expect(chooser).toBeVisible();
      await page.keyboard.press("ArrowLeft");
      await expect(item).toBeFocused();
      await trigger.click();
      await expect(list).toHaveCount(0);
      await trigger.click();
      await page.evaluate(() => {
        const bar = overlayEditor.menubar.element;
        bar.style.position = "fixed";
        bar.style.top = "24px";
        window.scrollBy(0, 40);
      });
      await expect.poll(async () => Math.abs((await list.boundingBox()).y -
        await trigger.evaluate(el => el.getBoundingClientRect().bottom + 4))).toBeLessThan(2);
      await trigger.evaluate(el => { el.closest(".editra-menubar").style.top = "-200px"; window.scrollBy(0, 40); });
      await expect(list).toHaveCount(0);
      await expect(trigger).toHaveAttribute("aria-expanded", "false");
    });
  }
});

test("command submenu tracks a scrolling editor container and toggles on click", async ({ page }) => {
  await editor(page);
  await page.evaluate(() => {
    const card = overlayEditor.toolbar.card;
    const box = document.createElement("div");
    box.id = "scroll-host";
    box.style.cssText = "height:600px;overflow:auto";
    card.before(box);
    box.append(card);
    card.style.marginTop = "100px";
    // Reparenting invalidates the original DOM selection.
    overlayEditor.editor.focus({ preventScroll: true });
    overlayEditor.placeCaret(overlayEditor.editor.querySelector("p").firstChild, 1);
  });
  const trigger = page.locator(".editra-menubar").getByRole("button", { name: "Insert", exact: true });
  const item = page.getByRole("menuitem", { name: "Image", exact: true });
  const dialog = page.getByRole("dialog", { name: "Insert image", exact: true });
  await trigger.click();
  await item.click();
  await expect(dialog).toBeVisible();
  await page.locator("#scroll-host").evaluate(el => { el.scrollTop = 60; });
  await expect.poll(async () => {
    const anchor = await trigger.boundingBox();
    const list = await page.locator(".editra-menu-list:visible").boundingBox();
    return Math.max(Math.abs(list.y - anchor.y - anchor.height - 4),
      Math.abs((await dialog.boundingBox()).y - (await item.boundingBox()).y));
  }).toBeLessThan(2);
  await item.click();
  await expect(dialog).toHaveCount(0);
  await expect(item).toBeFocused();
  await item.click();
  await expect(dialog).toBeVisible();
  await page.locator("#scroll-host").evaluate(el => { el.scrollTop = el.scrollHeight; });
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
});
