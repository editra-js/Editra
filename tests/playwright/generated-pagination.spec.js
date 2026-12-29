"use strict";
const { test, expect } = require("@playwright/test");

for (const theme of ["Word", "Classic"]) for (const hostType of ["div", "textarea"]) {
  test(`${theme} ${hostType} generated rows paginate before explicit breaks and retain page parts`, async ({ page }) => {
    await page.goto("/examples/bold.html");
    await page.waitForFunction(() => !!window.demoEditor);
    const result = await page.evaluate(async ({ theme, hostType }) => {
      demoEditor.destroy();
      const host = document.createElement(hostType);
      document.body.append(host);
      const core = await Editra.init({ selector: host, theme, plugins: ["export", "productivity"] });
      core.setCode(`<header hidden data-editra-document-part="header" data-editra-definition='{"template":"Report"}'>header</header>
        <footer hidden data-editra-document-part="footer" data-editra-definition='{"template":"Page {{page}} of {{pages}}"}'>footer</footer>
        <table><thead><tr><th>Item</th></tr></thead><tbody><tr data-editra-repeat-row="items"><td><span data-editra-placeholder="item">{item}</span></td></tr></tbody></table>
        <div class="editra-page-break" role="separator"></div><p>End of report</p>`);
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const snapshot = () => JSON.stringify([core.getCode(), core.history, core.historyIndex, host.value]);
      const source = snapshot();
      const record = n => ({ fields: {}, rows: { items: Array.from({ length: n }, (_, i) => ({ item: "Line " + i })) } });
      const records = [record(120), record(1)];
      const html = await core.renderTemplateBatch(records, { paginated: true });
      const docs = await core.renderTemplateBatch(records, { format: "docx" });
      if (!html.valid || !docs.valid) throw Error(JSON.stringify([html, docs].map(batch => batch.results.map(r => r.errors))));
      const inspect = value => {
        const doc = new DOMParser().parseFromString(value, "text/html");
        const pages = [...doc.querySelectorAll(".editra-export-page")];
        return {
          count: pages.length,
          parts: pages.every((p, i) => p.querySelector("header")?.textContent === "Report" &&
            p.querySelector("footer")?.textContent === `Page ${i + 1} of ${pages.length}`),
          headers: pages.slice(0, -1).every(p => p.querySelectorAll("thead th").length === 1 &&
            p.querySelector('table[data-editra-allow-row-splitting="false"] tbody tr')),
          end: pages.at(-1)?.hasAttribute("data-editra-explicit-break") &&
            pages.at(-1).textContent.includes("End of report") && !pages.at(-1).querySelector("table"),
          clean: !doc.querySelector(".editra-page-break,[data-editra-flow-spacer],[data-editra-repeated-header]"),
          rows: [...doc.querySelectorAll("tbody tr")].map(row => row.textContent),
        };
      };
      const batch = html.results.map(r => inspect(r.html));
      const xml = await docs.results[0].blob.text();
      const preview = core.previewRenderedTemplate(records[0]);
      const options = { download: false, returnHTML: true, print: false };
      const single = inspect((await core.executeCommand("exportHTML", options)).html);
      const print = inspect((await core.executeCommand("exportPDF", options)).html);
      const docx = await core.executeCommand("exportDOCX", options);
      core.exitPreviewMode();
      const preserved = snapshot() === source;
      core.destroy();
      return { preview, preserved, batch, single, print, counts: [...docs.results.map(r => r.pageCount), docx.pageCount],
        native: ['<w:tblHeader/>', '<w:cantSplit/>', 'w:instr="PAGE"', 'w:instr="NUMPAGES"', 'Report',
          '<w:br w:type="page"/>', 'Line 119'].map(s => xml.includes(s)) };
    }, { theme, hostType });
    expect(result.preview).toBe(true);
    expect(result.preserved).toBe(true);
    expect(result.native).toEqual(Array(7).fill(true));
    const [long, short] = result.batch;
    expect(long.count).toBeGreaterThan(2);
    expect(long).toMatchObject({ parts: true, headers: true, end: true, clean: true });
    expect(long.rows).toEqual(Array.from({ length: 120 }, (_, i) => "Line " + i));
    expect(short).toEqual({ count: 2, parts: true, headers: true, end: true, clean: true, rows: ["Line 0"] });
    expect(result.single).toEqual(long);
    expect(result.print).toEqual(long);
    expect(result.counts).toEqual([long.count, 2, long.count]);
  });
}

test("generated exports respect split and header opt-outs and reject detached previews", async ({ page }) => {
  await page.goto("/examples/bold.html");
  await page.waitForFunction(() => !!window.demoEditor);
  const result = await page.evaluate(async () => {
    demoEditor.destroy();
    const host = document.createElement("div");
    document.body.append(host);
    const core = await Editra.init({ selector: host, plugins: ["export", "productivity"] });
    core.setCode('<table data-editra-repeat-header="false" data-editra-allow-row-splitting="true"><thead><tr><th>Title</th></tr></thead><tbody><tr data-editra-repeat-row="items"><td><span data-editra-placeholder="item">{item}</span></td></tr></tbody></table>');
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const data = { fields: {}, rows: { items: Array(100).fill({ item: "A" }) } };
    const html = (await core.renderTemplateBatch([data], { paginated: true })).results[0];
    const doc = new DOMParser().parseFromString(html.html, "text/html");
    const xml = await (await core.renderTemplateBatch([data], { format: "docx" })).results[0].blob.text();
    core.previewRenderedTemplate(data);
    const pending = core.executeCommand("exportDOCX", { download: false });
    core.placeholderView.remove();
    let rejected = false;
    try { await pending; } catch (error) { rejected = /Export view changed|Stale placeholder preview/.test(error.message); }
    core.exitPreviewMode();
    core.destroy();
    return [html.pageCount > 1, doc.querySelectorAll("thead").length, xml.includes("<w:tblHeader/>"),
      xml.includes("<w:cantSplit/>"), rejected];
  });
  expect(result).toEqual([true, 1, false, false, true]);
});
