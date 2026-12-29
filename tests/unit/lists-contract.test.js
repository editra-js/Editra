"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const source = fs.readFileSync(path.join(root, "plugins/lists.js"), "utf8");

test("lists plugin contains toggle-aware selection logic", () => {
  assert.match(source, /replaceListType/);
  assert.match(source, /normalizeFontSizeFormatting/);
  assert.match(source, /insertUnorderedList|insertOrderedList/);
  assert.match(source, /setBulletListStyle/);
  assert.match(source, /setNumberListStyle/);
  assert.match(source, /dataset\.editraListStyle/);
  assert.match(source, /BULLET_STYLES/);
  assert.match(source, /NUMBER_STYLES/);
  assert.match(source, /promoteSelectedRootInlineContent/);
  assert.match(source, /function listScope/);
  assert.doesNotMatch(source, /core\.editor\.innerHTML\.replace/);
});

test("table and list contracts repair structural children and retain bounded span handling", () => {
  const schema = fs.readFileSync(path.join(root, "core/document-schema.js"), "utf8");
  const table = fs.readFileSync(path.join(root, "plugins/table.js"), "utf8");
  assert.match(schema, /\["ul", "li"\], \["ol", "li"\]/);
  assert.match(schema, /\["tr", "td,th"\]/);
  assert.match(schema, /cell\.rowSpan = remaining/);
  for (const command of ["selectRow", "selectColumn", "setHeaderRow", "clearCell"]) {
    assert.ok(table.includes(command + ":"));
  }
  assert.match(table, /observer\.disconnect\(\)/);
});

test("plain list paste creates nested nodes and rejects ambiguous prose", () => {
  const vm = require("node:vm");
  const document = { createElement(localName) {
    return { localName, children: [], append(item) { this.children.push(item); },
      get lastElementChild() { return this.children.at(-1); },
      get outerHTML() {
        return "<" + localName + ">" + (this.textContent || "") +
          this.children.map(child => child.outerHTML).join("") + "</" + localName + ">";
      } };
  } };
  const window = {};
  vm.runInNewContext(fs.readFileSync(path.join(root, "plugins/paste.js"), "utf8"), { document, window });
  const convert = window.PastePlugin.listHTML;
  assert.equal(convert("1. One\n  - Child\n2. Two"), "<ol><li>One<ul><li>Child</li></ul></li><li>Two</li></ol>");
  for (const input of ["one\ntwo", "1. One", "- one\nplain", "? first\n? second"]) assert.equal(convert(input), "");
});
