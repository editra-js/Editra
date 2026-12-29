"use strict";

const { test, expect } = require("@playwright/test");

async function setup(page, options = {}) {
  await page.goto("/examples/bold.html");
  await page.waitForFunction(() => !!globalThis.demoEditor);
  await page.evaluate(async ({ type = "div", theme = "Word", ...options }) => {
    demoEditor.destroy();
    const host = document.createElement(type);
    document.body.append(host);
    const core = globalThis.core = await Editra.init({
      selector: host, theme, plugins: ["bold"], toolbar: "bold undo redo", ...options,
    });
    globalThis.settle = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    core.setCode("<p>ab</p>");
    await settle();
    core.editor.focus();
    core.placeCaret(core.editor.firstChild.firstChild, 1);
    globalThis.initial = core.historyIndex;
    globalThis.changes = [];
    core.options.onChange = ({ html }) => changes.push(html);
    globalThis.read = () => {
      const range = core.activeRange(true);
      const { canUndo, canRedo } = core.lastEmittedState;
      return { html: core.getCode(), steps: core.historyIndex - initial, canUndo, canRedo,
        offset: range?.startOffset, selected: range?.toString(), inside: !!range };
    };
  }, options);
}

for (const theme of ["Classic", "Word"]) {
  for (const type of ["textarea", "div"]) {
    test(theme + " " + type + " groups typing and restores the caret on immediate undo and redo", async ({ page }) => {
      await setup(page, { theme, type });
      await page.keyboard.type("word", { delay: 30 });
      const result = await page.evaluate(async () => {
        const typed = read();
        core.executeCommand("undo");
        const undo = read();
        core.executeCommand("redo");
        await settle();
        return { typed, undo, redo: read(), synced: core.host === core.editor || core.host.value === core.getCode(),
          last: changes.slice(-2) };
      });
      expect(result.typed).toMatchObject({ html: "<p>awordb</p>", steps: 1, offset: 5, canUndo: true, canRedo: false });
      expect(result.undo).toMatchObject({ html: "<p>ab</p>", offset: 1, steps: 0, inside: true, canRedo: true });
      expect(result.redo).toEqual(result.typed);
      expect(result.synced).toBe(true);
      expect(result.last).toEqual(["<p>ab</p>", "<p>awordb</p>"]);
    });
  }
}

test("formatting, no-op commands and paste have independent history boundaries", async ({ page }) => {
  await setup(page);
  await page.keyboard.type("word");
  const result = await page.evaluate(async () => {
    const text = core.editor.firstChild.firstChild;
    getSelection().setBaseAndExtent(text, 5, text, 1);
    core.captureSelection();
    await core.executeCommand("bold");
    const bold = read();
    await settle();
    changes.length = 0;
    core.commitEdit();
    const transfer = new DataTransfer();
    transfer.setData("text/plain", "paste");
    const event = new ClipboardEvent("paste", { clipboardData: transfer, cancelable: true });
    // Firefox creates an empty transfer for synthetic clipboard events.
    if (event.clipboardData !== transfer) Object.defineProperty(event, 'clipboardData', { value: transfer });
    core.editor.dispatchEvent(event);
    await settle();
    const pasted = { ...read(), count: changes.length };
    core.undo();
    const restored = read();
    core.undo();
    return { bold, pasted, restored, typed: read(), backwards: getSelection().anchorOffset === 5 };
  });
  expect(result.bold.steps).toBe(2);
  expect(result.pasted).toMatchObject({ steps: 3, count: 1 });
  expect(result.pasted.html).toContain("paste");
  expect(result.restored.html).toBe(result.bold.html);
  expect(result.typed).toMatchObject({ selected: "word", steps: 1, html: "<p>awordb</p>" });
  expect(result.backwards).toBe(true);
});

test("caret movement, blur and idle time end groups and a new edit discards redo", async ({ page }) => {
  await setup(page);
  await page.keyboard.type("hi");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.type("xy");
  await page.evaluate(() => {
    core.editor.blur();
    core.editor.focus();
    core.restoreSelection();
  });
  await page.keyboard.type("zz");
  await page.waitForTimeout(1100);
  await page.keyboard.type("qq");
  expect(await page.evaluate(() => read().steps)).toBe(4);
  await page.evaluate(() => core.undo());
  await page.keyboard.type("new");
  expect(await page.evaluate(() => ({ ...read(), redo: core.redo() }))).toMatchObject({
    steps: 4, canRedo: false, redo: false, html: "<p>ahxyzznewib</p>",
  });
});

test("count and byte eviction keep bookmarks aligned and history state accurate", async ({ page }) => {
  await setup(page, { historyLimit: 3, historyByteLimit: 76 });
  const result = await page.evaluate(() => {
    for (const word of ["c", "d", "e", "f"]) core.executeCommand("pasteHTML", word);
    const count = core.history.length;
    core.executeCommand("pasteHTML", "ghijkl");
    const bytes = core.historyBytes;
    const measured = core.history.join("").length * 2;
    const length = core.history.length;
    while (core.undo()) {}
    const first = read();
    while (core.redo()) {}
    return { count, length, bytes, measured, first, last: read() };
  });
  expect(result.count).toBe(3);
  expect(result.length).toBe(2);
  expect(result.bytes).toBe(result.measured);
  expect(result.bytes).toBeLessThanOrEqual(76);
  expect(result.first).toMatchObject({ canUndo: false, canRedo: true, inside: true });
  expect(result.last).toMatchObject({ canUndo: true, canRedo: false, inside: true });
});

test("invalid snapshots fail without changing the document, selection or index", async ({ page }) => {
  await setup(page, { security: { maxDocumentBytes: 64 } });
  await page.keyboard.type("word");
  const result = await page.evaluate(async () => {
    await settle();
    changes.length = 0;
    const before = read();
    const attempts = [null, "<script>bad()</script>", "x".repeat(65)].map(value => {
      core.history[initial] = value;
      return core.undo();
    });
    await settle();
    return { before, after: read(), attempts, changes };
  });
  expect(result.attempts).toEqual([false, false, false]);
  expect(result.after).toEqual(result.before);
  expect(result.changes).toEqual([]);
});

test("destroy during typing releases pending work, bookmarks and input listeners", async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const surface = core.editor;
    document.execCommand("insertText", false, "x");
    const active = !!core.typingGroup;
    core.destroy();
    surface.dispatchEvent(new InputEvent("beforeinput", { inputType: "insertText" }));
    surface.dispatchEvent(new InputEvent("input", { inputType: "insertText" }));
    await settle();
    return { active, group: core.typingGroup, bookmarks: core.historySelections.length, bytes: core.historyBytes,
      pending: core.pendingTasks.size, changes, undo: core.undo(), redo: core.redo() };
  });
  expect(result).toEqual({ active: true, group: null, bookmarks: 0, bytes: 0, pending: 0, changes: [], undo: false, redo: false });
});

test("redo keeps a paste caret between text runs merged by HTML parsing", async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(() => {
    core.executeCommand("pasteHTML", "word");
    core.undo();
    core.redo();
    return read();
  });
  expect(result).toMatchObject({ html: "<p>awordb</p>", offset: 5, inside: true });
});
