"use strict";
const { test, expect } = require("@playwright/test");

for (const count of [1000, 10000]) {
  test(count + " blocks, editing, large tables and reinitialization", async ({ page }, info) => {
    test.setTimeout(180000);
    await page.goto("/examples/bold.html");
    await page.waitForFunction(() => !!window.demoEditor);
    const result = await page.evaluate(async count => {
      demoEditor.destroy();
      const host = document.createElement("textarea");
      document.body.append(host);
      const options = { selector: host, theme: "Word", toolbar: "bold undo redo",
        plugins: ["bold", "paste", "table", "export"], historyLimit: 4, historyByteLimit: 4 * 1024 * 1024 };
      const timings = {};
      const wait = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const measure = async (name, operation) => {
        const start = performance.now();
        const result = await operation();
        await wait();
        timings[name] = Math.round(performance.now() - start);
        return result;
      };
      const core = await measure("init", () => Editra.init(options));
      const html = Array.from({ length: count }, (_, i) => "<p>Report block " + i + " with ordinary text.</p>").join("");
      await measure("render", () => core.setCode(html));
      const blocks = core.editor.querySelectorAll("p").length;
      core.editor.focus();
      const node = core.editor.firstChild.firstChild;
      let changes = 0, layouts = 0;
      core.options.onChange = () => changes++;
      const refresh = core.refreshPageLayout.bind(core);
      core.refreshPageLayout = () => { layouts++; return refresh(); };
      await measure("input", () => {
        for (const ch of "xyz") {
          node.appendData(ch);
          core.placeCaret(node, node.length);
          core.editor.dispatchEvent(new InputEvent("input", { inputType: "insertText", data: ch }));
        }
      });
      const burst = { changes, layouts, synced: host.value.includes("xyz") };
      const pasted = await measure("paste", () => core.pasteContent({ html: "<strong> pasted</strong>" }));
      const undo = await measure("undo", () => core.undo());
      const redo = await measure("redo", () => core.redo());
      const history = { entries: core.history.length, bytes: core.historyBytes };
      await core.ensurePlugin("table");
      await measure("table", () => core.setCode("<table><tbody>" +
        "<tr><td>Item</td><td>Qty</td><td>10</td></tr>".repeat(200) + "</tbody></table>"));
      const exported = await measure("export", () => core.executeCommand("exportHTML", { download: false, returnHTML: true }));
      const rows = core.security.parseHTML(exported.html).querySelectorAll("tr").length;
      const url = core.registerObjectUrl(URL.createObjectURL(new Blob(["temporary"])), core.editor);
      let delayed = 0, revoked = false;
      const revoke = URL.revokeObjectURL.bind(URL);
      URL.revokeObjectURL = value => {
        if (value === url) revoked = true;
        revoke(value);
      };
      core.scheduleUpdate("test-dispose", () => delayed++);
      core.handleFormReset();
      core.destroy();
      await wait();
      URL.revokeObjectURL = revoke;
      const clean = core.pendingTasks.size === 0 && core.historyBytes === 0 && !core.objectUrls.size &&
        !core.pluginLoads.size && !host.editraInstance && !document.querySelector("iframe.editra-print-frame");
      const fresh = await Editra.init(options);
      const reinitialized = fresh !== core && fresh.editor.isConnected;
      fresh.destroy();
      return { timings, blocks, pasted: !!pasted, undo, redo, history, burst, rows, pages: exported.pageCount,
        revoked, delayed, clean, reinitialized };
    }, count);
    await info.attach("timings", { body: JSON.stringify(result), contentType: "application/json" });
    console.log("EDITRA_BENCH", JSON.stringify(result));
    expect(result).toMatchObject({ blocks: count, pasted: true, undo: true, redo: true, burst: { changes: 1, synced: true },
      rows: 200, revoked: true, delayed: 0, clean: true, reinitialized: true });
    expect(result.pages).toBeGreaterThan(1);
    expect(result.burst.layouts).toBeLessThanOrEqual(1);
    expect(result.history.entries).toBeLessThanOrEqual(4);
    expect(result.history.bytes).toBeLessThanOrEqual(4 * 1024 * 1024);
  });
}
