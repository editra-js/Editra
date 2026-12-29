"use strict";

const { test, expect } = require("@playwright/test");

async function openEditor(page, theme = "Word", type = "div") {
  await page.goto("/examples/bold.html");
  await page.waitForFunction(() => !!globalThis.demoEditor);
  await page.evaluate(async ({ theme, type }) => {
    demoEditor.destroy();
    const host = document.createElement(type);
    document.body.append(host);
    globalThis.core = await Editra.init({
      selector: host, theme, toolbar: "bold", plugins: ["bold", "productivity", "table", "paste"],
    });
    core.setCode("<p>one target three</p><p>untouched</p>");
    await new Promise(requestAnimationFrame);
    globalThis.choose = (node, start, end) => {
      getSelection().setBaseAndExtent(node, start, node, end);
      return core.captureSelection();
    };
  }, { theme, type });
}

for (const [theme, type] of [["Word", "div"], ["Classic", "textarea"]]) {
  test(theme + " " + type + " restores the selection after keyboard toolbar focus", async ({ page }) => {
    await openEditor(page, theme, type);
    await page.evaluate(() => {
      choose(core.editor.firstChild.firstChild, 4, 10);
      core.toolbar.element.querySelector('[data-command="bold"]').focus();
      getSelection().removeAllRanges();
    });
    await page.keyboard.press("Enter");
    await expect(page.locator(".editra-editor :is(b,strong)")).toHaveText("target");
    await expect.poll(() => page.evaluate(() =>
      core.host === core.editor || core.host.value === core.getCode(),
    )).toBe(true);
  });
}

for (const remove of [false, true]) {
  test("lazy command " + (remove ? "rejects a removed target" : "keeps the invocation range"), async ({ page }) => {
    await openEditor(page);
    const result = await page.evaluate(async (remove) => {
      const first = core.editor.firstChild;
      choose(first.firstChild, 4, 10);
      const pending = core.executeCommand("insertMergeField", { field: "Name" });
      if (remove) first.remove();
      choose(core.editor.lastChild.firstChild, 0, 9);
      const value = await pending;
      return {
        asynchronous: pending instanceof Promise,
        failed: value === false,
        text: core.editor.textContent,
        fields: core.editor.querySelectorAll('.editra-merge-field[data-field="Name"]').length,
      };
    }, remove);
    expect(result).toEqual({
      asynchronous: true, failed: remove, fields: remove ? 0 : 1,
      text: remove ? "untouched" : "one {{Name}} threeuntouched",
    });
  });
}

test("foreign, detached and rebased ranges fail without editing another target", async ({ page }) => {
  await openEditor(page);
  const result = await page.evaluate(() => {
    const outside = document.createElement("p");
    outside.textContent = "outside";
    document.body.append(outside);
    const foreign = choose(outside.firstChild, 0, 7);
    const restore = core.restoreSelection(getSelection().getRangeAt(0));
    const format = core.executeCommand("bold");
    const first = core.editor.firstChild;
    choose(first.firstChild, 4, 10);
    first.remove();
    const stale = core.restoreSelection();
    const caret = core.placeCaret(first, 0);
    const insert = core.insertNode(document.createTextNode("bad"));
    return { foreign, restore, format, stale, caret, insert, html: core.getCode(), outside: outside.innerHTML };
  });
  expect(result).toEqual({
    foreign: false, restore: false, format: false, stale: false, caret: false, insert: false,
    html: "<p>untouched</p>", outside: "outside",
  });
});

test("cell command stays in the link's cell and atomic nodes keep their markup", async ({ page }) => {
  await openEditor(page);
  const result = await page.evaluate(async () => {
    await core.ensurePlugin("table");
    core.setCode('<table><tr><td><a href="/help">link</a></td><td>other</td></tr></table>' +
      '<p><span class="editra-merge-field" data-field="Name">{{Name}}</span></p>');
    await new Promise(requestAnimationFrame);
    const cell = core.editor.querySelector("td");
    const field = core.editor.querySelector(".editra-merge-field");
    choose(cell.querySelector("a").firstChild, 1, 3);
    await core.executeCommand("setCellBackground", { cell, color: "red" });
    const inCell = cell.contains(getSelection().anchorNode) && getSelection().toString() === "in";
    const before = field.outerHTML;
    const inside = core.placeCaret(field.firstChild, 2);
    const range = document.createRange();
    range.selectNode(field);
    const around = core.restoreSelection(range);
    return { inCell, color: cell.style.backgroundColor, inside, around, intact: before === field.outerHTML };
  });
  expect(result).toEqual({ inCell: true, color: "red", inside: false, around: true, intact: true });
});

test("destroy releases the document listener and cancels a pending selection command", async ({ page }) => {
  await openEditor(page);
  const result = await page.evaluate(async () => {
    choose(core.editor.firstChild.firstChild, 4, 10);
    const pending = core.executeCommand("insertMergeField", { field: "Name" });
    const saved = core.selection;
    core.destroy();
    let calls = 0;
    core.scheduleUpdate = () => { calls++; };
    document.dispatchEvent(new Event("selectionchange"));
    return { calls, saved: core.selection, restored: core.restoreSelection(saved), result: await pending };
  });
  expect(result).toEqual({ calls: 0, saved: null, restored: false, result: false });
});

test("backward selections and the caret after typing survive focus changes", async ({ page }) => {
  await openEditor(page);
  const direction = await page.evaluate(() => {
    choose(core.editor.firstChild.firstChild, 10, 4);
    getSelection().removeAllRanges();
    core.restoreSelection();
    return [getSelection().anchorOffset, getSelection().focusOffset];
  });
  expect(direction).toEqual([10, 4]);
  await page.keyboard.type("typed");
  expect(await page.evaluate(() => {
    getSelection().removeAllRanges();
    return core.restoreSelection() && getSelection().anchorOffset;
  })).toBe(9);
});

test("delayed paste cannot replace a different selection after removal", async ({ page }) => {
  await openEditor(page);
  const html = await page.evaluate(async () => {
    await core.ensurePlugin("paste");
    const first = core.editor.firstChild;
    choose(first.firstChild, 4, 10);
    let finish;
    core.options.onPaste = () => new Promise((resolve) => { finish = resolve; });
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/html", "<b>late</b>");
    const event = new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData });
    // Firefox creates an empty transfer for synthetic clipboard events.
    if (event.clipboardData !== clipboardData) Object.defineProperty(event, 'clipboardData', { value: clipboardData });
    core.editor.dispatchEvent(event);
    first.remove();
    choose(core.editor.lastChild.firstChild, 0, 9);
    finish("<b>late</b>");
    await new Promise(requestAnimationFrame);
    return core.getCode();
  });
  expect(html).toBe("<p>untouched</p>");
});

test("prepending metadata during lazy loading keeps the caret after the same content", async ({ page }) => {
  await openEditor(page);
  const result = await page.evaluate(async () => {
    core.placeCaretAtEnd();
    const pending = core.executeCommand("insertMergeField", { field: "Name" });
    const metadata = document.createElement("span");
    metadata.hidden = true;
    metadata.dataset.editraRulerState = "true";
    core.editor.prepend(metadata);
    await pending;
    return core.editor.lastElementChild.dataset.field;
  });
  expect(result).toBe("Name");
});
