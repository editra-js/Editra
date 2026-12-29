"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const window = {};
require("node:vm").runInNewContext(fs.readFileSync(require.resolve("../../core/document-schema.js"), "utf8"), { window });
const { metadata, formatValue } = window.EditraDocumentSchema.fields;

test("typed metadata rejects reserved keys, malformed flags, defaults and choices", () => {
  for (const item of [{ key: "constructor" }, { key: "__proto__" }, { key: "x.y" },
    { type: "html" }, { type: "list" }, { required: "false" }, { format: "USD" },
    { type: "number", defaultValue: "42" }, { type: "list", allowedValues: [""] }]) {
    assert.equal(metadata({ key: "Total", ...item }), null);
  }
});

test("formats enforce typed values, calendar dates and bounded repeats", () => {
  for (const [type, value] of [["date", "2026-02-29"], ["currency", Infinity], ["email", "me@"],
    ["phone", "555"], ["boolean", 1], ["text", {}], ["number", "2"]]) {
    assert.equal(formatValue({ type }, value), null);
  }
  assert.equal(formatValue({ type: "date", format: "DD/MM/YYYY" }, "2024-02-29"), "29/02/2024");
  assert.equal(formatValue({ type: "boolean", format: "yes/no" }, false), "No");
  const list = metadata({ key: "Group", type: "list", allowedValues: ["A", "B"], repeatable: true });
  assert.equal(formatValue(list, ["A", "B"]), "A, B");
  assert.equal(formatValue(list, ["C"]), null);
});
