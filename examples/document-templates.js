"use strict";

(async () => {
  const samples = {
    invoice: [
      { fields: { title: "Invoice 1042", recipient: "River Studio", note: "Amount due USD 320" },
        rows: { items: [{ description: "Design review", value: "USD 240" }, { description: "Proofs", value: "USD 80" }] } },
      { fields: { title: "Invoice 1043", recipient: "Hill Press", note: "Amount due USD 90" },
        rows: { items: [{ description: "Layout", value: "USD 90" }] } },
    ],
    report: [
      { fields: { title: "Site report 17", recipient: "North workshop", note: "Next visit in June" },
        rows: { items: [{ description: "Lighting", value: "Replaced" }, { description: "Ventilation", value: "Checked" }] } },
      { fields: { title: "Site report 18", recipient: "South workshop", note: "Follow up with facilities" },
        rows: { items: [{ description: "Storage", value: "Review pending" }] } },
    ],
  };
  const params = new URLSearchParams(location.search);
  const sample = params.get("sample") === "report" ? "report" : "invoice";
  const theme = params.get("theme") === "Classic" ? "Classic" : "Word";
  if (theme === "Classic") document.querySelector('link[href="../themes/word.css"]').href = "../themes/classic.css";
  const byId = id => document.getElementById(id);
  if (params.get("host") === "textarea") {
    const host = document.createElement("textarea");
    host.value = byId("template").innerHTML;
    byId("template").replaceWith(host);
    host.id = "template";
  }
  const input = byId("records"), status = byId("result"), files = byId("files");
  byId(sample).setAttribute("aria-current", "page");
  input.value = JSON.stringify(samples[sample], null, 2);
  let preview = false, busy = false, panel;
  function controls() {
    input.disabled = busy || preview;
    byId("entry").disabled = busy || preview || !panel?.ready;
    for (const button of document.querySelectorAll(".demo-output .demo-actions button")) {
      const needsPreview = button.id === "edit" || !!button.dataset.export;
      button.disabled = busy || preview !== needsPreview;
    }
  }
  function clearFiles() {
    for (const link of files.querySelectorAll("a")) URL.revokeObjectURL(link.href);
    files.replaceChildren();
  }
  function changed() {
    clearFiles();
    status.textContent = "Records changed. Preview or generate again.";
  }
  window.addEventListener("pagehide", clearFiles);
  const editor = await Editra.init({
    selector: "#template", theme, plugins: ["productivity", "export"],
    toolbar: "undo redo",
    onChange({ html }) {
      byId("source").textContent = html;
      clearFiles();
      panel?.refresh(html);
      controls();
    },
    onStateChange(state) {
      if (preview && !state.placeholderMode) status.textContent = "Editable template restored.";
      preview = state.placeholderMode === "preview";
      controls();
    },
  });
  byId("source").textContent = editor.getCode();
  panel = createTemplateEntry(input, changed);
  panel.refresh(editor.getCode());
  input.addEventListener("input", () => {
    changed();
    panel.refresh(editor.getCode());
    controls();
  });
  status.textContent = "Template ready. One source row repeats for each item.";
  controls();

  function failure(error) {
    return error ? error.code + " (" + error.path + ")" : "Action unavailable";
  }
  async function run(button) {
    if (button.id === "edit") {
      editor.exitPreviewMode();
      return "Editable template restored.";
    }
    if (button.dataset.export) {
      const output = await editor.executeCommand(button.dataset.export);
      return output ? "Export requested." : "Export unavailable.";
    }
    const records = JSON.parse(input.value);
    if (!Array.isArray(records) || !records.length) return "Enter a nonempty array of records.";
    if (button.id === "preview") {
      const result = editor.previewRenderedTemplate(records[0]);
      return result === true ? "Read-only preview of record 1." : failure(result?.errors?.[0]);
    }
    const format = button.dataset.first || button.dataset.batch;
    const batch = await editor.renderTemplateBatch(button.dataset.first ? [records[0]] : records, { format, paginated: true });
    if (batch.errors.length) return failure(batch.errors[0]);
    const errors = [];
    batch.results.forEach((result, index) => {
      if (!result.valid) {
        errors.push("Record " + (index + 1) + " - " + failure(result.errors[0]));
        return;
      }
      const blob = result.format === "docx" ? result.blob : new Blob([result.html], { type: "text/html;charset=utf-8" });
      const link = document.createElement("a");
      link.download = sample + "-" + (index + 1) + "." + format;
      link.href = URL.createObjectURL(blob);
      link.textContent = "Download " + link.download;
      files.append(link);
    });
    return [files.childElementCount === 1 ? "1 file ready." : files.childElementCount + " files ready.", ...errors].join(" ");
  }
  document.querySelector(".demo-output .demo-actions").addEventListener("click", async event => {
    const button = event.target.closest("button");
    if (!button || busy) return;
    if ((button.id === "preview" || button.dataset.first) && panel.ready && !panel.validate(editor)) {
      status.textContent = "Check the highlighted fields before generating.";
      return;
    }
    busy = true;
    controls();
    clearFiles();
    const source = editor.getCode();
    try {
      const message = await run(button);
      status.textContent = message + (source === editor.getCode() ? " Source unchanged." : " Source changed. Review before exporting.");
    } catch (error) {
      status.textContent = error instanceof SyntaxError ? "Check the JSON syntax." : "Action failed. Check the template and data.";
    } finally {
      busy = false;
      controls();
      (button.disabled ? byId(preview ? "edit" : "preview") : button).focus({ preventScroll: true });
    }
  });
})().catch(() => {
  document.getElementById("result").textContent = "Could not load Editra. Serve this example over HTTP.";
});
