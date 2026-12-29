"use strict";
const { test, expect } = require("@playwright/test");

test("generic repeated row renders three workflows without changing the template", async ({ page }) => {
  await page.goto("/examples/bold.html");
  await page.waitForFunction(() => !!window.demoEditor);
  const result = await page.evaluate(async () => {
    const core = window.demoEditor;
    const field = key => `<span data-editra-placeholder="${key}" data-editra-placeholder-type="text">{${key}}</span>`;
    const cases = [
      ["student", "subject", "Biology"], ["invoice", "description", "Pencils"],
      ["hr", "benefit", "Leave"]
    ];
    const result = [];
    for (const [kind, key, value] of cases) {
      core.setCode(`<p>${field("recipient")}</p><table><tbody><tr data-editra-repeat-row="items"><td>${field(key)}</td></tr></tbody></table>`);
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const source = core.getCode(), history = core.history.length;
      const rendered = core.renderTemplate({ fields: { recipient: kind }, rows: { items: [{ [key]: value }] } });
      result.push([rendered.valid, rendered.html?.includes(value), core.getCode() === source, core.history.length === history]);
    }
    return result;
  });
  expect(result).toEqual(Array(3).fill([true, true, true, true]));
});

test("row scope, repeated names, invalid input and source history", async ({ page }) => {
  await page.goto("/examples/bold.html");
  await page.waitForFunction(() => !!window.demoEditor);
  const result = await page.evaluate(async () => {
    const core = window.demoEditor;
    const field = key => `<span data-editra-placeholder="${key}" data-editra-placeholder-required="true">{${key}}</span>`;
    core.setCode(`<p>${field("name")} ${field("name")}</p><table><tbody><tr data-editra-repeat-row="items"><td>${field("name")} ${field("name")}</td></tr></tbody></table>`);
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const source = core.getCode(), count = core.history.length;
    const render = data => core.renderTemplate(data);
    const good = render({ fields: { name: "School" }, rows: { items: [{ name: "Math" }, { name: "Art" }] } });
    const missing = render({ fields: { name: "School" }, rows: { items: [{}] } });
    const empty = render({ fields: { name: "School" }, rows: { items: [] } });
    const malformed = render({ fields: { name: "School" }, rows: { items: [null] } });
    return [good.valid, good.html.match(/School/g)?.length, good.html.match(/Math/g)?.length,
      good.html.match(/Art/g)?.length, missing.errors[0], empty.errors[0], malformed.errors[0],
      source === core.getCode(), count === core.history.length];
  });
  expect(result).toEqual([true, 2, 2, 2,
    { code: "missing-value", path: "rows.items[0].name" },
    { code: "empty-rows", path: "rows.items" },
    { code: "invalid-item", path: "rows.items[0]" }, true, true]);
});

test("rendered values are text and document limits are enforced", async ({ page }) => {
  await page.goto("/examples/bold.html");
  await page.waitForFunction(() => !!window.demoEditor);
  const result = await page.evaluate(async () => {
    const core = window.demoEditor;
    core.setCode('<table><tbody><tr data-editra-repeat-row="items"><td><span data-editra-placeholder="value">{value}</span></td></tr></tbody></table>');
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const safe = core.renderTemplate({ fields: {}, rows: { items: [{ value: '<img src=x onerror=alert(1)>' }] } });
    const huge = core.renderTemplate({ fields: {}, rows: { items: Array.from({ length: 25000 }, () => ({ value: "text" })) } });
    return [safe.valid, safe.html.includes('&lt;img'), !safe.html.includes('<img'), huge.valid, huge.errors[0].code];
  });
  expect(result).toEqual([true, true, true, false, "node-limit"]);
});
