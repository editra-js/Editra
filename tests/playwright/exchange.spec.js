"use strict";
const { test, expect } = require("@playwright/test");
const templates = require("../fixtures/placeholder-templates.json");
const exchange = require("../fixtures/exchange.json");

async function init(page, theme = "Word", tag = "div") {
  await page.goto("/examples/bold.html");
  await page.waitForFunction(() => !!window.demoEditor);
  await page.evaluate(async ({ theme, tag }) => {
    demoEditor.destroy();
    const selector = document.createElement(tag);
    document.body.append(selector);
    window.core = await Editra.init({ selector, theme, plugins: ["export", "productivity"], toolbar: "" });
    window.waitEdit = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    window.run = (command, options = {}) => core.executeCommand(command, { download: false, returnHTML: true, ...options });
    window.reset = async html => { core.setCode(html); await waitEdit(); };
  }, { theme, tag });
}

for (const [theme, tag] of [["Classic", "textarea"], ["Word", "div"]]) {
  test(theme + " " + tag + " exchange preserves layout, page parts, lists and fields", async ({ page }) => {
    await init(page, theme, tag);
    const result = await page.evaluate(async html => {
      await reset(html);
      if (core.options.theme === "Word") await run("setPageSize", { size: "A4", orientation: "landscape" });
      core.applyPageMargins({ top: 54, bottom: 64, left: 42, right: 42 });
      const output = [];
      for (const [command, ext] of [["exportHTML", "html"], ["exportWord", "doc"], ["exportDOCX", "docx"]]) {
        const value = await run(command);
        const file = new File([value.blob || value.html], "report." + ext);
        if (core.options.theme === "Word") await run("setPageSize", { size: "Letter", orientation: "portrait" });
        await reset("<p>Empty</p>");
        await run(ext === "html" ? "importHTML" : "importWord", { file });
        await waitEdit();
        output.push([core.getPlaceholders()[0]?.key, !!core.editor.querySelector("table td"),
          !!core.editor.querySelector("ol ul li"), core.editor.querySelectorAll("[data-editra-document-part]").length,
          core.options.theme === "Classic" || core.options.editorWidth === "297mm", core.editor.querySelectorAll(".editra-page-break").length, core.state.margins.top, core.editor.querySelectorAll(".editra-export-page").length]);
      }
      const pdf = await run("exportPDF", { print: false });
      return { output, pdf: ["<table", "editra-export-header", "editra-export-footer", "Student"].every(s => pdf.html.includes(s)) };
    }, exchange.proposal + exchange.student + '<div class="editra-page-break"></div>' + exchange.wordTable + templates.invoice);
    expect(result).toEqual({ output: Array(3).fill(["Total", true, true, 2, true, 1, "54px", 0]), pdf: true });
  });
}

test("merged DOCX contains text and rejects invalid ZIP metadata and unsafe HTML", async ({ page }) => {
  await init(page);
  const result = await page.evaluate(async html => {
    await reset(html);
    core.mergePlaceholders({ PatientName: "Ada & Lee", Review: "2026-10-01" });
    const { blob } = await run("exportDOCX");
    core.exitPreviewMode();
    const bytes = new Uint8Array(await blob.arrayBuffer());
    await run("importWord", { file: new File([bytes], "report.docx") });
    await waitEdit();
    const before = core.getCode();
    const errors = [];
    for (const offset of [0, 6, 8, 30, bytes.length - 6]) {
      const copy = bytes.slice();
      copy[offset] ^= 1;
      try { await run("importWord", { file: new File([copy], "bad.docx") }); }
      catch (error) { errors.push(error.message); }
    }
    try { await run("importHTML", { file: new File(['<p onclick="bad()">bad</p>'], "bad.html") }); }
    catch (error) { errors.push(error.message); }
    return [core.editor.textContent.includes("Ada & Lee"), core.getPlaceholders().length, before === core.getCode(), errors.length];
  }, templates.patient);
  expect(result).toEqual([true, 0, true, 6]);
});
