"use strict";

// The form edits only the first data record. The editor owns template markup and history.
function createTemplateEntry(input, changed) {
  const fields = document.getElementById("fields");
  const items = document.getElementById("items");
  const add = document.getElementById("add");
  const error = document.getElementById("item-error");
  const { readField, formatValue } = window.EditraDocumentSchema.fields;
  let records, rows, section, rowFields;
  const bindings = new Map();
  const formCapacity = () => Math.floor(2000 / Math.max(1, rowFields.size));
  const plain = value => value && typeof value === "object" && !Array.isArray(value);

  function save() {
    input.value = JSON.stringify(records, null, 2);
    changed();
  }

  function check(control, binding) {
    const { field, values, feedback } = binding;
    const value = values[field.key] ?? field.defaultValue ?? field.fallback;
    const message = value === undefined || value === "" ?
      (field.required ? "Enter a value." : "") :
      formatValue(field, value) === null ? (field.type === "text" ?
        "Enter nonblank text of up to 4,096 characters." : "Enter a valid " + field.type + " value.") : "";
    feedback.textContent = message;
    control.setAttribute("aria-invalid", String(!!message));
    return !message;
  }

  function inputs(container, definitions, values, prefix) {
    for (const field of definitions.values()) {
      const group = document.createElement("div");
      const label = document.createElement("label");
      label.textContent = (field.label || field.key[0].toUpperCase() + field.key.slice(1)) + (field.required ? " *" : "");
      const choices = field.type === "boolean" ? ["true", "false"] : field.allowedValues;
      const control = document.createElement(choices ? "select" : "input");
      if (choices) {
        control.add(new Option("Choose a value", ""));
        for (const choice of choices) control.add(new Option(choice, choice));
      } else if (["number", "currency"].includes(field.type)) control.inputMode = "decimal";
      control.id = prefix + "-" + field.key;
      if (field.type === "date") control.placeholder = "YYYY-MM-DD";
      label.htmlFor = control.id;
      control.required = !!field.required;
      control.disabled = !!field.readOnly;
      control.value = values[field.key] ?? field.defaultValue ?? field.fallback ?? "";
      const feedback = document.createElement("span");
      feedback.className = "field-error";
      feedback.id = control.id + "-error";
      control.setAttribute("aria-describedby", feedback.id);
      const binding = { field, values, feedback };
      bindings.set(control, binding);
      control.addEventListener("input", () => {
        const raw = control.value;
        if (!raw.trim()) delete values[field.key];
        else if (field.type === "boolean") values[field.key] = raw === "true";
        else if (["number", "currency"].includes(field.type) && Number.isFinite(Number(raw))) values[field.key] = Number(raw);
        else values[field.key] = raw;
        check(control, binding);
        save();
      });
      group.append(label, control, feedback);
      container.append(group);
    }
  }

  function drawRows() {
    for (const control of bindings.keys()) if (items.contains(control)) bindings.delete(control);
    items.replaceChildren();
    error.textContent = rows.length ? "" : "Add at least one item.";
    add.disabled = rows.length >= formCapacity();
    if (add.disabled) error.textContent = "Form capacity reached. Use Advanced batch data for more items.";
    rows.forEach((values, index) => {
      const group = document.createElement("fieldset");
      group.className = "field-grid";
      const legend = document.createElement("legend");
      legend.textContent = "Item " + (index + 1);
      group.append(legend);
      inputs(group, rowFields, values, "item-" + index);
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "Remove item";
      remove.setAttribute("aria-label", "Remove item " + (index + 1));
      remove.addEventListener("click", () => {
        rows.splice(index, 1);
        drawRows();
        save();
        (items.children[Math.min(index, rows.length - 1)]?.querySelector("button") || add).focus();
      });
      group.append(remove);
      items.append(group);
    });
  }

  add.addEventListener("click", () => {
    rows.push({});
    drawRows();
    save();
    items.lastElementChild.querySelector("input:enabled,select:enabled,button").focus();
  });

  return {
    ready: false,
    refresh(html) {
      this.ready = false;
      bindings.clear();
      fields.replaceChildren();
      items.replaceChildren();
      error.textContent = "Check the template and first record in Advanced batch data.";
      try { records = JSON.parse(input.value); } catch { return; }
      const first = records?.[0];
      if (!Array.isArray(records) || !plain(first?.fields) || !plain(first.rows)) return;
      // Read metadata in a detached document. Only native form controls enter the page.
      const doc = new DOMParser().parseFromString(html, "text/html");
      const marked = doc.querySelectorAll("[data-editra-repeat-row]");
      if (marked.length !== 1 || !marked[0].matches("tr")) return;
      section = marked[0].dataset.editraRepeatRow;
      rows = first.rows[section];
      if (!Array.isArray(rows) || !rows.every(plain)) return;
      const documentFields = new Map();
      rowFields = new Map();
      for (const node of doc.querySelectorAll("[data-editra-placeholder]")) {
        const field = readField(node);
        if (!field) return;
        const scope = marked[0].contains(node) ? rowFields : documentFields;
        scope.set(field.key, field);
      }
      // Keep large advanced batches usable without creating thousands of form controls.
      if (rows.length > formCapacity()) {
        error.textContent = "This record is too large for the form. Use Advanced batch data.";
        return;
      }
      inputs(fields, documentFields, first.fields, "field");
      drawRows();
      this.ready = true;
    },
    validate(editor) {
      if (!rows.length) { add.focus(); return false; }
      let invalid;
      for (const [control, binding] of bindings) {
        if (!control.disabled && !check(control, binding)) invalid ??= control;
      }
      if (invalid) { invalid.focus(); return false; }
      const result = editor.renderTemplate(records[0]);
      error.textContent = result.valid ? "" : "Check the template and record (" + result.errors[0].code + ").";
      if (!result.valid) add.focus();
      return result.valid;
    },
  };
}
