/**
 * Page-fidelity HTML, Word, and browser-print export.
 *
 * Export works on cloned content so table splitting, repeated headers, and page
 * wrappers never mutate the live editor or disturb the user's selection.
 */
(function (global) {
  "use strict";

  const installations = new WeakMap();

  /** Yields to the browser before continuing expensive export measurement. */
  function nextFrame() {
    return new Promise((resolve) => requestAnimationFrame(resolve));
  }

  /** Escapes dynamic header, footer, and title values for export markup. */
  function escapeHTML(value) {
    return String(value).replace(
      /[&<>"']/g,
      (character) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[character],
    );
  }

  /** Chooses a valid physical print dimension with a measured pixel fallback. */
  function printDimension(value, measured) {
    const dimension = String(value ?? "").trim();
    return /^\d+(?:\.\d+)?(?:px|in|cm|mm|q|pt|pc)$/i.test(dimension)
      ? dimension
      : `${Math.round(measured * 100) / 100}px`;
  }

  /** Measures document content height after accounting for page padding. */
  function coveredContentHeight(surface, style) {
    const editorTop = surface.getBoundingClientRect().top;
    let bottom = Number.parseFloat(style.paddingTop) || 0;
    [...surface.children].forEach((child) => {
      if (
        child.hidden ||
        child.matches("[data-editra-document-part],.editra-page-break")
      ) {
        return;
      }
      bottom = Math.max(
        bottom,
        child.getBoundingClientRect().bottom - editorTop,
      );
    });
    return Math.ceil(bottom + (Number.parseFloat(style.paddingBottom) || 0));
  }

  /** Collects physical dimensions, margins, page count, and export mode. */
  function pageMetrics(core, surface, options = {}) {
    const editorStyle = getComputedStyle(surface);
    const contentOnly = Boolean(
      options.contentOnly && core.options.theme === "Classic",
    );
    const width = surface.getBoundingClientRect().width ||
      Number.parseFloat(core.options.editorWidth) || 816;
    const configuredHeight = core.resolveEditorPixels(
      core.options.editorHeight,
      "1056px",
    );
    const height = contentOnly
      ? Math.max(1, coveredContentHeight(surface, editorStyle))
      : configuredHeight;
    const explicit = surface.querySelectorAll(".editra-page-break").length + 1;
    const importedPages = [
      ...surface.querySelectorAll(
        ":scope > section[data-editra-imported-document='docx']",
      ),
    ];
    const importedPageStyle = importedPages[0]
      ? getComputedStyle(importedPages[0])
      : null;
    const importedWidth = importedPages[0]
      ? importedPages[0].getBoundingClientRect().width ||
        Number.parseFloat(importedPageStyle.width)
      : 0;
    const importedHeight = importedPages[0]
      ? Number.parseFloat(importedPageStyle.minHeight) ||
        importedPages[0].getBoundingClientRect().height
      : 0;
    const pageCount = contentOnly
      ? 1
      : importedPages.length
        ? importedPages.length
      : Math.max(
          explicit,
          surface === core.editor ? Number(core.state.pageCount) || 1 : 1,
          Math.ceil(Math.max(height, surface.scrollHeight) / height),
        );
    return {
      width: importedWidth || width,
      height: importedHeight || height,
      pageCount,
      widthCSS: importedWidth
        ? `${Math.round(importedWidth * 100) / 100}px`
        : printDimension(core.options.editorWidth, width),
      heightCSS: contentOnly
        ? `${Math.round(height * 100) / 100}px`
        : importedHeight
          ? `${Math.round(importedHeight * 100) / 100}px`
          : printDimension(core.options.editorHeight, height),
      paddingTop: editorStyle.paddingTop,
      paddingRight: editorStyle.paddingRight,
      paddingBottom: editorStyle.paddingBottom,
      paddingLeft: editorStyle.paddingLeft,
      fontFamily: editorStyle.fontFamily,
      fontSize: editorStyle.fontSize,
      lineHeight: editorStyle.lineHeight,
      textIndent: editorStyle.textIndent,
      color: editorStyle.color,
      contentOnly,
      pageSize: core.state.pageSize || core.options.pageSize || "Custom",
      orientation:
        core.state.orientation || core.options.orientation || "portrait",
    };
  }

  /** Returns a detached export node with all editor-only state removed. */
  function cleanClone(node) {
    const clone = node.cloneNode(true);
    if (clone.nodeType !== Node.ELEMENT_NODE) return clone;
    if (
      clone.matches(
        "[data-editra-ui], [data-editra-document-part], [data-editra-ruler-state], .editra-resize-handle, [data-editra-table-handle]",
      )
    ) {
      return null;
    }
    clone
      .querySelectorAll(
        "[data-editra-ui], [data-editra-document-part], [data-editra-ruler-state], .editra-resize-handle, [data-editra-table-handle]",
      )
      .forEach((control) => control.remove());
    clone.removeAttribute("contenteditable");
    clone.querySelectorAll("[contenteditable]").forEach((element) => {
      element.removeAttribute("contenteditable");
    });
    clone.classList.remove("is-table-selected", "is-object-selected");
    clone.removeAttribute("aria-selected");
    clone
      .querySelectorAll(
        ".editra-table-frame.is-table-selected, .is-object-selected",
      )
      .forEach((frame) => {
        frame.classList.remove("is-table-selected", "is-object-selected");
        frame.removeAttribute("aria-selected");
      });
    return clone;
  }

  /** Reads a persisted header or footer definition from document metadata. */
  function readPart(surface, part) {
    const source = surface.querySelector(
      `[data-editra-document-part="${part}"]`,
    );
    if (!source) return null;
    try {
      return JSON.parse(source.dataset.editraDefinition || "null");
    } catch {
      return { template: source.innerHTML, fields: {} };
    }
  }

  /**
   * Divides a flowing table into page-specific clones while keeping one semantic
   * header per segment. The live table is only measured and is never modified.
   */
  function splitTableAcrossPages(
    surface,
    node,
    pages,
    metrics,
    forcedPage,
    flow,
  ) {
    if (node.nodeType !== Node.ELEMENT_NODE) return false;
    const table = node.matches("table") ? node : node.querySelector("table");
    if (
      !table ||
      (!node.matches("table,.editra-table-frame")) ||
      table.querySelector("td[rowspan]:not([rowspan='1']),th[rowspan]:not([rowspan='1'])") ||
      (table.dataset.editraKeepTableTogether === "true" &&
        (!flow || table.getBoundingClientRect().height <= flow.capacity))
    ) {
      return false;
    }

    const header = table.tHead;
    const bodyRows = [...table.rows].filter(
      (row) =>
        (!header || !header.contains(row)) &&
        !row.hasAttribute("data-editra-repeated-header"),
    );
    if (!bodyRows.length) return false;

    const editorTop = surface.getBoundingClientRect().top;
    const groups = new Map();
    const headerHeight = header?.getBoundingClientRect().height || 0;
    bodyRows.forEach((row) => {
      if (flow) {
        const height = row.getBoundingClientRect().height;
        const first = !groups.size;
        const heading = first ? headerHeight + (table.caption?.getBoundingClientRect().height || 0) : 0;
        const required = first ? heading : table.dataset.editraRepeatHeader !== "false" ? headerHeight : 0;
        if (height + required > flow.capacity && table.dataset.editraGeneratedRows === "true" &&
            (table.dataset.editraAllowRowSplitting === "false" || table.dataset.editraKeepRowsTogether === "true")) {
          throw new RangeError("Generated table row and heading exceed printable page height.");
        }
        if (flow.used && flow.used + heading + height > flow.capacity) {
          flow.advance();
          if (!first && table.dataset.editraRepeatHeader !== "false") flow.used = headerHeight;
        }
        flow.used += heading + height;
        if (!groups.has(flow.page)) groups.set(flow.page, []);
        groups.get(flow.page).push(row);
        return;
      }
      const naturalPage = Math.max(
        forcedPage,
        Math.floor(
          Math.max(0, row.getBoundingClientRect().top - editorTop) /
            metrics.height,
        ),
      );
      const pageIndex = Math.min(naturalPage, pages.length - 1);
      if (!groups.has(pageIndex)) groups.set(pageIndex, []);
      groups.get(pageIndex).push(row);
    });
    if (!flow && groups.size < 2) return false;
    if (flow && groups.size > 1) {
      const copies = groups.size - 1;
      for (const child of table.children) {
        if (child.tagName === "COLGROUP" || (child === header && table.dataset.editraRepeatHeader !== "false")) {
          flow.reserve(child, copies);
        }
      }
    }

    [...groups.entries()].forEach(([pageIndex, rows], segmentIndex) => {
      const tableClone = table.cloneNode(false);
      [...table.children]
        .filter((child) =>
          ["CAPTION", "COLGROUP"].includes(child.tagName),
        )
        .forEach((child) => {
          if (child.tagName !== "CAPTION" || segmentIndex === 0) {
            tableClone.append(child.cloneNode(true));
          }
        });
      if (
        header &&
        (segmentIndex === 0 || table.dataset.editraRepeatHeader !== "false")
      ) {
        tableClone.append(header.cloneNode(true));
      }
      const body = document.createElement("tbody");
      const foot = document.createElement("tfoot");
      rows.forEach((row) => (row.parentElement === table.tFoot ? foot : body).append(row.cloneNode(true)));
      tableClone.append(body);
      if (foot.rows.length) tableClone.append(foot);

      let segment = tableClone;
      if (node !== table) {
        segment = node.cloneNode(false);
        segment.append(tableClone);
      }
      const cleanSegment = cleanClone(segment);
      if (cleanSegment) pages[pageIndex].push(cleanSegment);
    });
    return true;
  }

  /** Resolves safe page, total-page, date, and custom fields in a document part. */
  function resolvePart(definition, page, pages) {
    if (!definition) return "";
    const values = {
      page: String(page),
      pages: String(pages),
      date: new Date().toLocaleString(definition.dateLocale),
      ...(definition.fields || {}),
    };
    return String(definition.template || "").replace(
      /\{\{\s*([^{}]+?)\s*\}\}/g,
      (match, name) =>
        Object.hasOwn(values, name) ? escapeHTML(values[name]) : match,
    );
  }

  /**
   * Groups cloned document nodes by their measured physical page.
   * Work is chunked to avoid freezing the browser during large exports.
   */
  async function paginate(core, surface, options = {}) {
    const metrics = pageMetrics(core, surface, options);
    // Expanded rows have no editor flow spacers. Pack measured content in order,
    // reserving both margins and each continuation's running table header.
    const generated = !metrics.contentOnly && surface.querySelector('table[data-editra-generated-rows="true"]');
    const pages = Array.from({ length: generated ? 1 : metrics.pageCount }, () => []);
    const flow = generated && {
      capacity: Math.max(1, metrics.height - parseFloat(metrics.paddingTop) - parseFloat(metrics.paddingBottom)),
      page: 0, used: 0,
      bytesLeft: core.security.config.maxDocumentBytes,
      nodesLeft: core.security.config.maxNodes,
      reserve(node, copies) {
        this.nodesLeft -= (1 + core.security.assertDOM(node)) * copies;
        this.bytesLeft -= core.security.assertSize(node.outerHTML, "running table header") * copies;
        if (this.nodesLeft < 0 || this.bytesLeft < 0) throw new RangeError("Running table headers exceed export limits.");
      },
      advance() {
        pages.push([]);
        this.page++;
        this.used = 0;
      },
    };
    const nodes = [...surface.childNodes];
    let forcedPage = 0;

    for (let start = 0; start < nodes.length; start += 250) {
      const chunk = nodes.slice(start, start + 250);
      chunk.forEach((node) => {
        if (
          node.nodeType === Node.ELEMENT_NODE &&
          node.classList.contains("editra-page-break")
        ) {
          if (flow) flow.advance();
          forcedPage = flow ? flow.page : Math.min(forcedPage + 1, pages.length - 1);
          pages[forcedPage].explicitBreak = true;
          return;
        }
        let naturalPage = forcedPage;
        if (node.nodeType === Node.ELEMENT_NODE) {
          naturalPage = Math.max(
            forcedPage,
            Math.floor(Math.max(0, node.offsetTop) / metrics.height),
          );
        }
        if (
          splitTableAcrossPages(
            surface,
            node,
            pages,
            metrics,
            forcedPage,
            flow,
          )
        ) {
          return;
        }
        const clone = cleanClone(node);
        if (!clone) return;
        if (flow && node.nodeType === Node.ELEMENT_NODE) {
          const style = getComputedStyle(node);
          const height = node.getBoundingClientRect().height +
            (parseFloat(style.marginTop) || 0) + (parseFloat(style.marginBottom) || 0);
          if (flow.used && flow.used + height > flow.capacity) flow.advance();
          flow.used += height;
        }
        pages[flow ? flow.page : Math.min(naturalPage, pages.length - 1)].push(clone);
      });
      if (start + 250 < nodes.length) await nextFrame();
    }

    metrics.pageCount = pages.length;
    return {
      pages,
      metrics,
      parts: {
        header: readPart(surface, "header"),
        footer: readPart(surface, "footer"),
      },
    };
  }

  /** Builds self-contained print CSS for the measured document dimensions. */
  function exportCSS(metrics) {
    const width = escapeHTML(metrics.widthCSS);
    const height = escapeHTML(metrics.heightCSS);
    return `
      @page { size: ${width} ${height}; margin: 0; }
      * { box-sizing: border-box; }
      html, body { margin: 0; padding: 0; background: #e9eaed; }
      body { color: ${metrics.color}; font-family: ${metrics.fontFamily.replaceAll("<", "\\3c ")}; font-size: ${metrics.fontSize}; line-height: ${metrics.lineHeight}; }
      .editra-export-page {
        position: relative; width: ${width}; height: ${height}; min-width: ${width};
        min-height: ${height}; margin: 0 auto 18px; overflow: hidden; color: inherit;
        padding: ${metrics.paddingTop} ${metrics.paddingRight} ${metrics.paddingBottom} ${metrics.paddingLeft};
        background: #fff; page-break-after: always; break-after: page;
        text-indent: ${metrics.textIndent};
      }
      .editra-export-page:last-child { margin-bottom: 0; page-break-after: auto; break-after: auto; }
      .editra-export-header,.editra-export-footer {
        position: absolute; right: ${metrics.paddingRight}; left: ${metrics.paddingLeft};
        overflow: hidden; color: inherit; font-size: .86em; line-height: 1.25;
        text-indent: 0; white-space: nowrap;
      }
      .editra-export-header { top: calc(${metrics.paddingTop} / 3); }
      .editra-export-footer { bottom: calc(${metrics.paddingBottom} / 3); }
      h1 { font-size: 2em; } h2 { font-size: 1.5em; } h3 { font-size: 1.17em; }
      h4 { font-size: 1em; } h5 { font-size: .83em; } h6 { font-size: .67em; }
      h1,h2,h3,h4,h5,h6 { line-height: 1.2; break-after: avoid; }
      sup,sub { position: relative; font-size: .75em; line-height: 0; vertical-align: baseline; }
      sup { top: -.5em; } sub { bottom: -.25em; }
      blockquote {
        margin: 1.7em 0; padding-left: 1.25em; border-left: 3px solid #7357d6;
        color: #5b554b; font-style: italic; break-inside: avoid;
      }
      time { color: inherit; font: inherit; }
      table { border-collapse: collapse; max-width: 100%; } td,th { border: 1px solid #111; }
      img,video,iframe { max-width: 100%; } .editra-page-break { display: none; }
      .editra-export-content { min-width: 0; }
      .editra-media-frame {
        display: block; max-width: 100%; margin: 1.8em auto; line-height: 0;
        break-inside: avoid; page-break-inside: avoid;
      }
      .editra-barcode,.editra-qr-code {
        display: inline-block; max-width: 100%; margin: 0; overflow: visible;
        color: #000; background: #fff; vertical-align: middle;
      }
      .editra-barcode svg,.editra-qr-code svg {
        display: block; width: 100%; max-width: 100%; height: auto;
        overflow: visible; background: #fff;
      }
      .editra-qr-code svg { shape-rendering: crispEdges; }
      .editra-emoji-object {
        display: inline-block; font-family: "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif;
        font-style: normal; line-height: 1; vertical-align: -.08em;
      }
      .editra-media-frame.editra-emoji-frame {
        display: inline-flex; align-items: center; justify-content: center;
        max-width: none; margin: 2px; line-height: 1; vertical-align: middle;
      }
      .editra-emoji-frame > .editra-emoji-object {
        display: grid; width: 100%; height: 100%; padding: 0; place-items: center;
        font-size: 1em; vertical-align: baseline;
      }
      img,video,iframe,canvas,svg,form,object,embed,figure,
      [data-editra-indivisible="true"],[data-editra-keep-together="true"] {
        break-inside: avoid; page-break-inside: avoid;
      }
      [data-editra-keep-with-next="true"] { break-after: avoid; page-break-after: avoid; }
      [data-editra-keep-paragraphs="true"] p { break-inside: avoid; page-break-inside: avoid; }
      [data-editra-keep-list-items="true"] li,
      :is(ul,ol)[data-editra-allow-item-splitting="false"] > li {
        break-inside: avoid; page-break-inside: avoid;
      }
      table[data-editra-keep-table-together="true"],
      table[data-editra-allow-row-splitting="false"] tr,
      table[data-editra-keep-rows-together="true"] tr,
      pre[data-editra-allow-splitting="false"] {
        break-inside: avoid; page-break-inside: avoid;
      }
      table[data-editra-repeat-header="true"] thead { display: table-header-group; }
      .editra-export-page:has(table[data-editra-generated-rows="true"][data-editra-allow-row-splitting="true"]) {
        height: auto; overflow: visible;
      }
      table tfoot { display: table-footer-group; }
      .editra-tab { display: inline-block; min-width: 2.5em; white-space: pre; }
      .editra-tab[data-editra-tab-stop] { min-width: 1px; }
      @media print {
        html, body { width: ${width}; margin: 0 !important; padding: 0 !important; background: #fff; }
        .editra-export-page { margin: 0; border: 0; box-shadow: none; }
      }
    `;
  }

  /** Combines page clones, repeated parts, and print CSS into a complete document. */
  function documentHTML(
    core,
    pages,
    metrics,
    title = "Editra document",
    parts = {},
    layout,
  ) {
    let remaining = core.security.config.maxDocumentBytes;
    const sections = pages
      .map((nodes, index) => {
        const content = String(core.sanitizeHTML(nodes
          .map((node) =>
            node.nodeType === Node.TEXT_NODE
              ? escapeHTML(node.nodeValue)
              : node.outerHTML,
          )
          .join(""), { kind: "export page" }));
        const header = core.sanitizeHTML(resolvePart(parts.header, index + 1, pages.length), { kind: "export header" });
        const footer = core.sanitizeHTML(resolvePart(parts.footer, index + 1, pages.length), { kind: "export footer" });
        remaining -= core.security.assertSize(content + header + footer, "export pages", remaining);
        return `<section class="editra-export-page" data-editra-page="${index + 1}"${nodes.explicitBreak ? ' data-editra-explicit-break="true"' : ""} aria-label="Page ${index + 1}">${header ? `<header class="editra-export-header">${header}</header>` : ""}<div class="editra-export-content">${content}</div>${footer ? `<footer class="editra-export-footer">${footer}</footer>` : ""}</section>`;
      })
      .join("");
    return `<!doctype html><html><head><meta charset="utf-8"><meta name="generator" content="Editra"><title>${escapeHTML(title)}</title><style>${exportCSS(metrics)}</style></head><body data-editra-exchange="${escapeHTML(JSON.stringify({ layout, parts }))}" data-editra-page-size="${escapeHTML(metrics.pageSize)}" data-editra-orientation="${escapeHTML(metrics.orientation)}">${sections}</body></html>`;
  }

  /** Creates the shared paginated representation used by every export format. */
  async function createExport(core, options = {}, rendered) {
    const current = () => rendered || core._placeholderExportSurface();
    const surface = current();
    const initial = rendered?.innerHTML;
    await nextFrame();
    if (core.destroyed || !surface.isConnected || surface !== current() || (rendered && initial !== surface.innerHTML)) throw new Error("Export view changed");
    if (surface === core.editor) core.refreshPageLayout();
    const start = surface.innerHTML;
    const clone = surface.cloneNode(true);
    clone.querySelectorAll("[data-editra-ui], [data-editra-table-handle], .editra-resize-handle").forEach(node => node.remove());
    clone.querySelectorAll(".is-object-selected,.is-table-selected").forEach(node => {
      node.classList.remove("is-object-selected", "is-table-selected");
      node.removeAttribute("aria-selected");
    });
    const source = String(core.sanitizeHTML(clone.innerHTML, { kind: "export source" }));
    const result = await paginate(core, surface, options);
    if (!surface.isConnected || surface !== current() || start !== surface.innerHTML || core.destroyed) {
      throw new Error("Export view changed");
    }
    const { metrics, parts } = result;
    const layout = { width: metrics.width, height: metrics.height, pageSize: metrics.pageSize,
      orientation: metrics.orientation };
    for (const side of ["Top", "Right", "Bottom", "Left"]) {
      const key = side.toLowerCase();
      const margin = core.state.margins?.[key];
      layout[key] = Number.parseFloat(margin?.endsWith("px") ? margin : metrics["padding" + side]) || 0;
    }
    for (const part of Object.values(parts)) {
      if (part) part.template = String(core.sanitizeHTML(part.template, { kind: "export page part" }));
    }
    const html = documentHTML(core, result.pages, metrics, options.title || "Editra document", parts, layout);
    core.security.assertSize(html, "export document");
    core.security.assertDOM(core.security.parseHTML(html).body);
    return { ...result, source, layout, html };
  }

  async function exportDOCX(core, options = {}, rendered) {
    const surface = rendered || core._placeholderExportSurface();
    const checkView = () => {
      if (!surface.isConnected || (!rendered && core._placeholderExportSurface() !== surface)) {
        throw new Error("Export view changed");
      }
    };
    const plugin = await core.ensurePlugin("productivity");
    checkView();
    if (!plugin?.action?.writeDocx) throw new Error("DOCX export requires the productivity plugin.");
    return plugin.action.writeDocx(core, await createExport(core, options, rendered), options, checkView);
  }

  /** Exports or downloads a self-contained page-aware HTML document. */
  async function exportHTML(core, options = {}) {
    const result = await createExport(core, options);
    if (options.download !== false) {
      core.downloadFile(
        options.fileName || "editra-document.html",
        result.html,
        "text/html;charset=utf-8",
      );
    }
    return {
      format: "html",
      pageCount: result.metrics.pageCount,
      ...(options.returnHTML ? { html: result.html } : {}),
    };
  }

  /** Exports Word-compatible HTML with physical page section metadata. */
  async function exportWord(core, options = {}) {
    const result = await createExport(core, options);
    const wordHTML = result.html.replace(
      "</style>",
      `.editra-export-page{mso-page-break-after:always;} .editra-export-page:last-child{mso-page-break-after:auto;} @page EditraSection{size:${result.metrics.widthCSS} ${result.metrics.heightCSS};margin:0;} .editra-export-page{page:EditraSection;}</style>`,
    );
    core.security.assertSize(wordHTML, "Word export");
    if (options.download !== false) {
      core.downloadFile(
        options.fileName || "editra-document.doc",
        wordHTML,
        "application/msword",
      );
    }
    return {
      format: "word",
      pageCount: result.metrics.pageCount,
      ...(options.returnHTML ? { html: wordHTML } : {}),
    };
  }

  /** Opens a sandboxed print frame or returns page metadata for PDF workflows. */
  async function exportPDF(core, options = {}) {
    const result = await createExport(core, options);
    if (options.print === false) {
      return {
        format: "pdf",
        pageCount: result.metrics.pageCount,
        ...(options.returnHTML ? { html: result.html } : {}),
      };
    }
    const frame = document.createElement("iframe");
    frame.className = "editra-print-frame";
    frame.dataset.editraUi = "true";
    frame.setAttribute("aria-hidden", "true");
    frame.setAttribute("sandbox", "allow-modals allow-same-origin");
    const printUrl = URL.createObjectURL(
      new Blob([result.html], { type: "text/html;charset=utf-8" }),
    );
    frame.src = printUrl;
    document.body.append(frame);
    await new Promise((resolve) => {
      if (frame.contentDocument?.readyState === "complete") resolve();
      else frame.addEventListener("load", resolve, { once: true });
    });
    const removeFrame = () => {
      frame.remove();
      URL.revokeObjectURL(printUrl);
    };
    frame.contentWindow.addEventListener("afterprint", removeFrame, {
      once: true,
    });
    const unregister = core.registerCleanup(removeFrame);
    frame.contentWindow.focus();
    frame.contentWindow.print();
    setTimeout(() => {
      removeFrame();
      unregister();
    }, 30000);
    return { format: "pdf", pageCount: result.metrics.pageCount };
  }

  /** Routes a generic export request to PDF, Word, or HTML. */
  function exportDocument(core, options = {}) {
    const format = String(options.format || "html").toLowerCase();
    if (format === "docx") return exportDOCX(core, options);
    if (format === "pdf") return exportPDF(core, options);
    if (format === "word" || format === "doc") return exportWord(core, options);
    return exportHTML(core, options);
  }

  /** Measures export pagination time and output size for large documents. */
  async function exportStressTest(core, options = {}) {
    const startedAt = performance.now();
    const result = await createExport(core, options);
    return {
      pageCount: result.metrics.pageCount,
      htmlBytes: new Blob([result.html]).size,
      durationMs: Math.round((performance.now() - startedAt) * 100) / 100,
      pageWidth: result.metrics.widthCSS,
      pageHeight: result.metrics.heightCSS,
    };
  }

  /** Installs all export commands once and registers their cleanup. */
  function install(core) {
    if (installations.has(core)) return installations.get(core);
    const handlers = {
      exportDOCX: (options) => exportDOCX(core, options),
      exportPDF: (options) => exportPDF(core, options),
      exportWord: (options) => exportWord(core, options),
      exportHTML: (options) => exportHTML(core, options),
      exportDocument: (options) => exportDocument(core, options),
      exportStressTest: (options) => exportStressTest(core, options),
      "export-pdf": (options) => exportPDF(core, options),
      "export-word": (options) => exportWord(core, options),
      "import-word": async (options) => {
        const plugin = await core.ensurePlugin("productivity");
        return plugin ? core.executeCommand("importWord", options) : false;
      },
    };
    const unregister = Object.entries(handlers).map(([name, handler]) =>
      core.registerCommand(name, handler, {
        plugin: "export",
        source: "plugin",
      }),
    );
    const state = { unregister };
    core.registerCleanup(() => {
      unregister.forEach((remove) => remove());
      installations.delete(core);
    });
    installations.set(core, state);
    return state;
  }

  /** Plugin entry that installs commands and optionally starts an export. */
  function ExportPlugin(core, options) {
    install(core);
    return options === undefined ? true : exportDocument(core, options);
  }

  ExportPlugin.renderDocument = async (core, html, format) => {
    const surface = core.editor.cloneNode(false);
    surface.removeAttribute("id");
    surface.hidden = false;
    surface.inert = true;
    surface.contentEditable = "false";
    const body = core.security.parseHTML(core.sanitizeHTML(html, { kind: "batch export" })).body;
    while (body.firstChild) surface.append(body.firstChild);
    core.security.restoreDeferredStyles(surface);
    Object.assign(surface.style, { position: "absolute", visibility: "hidden", top: "0", left: "0",
      width: getComputedStyle(core.placeholderView || core.editor).width });
    core.editor.after(surface);
    try {
      if (format === "html") {
        const result = await createExport(core, {}, surface);
        return { format, html: result.html, pageCount: result.metrics.pageCount };
      }
      return await exportDOCX(core, { download: false }, surface);
    } finally {
      surface.remove();
    }
  };

  ExportPlugin.install = install;
  ExportPlugin.hydrate = install;
  ExportPlugin.plugin = Object.freeze({
    name: "export",
    label: "Page-fidelity export",
    command: "exportPDF",
  });

  global.EditraExportPlugin = ExportPlugin;
  (global.EditraPlugins ??= Object.create(null)).export = ExportPlugin;
})(window);
