# Editra API Reference

Version 1.0.1

## Pagination

```js
await editor.executeCommand("setPaginationRules", {
  keepParagraphsTogether: false,
  keepListItemsTogether: false,
  allowRowSplitting: true,
  keepRowsTogether: false,
  keepTableTogether: false,
  keepCodeBlocksTogether: true,
  repeatTableHeader: true
});

editor.executeCommand("toggleKeepTogether", options);
editor.executeCommand("setKeepTogether", value);
editor.executeCommand("KeepWithNext", options);
editor.executeCommand("InsertPageBreak");
editor.executeCommand("setListItemSplitting", options);
editor.executeCommand("setTablePagination", options);
editor.executeCommand("setCodeBlockSplitting", options);
editor.executeCommand("reflowPagination");
```

Selector-bearing options are resolved inside the editor surface. Pagination reflow is animation-frame batched and temporary layout spacers are excluded from `getCode()`, `getFormatted()`, and export output.

## Initialization

Package entry (`import Editra from "editra"` or `require("editra")`):

```js
const editor = await Editra.init({
  selector: "#editra-editor",
  theme: "Word",
  plugins: ["formatting", "table", "image"],
  toolbar: "foreColor highlighter | table image | undo redo",
  showMenuBar: true
});
```

Direct `core/editor.js` integrations and existing applications may continue using the configuration-object form:

```js
const editor = await Editra.init({
  selector: "#editra-editor",
  theme: "Word",
  plugins: ["bold", "italic", "table"],
  toolbar: "bold italic | table undo redo",
  showMenuBar: true,
  colorScheme: "light"
});
```

`selector` accepts a CSS selector or an HTML element. The selected host may be
a `<div>` or `<textarea>`. Textarea values are treated as the initial editor
HTML, synchronized after changes, submitted with their containing form, and
restored as a visible textarea when the editor is destroyed. An empty or
omitted `plugins` array enables all plugins. Explicit arrays enable only the
named plugins plus required system plugins.

Layout themes are selected during initialization:

```js
await Editra.init({ selector: "#document-editor", theme: "Word" });
await Editra.init({ selector: "#message-editor", theme: "Classic" });
```

`Word` provides a page-like Word-processing surface with automatic page
guides. `Classic` provides a continuous editor like TinyMCE, Quill, or
CKEditor; it does not automatically paginate content, though explicit page
breaks remain available.

## Configuration

| Option | Type | Default | Purpose |
|---|---|---|---|
| `selector` | string/HTMLElement | required | `<div>` or `<textarea>` editor host |
| `plugins` | string[] | all | Enabled plugins |
| `communityPlugins` | object[] | `[]` | Validated sandbox plugin manifests installed during initialization |
| `disabledPlugins` | string[] | `[]` | Explicit exclusions |
| `toolbar` | string | generated | Toolbar layout; `|` separates groups |
| `menu` | object | all menus | Allowed menu names/items |
| `showMenuBar` | boolean | `true` | Show the top menu |
| `theme` | `Word`/`Classic` | `Word` | Page-like or continuous editor layout |
| `colorScheme` | light/dark/system | `light` | UI color mode |
| `editorWidth` | CSS length | `8.5in` | Custom surface width in Classic; ignored in Word |
| `editorHeight` | CSS length | `11in` | Custom surface height in Classic; ignored in Word |
| `editorHeightFixed` | boolean | inferred | Classic only: preserve an explicitly configured height while page-size changes adjust proportional width |
| `pageSize` | string | `Letter` | Standard page size |
| `orientation` | portrait/landscape | `portrait` | Page orientation |
| `margins` | object | 72px each | Page margins |
| `header` / `footer` | string/object | none | Repeated page content |
| `printContentOnly` | boolean | `false` | Crop print output to content |
| `sanitizePaste` | boolean | `true` | Sanitize pasted HTML; enterprise security cannot be bypassed through this flag |
| `regulated` | boolean | `false` | Enable the locked regulated security profile |
| `security.profile` | `standard`/`regulated` | `standard` | Named security profile; `regulated` is equivalent to `regulated: true` |
| `security.pluginIntegrity` | object | `{}` | SHA-256 SRI map keyed by runtime-relative asset path; mandatory in regulated mode |
| `security.allowedUrlOrigins` | string[] | `[]` | External content/link origins explicitly approved in regulated mode |
| `security.allowedConnectionOrigins` | string[] | `[]` | External WebSocket origins explicitly approved in regulated mode |
| `security.allowedExternalProtocols` | string[] | `[]` | Optional `mailto:`/`tel:` protocols approved in regulated mode |
| `historyLimit` | number | `100` | Maximum undo snapshots |

## Content methods

| Method | Result |
|---|---|
| `getCode()` | Raw document HTML |
| `getText()` | Plain text |
| `getFormatted()` | Normalized cloned DOM |
| `setCode(html)` | Set raw HTML |
| `getMediaData()` | Image/video storage metadata |
| `focus()` | Focus the editor |
| `destroy()` | Remove listeners, observers, UI, and object URLs |
| `sanitizeHTML(html)` | Sanitize untrusted HTML with the active enterprise policy |
| `secureRequest(url, options)` | Make an origin-checked request with CSRF enforcement |
| `installCommunityPlugin(manifest)` | Validate and install a sandboxed community plugin; unavailable in regulated mode |
| `uninstallCommunityPlugin(id)` | Remove a community plugin iframe and capabilities |
| `getInstalledCommunityPlugins()` | Return frozen validated manifest data |
| `checkCommunityPluginUpdates(url)` | Compare installed versions with a registry |

## Typed placeholders

These synchronous methods are available on the in-page Editra instance. A field
is a noneditable span with a `data-editra-placeholder` key. Other properties use
the same attribute prefix and kebab-case names. Flags, choices, defaults and
fallbacks are JSON. Only explicitly marked spans participate. Ordinary text,
legacy `{{Name}}` fields and the `merge-preview` host event are independent.

```js
editor.insertPlaceholder({ key: "Total", label: "Amount due",
  type: "currency", format: "USD", required: true });
editor.editPlaceholder("Total", { hint: "Include tax" });
const fields = editor.getPlaceholders();
const values = { Total: 125.5 };
const result = editor.validatePlaceholders(values);
if (result.valid && editor.mergePlaceholders(values)) {
  try {
    await editor.executeCommand("exportWord", { fileName: "invoice.doc" });
  } finally {
    editor.exitPreviewMode();
  }
}
```

- `insertPlaceholder(options)` uses the current editor selection.
  `editPlaceholder(key, patch)` updates every matching occurrence in one undo step.
  `getPlaceholders()` returns detached metadata in document order.
- `setPlaceholderValue(key, value)` and `setPlaceholderValues(values)` stage
  partial values in memory. `setCode`, `setHTML` undo, redo and destruction clear them.
  `validatePlaceholders(values?)` returns `{ valid, errors }` with failing keys
  or validation messages. Explicit values override staged values, followed by
  `defaultValue` then `fallback`. Missing optional values render empty.
- `previewPlaceholders(values?)` and `mergePlaceholders(values?)` validate all
  fields and display a read-only copy with `data-editra-view` set to `preview`
  or `merged`. HTML, Word and PDF export use that copy. A changed template or
  view invalidates the export. `exitPreviewMode()` restores the editor.
  `getCode()`, textarea submission, undo and collaboration retain the template.
  Editing commands are blocked during either view. Exit before changing values.
- Mutators return a boolean. Command callbacks omit staged and rendered value
  arguments. Template edits use the usual change and history lifecycle.
  Entering a view and staging values do not change template HTML.

Keys start with an ASCII letter followed by up to 63 letters, digits, hyphens or
underscores. Prototype names are reserved. Optional metadata includes `label`,
`hint`, `required`, `readOnly`, `hidden`, `generated` and `sensitive`.
Read-only fields and fields in locked regions reject assignments and retain
their tokens. Hidden fields render empty. Generated and sensitive are host
annotations. Never store secrets in template attributes, including defaults.
`repeatable: true` accepts up to 100 values joined with commas in each occurrence.
This field option joins values within a single occurrence. For table expansion use [repeated-row templates](#repeated-row-templates).

| Type | Accepted input and optional format |
| --- | --- |
| text (default) | Nonblank string up to 4096 characters, uppercase or lowercase |
| number | Finite number, integer or fixed2 |
| currency | Finite number, USD (default), EUR, GBP, INR or JPY with en-US display |
| date | Valid YYYY-MM-DD string, displayed as YYYY-MM-DD, DD/MM/YYYY or MM/DD/YYYY |
| email | Basic address with a dotted domain |
| phone | 7 to 15 digits with optional leading plus, spaces, parentheses, periods or hyphens |
| boolean | Boolean, optional yes/no |
| list | Exact string in `allowedValues` (1 to 100 choices) |

Values render as text. The browser cannot authenticate a template or authorize
a merge. The host server must authorize the user and each field, verify the
trusted template and schema, revalidate values and enforce access, redaction
and audit policies before accepting, generating or distributing final documents.

## Repeated-row templates

**Evaluation prototype.** Try the [invoice](../examples/document-templates.html?sample=invoice)
or [report](../examples/document-templates.html?sample=report). Both use the same template and
binding rules. Neither production suitability nor customer demand has been established.

### Template and record

Use one `tr` with `data-editra-repeat-row` in a table body. Put running column headings in
`thead`. This minimal host works with the record below.

```html
<div id="template">
  <h1><span data-editra-placeholder="title" data-editra-placeholder-required="true">{title}</span></h1>
  <table>
    <thead><tr><th scope="col">Description</th><th scope="col">Value</th></tr></thead>
    <tbody><tr data-editra-repeat-row="items">
      <td><span data-editra-placeholder="description" data-editra-placeholder-required="true">{description}</span></td>
      <td><span data-editra-placeholder="value" data-editra-placeholder-required="true">{value}</span></td>
    </tr></tbody>
  </table>
</div>
```

```js
import Editra from "editra-js";
import "editra-js/themes/word.css";

const editor = await Editra.init({
  selector: "#template", theme: "Word",
  plugins: ["productivity", "export"], toolbar: "undo redo"
});
const invoice = {
  fields: { title: "Invoice 1042" },
  rows: { items: [{ description: "Proofs", value: "USD 80" }] }
};
const report = {
  fields: { title: "Site report 17" },
  rows: { items: [{ description: "Lighting", value: "Replaced" }] }
};
const result = editor.renderTemplate(invoice);
if (result.valid) console.log(result.html.length);
else console.warn(result.errors[0].code);
```

Use the package root (`editra-js`) for ESM or CommonJS and `index.d.ts` for declarations.
Initialize in a browser with the runtime assets available. For a script-tag example, see
[the standalone demo source](../examples/document-templates.js). The API methods belong to the
editor instance. There is no separate template module.

- Outside the row, keys resolve only against `fields`. Inside, keys resolve only against
  each item of `rows.items`. The single array key must match the marker exactly. Supply at
  least one plain object. There is no cross-scope fallback or replacement of literal text.
- Use the key and typed-value rules above. Identical occurrences can share a binding within
  a scope. Conflicting metadata is rejected. Defaults and fallback values apply before required
  checks. Omitted optional values render empty. Unknown fields and assignments to locked fields fail.
- The rendering example uses a premarked row. For visual authoring, enable the `table` plugin
  and add `table` to the toolbar. Finish table layout changes before opening preview.
  Select a body cell to mark a row. In-page integrations can also
  `await editor.executeCommand("setRepeatRow", { cell, sectionKey: "items" })` or
  `await editor.executeCommand("removeRepeatRow", { cell })` using a cell in that editor.
  These design edits are undoable. DOM references cannot cross the iframe bridge.

### Render, preview and export one record

`renderTemplate(record)` synchronously returns `{ valid: true, html, errors: [] }` for a sanitized
fragment or `{ valid: false, errors }`. Rendering and preview leave `getCode()`, the textarea
value and undo history on the source template. Wait for pending content updates before previewing.
Only `true` means `previewRenderedTemplate` succeeded. A blocked action can return `false`.

```js
const preview = editor.previewRenderedTemplate(report);
if (preview === true) {
  try {
    const page = await editor.executeCommand("exportHTML", { download: false, returnHTML: true });
    const file = await editor.executeCommand("exportDOCX", { download: false });
    if (page && file) console.log(page.pageCount, file.blob.size);
  } finally {
    editor.exitPreviewMode();
  }
} else if (preview) {
  console.warn(preview.errors[0].code);
}
```

Keep the view open while the user reviews it. `onStateChange` exposes `placeholderMode`.
Escape in the generated preview or `exitPreviewMode()` returns to editing. Export before
exiting. Changed or detached previews can invalidate an export. Catch failures and regenerate
from an authorized template. `exportWord` produces Word-compatible HTML. `exportPDF` opens
browser printing. Fonts, paper settings and browsers affect PDF output. Microsoft Word can
repaginate DOCX, so page counts are estimates. Use `thead` for repeated headers and
`data-editra-repeat-header="false"` to opt out. Generated rows stay together by default.

### Batch HTML and DOCX

```js
for (const format of ["html", "docx"]) {
  const batch = await editor.renderTemplateBatch([invoice, report], { format, paginated: true });
  if (batch.errors.length) console.warn(batch.errors[0].code);
  batch.results.forEach((item, index) => {
    if (!item.valid) console.warn(index, item.errors[0].code);
    else if (item.format === "html") console.log(index, item.html.length);
    else console.log(index, item.blob.size, item.warnings);
  });
}
```

The promise returns `{ valid, errors, results }`. Batch-level rejection has no results.
Otherwise results follow input order, including failures. `valid` is true only if every
record succeeds. Keep successful outputs even when another record fails. The default is
HTML fragments. `paginated: true` requests complete HTML documents with page parts and
`pageCount`. DOCX always uses the export pipeline and returns a `Blob`, warnings and page count.
The host handles saving each file. No automatic downloads, archive or batch print are provided.

### Validation and security

Each error has a `code` and `path`, for example `missing-value` at `rows.items[0].description`.
Use the result index to identify the record. Avoid logging raw records or document content.

| Example codes | What to check |
| --- | --- |
| `invalid-input`, `invalid-item`, `empty-batch` | Record shape, row objects and nonempty input |
| `invalid-section`, `empty-rows` | Exactly one marked row and a matching nonempty array |
| `invalid-field`, `unknown-field`, `conflicting-field` | Keys, scope and metadata |
| `missing-value`, `invalid-value`, `read-only-field` | Required fields, types and locked regions |
| `resource-limit`, `node-limit`, `batch-limit`, `command-limit` | Reduce content, split requests or slow the caller |
| `unavailable`, `export-unavailable`, `generation-failed` | Editor state, plugins and export compatibility |

Default limits include 5 MiB per document, 50,000 nodes, depth 100, 10 MiB media and
120 commands per second. Embedded content must also fit the document limit. Batches accept
1–100 records and share byte and node budgets. Exhaustion may prevent later records from running.
Keep sanitization enabled. Values render as text. The host must authorize templates and records,
validate again on the server and manage formulas, taxes, grades, rank, approvals and delivery.
See [security guidance](./SECURITY.md).

### Package types and iframe differences

```ts
import type { EditraInstance, IsolatedEditraInstance } from "editra-js";
type RecordData = Parameters<EditraInstance["renderTemplate"]>[0];
type Batch = Awaited<ReturnType<EditraInstance["renderTemplateBatch"]>>;
type IsolatedPreview = ReturnType<IsolatedEditraInstance["previewRenderedTemplate"]>;
```

The [iframe proxy](#isolated-iframe-mode) exposes asynchronous `previewRenderedTemplate`,
`exitPreviewMode` and `renderTemplateBatch`. For a single fragment or DOCX blob use a
one-record batch. The proxy has no synchronous `renderTemplate` method. Generic command
results are JSON-cloned, so use the dedicated batch method for binary DOCX results.
Messages have a 6 MiB envelope limit and requests time out after 30 seconds.

## Document exchange

With the `export` and `productivity` plugins enabled, the in-page editor supports
the following operations. Use `await` because plugins can load lazily.

```js
const result = await editor.executeCommand("exportDOCX", { download: false });
if (result) {
  const { blob, pageCount, warnings } = result;
  console.log(pageCount, warnings);
  await editor.executeCommand("importWord", {
    file: new File([blob], "report.docx", { type: blob.type })
  });
}
```

| Command | Exchange behavior |
| --- | --- |
| `exportHTML` | Self-contained pages. Use `{ download: false, returnHTML: true }` to get HTML. |
| `exportWord` | Existing Word-compatible HTML in a .doc file. |
| `exportDOCX` or `exportDocument` with `format: "docx"` | Native WordprocessingML ZIP with a Blob, estimated browser page count and warnings. Optional `fileName` and `download` (default true). |
| `exportPDF` | Browser print dialog. Use `{ print: false, returnHTML: true }` for the print representation. |
| `importHTML` and `importWord` | Accept `{ file }`. HTML and .doc imports from Editra restore explicit breaks, margin and page metadata, and one copy of each document part. |
| `exportMarkdown` | Existing one-way text conversion for paragraphs, headings, emphasis, links, quotes, code and simple lists. |

Editra checks the template or active merged view, sanitizes and normalizes the
export source, measures layout, converts pages and checks output size. It refuses
changed views during pagination. DOCX generation verifies the XML and rereads
the ZIP entries before download. A template can contain unfilled required fields.
Preview and merged export require validated values and export the rendered text.

DOCX includes an Editra custom XML part with the sanitized source and page settings.
It can contain sensitive template data. The importer rechecks the HTML and uses
that part only when the recorded Word part checksums still match. If the Word
parts changed, `importWordWarning` is sent through the existing command event and
native Word content takes precedence. If another program removes the custom part,
only native content is available. ZIP checksums detect accidental changes and
provide no proof of authorship.

Word displays basic runs, paragraphs, tables, static list markers, header and
footer text and page settings. Links, complex styling, heading styles, merged
cells and multi-section layouts may be simplified. Variables in native page
parts are literal. DOCX export rejects media and controls. HTML is preferable
for those documents. Automatic table splits in paginated HTML may reimport as
separate tables. Markdown cannot preserve typed fields or page geometry and has
no matching importer. The server must validate file contents and limits, check
authorization, and handle any signing or authoritative PDF generation.

## Framework adapters

Import the optional ES module `editra-js/adapters`. The main CommonJS, ES
module and browser entries are unchanged. Pass the app's React or Vue runtime
to the factory once. Angular uses an ElementRef and component lifecycle hooks.
The web component registers only when `defineEditraElement()` is called in a
browser. See [package integration examples](../examples/frameworks.md).

`mountEditra(container, props, runtime?)` returns `{ ready, editor, update, destroy }`.
`ready` resolves to an in-page editor or null for a cancelled mount or handled
error. Supply the full props object to `update`. Use `value` for controlled
HTML or `defaultValue` for initial content. Accept controlled changes by updating
the value before the next animation frame. External writes suppress the matching
change callback. Mount options include `host` (textarea by default or div),
`name` for textarea forms, and `options` for Editra configuration including
`baseUrl`. Remount to change these initial settings. The adapter supports
`readOnly`, `onReady(editor)`, `onChange(html, detail)`, `onDestroy()` and
`onError(error)`. The read-only setting disables UI interaction. Trusted host
code remains responsible for programmatic writes. Iframe isolation requires
the separate isolation API. Each adapter exposes the editor via its ref,
including all placeholder methods. Initialize only after the DOM is mounted.

## Commands

Call `editor.executeCommand(name, value)`.

Formatting commands include `bold`, `italic`, `underline`, `strikethrough`, `setFontFamily`, `setFontSize`, `setForeColor`, `setBackgroundColor`, `highlightText`, `setHeading`, `setAlignment`, and `setLineHeight`.

Document commands include `undo`, `redo`, `setPageSize`, `setOrientation`, `setCustomPageSize`, `setMargin`, `setIndent`, `setTabStop`, `insertHeader`, `insertFooter`, `insertPageBreak`, `insertHorizontalLine`, `insertTableOfContents`, and `toggleCodeView`.

Table commands include `insertTable`, `selectTable`, `deleteTable`, `mergeCells`, `splitCell`, `addRow`, `deleteRow`, `addColumn`, `deleteColumn`, `setTableBorder`, `setTableBorderColor`, `setCellBackground`, `setTableAlignment`, and `setTablePresentation`.

Use `selectRow` or `selectColumn` with `{ cell }` to get the distinct cells occupying
that visual row or column. The caret stays in the anchor cell. The selection
applies to the next `setCellBackground` unless you specify a scope. Browsers
with CSS Custom Highlight support also highlight the selected text.
`clearCell` removes cell contents while keeping the grid. Delete or Backspace
on a whole-table selection removes the table. Tab and Shift+Tab move between
cells, and Tab at the end adds a row.

`setHeaderRow` with `{ table, enabled: true }` converts the first row to scoped
column headers. Pass `enabled: false` to return it to the body. The command
rejects multiple header rows and spans that would cross a section boundary.
Merge and split operations require a rectangular grid. A rejected command
returns `false` without committing an edit.

Media commands include `insertImage` and `insertVideo`.

Language commands:

```js
editor.executeCommand("setLanguage", "ur");
const languages = await editor.executeCommand("getLanguages");
```

Code commands are `insertBarcode({ value, format })` and
`insertQrCode({ value })`. Barcode formats are `CODE128`, `CODE39`, and
`EAN13`. Generated SVG markup retains encoded values in `data-editra-*`
attributes for persistence.

Object selection commands are `selectObject(element)` and
`deleteSelectedObject`. Pressing Delete or Backspace invokes the same deletion
behavior for selected media, tables, and non-editable structural objects.

Productivity commands include `findReplace`, `formatPainter`, `insertMergeField`, `previewMergeFields`, `exportPDF`, `exportWord`, `exportHTML`, `exportMarkdown`, `importWord`, `importHTML`, and `printContentOnly`.

Collaboration commands include `trackChanges`, `addComment`, `showComments`, `replyComment`, `resolveComment`, `viewRevisionHistory`, `restoreRevision`, `connectCollaboration`, and `disconnectCollaboration`.

Theme commands:

```js
editor.executeCommand("toggleTheme");
editor.executeCommand("setTheme", "dark");
editor.executeCommand("setTheme", "system");
```

## Page examples

```js
editor.executeCommand("setPageSize", {
  size: "A4",
  orientation: "landscape"
});

editor.executeCommand("setMargin", {
  top: 72,
  right: 64,
  bottom: 72,
  left: 64
});

editor.executeCommand("insertFooter", {
  text: "Editra",
  pageNumber: "Page {{page}} of {{pages}}",
  dateTime: true,
  fields: { Department: "Editorial" }
});
```

## Events and callbacks

The corresponding configuration callback receives an event detail object.

| Callback | Purpose |
|---|---|
| `onChange` | Document HTML/text changed |
| `onPaste` | Intercept or modify pasted data |
| `onCommand` | Command completed |
| `onFocus` / `onBlur` | Editor focus state |
| `onStateChange` | Formatting and plugin state |
| `onMenuToggle` | Menu visibility changed |
| `onToolbarBuild` | Toolbar rendered |
| `onRulerAdjust` | Margin, indent, or tab stop changed |
| `onPageChange` | Page count, size, orientation, or margins changed |
| `onThemeToggle` | Theme mode applied and menus refreshed |
| `onLanguageChange` | Document language or text direction changed |
| `onSecurityViolation` | Size, rate, URL, plugin, or policy violation detected |

DOM events use the same names prefixed by `editra:`, such as `editra:themeToggle`, `editra:rulerAdjust`, and `editra:pageChange`.

## Plugin registration

Plugins expose a function through `window.EditraPlugins` and register commands during `install(core)`. Every listener or observer must be released through `core.registerCleanup(callback)`.

This direct lifecycle is restricted to reviewed built-in plugins. Community
plugins use validated registry manifests and the sandbox capability protocol;
they never receive `core`. See the
[plugin developer guide](PLUGIN_DEVELOPER_GUIDE.md).

## Storage

`getCode()` returns persistable HTML. Local files may be represented as object URLs or data URLs depending on plugin options. For durable database storage, extract media through `getMediaData()` and replace temporary object URLs before saving.

## Toolbar icon assets

Toolbar icons are served as same-origin SVG images from `assets/icons/`.
Use `iconBaseUrl` when Editra's assets are hosted at a custom path:

```js
await Editra.init({
  selector: "#editra-editor",
  iconBaseUrl: "/static/editra/icons/"
});
```

Export commands accept non-interactive options for automated validation:

```js
const html = await editor.executeCommand("exportHTML", {
  download: false,
  returnHTML: true
});
const pdf = await editor.executeCommand("exportPDF", {
  print: false,
  returnHTML: true
});
```
## Isolated iframe mode

Set `isolation: "iframe"` and an `isolationUrl` to receive an asynchronous editor proxy instead of an in-document editor instance. Regulated mode requires the frame to use a separate origin. The proxy exposes asynchronous `getCode`, `getHTML`, `getText`, `getState`, `getJSON`, `validateJSON`, `setCode`, `setHTML`, `setJSON`, `focus`, `executeCommand`, and `destroy` operations. Deployment and sandbox requirements are documented in [SECURITY.md](./SECURITY.md#separate-origin-isolation).

## Structured document methods

- `getJSON()` returns the deterministic Editra document model.
- `validateJSON(value)` returns `{ valid, errors }` without changing content.
- `setJSON(value)` validates, sanitizes, and replaces the current content; invalid documents throw `TypeError`.

The root schema identity is `https://editra.in/schema/document/v1`, version `1.0.0`. Unknown node types, unsupported elements and attributes, excessive depth, excessive nodes, and oversized text are rejected. JSON imports pass through the same stable sanitizer as HTML imports. See [EDITRA-DOCUMENT-SCHEMA.json](./EDITRA-DOCUMENT-SCHEMA.json).
