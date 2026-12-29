"use strict";
const { test, expect } = require("@playwright/test");

for (const theme of ["Word", "Classic"]) for (const hostType of ["div", "textarea"]) {
  test(`${theme} ${hostType} previews and exports one repeated document`, async ({ page }) => {
    await page.goto("/examples/bold.html");
    await page.waitForFunction(() => !!window.demoEditor);
    const result = await page.evaluate(async ({ theme, hostType }) => {
      demoEditor.destroy();
      const host = document.createElement(hostType);
      document.body.append(host);
      const core = await Editra.init({ selector: host, theme, plugins: ["export", "productivity"] });
      core.setCode('<p><span data-editra-placeholder="name">{name}</span></p><table><tbody><tr data-editra-repeat-row="items"><td><span data-editra-placeholder="item">{item}</span></td></tr></tbody></table>');
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const source = core.getCode(), history = JSON.stringify([core.history, core.historyIndex]);
      const preview = core.previewRenderedTemplate({ fields: { name: "Ada" }, rows: { items: [{ item: "Math" }, { item: "Art" }] } });
      const visible = core.placeholderView?.textContent;
      const exports = [];
      let docxBlob;
      for (const command of ["exportHTML", "exportWord", "exportDOCX", "exportPDF"]) {
        const output = await core.executeCommand(command, { download: false, print: false, returnHTML: true });
        if (command === "exportDOCX") docxBlob = output.blob;
        exports.push(command === "exportDOCX" ? output.blob?.size > 0 :
          output.html?.includes("Math") && output.html?.includes("Art") && !output.html.includes("{item}"));
      }
      const preserved = source === core.getCode() && history === JSON.stringify([core.history, core.historyIndex]) &&
        !core.placeholderView.isContentEditable && core.editor.inert &&
        (hostType !== "textarea" || host.value === source);
      core.placeholderView.append(document.createTextNode("tamper"));
      let stale = false;
      try { await core.executeCommand("exportHTML", { download: false, returnHTML: true }); }
      catch (error) { stale = error.message.includes("Stale placeholder preview"); }
      const exited = core.exitPreviewMode();
      if (core.getCode() !== source) throw new Error("Template changed on exit");
      core.previewRenderedTemplate({ fields: { name: "Ada" }, rows: { items: [{ item: "Math" }] } });
      core.editor.append("changed");
      try {
        await core.executeCommand("exportWord", { download: false });
        throw new Error("Changed template was exported");
      } catch (error) {
        if (!error.message.includes("Stale placeholder preview")) throw error;
      }
      core.exitPreviewMode();
      await core.executeCommand("importWord", { file: new File([docxBlob], "preview.docx") });
      const docxContent = core.getCode().includes("Math") && core.getCode().includes("Art");
      core.destroy();
      return { preview, visible, exports, preserved, stale, exited, docxContent };
    }, { theme, hostType });
    expect(result).toMatchObject({ preview: true, exports: [true, true, true, true], preserved: true, stale: true, exited: true, docxContent: true });
    expect(result.visible).toContain("Math");
    expect(result.visible).toContain("Art");
  });
}
