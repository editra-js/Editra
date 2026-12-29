"use strict";

const { test, expect } = require("@playwright/test");

async function setup(page, theme = "Word", type = "div") {
  await page.goto("/examples/bold.html");
  await page.waitForFunction(() => !!globalThis.demoEditor);
  await page.evaluate(async ({ theme, type }) => {
    demoEditor.destroy();
    const host = document.createElement(type);
    document.body.append(host);
    const core = globalThis.core = await Editra.init({
      selector: host, theme, toolbar: "bold",
      plugins: ["bold", "italic", "underline", "lists", "headings", "formatting", "table", "paste", "shortcuts", "productivity", "structure"],
    });
    globalThis.settle = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    core.setCode("<p>one target three</p><p>other</p>");
    await settle();
    globalThis.selectText = (node, start, end) => {
      getSelection().setBaseAndExtent(node, start, node, end);
      core.captureSelection();
    };
    selectText(core.editor.firstChild.firstChild, 4, 10);
    await settle();
    globalThis.events = { changes: [], commands: [], executed: [], states: 0 };
    core.options.onChange = ({ html }) => events.changes.push(html);
    core.options.onCommand = ({ command, result }) => events.commands.push([command, result === false]);
    core.options.onStateChange = () => events.states++;
    core.editor.addEventListener("editra:command-executed", e => events.executed.push(e.detail.command));
    globalThis.initialIndex = core.historyIndex;
  }, { theme, type });
}

for (const [theme, type] of [["Word", "div"], ["Classic", "textarea"]]) {
  test(theme + " " + type + " toolbar formatting reports one edit and undoes in one step", async ({ page }) => {
    await setup(page, theme, type);
    await page.evaluate(() => {
      core.toolbar.element.querySelector('[data-command="bold"]').focus();
      getSelection().removeAllRanges();
    });
    await page.keyboard.press("Enter");
    const result = await page.evaluate(async () => {
      await settle();
      const saved = core.getCode();
      const edit = {
        saved, count: core.historyIndex - initialIndex, changes: events.changes.slice(),
        commands: events.commands.slice(), executed: events.executed.slice(),
        synced: core.host === core.editor || core.host.value === saved,
      };
      edit.undo = core.executeCommand("undo");
      await settle();
      edit.restored = core.getCode();
      return edit;
    });
    expect(result.saved).toMatch(/<(b|strong)>target<\/(b|strong)>/);
    expect(result).toMatchObject({
      count: 1, changes: [result.saved], commands: [["bold", false]], executed: ["bold"],
      synced: true, undo: true, restored: "<p>one target three</p><p>other</p>",
    });
  });
}

test("lazy insertion uses one permission check and the original selection", async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const permit = core.security.permitCommand.bind(core.security);
    let checks = 0;
    core.security.permitCommand = name => ++checks === 1 && permit(name);
    const command = core.executeCommand("insertMergeField", { field: "Name" });
    selectText(core.editor.lastChild.firstChild, 0, 5);
    const field = await command;
    await settle();
    return { checks, async: command instanceof Promise, field: field?.dataset.field,
      text: core.editor.textContent, commands: events.commands, changes: events.changes.length };
  });
  expect(result).toEqual({ checks: 1, async: true, field: "Name", text: "one {{Name}} threeother",
    commands: [["insertMergeField", false]], changes: 1 });
});

test("formatting publishes the resulting state once", async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const ok = core.executeCommand("setForeColor", "#123456");
    await settle();
    return { ok, states: events.states, color: core.lastEmittedState.foreColor };
  });
  expect(result).toEqual({ ok: true, states: 1, color: "#123456" });
});

test("no-op, query, failure and blocked commands keep history and report their results", async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const same = await core.executeCommand("setHeading", "p");
    const shortcuts = core.executeCommand("getShortcuts");
    const invalid = await core.executeCommand("setHeading", "script");
    const rejected = await core.executeCommand("pasteHTML", "<script>bad()</script>");
    core.security.permitCommand = () => false;
    const blocked = core.executeCommand("bold");
    await settle();
    return { same, shortcut: shortcuts.b, invalid, rejected, blocked,
      history: core.historyIndex - initialIndex, events };
  });
  expect(result).toMatchObject({ same: true, shortcut: "bold", invalid: false, rejected: false, blocked: false,
    history: 0, events: { changes: [], commands: [
      ["setHeading", false], ["getShortcuts", false], ["setHeading", true], ["pasteHTML", true],
    ] } });
});

test("structure edits repair invalid list children before history and notification", async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const list = document.createElement("ul");
    list.append("loose");
    core.editor.append(list);
    await core.executeCommand("setHeading", "h2");
    await settle();
    return { live: list.firstElementChild?.localName, snapshot: core.history[core.historyIndex], changes: events.changes };
  });
  expect(result.live).toBe("li");
  expect(result.snapshot).toContain("<ul><li>loose</li></ul>");
  expect(result.changes).toEqual([result.snapshot]);
});

test("paste, list and table edits each commit once and preserve command results", async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const steps = [];
    async function run(name, arg) {
      const before = core.historyIndex;
      const count = events.changes.length;
      const value = await core.executeCommand(name, arg);
      await settle();
      steps.push([name, value?.localName || value, core.historyIndex - before, events.changes.length - count]);
      return value;
    }
    await run("pasteHTML", '<em onclick="bad()">safe</em>');
    await run("bulletList");
    core.placeCaretAtEnd();
    const table = await run("insertTable", { rows: 2, columns: 2 });
    const cell = table.querySelector("td");
    await run("setCellBackground", { cell, color: "red" });
    await run("setCellBackground", { cell, color: "red" });
    return { steps, executed: events.executed, commands: events.commands.length, html: core.getCode() };
  });
  expect(result.steps).toEqual([
    ["pasteHTML", true, 1, 1], ["bulletList", true, 1, 1], ["insertTable", "table", 1, 1],
    ["setCellBackground", true, 1, 1], ["setCellBackground", true, 0, 0],
  ]);
  expect(result.executed).toEqual(result.steps.map(step => step[0]));
  expect(result.commands).toBe(5);
  expect(result.html).toContain("<em>safe</em>");
  expect(result.html).not.toContain("onclick");
});

test("native errors propagate and do not prevent the next command", async ({ page }) => {
  await setup(page);
  await page.evaluate(() => {
    document.execCommand = () => { throw new Error("native failure"); };
  });
  await expect(page.evaluate(() => core.executeCommand("bold"))).rejects.toThrow("native failure");
  const result = await page.evaluate(async () => {
    delete document.execCommand;
    const ok = core.executeCommand("italic");
    await settle();
    return { ok, changes: events.changes.length, commands: events.commands };
  });
  expect(result).toEqual({ ok: true, changes: 1, commands: [["italic", false]] });
});

test("page break and trailing paragraph are a single undo step", async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const node = await core.executeCommand("insertPageBreak");
    await settle();
    const edit = { count: core.historyIndex - initialIndex, changes: events.changes.length,
      paragraph: node.nextElementSibling?.outerHTML, command: events.executed.slice() };
    core.undo();
    await settle();
    return { ...edit, restored: core.getCode() };
  });
  expect(result).toEqual({ count: 1, changes: 1, paragraph: "<p><br></p>",
    command: ["insertPageBreak"], restored: "<p>one target three</p><p>other</p>" });
});

test("two edits in one frame each deliver their own HTML, including the DOM fallback", async ({ page }) => {
  await setup(page, "Classic", "textarea");
  const result = await page.evaluate(async () => {
    document.execCommand = () => false;
    const bold = core.executeCommand("bold");
    const first = core.getCode();
    const italic = core.executeCommand("italic");
    const second = core.getCode();
    await settle();
    return { bold, italic, first, second, changes: events.changes, synced: core.host.value,
      steps: core.historyIndex - initialIndex };
  });
  expect(result).toMatchObject({ bold: true, italic: true, steps: 2, synced: result.second });
  expect(result.first).toContain("<strong>target</strong>");
  expect(result.second).toContain("<em>target</em>");
  expect(result.changes).toEqual([result.first, result.second]);
});
