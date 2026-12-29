"use strict";

async function setup(page, theme = "Classic", tag = "div", mode = "light") {
  await page.goto("/examples/bold.html");
  await page.waitForFunction(() => !!window.demoEditor);
  await page.evaluate(async ({ theme, tag, mode }) => {
    demoEditor.destroy();
    const selector = document.createElement(tag);
    document.body.replaceChildren(selector);
    const core = window.core = await Editra.init({ selector, theme,
      colorScheme: mode, toolbar: "bold italic underline | heading | bulletList numberList | table image | undo redo",
      label: "Report editor" });
    window.settle = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    await core.ensurePlugin("table");
    await core.executeCommand("setTheme", mode);
    const chart = document.createElement("canvas");
    chart.width = 400;
    chart.height = 134;
    const ctx = chart.getContext("2d");
    ctx.fillStyle = "#e2f1f8";
    ctx.fillRect(0, 0, 400, 134);
    ctx.fillStyle = "#215b80";
    [52, 58, 53, 72, 79, 84, 97, 95, 105].forEach((h, i) => ctx.fillRect(24 + i * 40, 117 - h, 32, h));
    const image = chart.toDataURL();
    core.setCode('<h2>Visit summary</h2><p>Patient <span data-editra-placeholder="Patient" ' +
      'data-editra-placeholder-label="Patient name" data-editra-placeholder-required="true">{Patient}</span></p>' +
      '<ul><li>Follow-up<ul><li>Review results</li></ul></li></ul>' +
      '<table><tbody><tr><th>Visit</th><th>Unit</th></tr><tr><td>July</td><td>Outpatient</td></tr></tbody></table>' +
      '<p><img alt="Visits over nine months" style="width:240px" src="' + image + '"></p>');
    await settle();
    await document.fonts.ready;
    await Promise.all([...core.editor.querySelectorAll("img")].map(img => img.decode()));
    await settle();
  }, { theme, tag, mode });
}
module.exports = { setup };
