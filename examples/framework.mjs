import { defineEditraElement } from "../adapters/index.mjs";

defineEditraElement();
const editor = document.createElement("editra-editor");
editor.options = { baseUrl: new URL("../", import.meta.url), theme: "Classic",
  toolbar: "bold italic undo redo", plugins: ["bold", "italic", "productivity", "export"] };
editor.setAttribute("name", "report");
editor.defaultValue = "<h2>Student report</h2><p>Student: <span data-editra-placeholder='Student'>Student</span></p>";
const status = document.querySelector("output");
const download = document.querySelector("button");
editor.addEventListener("editra-ready", () => { download.disabled = false; });
editor.addEventListener("editra-change", () => { status.textContent = "Template updated"; });
editor.addEventListener("editra-error", event => { status.textContent = event.detail.message; });
download.onclick = async () => {
  try {
    const result = await editor.editor.executeCommand("exportDOCX");
    status.textContent = result ? result.warnings.join(" ") || "Exported" : "Export unavailable";
  } catch (error) { status.textContent = error.message; }
};
document.querySelector("form").append(editor);
