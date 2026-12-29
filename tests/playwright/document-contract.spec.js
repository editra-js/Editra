"use strict";

const { test, expect } = require("@playwright/test");

async function open(page, demo) {
  await page.goto("/examples/" + demo + ".html");
  await page.waitForFunction(() => !!globalThis.demoEditor);
}

for (const [theme, host] of [["word", "div"], ["classic", "textarea"]]) {
  test(theme + " preserves document content and synchronizes its " + host, async ({ page }) => {
    await open(page, theme + "-theme");
    await expect(page.locator(".editra-theme-" + theme + " .editra-editor")).toBeVisible();
    const result = await page.evaluate(async () => {
      const core = globalThis.demoEditor;
      await core.ensurePlugin("table");
      const frame = () => new Promise(requestAnimationFrame);
      core.setCode(
        '<h2 lang="en" dir="ltr">Title</h2><p><strong>A</strong><a href="/help">link</a>' +
        '<span class="editra-merge-field" data-field="Name">{{Name}}</span></p>' +
        '<ol><li>one</li></ol><table><tr><td>cell</td></tr></table><pre><code>x</code></pre>' +
        '<div class="editra-page-break"></div><footer data-editra-document-part="footer" hidden>F</footer>',
      );
      await frame();
      const saved = core.getCode();
      const json = core.getJSON();
      core.setJSON(json);
      await frame();
      const root = core.editor;
      return {
        host: core.host.localName,
        synced: root === core.host || core.host.value === core.getCode(),
        stable: core.getCode() === saved,
        valid: core.validateJSON(json).valid,
        fields: root.querySelectorAll('[contenteditable="false"]:is(.editra-merge-field[data-field="Name"],.editra-page-break,footer)').length,
        nodes: root.querySelectorAll("h2[lang=en],p strong,a[href],ol > li,table > tbody > tr > td,pre code").length,
      };
    });
    expect(result).toEqual({ host, synced: true, stable: true, valid: true, fields: 3, nodes: 6 });
  });
}

test("repairs malformed DOM without mutating the validation input", async ({ page }) => {
  await open(page, "word-theme");
  const result = await page.evaluate(() => {
    const contract = globalThis.demoEditor.documentSchema.contract;
    const root = document.createDocumentFragment();
    const table = document.createElement("table");
    table.append(document.createElement("td"), document.createElement("tfoot"));
    const p = document.createElement("p");
    const block = document.createElement("blockquote");
    block.textContent = "middle";
    p.append("before", block, "after");
    root.append(table, p);
    const errors = contract.validate(root).errors;
    const unchanged = table.firstChild.localName === "td" && p.contains(block);
    contract.normalize(root);
    return {
      errors, unchanged, valid: contract.validate(root).valid,
      cells: root.querySelectorAll("table > :is(tbody,tfoot) > tr > td").length,
      text: [...root.children].slice(1).map((node) => node.textContent),
    };
  });
  expect(result.errors.length).toBeGreaterThan(1);
  expect(result).toMatchObject({ unchanged: true, valid: true, cells: 2, text: ["before", "middle", "after"] });
});

test("paste filters callbacks and their replacements, then restores media", async ({ page }) => {
  await open(page, "paste");
  const result = await page.evaluate(async () => {
    const core = globalThis.demoEditor;
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/html", '<ul>one<li>two</li></ul><a href="javascript:bad()" onclick="bad()">x</a>');
    let seen;
    core.options.onPaste = ({ html }) => {
      seen = html;
      return html + '<unknown>keep</unknown><img bogus="1" alt="pic" src="/assets/icons/bold.svg" onerror="bad()">';
    };
    const event = new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData });
    // Firefox creates an empty transfer for synthetic clipboard events.
    if (event.clipboardData !== clipboardData) Object.defineProperty(event, 'clipboardData', { value: clipboardData });
    core.editor.dispatchEvent(event);
    await new Promise(requestAnimationFrame);
    return { seen, saved: core.getCode(), media: !!core.editor.querySelector(".editra-media-frame img") };
  });
  expect(result.seen).toContain("<ul><li>one</li><li>two</li></ul>");
  expect(result.seen + result.saved).not.toMatch(/javascript:|onclick|onerror|bogus|unknown/);
  expect(result.saved).toContain("keep");
  expect(result.media).toBe(true);
});

test("initial HTML repairs lists and falls back to editable ordinary content", async ({ page }) => {
  await open(page, "classic-theme");
  const result = await page.evaluate(async () => {
    const host = document.createElement("textarea");
    host.value =
      '<ul><li>first</li><ol>nested</ol></ul><table><thead><tr></tr></thead><tbody></tbody></table>' +
      '<span class="editra-merge-field">plain</span><p hidden data-editra-document-part="bad">shown</p>' +
      '<p dir="sideways" lang="bad lang" aria-label="label" data-editra-note="ok">' +
      '<span><span>text</span></span><span></span><mark style="background:url(javascript:bad)">safe</mark></p>';
    document.body.append(host);
    const core = await Editra.init({ selector: host, theme: "Classic", plugins: [] });
    const root = core.editor;
    const saved = core.getCode();
    const result = {
      nested: root.querySelector("ul > li > ol > li")?.textContent,
      cells: root.querySelectorAll("thead > tr > th,tbody > tr > td").length,
      // Hydrated tables also contain non-editable span handles.
      plain: [...root.querySelectorAll("span")].find(node => node.textContent === "plain")?.isContentEditable,
      markup: saved,
      text: core.getText(),
      formatted: core.getFormatted().querySelector("mark")?.textContent,
    };
    core.destroy();
    return result;
  });
  expect(result).toMatchObject({ nested: "nested", cells: 2, plain: true, formatted: "safe" });
  expect(result.text).toContain("plainshowntextsafe");
  expect(result.markup).toContain('aria-label="label" data-editra-note="ok"');
  expect(result.markup).not.toMatch(/hidden|document-part|merge-field|sideways|bad lang|javascript|<span><span>|<span><\/span>/);
});
