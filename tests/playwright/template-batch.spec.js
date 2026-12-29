"use strict";
const { test, expect } = require("@playwright/test");

for (const theme of ["Word", "Classic"]) for (const hostType of ["div", "textarea"]) {
  test(`${theme} ${hostType} generates independent HTML and DOCX batch documents`, async ({ page }) => {
    await page.goto("/examples/bold.html");
    await page.waitForFunction(() => !!window.demoEditor);
    const result = await page.evaluate(async ({ theme, hostType }) => {
      demoEditor.destroy();
      const host = document.createElement(hostType);
      document.body.append(host);
      const core = await Editra.init({ selector: host, theme, plugins: ["export", "productivity"] });
      const field = key => `<span data-editra-placeholder="${key}" data-editra-placeholder-required="true">{${key}}</span>`;
      core.setCode(`<p>${field("recipient")}</p><table><tbody><tr data-editra-repeat-row="items"><td>${field("item")}</td></tr></tbody></table>`);
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const snapshot = () => JSON.stringify([core.getCode(), core.history, core.historyIndex, host.value]);
      const before = snapshot();
      const record = (recipient, item) => ({ fields: { recipient }, rows: { items: [{ item }] } });
      const records = [record("Student", "Biology"), { fields: {}, rows: { items: [{}] } },
        record("Invoice", "Pencils"), record("Employee", "Leave")];
      const html = await core.renderTemplateBatch(records);
      const docs = await core.renderTemplateBatch(records, { format: "docx" });
      const preserved = before === snapshot() && !core.placeholderView;
      const imported = [];
      for (const doc of docs.results) {
        if (!doc.valid) { imported.push(doc.errors[0].code); continue; }
        await core.executeCommand("importWord", { file: new File([doc.blob], "batch.docx") });
        imported.push(new DOMParser().parseFromString(core.getCode(), "text/html").body.textContent.replace(/\s/g, ""));
      }
      core.destroy();
      return { preserved, imported, valid: [html.valid, docs.valid], output: html.results.map(doc => doc.valid
        ? new DOMParser().parseFromString(doc.html, "text/html").body.textContent.replace(/\s/g, "")
        : doc.errors[0].code) };
    }, { theme, hostType });
    const expected = ["StudentBiology", "missing-value", "InvoicePencils", "EmployeeLeave"];
    expect(result).toEqual({ preserved: true, imported: expected, output: expected, valid: [false, false] });
  });
}

test("batch validation distinguishes envelope, section, field and resource failures", async ({ page }) => {
  await page.goto("/examples/bold.html");
  await page.waitForFunction(() => !!window.demoEditor);
  const codes = await page.evaluate(async () => {
    const core = demoEditor;
    core.setCode('<table><tbody><tr data-editra-repeat-row="items"><td><span data-editra-placeholder="item" data-editra-placeholder-required="true">{item}</span></td></tr></tbody></table>');
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const errors = [];
    for (const input of [[], {}, Array(101)]) errors.push((await core.renderTemplateBatch(input)).errors[0].code);
    const batch = await core.renderTemplateBatch([null, { fields: {}, rows: { other: [{}] } },
      { fields: {}, rows: { items: [] } }, { fields: {}, rows: { items: [{}] } },
      { fields: {}, rows: { items: Array(core.security.config.maxNodes).fill({ item: "A" }) } }]);
    return errors.concat(batch.results.map(result => result.errors[0].code));
  });
  expect(codes).toEqual(["empty-batch", "invalid-batch", "batch-limit", "invalid-input",
    "invalid-section", "empty-rows", "missing-value", "node-limit"]);
});
