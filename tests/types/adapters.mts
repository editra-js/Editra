import { mountEditra, AngularEditra, defineEditraElement } from "editra-js/adapters";
const container = document.createElement("div");
const mounted = mountEditra(container, { value: "<p>A</p>", onReady(editor) {
  editor.insertPlaceholder({ key: "Name" });
  editor.executeCommand("exportDOCX", { download: false });
  editor.renderTemplateBatch([{ fields: {}, rows: { items: [{ name: "A" }] } }], { format: "docx" })
    .then(({ results }) => {
      for (const result of results) {
        if (result.valid && result.format === "docx") result.blob.arrayBuffer();
        else if (result.valid) result.html.trim();
        else result.errors.map(error => error.path);
      }
    });
} });
mounted.editor?.getPlaceholders();
new AngularEditra({ nativeElement: container }).ngOnDestroy();
defineEditraElement();
mounted.destroy();
