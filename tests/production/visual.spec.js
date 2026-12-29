"use strict";
const { test, expect } = require("@playwright/test");
const { setup } = require("./setup");

const capture = (page, name) => expect(page).toHaveScreenshot(name + ".png", {
  animations: "disabled", caret: "hide", scale: "css", maxDiffPixelRatio: 0.001,
});
for (const theme of ["Classic", "Word"]) {
  for (const mobile of [false, true]) {
    const name = theme.toLowerCase() + (mobile ? "-phone-dark" : "-desktop-light");
    test(name, async ({ page }) => {
      await page.setViewportSize(mobile ? { width: 390, height: 844 } : { width: 1280, height: 850 });
      await setup(page, theme, mobile ? "textarea" : "div", mobile ? "dark" : "light");
      await page.mouse.move(1, 1);
      await capture(page, name);
      if (mobile) {
        await page.getByRole("button", { name: "Insert", exact: true }).click();
        await capture(page, name + "-menu");
        await page.getByRole("menuitem", { name: "Image", exact: true }).click();
        const dialog = page.getByRole("dialog", { name: "Insert image" });
        await expect(dialog).toBeVisible();
        const rect = await dialog.boundingBox();
        expect(rect.x).toBeGreaterThanOrEqual(0);
        expect(rect.x + rect.width).toBeLessThanOrEqual(390);
        await capture(page, name + "-dialog");
      } else if (theme === "Word") {
        await page.evaluate(async () => {
          await core.executeCommand("setPageSize", { size: "A4", orientation: "landscape" });
          await settle();
        });
        await capture(page, "word-a4-landscape");
      } else {
        await page.evaluate(async () => {
          await core.executeCommand("toggleCodeView", { enabled: true });
          await settle();
        });
        await expect(page.locator(".editra-code-view")).toBeVisible();
        await capture(page, "classic-code");
      }
    });
  }
}
