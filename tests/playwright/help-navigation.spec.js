"use strict";
const { test, expect } = require("@playwright/test");

test("Help items open their official pages and preserve the current document", async ({ page, context }) => {
  await context.route("https://www.editra.in/docs/**", (route) => route.fulfill({
    contentType: "text/html", body: "<!doctype html><title>Editra help</title><h1>Help page</h1>",
  }));
  await page.goto("/index.html");
  await page.waitForFunction(() => document.querySelector("#editra-editor")?.editraInstance);
  const before = await page.evaluate(() => document.querySelector("#editra-editor").editraInstance.getCode());
  for (const [label, filename] of [
    ["Accessibility", "accessibility.html"], ["About", "about.html"],
    ["Documentation", "documentation.html"], ["Shortcut Keys", "shortcut-keys.html"],
  ]) {
    await page.locator(".editra-menu-trigger").filter({ hasText: /^Help$/ }).click();
    const item = page.getByRole("menuitem", { name: label, exact: true });
    await expect(item).not.toHaveClass(/has-submenu/);
    const opened = context.waitForEvent("page");
    await item.click();
    const destination = await opened;
    await destination.waitForLoadState();
    expect(destination.url()).toBe(`https://www.editra.in/docs/${filename}`);
    expect(await destination.evaluate(() => window.opener === null)).toBe(true);
    await destination.close();
    await expect(page.locator(".editra-help-dialog")).toHaveCount(0);
    expect(await page.evaluate(() => document.querySelector("#editra-editor").editraInstance.getCode())).toBe(before);
  }
});
