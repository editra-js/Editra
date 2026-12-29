"use strict";

const { test, expect } = require("@playwright/test");
const fixtures = require("../fixtures/office-structures.json");

async function setup(page, theme = "Classic", type = "div") {
  await page.goto("/examples/bold.html");
  await page.waitForFunction(() => !!window.demoEditor);
  await page.evaluate(async ({ theme, type }) => {
    demoEditor.destroy();
    const selector = document.createElement(type);
    document.body.append(selector);
    const core = window.core = await Editra.init({ selector, theme, toolbar: "table bulletList numberList",
      plugins: ["table", "lists", "export", "codeview", "paste", "productivity"] });
    // Only observe the lazy table install, after the core observers exist.
    const NativeObserver = window.MutationObserver;
    window.tableObservers = new Set();
    window.MutationObserver = class extends NativeObserver {
      observe(target, options) {
        if (target === core.editor) tableObservers.add(this);
        super.observe(target, options);
      }
      disconnect() {
        tableObservers.delete(this);
        super.disconnect();
      }
    };
    try { await core.ensurePlugin("table"); }
    finally { window.MutationObserver = NativeObserver; }
    window.settle = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    window.reset = async html => {
      core.setCode(html);
      await settle();
      core.editor.focus();
      core.placeCaretAtEnd();
    };
    window.paste = async (kind, data) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData(kind, data);
      const event = new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true });
      // Firefox creates an empty transfer instead of retaining the supplied one.
      if (event.clipboardData !== clipboardData) Object.defineProperty(event, "clipboardData", { value: clipboardData });
      core.editor.dispatchEvent(event);
      await settle();
    };
    window.table = () => core.editor.querySelector("table");
    window.run = (name, options) => core.executeCommand(name, options);
    window.at = cell => core.placeCaret(cell);
    await reset("<p>before</p><table><tr><td>A</td><td>B</td></tr><tr><td>C</td><td>D</td></tr></table><p>after</p>");
  }, { theme, type });
}

for (const [theme, type] of [["Word", "div"], ["Classic", "textarea"], ["Classic", "div"], ["Word", "textarea"]]) {
  test(theme + " " + type + " supports headers, merged columns, split, undo and redo", async ({ page }) => {
    await setup(page, theme, type);
    const result = await page.evaluate(async () => {
      at(table().rows[0].cells[0]);
      const index = core.historyIndex;
      const merged = run("mergeCells", { direction: "vertical" });
      const valid = core.documentSchema.contract.validate(core.editor).valid;
      const invalid = run("mergeCells", { direction: "horizontal" });
      const steps = core.historyIndex - index;
      at(table().rows[1].cells[0]);
      const column = run("selectColumn").map(item => item.textContent);
      run("setCellBackground", { color: "red" });
      const colors = [...table().querySelectorAll("td")].map(item => item.style.backgroundColor);
      const anchor = table().rows[0].cells[0];
      at(anchor);
      run("splitCell");
      const split = table().rows[1].cells.length;
      core.undo();
      const restored = table().rows[0].cells[0].rowSpan;
      core.redo();
      run("setHeaderRow", { table: table(), enabled: true });
      const header = table().querySelectorAll("thead > tr > th[scope=col]").length;
      at(table().rows[0].cells[0]);
      run("addColumn");
      run("deleteColumn", { cell: table().rows[0].cells[1] });
      const row = run("selectRow").length;
      const inside = table().contains(getSelection().anchorNode);
      run("setHeaderRow", { table: table(), enabled: false });
      await settle();
      return { merged, valid, invalid, steps, column, colors, split, restored, header, row, inside,
        body: table().querySelectorAll("tbody td").length, after: core.editor.lastElementChild.textContent,
        synced: core.host === core.editor || core.host.value === core.getCode() };
    });
    expect(result).toEqual({ merged: true, valid: true, invalid: false, steps: 1, column: ["B", "D"],
      colors: ["", "red", "red"], split: 2, restored: 2, header: 2, row: 2, inside: true, body: 4, after: "after", synced: true });
  });
}

test("row spans survive row insertion, deletion, complete coverage and invalid requests", async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const anchor = table().rows[0].cells[0];
    at(anchor);
    run("mergeCells", { direction: "vertical" });
    run("addRow", { cell: anchor });
    const added = [anchor.rowSpan, table().rows[1].cells.length];
    run("deleteRow", { cell: anchor });
    const moved = [anchor.rowSpan, anchor.parentElement.rowIndex, anchor.textContent];
    run("mergeCells", { cell: table().rows[0].cells[1], direction: "vertical" });
    const covered = table().rows[1].cells.length;
    const saved = core.getCode();
    const index = core.historyIndex;
    const denied = [run("deleteColumn", { table: table(), column: 9 }),
      run("setCellBackground", { cell: anchor, color: "bad-color" }),
      run("mergeCells", { cell: anchor, count: 3 }), run("insertTable", { rows: -1, columns: 2 }),
      run("addRow", { table: table(), cell: document.createElement("td") })];
    return { added, moved, covered, denied, stable: saved === core.getCode() && index === core.historyIndex };
  });
  expect(result).toEqual({ added: [3, 1], moved: [2, 0, "AC"], covered: 0,
    denied: [false, false, false, false, false], stable: true });
});

test("properties and deletion stay in the intended table", async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    await reset("<table><tr><td>A<table><tr><td>B</td></tr></table></td><td>C</td></tr></table><p>outside</p>");
    const outer = table();
    const inner = outer.querySelector("table");
    const cell = outer.rows[0].cells[1];
    const rejected = run("setCellBackground", { table: outer, cell: inner.rows[0].cells[0], color: "blue" });
    run("setTableBorder", { table: outer, color: "red", width: "3px", style: "dotted" });
    run("setTablePresentation", { cell, scope: "cell", properties: { verticalAlign: "middle", padding: "7px" } });
    const styles = [cell.style.borderWidth, cell.style.padding, inner.rows[0].cells[0].style.borderColor];
    run("clearCell", { cell });
    const cleared = cell.textContent === "" && outer.rows[0].cells.length === 2;
    run("deleteTable", { table: inner });
    const remaining = core.editor.querySelectorAll("table").length;
    core.undo();
    return { rejected, cleared, styles, remaining, restored: core.editor.querySelectorAll("table").length,
      outside: core.editor.lastElementChild.textContent };
  });
  expect(result).toEqual({ rejected: false, cleared: true, styles: ["3px", "7px", ""], remaining: 1, restored: 2, outside: "outside" });
});

test("keyboard navigation, selected-table deletion and teardown stay scoped", async ({ page }) => {
  await setup(page);
  const cells = page.locator(".editra-editor td");
  await cells.first().click();
  await page.keyboard.press("Tab");
  expect(await page.evaluate(() => table().rows[0].cells[1].contains(getSelection().anchorNode))).toBe(true);
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Alt+F10");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  const tools = page.getByRole("toolbar", { name: "Table tools" });
  await page.keyboard.press("End");
  await expect(tools.getByRole("menuitem", { name: "Use first row as header" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(tools.getByRole("button", { name: "Row", exact: true })).toBeFocused();
  await cells.last().click();
  await page.keyboard.press("Tab");
  await expect(page.locator(".editra-editor tr")).toHaveCount(3);
  await expect(page.locator(".editra-sr-only").first()).toHaveText("Row 3, column 1");
  await page.evaluate(() => { run("selectTable", { table: table() }); });
  await page.keyboard.press("Delete");
  await expect(cells).toHaveCount(0);
  await page.evaluate(() => core.undo());
  await cells.first().click();
  await expect(tools).toBeVisible();
  expect(await page.evaluate(() => tableObservers.size)).toBe(1);
  await page.evaluate(() => { run("selectColumn"); core.destroy(); });
  expect(await page.evaluate(() => tableObservers.size)).toBe(0);
  await expect(tools).toHaveCount(0);
  expect(await page.evaluate(() => !!CSS.highlights?.has("editra-cells"))).toBe(false);
});

test("nested conversions preserve all blocks, styles and outdent order", async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    await reset("<p>before</p><ul><li><h3>H</h3><p>P</p><ul><li>X</li><li>Y</li></ul></li><li>Z</li></ul><p>after</p>");
    at(core.editor.querySelector("h3"));
    run("setNumberListStyle", "upper-roman");
    const style = core.editor.querySelector("ol").style.listStyleType;
    at(core.editor.querySelector("ol ul li"));
    run("decreaseIndent");
    const order = core.editor.textContent;
    const nested = core.editor.querySelector("ol > li:nth-child(2) > ul > li")?.textContent;
    core.undo();
    at(core.editor.querySelector("h3"));
    run("numberList");
    return { style, order, nested, text: core.editor.textContent, headings: core.editor.querySelectorAll("h3").length,
      paragraphs: [...core.editor.querySelectorAll("p")].map(p => p.textContent), valid: core.documentSchema.contract.validate(core.editor).valid };
  });
  expect(result).toEqual({ style: "upper-roman", order: "beforeHPXYZafter", nested: "Y", text: "beforeHPXYZafter",
    headings: 1, paragraphs: ["before", "P", "Z", "after"], valid: true });
});

test("TODO checkbox changes undo once, persist and stay within one cell", async ({ page }) => {
  await setup(page, "Word", "textarea");
  await page.evaluate(async () => { at(table().rows[0].cells[0].firstChild); await run("todoList"); await settle(); window.start = core.historyIndex; });
  const box = page.locator(".editra-editor td input[type=checkbox]");
  await box.check({ force: true });
  const result = await page.evaluate(async () => {
    const saved = core.getCode();
    const steps = core.historyIndex - start;
    core.undo();
    const unchecked = !core.editor.querySelector("input").checked;
    core.redo();
    await reset(saved);
    const checked = core.editor.querySelector("input").checked;
    at(core.editor.querySelector(".editra-todo-item p"));
    await run("todoList");
    return { steps, unchecked, checked, text: table().textContent, boxes: table().querySelectorAll("input").length };
  });
  expect(result).toEqual({ steps: 1, unchecked: true, checked: true, text: "ABCD", boxes: 0 });
});

test("Office HTML, Docs lists and spreadsheet spans survive reload and all export paths", async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async data => {
    await reset("<p>Report</p>");
    for (const html of [data.word, data.docs, data.sheets, data.excel]) {
      core.placeCaretAtEnd();
      await paste("text/html", html);
    }
    const saved = core.getCode();
    await reset(saved);
    const inspect = root => {
      const tables = [...root.querySelectorAll("table")];
      const excel = tables.at(-1);
      return [excel.rows[0].cells[0].colSpan, excel.rows[1].cells[1].textContent, tables.length, root.querySelectorAll("ol.MsoListParagraph > li").length,
      root.querySelector("td ul > li > ol > li h3")?.textContent, root.querySelector("td[rowspan]")?.rowSpan,
      root.querySelector("td[style]")?.style.backgroundColor, !!root.querySelector("[onclick],a[href^='javascript:']")];
    };
    const output = [inspect(core.editor)];
    for (const command of ["exportHTML", "exportWord", "exportPDF"]) {
      const value = await run(command, { download: false, print: false, returnHTML: true });
      output.push(inspect(core.security.parseHTML(value.html)));
    }
    return { output, unsafe: /bad\(|javascript:|onclick|<script/.test(saved) };
  }, fixtures);
  expect(result.unsafe).toBe(false);
  expect(result.output).toEqual(Array(4).fill([2, "$1,240.50", 4, 2, "Detail", 2, "rgb(225, 240, 255)", false]));
});

test("plain lists paste safely in one step and code view repairs malformed structures", async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async text => {
    const index = core.historyIndex;
    await paste("text/plain", text);
    const nested = core.editor.querySelector("ol > li > ul > li")?.textContent;
    const steps = core.historyIndex - index;
    core.undo();
    const undone = !core.editor.querySelector("ol");
    await run("toggleCodeView", { enabled: true });
    document.querySelector(".editra-code-view").value = "<ul>one<ol>two</ol></ul><table><tr><td rowspan=99 onclick=bad()>ok</td></tr></table>";
    await run("toggleCodeView", { enabled: false });
    await settle();
    return { nested, steps, undone, repaired: core.editor.querySelector("ul > li > ol > li")?.textContent,
      span: table().rows[0].cells[0].rowSpan, unsafe: core.getCode().includes("onclick") };
  }, fixtures.plain);
  expect(result).toEqual({ nested: "A <tag>", steps: 1, undone: true, repaired: "two", span: 1, unsafe: false });
});

test("import normalizes malformed lists and cross-cell list edits leave surrounding content intact", async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const file = new File(["<ul>first<ol>nested</ol></ul><table><tr><td>A</td><td>B</td></tr></table>"], "sample.html", { type: "text/html" });
    await run("importHTML", { file });
    await settle();
    const [a, b] = table().rows[0].cells;
    getSelection().setBaseAndExtent(a.firstChild, 0, b.firstChild, 1);
    core.captureSelection();
    const before = core.getCode();
    const rejected = [run("bulletList"), run("increaseIndent"), await run("todoList")];
    return { nested: core.editor.querySelector("ul > li > ol > li")?.textContent,
      same: before === core.getCode(), rejected };
  });
  expect(result).toEqual({ nested: "nested", same: true, rejected: [false, false, false] });
});
