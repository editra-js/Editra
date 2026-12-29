import Editra, {
  init,
  type EditraConfig,
  type EditraInstance,
  type IsolatedEditraInstance,
} from "editra-js";

const config: EditraConfig = {
  selector: "#editor",
  theme: "Word",
  plugins: ["bold", "productivity", "pagination"],
  pageSize: "A4",
  orientation: "portrait",
  margins: { top: "20mm", right: 72, bottom: "20mm", left: 72 },
  pagination: { repeatTableHeader: true, allowRowSplitting: true },
  onChange({ html, text }) {
    html.toUpperCase();
    text.toLowerCase();
  },
};

async function useEditra(): Promise<void> {
  const editor: EditraInstance = await Editra.init(config);
  type RecordData = Parameters<EditraInstance["renderTemplate"]>[0];
  type Batch = Awaited<ReturnType<EditraInstance["renderTemplateBatch"]>>;
  type IsolatedPreview = ReturnType<IsolatedEditraInstance["previewRenderedTemplate"]>;
  const record: RecordData = { fields: { title: "Report" }, rows: { items: [{ description: "Lighting", value: "Checked" }] } };
  const fragment = editor.renderTemplate(record);
  if (fragment.valid) fragment.html.trim();
  const view = editor.previewRenderedTemplate(record);
  if (view === true) editor.exitPreviewMode();
  else if (view) view.errors[0].path.trim();
  const batch: Batch = await editor.renderTemplateBatch([record], { format: "html", paginated: true });
  for (const item of batch.results) {
    if (item.valid && item.format === "html") item.pageCount?.toFixed();
  }
  editor.setHTML("<p>Hello</p>");
  editor.getCode().toUpperCase();
  await editor.executeCommand("insertMergeField", "Name");
  editor.destroy();

  const second = await init(document.createElement("div"), {
    theme: "Classic",
  });
  second.focus();

  const isolated: IsolatedEditraInstance = await Editra.init({
    selector: "#isolated-editor",
    isolation: "iframe",
    isolationUrl: "https://documents.example.test/frame.html",
  });
  (await isolated.getCode()).toUpperCase();
  const preview: IsolatedPreview = isolated.previewRenderedTemplate(record);
  if (await preview === true) await isolated.exitPreviewMode();
  const files: Batch = await isolated.renderTemplateBatch([record], { format: "docx" });
  for (const item of files.results) {
    if (item.valid && item.format === "docx") item.blob.arrayBuffer();
  }
  await isolated.destroy();
}

void useEditra;
