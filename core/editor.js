/**
 * Editra's browser runtime and editor lifecycle.
 *
 * This module resolves built-in plugins, creates the editable surface and UI,
 * coordinates commands and selection state, and owns cleanup. Plugins receive
 * the core instance but must register their cleanup work with it.
 */
(function (global) {
  "use strict";

  const bootstrapScript = document.currentScript;
  const projectBase = new URL("../", bootstrapScript.src);
  const scriptPromises = new Map();
  const runtimeAssetIntegrity = new Map();
  const loaderPolicySymbol = Symbol.for("editra.loaderPolicy");
  let loaderPolicy = global[loaderPolicySymbol] ?? null;
  if (!loaderPolicy && global.trustedTypes?.createPolicy) {
    try {
      loaderPolicy = global.trustedTypes.createPolicy("editra-loader", {
        createScriptURL(value) {
          const url = new URL(String(value), document.baseURI);
          if (url.origin !== global.location.origin) {
            throw new TypeError("Editra blocked a cross-origin runtime script.");
          }
          return url.href;
        },
      });
    } catch {
      loaderPolicy = null;
    }
  }
  global[loaderPolicySymbol] = loaderPolicy;

  // This registry is the single source used to resolve built-in plugin assets.
  // Lazy plugins are downloaded only when their command is first requested.
  const PLUGIN_DEFINITIONS = Object.freeze({
    bold: {
      file: "plugins/bold.js",
      label: "Bold",
      icon: "bold",
      shortcut: "b",
    },
    italic: {
      file: "plugins/italic.js",
      label: "Italic",
      icon: "italic",
      shortcut: "i",
    },
    underline: {
      file: "plugins/underline.js",
      label: "Underline",
      icon: "underline",
      shortcut: "u",
    },
    table: {
      file: "plugins/table.js",
      css: "plugins/table.css",
      label: "Insert table",
      icon: "table",
      command: "insertTable",
      aliases: ["selectTable", "deleteTable"],
      toolbarItems: [
        { name: "table", command: "insertTable", label: "Insert table", icon: "table" },
        { name: "tableBorderColor", command: "setTableBorderColor", label: "Table border color", icon: "borderColor", type: "color", value: "#1f1f1f" },
      ],
      lazy: true,
    },
    image: {
      file: "plugins/image.js",
      css: "plugins/image.css",
      label: "Insert image",
      icon: "image",
      command: "insertImage",
      lazy: true,
    },
    video: {
      file: "plugins/video.js",
      label: "Insert video",
      icon: "video",
      command: "insertVideo",
      lazy: true,
    },
    productivity: {
      file: "plugins/productivity.js",
      label: "Format Painter",
      icon: "formatPainter",
      command: "formatPainter",
      lazy: true,
    },
    export: {
      file: "plugins/export.js",
      label: "Page-fidelity export",
      command: "exportPDF",
      hidden: true,
      lazy: true,
    },
    collaboration: {
      file: "plugins/collaboration.js",
      label: "Track changes",
      icon: "trackChanges",
      command: "trackChanges",
      toolbarItems: [
        {
          name: "trackChanges",
          command: "trackChanges",
          label: "Track changes",
          icon: "trackChanges",
        },
        {
          name: "addComment",
          command: "addComment",
          label: "Add comment",
          icon: "comment",
        },
      ],
      lazy: true,
    },
    formatting: {
      file: "plugins/formatting.js",
      css: "plugins/formatting.css",
      label: "Text color",
      command: "setForeColor",
      // Core text controls are eager so the first toolbar interaction applies
      // synchronously instead of depending on a just-in-time network fetch.
      toolbarItems: [
        { name: "foreColor", command: "setForeColor", label: "Text color", icon: "textColor", type: "color", value: "#25231f" },
        { name: "backgroundColor", command: "setBackgroundColor", aliases: ["backColor"], label: "Background color", icon: "palette", type: "color", value: "#fff2a8" },
        { name: "highlighter", command: "highlightText", label: "Highlighter", icon: "highlighter", type: "color", value: "#fff176" },
        { name: "strikethrough", command: "strikethrough", label: "Strikethrough", icon: "strikethrough" },
        { name: "superscript", command: "superscript", label: "Superscript", icon: "superscript" },
        { name: "subscript", command: "subscript", label: "Subscript", icon: "subscript" },
        { name: "blockQuote", command: "blockQuote", label: "Block quote", icon: "blockQuote" },
        { name: "alignment", command: "setAlignment", label: "Alignment", type: "select", value: "left", options: [["left", "Align left"], ["center", "Align center"], ["right", "Align right"], ["justify", "Justify"]] },
        { name: "lineHeight", command: "setLineHeight", label: "Line height", type: "select", value: "1.5", options: [["1", "1.0"], ["1.15", "1.15"], ["1.5", "1.5"], ["1.85", "1.85"], ["2", "2.0"], ["2.5", "2.5"]] },
      ],
    },
    fonts: {
      file: "plugins/fonts.js",
      label: "Font family",
      command: "setFontFamily",
      toolbarItems: [
        { name: "fontFamily", command: "setFontFamily", label: "Font family", type: "select", value: "Calibri", options: [["Segoe UI", "Segoe UI"], ["Calibri", "Calibri"], ["Arial", "Arial"], ["Helvetica", "Helvetica"], ["Times New Roman", "Times New Roman"], ["Georgia", "Georgia"], ["Garamond", "Garamond"], ["Verdana", "Verdana"], ["Tahoma", "Tahoma"], ["Trebuchet MS", "Trebuchet MS"], ["Courier New", "Courier New"], ["Consolas", "Consolas"], ["Cambria", "Cambria"], ["Candara", "Candara"], ["Century Gothic", "Century Gothic"], ["Franklin Gothic Medium", "Franklin Gothic Medium"], ["Palatino Linotype", "Palatino Linotype"], ["Book Antiqua", "Book Antiqua"], ["Lucida Sans Unicode", "Lucida Sans Unicode"], ["Impact", "Impact"], ["Noto Sans", "Noto Sans"], ["Noto Serif", "Noto Serif"], ["Arial Unicode MS", "Arial Unicode MS"]] },
        { name: "fontSize", command: "setFontSize", label: "Font size", type: "select", value: "15px", options: Array.from({ length: 29 }, (_, index) => [`${index + 8}px`, String(index + 8)]) },
      ],
    },
    languages: {
      file: "plugins/languages.js",
      label: "Document language",
      command: "setLanguage",
      lazy: true,
      toolbarItems: [
        {
          name: "language",
          command: "setLanguage",
          label: "Document language",
          type: "select",
          value: "en",
          options: [
            ["en", "English"],
            ["hi", "Hindi - हिन्दी"],
            ["te", "Telugu - తెలుగు"],
            ["ur", "Urdu - اردو"],
            ["ar", "Arabic - العربية"],
            ["es", "Spanish - Español"],
            ["fr", "French - Français"],
            ["de", "German - Deutsch"],
            ["pt", "Portuguese - Português"],
            ["zh", "Chinese - 中文"],
            ["ja", "Japanese - 日本語"],
            ["ko", "Korean - 한국어"],
          ],
        },
      ],
    },
    headings: {
      file: "plugins/headings.js",
      label: "Heading",
      command: "setHeading",
      toolbarItems: [
        { name: "heading", command: "setHeading", label: "Heading", type: "select", value: "p", options: [["p", "Normal"], ["h1", "Heading 1"], ["h2", "Heading 2"], ["h3", "Heading 3"], ["h4", "Heading 4"], ["h5", "Heading 5"], ["h6", "Heading 6"]] },
      ],
    },
    lists: {
      file: "plugins/lists.js",
      label: "Bullet list",
      command: "bulletList",
      toolbarItems: [
        { name: "bulletList", command: "bulletList", label: "Bullet list", icon: "bulletList" },
        { name: "bulletListStyle", command: "setBulletListStyle", label: "Bullet style", type: "select", value: "disc", options: [["disc", "● Filled circle"], ["circle", "○ Hollow circle"], ["square", "■ Square"], ["dash", "– Dash"], ["arrow", "➜ Arrow"], ["check", "✓ Check"], ["diamond", "◆ Diamond"], ["none", "No marker"]] },
        { name: "numberList", command: "numberList", label: "Number list", icon: "numberList" },
        { name: "numberListStyle", command: "setNumberListStyle", label: "Number style", type: "select", value: "decimal", options: [["decimal", "1, 2, 3"], ["decimal-leading-zero", "01, 02, 03"], ["lower-alpha", "a, b, c"], ["upper-alpha", "A, B, C"], ["lower-roman", "i, ii, iii"], ["upper-roman", "I, II, III"], ["lower-greek", "α, β, γ"], ["arabic-indic", "١, ٢, ٣"]] },
        { name: "multilevelList", command: "multilevelList", label: "Multilevel list", icon: "multilevelList" },
        { name: "todoList", command: "todoList", label: "TODO list", icon: "todoList" },
        { name: "decreaseIndent", command: "decreaseIndent", label: "Decrease indent", icon: "outdent" },
        { name: "increaseIndent", command: "increaseIndent", label: "Increase indent", icon: "indent" },
      ],
    },
    structure: {
      file: "plugins/structure.js",
      label: "Emoji",
      command: "insertEmoji",
      lazy: true,
      toolbarItems: [
        { name: "emoji", command: "insertEmoji", label: "Emoji", icon: "emoji" },
        { name: "specialCharacters", command: "special-characters", label: "Special characters", icon: "specialCharacters" },
        { name: "dateTime", command: "insertDateTime", label: "Insert date and time", icon: "dateTime" },
        { name: "codeBlock", command: "insertCodeBlock", label: "Code block", icon: "codeBlock" },
        { name: "horizontalLine", command: "insertHorizontalLine", label: "Horizontal line", icon: "horizontalLine" },
        { name: "pageBreak", command: "insertPageBreak", label: "Page break", icon: "pageBreak" },
        { name: "toc", command: "insertTableOfContents", label: "Table of contents", icon: "toc" },
      ],
    },
    codes: {
      file: "plugins/codes.js",
      label: "Barcode and QR code",
      command: "insertBarcode",
      lazy: true,
      toolbarItems: [
        { name: "insertBarcode", command: "insertBarcode", label: "Barcode", icon: "barcode" },
        { name: "insertQrCode", command: "insertQrCode", label: "QR code", icon: "qrCode" },
      ],
    },
    pagination: {
      file: "plugins/pagination.js",
      label: "Pagination",
      command: "toggleKeepTogether",
      toolbarItems: [
        { name: "keepTogether", command: "toggleKeepTogether", label: "Keep block together", icon: "keepTogether" },
        { name: "keepWithNext", command: "keepWithNext", label: "Keep with next", icon: "keepWithNext" },
        { name: "paginationPageBreak", command: "InsertPageBreak", label: "Insert page break", icon: "pageBreak" },
      ],
    },
    codeview: {
      file: "plugins/codeview.js",
      label: "HTML code view",
      icon: "codeView",
      command: "toggleCodeView",
      lazy: true,
    },
    paste: {
      file: "plugins/paste.js",
      label: "Paste handling",
      hidden: true,
    },
    uiConfig: {
      file: "plugins/ui-config.js",
      label: "UI configuration",
      hidden: true,
    },
    theme: {
      file: "plugins/theme.js",
      label: "Theme",
      command: "toggleTheme",
      aliases: ["toggle-theme", "setTheme"],
      hidden: true,
    },
    shortcuts: {
      file: "plugins/shortcuts.js",
      label: "Keyboard shortcuts",
      hidden: true,
    },
    ruler: {
      file: "plugins/ruler.js",
      label: "Document ruler",
      command: "toggleRuler",
      hidden: true,
      lazy: true,
    },
    headerfooter: {
      file: "plugins/headerfooter.js",
      label: "Header and footer",
      command: "insertHeader",
      aliases: ["insertFooter", "removeHeader", "removeFooter"],
      hidden: true,
    },
    pagesize: {
      file: "plugins/pagesize.js",
      label: "Page size",
      command: "setPageSize",
      aliases: ["setOrientation", "setCustomPageSize", "printContentOnly"],
      hidden: true,
      lazy: true,
      toolbarItems: [
        { name: "pageSize", command: "setPageSize", label: "Page size", type: "select", value: "Letter", options: [["A3", "A3"], ["A4", "A4"], ["A5", "A5"], ["B4", "B4"], ["B5", "B5"], ["Letter", "Letter"], ["Legal", "Legal"], ["Executive", "Executive"], ["Tabloid", "Tabloid"], ["Ledger", "Ledger"], ["Statement", "Statement"], ["Folio", "Folio"], ["Quarto", "Quarto"], ["10x14", "10 × 14"], ["C5 Envelope", "C5 Envelope"]] },
        { name: "orientation", command: "setOrientation", label: "Orientation", type: "select", value: "portrait", options: [["portrait", "Portrait"], ["landscape", "Landscape"]] },
      ],
    },
    margins: {
      file: "plugins/margins.js",
      label: "Page margins",
      command: "setMargin",
      hidden: true,
      lazy: true,
      toolbarItems: [
        { name: "margins", command: "setMargin", label: "Margins", type: "select", value: "normal", options: [["normal", "Normal"], ["narrow", "Narrow"], ["moderate", "Moderate"], ["wide", "Wide"]] },
      ],
    },
    ecosystem: {
      file: "plugins/ecosystem.js",
      label: "Plugin ecosystem",
      command: "installCommunityPlugin",
      aliases: [
        "uninstallCommunityPlugin",
        "getInstalledCommunityPlugins",
        "checkCommunityPluginUpdates",
      ],
      hidden: true,
      lazy: true,
    },
  });

  const DEFAULT_PLUGINS = Object.freeze(Object.keys(PLUGIN_DEFINITIONS));
  const PLUGIN_COMMANDS = Object.freeze({
    "export-pdf": "export",
    "export-word": "export",
    "import-word": "export",
    insertTable: "table",
    mergeCells: "table",
    splitCell: "table",
    addRow: "table",
    deleteRow: "table",
    addColumn: "table",
    deleteColumn: "table",
    setTableBorder: "table",
    setTableBorderColor: "table",
    setCellBackground: "table",
    setTableAlignment: "table",
    selectTable: "table",
    selectRow: "table",
    selectColumn: "table",
    clearCell: "table",
    setHeaderRow: "table",
    setRepeatRow: "table",
    removeRepeatRow: "table",
    setTablePresentation: "table",
    deleteTable: "table",
    tableStressTest: "table",
    insertImage: "image",
    insertVideo: "video",
    mediaStressTest: "image",
    findReplace: "productivity",
    formatPainter: "productivity",
    insertMergeField: "productivity",
    previewMergeFields: "productivity",
    exportPDF: "export",
    exportWord: "export",
    exportDOCX: "export",
    exportHTML: "export",
    exportDocument: "export",
    exportStressTest: "export",
    exportMarkdown: "productivity",
    importWord: "productivity",
    importHTML: "productivity",
    productivityStressTest: "productivity",
    trackChanges: "collaboration",
    addComment: "collaboration",
    showComments: "collaboration",
    replyComment: "collaboration",
    resolveComment: "collaboration",
    viewRevisionHistory: "collaboration",
    restoreRevision: "collaboration",
    connectCollaboration: "collaboration",
    disconnectCollaboration: "collaboration",
    collaborationStressTest: "collaboration",
    acceptAllChanges: "collaboration",
    rejectAllChanges: "collaboration",
    setFontFamily: "fonts",
    setFontSize: "fonts",
    fontsStressTest: "fonts",
    setLanguage: "languages",
    getLanguages: "languages",
    setForeColor: "formatting",
    setBackgroundColor: "formatting",
    highlightText: "formatting",
    setHeading: "headings",
    applyHeading: "headings",
    headingsStressTest: "headings",
    strikethrough: "formatting",
    superscript: "formatting",
    subscript: "formatting",
    blockQuote: "formatting",
    setAlignment: "formatting",
    setLineHeight: "formatting",
    formattingStressTest: "formatting",
    bulletList: "lists",
    numberList: "lists",
    setBulletListStyle: "lists",
    setNumberListStyle: "lists",
    multilevelList: "lists",
    todoList: "lists",
    increaseIndent: "lists",
    decreaseIndent: "lists",
    listsStressTest: "lists",
    insertEmoji: "structure",
    "special-characters": "structure",
    insertDateTime: "structure",
    insertBarcode: "codes",
    insertQrCode: "codes",
    insertPageBreak: "structure",
    insertHorizontalLine: "structure",
    insertTableOfContents: "structure",
    updateTableOfContents: "structure",
    insertCodeBlock: "structure",
    setCodeBlockBackground: "structure",
    structureStressTest: "structure",
    setPaginationRules: "pagination",
    toggleKeepTogether: "pagination",
    setKeepTogether: "pagination",
    setListItemSplitting: "pagination",
    setTablePagination: "pagination",
    setCodeBlockSplitting: "pagination",
    KeepWithNext: "pagination",
    keepWithNext: "pagination",
    InsertPageBreak: "pagination",
    reflowPagination: "pagination",
    paginationStressTest: "pagination",
    toggleCodeView: "codeview",
    codeViewStressTest: "codeview",
    pasteHTML: "paste",
    sanitizeHTML: "paste",
    setUIConfig: "uiConfig",
    showMenuBar: "uiConfig",
    hideMenuBar: "uiConfig",
    toggleRuler: "ruler",
    setRulerMargins: "ruler",
    setIndent: "ruler",
    setTabStop: "ruler",
    removeTabStop: "ruler",
    rulerStressTest: "ruler",
    insertHeader: "headerfooter",
    insertFooter: "headerfooter",
    removeHeader: "headerfooter",
    removeFooter: "headerfooter",
    headerFooterStressTest: "headerfooter",
    setPageSize: "pagesize",
    setOrientation: "pagesize",
    setCustomPageSize: "pagesize",
    getPageSizes: "pagesize",
    printContentOnly: "pagesize",
    pageSizeStressTest: "pagesize",
    setMargin: "margins",
    getMargins: "margins",
    marginsStressTest: "margins",
    toggleTheme: "theme",
    "toggle-theme": "theme",
    setTheme: "theme",
    getTheme: "theme",
    installCommunityPlugin: "ecosystem",
    uninstallCommunityPlugin: "ecosystem",
    getInstalledCommunityPlugins: "ecosystem",
    checkCommunityPluginUpdates: "ecosystem",
  });
  const SYSTEM_PLUGINS = Object.freeze([
    "paste",
    "uiConfig",
    "theme",
    "shortcuts",
    "ecosystem",
  ]);

  // Only the registry chooses identity and assets. Scripts may supply UI metadata.
  function builtinDefinition(name, action) {
    const base = PLUGIN_DEFINITIONS[name];
    const metadata = action?.plugin ?? {};
    const validName = value => typeof value === "string" && value.trim().length > 0;
    const invalid = field => {
      throw new TypeError(`Invalid Editra plugin "${name}": ${field}.`);
    };
    if (action != null && typeof action !== "function") invalid("expected an action function");
    if (typeof metadata !== "object" || Array.isArray(metadata)) invalid("expected metadata object");
    if (metadata.name !== undefined && metadata.name !== name) invalid("mismatched metadata name");
    for (const hook of ["install", "hydrate"]) {
      if (action?.[hook] != null && typeof action[hook] !== "function") invalid(hook);
    }
    const plugin = { ...base, ...metadata, name, action, file: base.file, css: base.css, lazy: base.lazy };
    if (!validName(plugin.label) || (plugin.command != null && !validName(plugin.command))) invalid("label or command");
    const copyAliases = aliases => {
      if (!Array.isArray(aliases) || !aliases.every(validName)) invalid("aliases");
      return [...aliases];
    };
    if (plugin.toolbarItems != null) {
      if (!Array.isArray(plugin.toolbarItems)) invalid("toolbarItems");
      plugin.toolbarItems = plugin.toolbarItems.map(item => {
        if (!validName(item?.name) || (item.command != null && !validName(item.command))) invalid("toolbar item");
        const copy = { ...item };
        if (item.aliases != null) copy.aliases = copyAliases(item.aliases);
        if (item.options != null) {
          if (!Array.isArray(item.options) || !item.options.every(Array.isArray)) invalid("toolbar options");
          copy.options = item.options.map(option => [...option]);
        }
        return copy;
      });
    }
    if (plugin.aliases != null) plugin.aliases = copyAliases(plugin.aliases);
    return plugin;
  }

  function runtimeAsset(relativePath, securityConfig, kind) {
    const url = new URL(relativePath, projectBase);
    const allowedOrigins =
      securityConfig?.allowedPluginOrigins ?? [global.location.origin];
    if (!allowedOrigins.includes(url.origin)) {
      throw new TypeError(`Editra blocked ${kind} origin: ${url.origin}`);
    }
    const integrity = securityConfig?.pluginIntegrity?.[relativePath] || "";
    if (securityConfig?.requirePluginIntegrity && !integrity) {
      throw new TypeError(
        `Editra requires an integrity hash for ${relativePath}.`,
      );
    }
    return { url, integrity };
  }

  function cachedRuntimeAsset(key, integrity, securityConfig) {
    if (!scriptPromises.has(key)) return null;
    if (
      securityConfig?.requirePluginIntegrity &&
      runtimeAssetIntegrity.get(key) !== integrity
    ) {
      return Promise.reject(
        new TypeError(
          `Editra regulated mode cannot reuse an unverified ${key.replace(/^style:/, "")} asset.`,
        ),
      );
    }
    return scriptPromises.get(key);
  }

  function loadScript(relativePath, securityConfig = null) {
    let asset;
    try {
      asset = runtimeAsset(relativePath, securityConfig, "plugin");
    } catch (error) {
      return Promise.reject(error);
    }
    const cached = cachedRuntimeAsset(
      relativePath,
      asset.integrity,
      securityConfig,
    );
    if (cached) return cached;

    const promise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = loaderPolicy?.createScriptURL
        ? loaderPolicy.createScriptURL(asset.url.href)
        : asset.url.href;
      if (asset.integrity) {
        script.integrity = asset.integrity;
        script.crossOrigin = "anonymous";
      }
      if (securityConfig?.pluginNonce) {
        script.nonce = securityConfig.pluginNonce;
      }
      script.async = true;
      script.addEventListener("load", resolve, { once: true });
      script.addEventListener(
        "error",
        () => reject(new Error(`Unable to load Editra module: ${relativePath}`)),
        { once: true },
      );
      document.head.append(script);
    });

    scriptPromises.set(relativePath, promise);
    runtimeAssetIntegrity.set(relativePath, asset.integrity);
    return promise;
  }

  function loadStyle(relativePath, securityConfig = null) {
    const key = `style:${relativePath}`;
    let asset;
    try {
      asset = runtimeAsset(relativePath, securityConfig, "plugin style");
    } catch (error) {
      return Promise.reject(error);
    }
    const cached = cachedRuntimeAsset(key, asset.integrity, securityConfig);
    if (cached) return cached;
    const promise = new Promise((resolve, reject) => {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = asset.url.href;
      if (asset.integrity) {
        link.integrity = asset.integrity;
        link.crossOrigin = "anonymous";
      }
      link.addEventListener("load", resolve, { once: true });
      link.addEventListener(
        "error",
        () => reject(new Error(`Unable to load Editra style: ${relativePath}`)),
        { once: true },
      );
      document.head.append(link);
    });
    scriptPromises.set(key, promise);
    runtimeAssetIntegrity.set(key, asset.integrity);
    return promise;
  }

/**
 * Owns one Editra editor instance and its browser resources.
 *
 * Use {@link EditraCore.init} instead of calling the constructor directly. The
 * initializer loads required assets, normalizes configuration, and guarantees
 * that a host element has at most one live editor instance.
 */
class EditraCore {
  /**
   * Converts a user supplied theme name to the canonical public value.
   *
   * @param {unknown} value Theme name supplied by the host application.
   * @returns {"Word"|"Classic"} The normalized theme name.
   * @throws {RangeError} When the theme is not supported.
   */
  static normalizeTheme(value) {
    const name = String(value ?? "Word").trim().toLowerCase();
    if (name === "word") return "Word";
    if (name === "classic") return "Classic";
    throw new RangeError(
      `Unknown Editra theme: ${String(value)}. Use "Word" or "Classic".`,
    );
  }

  /**
   * Resolves the element that becomes contenteditable.
   *
   * A div is edited in place. A textarea stays as the form control while a
   * separate editable surface is inserted beside it and synchronized.
   *
   * @param {HTMLElement} host Original div or textarea selected by the caller.
   * @returns {object} Surface elements and the initial HTML value.
   */
  static createEditorSurface(host) {
    if (!(host instanceof HTMLTextAreaElement)) {
      return { editor: host, host, initialHTML: host.innerHTML };
    }

    const editor = document.createElement("div");
    editor.className = "editra-textarea-surface";
    editor.dataset.editraContainer = "textarea";
    host.after(editor);
    const originalState = {
      hidden: host.hidden,
      display: host.style.display,
    };
    host.hidden = true;
    host.style.display = "none";
    return {
      editor,
      host,
      initialHTML: host.value,
      textareaState: originalState,
    };
  }

  /**
   * Creates or reuses an editor for the configured host element.
   *
   * Assets are loaded before construction so plugins never run against a
   * partially initialized editor. Configuration-driven commands are applied
   * after construction in the same order a user would apply them from the UI.
   *
   * @param {object} [config={}] Editor configuration including `selector`.
   * @returns {Promise<EditraCore>} The ready editor instance.
   * @throws {TypeError} When configuration or the target element is invalid.
   */
  static async init(config = {}) {
    if (!config || typeof config !== "object" || Array.isArray(config)) {
      throw new TypeError("Editra.init requires a configuration object.");
    }
    if (
      config.communityPlugins !== undefined &&
      !Array.isArray(config.communityPlugins)
    ) {
      throw new TypeError("communityPlugins must be an array of manifests.");
    }

    const selector = config.selector;
    const host =
      typeof selector === "string"
        ? document.querySelector(selector)
        : selector;

    if (!(host instanceof HTMLElement)) {
      throw new TypeError(
        `Editra could not find an editor for selector: ${String(selector)}`,
      );
    }

    if (host.editraInstance && !host.editraInstance.destroyed) {
      return host.editraInstance;
    }

    const regulatedRequested =
      config.regulated === true ||
      String(config.security?.profile ?? "").trim().toLowerCase() ===
        "regulated";
    const bootstrapSecurity = regulatedRequested
      ? {
          allowedPluginOrigins: [global.location.origin],
          requirePluginIntegrity: true,
          pluginIntegrity: config.security?.pluginIntegrity ?? {},
          pluginNonce: config.security?.pluginNonce ?? "",
        }
      : null;
    await loadScript("vendor/purify.min.js", bootstrapSecurity);
    await loadScript("core/security.js", bootstrapSecurity);
    if (typeof global.EditraSecurity !== "function") {
      throw new Error("Editra security runtime failed to initialize.");
    }
    const securityConfig = global.EditraSecurity.config(config);
    const effectiveConfig = securityConfig.regulated
      ? { ...config, regulated: true }
      : config;
    const pluginNames = EditraCore.resolvePluginNames(effectiveConfig);
    const eagerPluginNames = pluginNames.filter(
      (name) => !PLUGIN_DEFINITIONS[name].lazy,
    );
    await Promise.all([
      loadScript("core/document-schema.js", securityConfig),
      loadScript("ui/toolbar.js", securityConfig),
      loadScript("ui/menubar.js", securityConfig),
      ...pluginNames
        .map((name) => PLUGIN_DEFINITIONS[name].css)
        .filter(Boolean)
        .map((file) => loadStyle(file, securityConfig)),
      ...eagerPluginNames.map((name) =>
        loadScript(PLUGIN_DEFINITIONS[name].file, securityConfig),
      ),
    ]);

    const missing = eagerPluginNames.filter(
      (name) => typeof global.EditraPlugins?.[name] !== "function",
    );
    if (missing.length) {
      throw new Error(`Plugin registration failed: ${missing.join(", ")}`);
    }

    const plugins = pluginNames.map(name =>
      // A regulated editor must verify cached lazy assets through loadScript.
      builtinDefinition(name, PLUGIN_DEFINITIONS[name].lazy && securityConfig.requirePluginIntegrity
        ? null : global.EditraPlugins?.[name] ?? null),
    ).filter(plugin => !plugin.disabled);

    const surface = EditraCore.createEditorSurface(host);
    let instance;
    try {
      instance = new EditraCore(surface.editor, {
        ...effectiveConfig,
        theme: EditraCore.normalizeTheme(effectiveConfig.theme),
        plugins,
      }, surface);
      host.editraInstance = instance;
      surface.editor.editraInstance = instance;
      await Promise.all(instance.pluginLoads.values());
      await EditraCore.#configurePlugins(instance, config);
      return instance;
    } catch (error) {
      if (instance) error = instance.#startupFailure(error);
      if (host instanceof HTMLTextAreaElement) {
        surface.editor.remove();
        host.value = surface.initialHTML;
        host.hidden = surface.textareaState.hidden;
        host.style.display = surface.textareaState.display;
      }
      throw error;
    }
  }

  static async #configurePlugins(instance, config) {
    const wordTheme = instance.options.theme === "Word";
    if (wordTheme) {
      await instance.ensurePlugin("pagesize");
      await instance.executeCommand("setPageSize", {
        size: config.pageSize ?? instance.options.pageSize,
        orientation: config.orientation ?? instance.options.orientation,
      });
    } else if (
      config.editorWidth !== undefined ||
      config.editorHeight !== undefined
    ) {
      await instance.ensurePlugin("pagesize");
      await instance.executeCommand("setCustomPageSize", {
        width: config.editorWidth ?? instance.options.editorWidth,
        height: config.editorHeight ?? instance.options.editorHeight,
        orientation: config.orientation,
      });
    } else if (
      config.pageSize !== undefined ||
      config.orientation !== undefined
    ) {
      await instance.ensurePlugin("pagesize");
      await instance.executeCommand("setPageSize", {
        size: config.pageSize ?? instance.options.pageSize,
        orientation: config.orientation ?? instance.options.orientation,
      });
    }
    if (config.margins !== undefined) {
      await instance.ensurePlugin("margins");
      await instance.executeCommand("setMargin", config.margins);
    }
    if (config.header !== undefined) {
      await instance.ensurePlugin("headerfooter");
      await instance.executeCommand("insertHeader", config.header);
    }
    if (config.footer !== undefined) {
      await instance.ensurePlugin("headerfooter");
      await instance.executeCommand("insertFooter", config.footer);
    }
    if (config.pagination !== undefined) {
      await instance.ensurePlugin("pagination");
      await instance.executeCommand(
        "setPaginationRules",
        config.pagination,
      );
    }
    if (config.collaboration && instance.plugins.has("collaboration")) {
      await instance.ensurePlugin("collaboration");
      await instance.executeCommand(
        "connectCollaboration",
        config.collaboration,
      );
    }
    if (Array.isArray(config.communityPlugins)) {
      for (const manifest of config.communityPlugins) {
        await instance.installCommunityPlugin(manifest);
      }
    }
  }

  /** Measures initialization, rendering, input, history, and cleanup on a large document. */
  static async stressTest({ paragraphs = 10000 } = {}) {
    const host = document.createElement("div");
    host.style.cssText =
      "position:fixed;left:-100000px;top:0;width:900px;visibility:hidden";
    document.body.append(host);

    const startedAt = performance.now();
    const instance = await EditraCore.init({
      selector: host,
      plugins: ["bold", "italic", "underline"],
      toolbar: "bold italic underline | undo redo",
    });
    const initializedAt = performance.now();
    instance.options.editorHeight = "1000000px";
    instance.toolbar.workspace.style.setProperty(
      "--editra-page-height",
      instance.options.editorHeight,
    );
    const html = Array.from(
      { length: paragraphs },
      (_, index) =>
        `<p>Stress paragraph ${index + 1}: Editra large-document rendering sample.</p>`,
    ).join("");

    instance.setHTML(html);
    await new Promise((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(resolve)),
    );
    const renderedAt = performance.now();

    instance.editor.dispatchEvent(new InputEvent("input", { bubbles: true }));
    await new Promise((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(resolve)),
    );
    const inputSettledAt = performance.now();

    const result = {
      paragraphs,
      htmlBytes: new Blob([html]).size,
      initializationMs: Math.round(initializedAt - startedAt),
      renderMs: Math.round(renderedAt - initializedAt),
      inputFrameMs: Math.round(inputSettledAt - renderedAt),
      historySnapshots: instance.history.length,
    };

    instance.destroy();
    host.remove();
    return result;
  }

  /**
   * Resolves explicit, inferred, and required system plugins without duplicates.
   *
   * @param {object} options Normalized editor options.
   * @returns {string[]} Plugin names in load order.
   */
  static resolvePluginNames(options) {
    if (options.plugins !== undefined && !Array.isArray(options.plugins)) {
      throw new TypeError("plugins must be an array.");
    }

    const explicitPlugins =
      Array.isArray(options.plugins) && options.plugins.length
        ? options.plugins
        : null;
    let requested = explicitPlugins ?? DEFAULT_PLUGINS;
    const hasCustomToolbar =
      typeof options.toolbar === "string" && options.toolbar.trim();
    const hasCustomMenu = options.menu && typeof options.menu === "object";
    // A custom toolbar only limits plugins when the menu is hidden. When the
    // default menu is visible it still exposes Header, Headings, fonts, and the
    // other standard tools, so their plugins must remain available.
    if (
      !explicitPlugins &&
      (hasCustomMenu || (hasCustomToolbar && options.showMenuBar === false))
    ) {
      const normalize = (value) =>
        String(value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
      const requestedTokens = new Set();
      String(options.toolbar ?? "")
        .split(/[\s|]+/)
        .filter(Boolean)
        .forEach((token) => requestedTokens.add(normalize(token)));
      Object.entries(options.menu ?? {}).forEach(([menu, items]) => {
        requestedTokens.add(normalize(menu));
        (Array.isArray(items) ? items : []).forEach((item) =>
          requestedTokens.add(normalize(item?.command ?? item?.label ?? item)),
        );
      });
      requested = DEFAULT_PLUGINS.filter((name) => {
        const definition = PLUGIN_DEFINITIONS[name];
        const tokens = [
          name,
          definition.label,
          definition.command,
          ...(definition.aliases ?? []),
          ...(definition.toolbarItems ?? []).flatMap((control) => [
            control.name,
            control.label,
            control.command,
            ...(control.aliases ?? []),
          ]),
        ]
          .filter(Boolean)
          .map(normalize);
        return tokens.some((token) => requestedTokens.has(token));
      });
    }
    const configuredPlugins = [];
    const wordTheme = String(options.theme ?? "Word").toLowerCase() === "word";
    if (
      wordTheme ||
      options.pageSize !== undefined ||
      options.orientation !== undefined ||
      options.editorWidth !== undefined ||
      options.editorHeight !== undefined
    ) {
      configuredPlugins.push("pagesize");
    }
    if (options.margins !== undefined) {
      configuredPlugins.push("margins", "ruler");
    }
    if (options.header !== undefined || options.footer !== undefined) {
      configuredPlugins.push("headerfooter");
    }
    if (options.pagination !== undefined) {
      configuredPlugins.push("pagination");
    }
    requested = [...requested, ...SYSTEM_PLUGINS, ...configuredPlugins];
    const disabled = new Set(options.disabledPlugins ?? []);

    if (!Array.isArray(requested) || !Array.isArray(options.disabledPlugins ?? [])) {
      throw new TypeError("plugins and disabledPlugins must be arrays.");
    }

    const uniqueNames = [...new Set(requested)].filter(
      (name) => !disabled.has(name) || (wordTheme && name === "pagesize"),
    );
    const unknown = uniqueNames.filter(
      (name) => typeof name !== "string" || !Object.hasOwn(PLUGIN_DEFINITIONS, name),
    );

    if (unknown.length) {
      throw new RangeError(`Unknown Editra plugin(s): ${unknown.join(", ")}`);
    }

    return uniqueNames;
  }

  /**
   * Builds one editor after its required scripts and styles have loaded.
   *
   * @param {HTMLElement} editor Element that becomes the editable surface.
   * @param {object} options Normalized options with resolved plugin definitions.
   * @param {object} [surface={}] Original host and textarea restoration state.
   */
  constructor(editor, options, surface = {}) {
    this.editor = editor;
    this.host = surface.host ?? editor;
    this.textareaState = surface.textareaState ?? null;
    const editorHeightFixed =
      options.theme === "Classic" &&
      (options.editorHeightFixed ??
        Object.prototype.hasOwnProperty.call(options, "editorHeight"));
    this.options = {
      historyLimit: 100,
      historyByteLimit: 20 * 1024 * 1024,
      onChange: null,
      onStateChange: null,
      onCommand: null,
      onPaste: null,
      onFocus: null,
      onBlur: null,
      onMenuToggle: null,
      onToolbarBuild: null,
      onRulerAdjust: null,
      onPageChange: null,
      onThemeToggle: null,
      onLanguageChange: null,
      onSecurityViolation: null,
      sanitizePaste: true,
      showMenuBar: true,
      menu: null,
      editorWidth: "8.5in",
      editorHeight: "11in",
      editorHeightFixed,
      pageSize: "Letter",
      orientation: "portrait",
      colorScheme: "light",
      margins: { top: 72, right: 72, bottom: 72, left: 72 },
      printContentOnly: false,
      pagination: {
        keepParagraphsTogether: false,
        keepListItemsTogether: false,
        allowRowSplitting: true,
        keepRowsTogether: false,
        keepTableTogether: false,
        keepCodeBlocksTogether: true,
        repeatTableHeader: true,
      },
      requestUrl: null,
      language: "en",
      direction: "auto",
      translations: {},
      security: {},
      ...options,
    };
    if (
      this.options.placeholder === undefined &&
      this.host instanceof HTMLTextAreaElement &&
      this.host.placeholder
    ) {
      this.options.placeholder = this.host.placeholder;
    }
    this.plugins = new Map(
      options.plugins.map((plugin) => [plugin.name, plugin]),
    );
    this.commands = new Map();
    this.cleanups = new Set();
    this.pluginLoads = new Map();
    this.selection = null;
    this.rangeBoundaries = new WeakMap();
    this.history = [];
    this.historySelections = [];
    this.typingGroup = null;
    this.historyBytes = 0;
    this.historyIndex = -1;
    this.frameId = null;
    this.nativeCommandActive = false;
    this.pendingTasks = new Map();
    this.pendingCode = null;
    this.state = Object.create(null);
    this.activeResizeCleanup = null;
    this.activeObjectDragCleanup = null;
    this.objectUrls = new Map();
    this.mediaObserver = null;
    this.pageResizeObserver = null;
    this.pageGuideSignature = "";
    this.destroyed = false;
    this.activeResizeFrame = null;
    this.selectedObject = null;
    this.draggedObject = null;
    this.objectDropTarget = null;
    this.objectDragGhost = null;
    this.security = new global.EditraSecurity(this, this.options);
    if (typeof global.EditraDocumentSchema !== "function") {
      throw new Error("Editra structured document runtime failed to initialize.");
    }
    this.documentSchema = new global.EditraDocumentSchema(this);
    if (this.security.config.regulated) {
      this.options.regulated = true;
      this.options.sanitizePaste = true;
    }
    this.editor.innerHTML = this.security.trustedHTML(
      surface.initialHTML ?? this.editor.innerHTML,
      "initial content",
    );
    this.documentSchema.contract.normalizeDOM(this.editor);

    this.handleBeforeInput = this.handleBeforeInput.bind(this);
    this.handleInput = this.handleInput.bind(this);
    this.handlePaste = this.handlePaste.bind(this);
    this.handleKeydown = this.handleKeydown.bind(this);
    this.handleEditorClick = this.handleEditorClick.bind(this);
    this.handleSelectionChange = this.handleSelectionChange.bind(this);
    this.handleResizePointerDown = this.handleResizePointerDown.bind(this);
    this.handleObjectDragStart = this.handleObjectDragStart.bind(this);
    this.handleObjectDragOver = this.handleObjectDragOver.bind(this);
    this.handleObjectDrop = this.handleObjectDrop.bind(this);
    this.handleObjectDragEnd = this.handleObjectDragEnd.bind(this);
    this.handleFocus = this.handleFocus.bind(this);
    this.handleBlur = this.handleBlur.bind(this);
    this.handleFormReset = this.handleFormReset.bind(this);

    this.configureSurface();
    this.registerBuiltInCommands();
    this.toolbar = new global.EditraToolbar(
      this,
      [...this.plugins.values()],
      this.options.toolbar,
    );
    this.toolbar.card.classList.add(
      `editra-theme-${this.options.theme.toLowerCase()}`,
    );
    this.liveRegion = document.createElement("div");
    this.liveRegion.className = "editra-sr-only";
    this.liveRegion.dataset.editraUi = "true";
    this.liveRegion.setAttribute("role", "status");
    this.liveRegion.setAttribute("aria-live", "polite");
    this.liveRegion.setAttribute("aria-atomic", "true");
    this.toolbar.card.prepend(this.liveRegion);
    this.configurePageLayout();
    this.menubar =
      this.options.showMenuBar === false
        ? null
        : new global.EditraMenuBar(
            this,
            this.toolbar.card,
            this.options.menu,
          );
    if (this.options.showMenuBar === false) {
      this.notifyUI("menuToggle", {
        visible: false,
        reason: "configuration",
      });
    }
    try {
      this.bindEvents();
      this.plugins.forEach(plugin => {
        if (plugin.action) this.#installPlugin(plugin);
      });
      this.rehydrate();
      this.recordHistory(true);
      this.emitState();
      this.emitChange();
    } catch (error) {
      throw this.#startupFailure(error);
    }
  }

  #startupFailure(error) {
    try {
      this.destroy();
      return error;
    } catch (cleanup) {
      return new AggregateError([error, cleanup], "Editra initialization and cleanup failed", { cause: error });
    }
  }

  /** Applies contenteditable, accessibility, language, and theme attributes. */
  configureSurface() {
    this.editor.setAttribute("contenteditable", "true");
    this.editor.classList.add("editra-editor");
    this.editor.dataset.editraTheme = this.options.theme;
    this.editor.dataset.editraSecurityProfile = this.security.config.profile;
    this.editor.setAttribute("role", "textbox");
    this.editor.setAttribute("aria-multiline", "true");
    this.editor.setAttribute("aria-label", this.options.label ?? "Document editor");
    this.editor.setAttribute("lang", this.options.language);
    this.editor.setAttribute(
      "dir",
      this.options.direction === "auto"
        ? "auto"
        : this.options.direction === "rtl"
          ? "rtl"
          : "ltr",
    );
    this.editor.setAttribute(
      "data-placeholder",
      this.options.placeholder ?? "Start writing something remarkable…",
    );
    this.editor.spellcheck = this.options.spellcheck ?? true;
  }

  /** Creates page-layout observers and synchronizes page metrics with the UI. */
  configurePageLayout() {
    const workspace = this.toolbar.workspace;
    if (!workspace) return;
    this.options.editorWidth = this.validEditorDimension(
      this.options.editorWidth,
      "8.5in",
    );
    this.options.editorHeight = this.validEditorDimension(
      this.options.editorHeight,
      "11in",
    );
    workspace.style.setProperty(
      "--editra-page-width",
      this.options.editorWidth,
    );
    workspace.style.setProperty(
      "--editra-page-height",
      this.options.editorHeight,
    );
    this.applyPageMargins(this.options.margins, false);
    this.state.editorWidth = this.options.editorWidth;
    this.state.editorHeight = this.options.editorHeight;
    this.pageGuides = document.createElement("div");
    this.pageGuides.className = "editra-page-guides";
    this.pageGuides.dataset.editraUi = "true";
    this.pageGuides.setAttribute("aria-hidden", "true");
    workspace.prepend(this.pageGuides);
    if (typeof ResizeObserver === "function") {
      this.pageResizeObserver = new ResizeObserver(() =>
        this.scheduleUpdate("page-layout", () => this.refreshPageLayout()),
      );
      this.pageResizeObserver.observe(this.editor);
    }
    this.refreshPageLayout();
  }

  /** Returns a safe CSS dimension or a known fallback. */
  validEditorDimension(value, fallback) {
    const dimension =
      typeof value === "number" && Number.isFinite(value)
        ? `${value}px`
        : String(value ?? "").trim();
    return globalThis.CSS?.supports?.("width", dimension)
      ? dimension
      : fallback;
  }

  /** Converts a CSS dimension into measured browser pixels. */
  resolveEditorPixels(value, fallback) {
    const probe = document.createElement("span");
    probe.style.cssText =
      "position:absolute;visibility:hidden;pointer-events:none";
    probe.style.height = this.validEditorDimension(value, fallback);
    this.toolbar.workspace.append(probe);
    const pixels = probe.getBoundingClientRect().height;
    probe.remove();
    return pixels || Number.parseFloat(fallback);
  }

  /** Measures the lowest visible document edge while ignoring editor-only UI. */
  measureDocumentContentHeight() {
    const editorRect = this.editor.getBoundingClientRect();
    const editorStyle = getComputedStyle(this.editor);
    const paddingTop = Number.parseFloat(editorStyle.paddingTop) || 0;
    const paddingBottom = Number.parseFloat(editorStyle.paddingBottom) || 0;
    let bottom = paddingTop;

    [...this.editor.childNodes].forEach((node) => {
      if (node.nodeType === Node.ELEMENT_NODE) {
        if (node.hidden || node.matches("[data-editra-document-part]")) return;
        const rect = node.getBoundingClientRect();
        if (!rect.width && !rect.height) return;
        const marginBottom = Number.parseFloat(getComputedStyle(node).marginBottom) || 0;
        bottom = Math.max(
          bottom,
          rect.bottom - editorRect.top + this.editor.scrollTop + marginBottom,
        );
        return;
      }
      if (node.nodeType === Node.TEXT_NODE && node.nodeValue?.trim()) {
        const range = document.createRange();
        range.selectNodeContents(node);
        const rect = range.getBoundingClientRect();
        bottom = Math.max(
          bottom,
          rect.bottom - editorRect.top + this.editor.scrollTop,
        );
      }
    });

    return Math.ceil(bottom + paddingBottom);
  }

  /** Recalculates page count, page guides, and page-change notifications. */
  refreshPageLayout() {
    if (this.destroyed || !this.pageGuides?.isConnected) return;
    const importedPages = [
      ...this.editor.querySelectorAll(
        ":scope > section[data-editra-imported-document='docx']",
      ),
    ];
    if (importedPages.length) {
      this.syncImportedDocumentLayout();
      return;
    }
    const pageHeight = this.resolveEditorPixels(
      this.options.editorHeight,
      "1056px",
    );
    const explicitBreaks =
      this.editor.querySelectorAll(".editra-page-break").length;
    const explicitPages = explicitBreaks + 1;
    const classic = this.options.theme === "Classic";
    const contentHeight = classic
      ? Math.max(pageHeight, this.editor.scrollHeight)
      : Math.max(pageHeight, this.measureDocumentContentHeight());
    const pageCount = classic
      ? (explicitBreaks ? explicitPages : null)
      : Math.max(explicitPages, Math.ceil(contentHeight / pageHeight));
    if (!classic) {
      const surfaceHeight = `${pageCount * pageHeight}px`;
      if (this.editor.style.minHeight !== surfaceHeight) {
        this.editor.style.minHeight = surfaceHeight;
      }
    }
    const signature = `${pageCount}:${pageHeight.toFixed(3)}:${this.options.editorWidth}`;
    if (signature === this.pageGuideSignature) return;
    const previousSignature = this.pageGuideSignature;
    this.pageGuideSignature = signature;
    const fragment = document.createDocumentFragment();
    for (let page = 0; page < (pageCount ?? 0); page += 1) {
      const guide = document.createElement("div");
      guide.className = "editra-page-guide";
      guide.style.top = `${page * pageHeight}px`;
      guide.style.height = `${pageHeight}px`;
      const label = document.createElement("span");
      label.textContent = `Page ${page + 1}`;
      guide.append(label);
      fragment.append(guide);
    }
    this.pageGuides.replaceChildren(fragment);
    this.toolbar.workspace.style.setProperty(
      "--editra-page-count",
      String(pageCount ?? 0),
    );
    const detail = {
      pageCount,
      pageWidth: this.options.editorWidth,
      pageHeight: this.options.editorHeight,
      pageSize: this.state.pageSize || this.options.pageSize,
      orientation: this.state.orientation || this.options.orientation,
      margins: { ...(this.state.margins ?? {}) },
      editor: this.editor,
      initial: !previousSignature,
    };
    this.state.pageCount = pageCount;
    if (typeof this.options.onPageChange === "function") {
      this.options.onPageChange(detail);
    }
    this.editor.dispatchEvent(
      new CustomEvent("editra:pageChange", { detail }),
    );
  }

  /** Applies validated surface dimensions and refreshes page layout. */
  setEditorSize(width, height, settings = {}) {
    if (this.options.theme === "Word" && settings.standard !== true) {
      return false;
    }
    const dimensions =
      width && typeof width === "object"
        ? { width: width.width, height: width.height }
        : { width, height };
    if (dimensions.width !== undefined) {
      this.options.editorWidth = this.validEditorDimension(
        dimensions.width,
        this.options.editorWidth,
      );
      this.toolbar.workspace.style.setProperty(
        "--editra-page-width",
        this.options.editorWidth,
      );
    }
    if (dimensions.height !== undefined) {
      this.options.editorHeight = this.validEditorDimension(
        dimensions.height,
        this.options.editorHeight,
      );
      this.toolbar.workspace.style.setProperty(
        "--editra-page-height",
        this.options.editorHeight,
      );
    }
    this.pageGuideSignature = "";
    this.scheduleUpdate("page-layout", () => this.refreshPageLayout());
    this.state.editorWidth = this.options.editorWidth;
    this.state.editorHeight = this.options.editorHeight;
    this.emitState();
    return {
      width: this.options.editorWidth,
      height: this.options.editorHeight,
    };
  }

  /** Backward-compatible helper that applies a custom editor size. */
  setPageSize(width, height) {
    return this.setEditorSize(width, height);
  }

  /** Normalizes one page-margin value to a valid CSS length. */
  marginValue(value, fallback = 72) {
    const candidate =
      typeof value === "number" && Number.isFinite(value)
        ? `${Math.max(0, value)}px`
        : String(value ?? "").trim();
    return globalThis.CSS?.supports?.("margin", candidate)
      ? candidate
      : `${fallback}px`;
  }

  /** Applies all four page margins and optionally refreshes pagination. */
  applyPageMargins(values = {}, refresh = true) {
    const previous = this.state.margins ?? {
      top: "72px",
      right: "72px",
      bottom: "72px",
      left: "72px",
    };
    const margins = {
      top: this.marginValue(values.top, Number.parseFloat(previous.top)),
      right: this.marginValue(values.right, Number.parseFloat(previous.right)),
      bottom: this.marginValue(values.bottom, Number.parseFloat(previous.bottom)),
      left: this.marginValue(values.left, Number.parseFloat(previous.left)),
    };
    this.state.margins = margins;
    this.options.margins = { ...margins };
    Object.entries(margins).forEach(([side, value]) => {
      this.editor.style.setProperty(`--editra-page-margin-${side}`, value);
      this.toolbar?.workspace?.style.setProperty(
        `--editra-page-margin-${side}`,
        value,
      );
    });
    if (refresh) {
      this.pageGuideSignature = "";
      this.scheduleUpdate("page-layout", () => this.refreshPageLayout());
    }
    return { ...margins };
  }

  /**
   * Attaches all editor-owned browser listeners and observers.
   * Every resource attached here has a matching release path in `destroy()`.
   *
   * @returns {void}
   */
  bindEvents() {
    this.editor.addEventListener("beforeinput", this.handleBeforeInput);
    this.editor.addEventListener("input", this.handleInput);
    this.editor.addEventListener("paste", this.handlePaste, this.plugins.has("paste"));
    this.editor.addEventListener("keydown", this.handleKeydown, true);
    this.editor.addEventListener("click", this.handleEditorClick);
    this.editor.addEventListener("pointerdown", this.handleResizePointerDown);
    this.editor.addEventListener("dragstart", this.handleObjectDragStart);
    this.editor.addEventListener("dragover", this.handleObjectDragOver);
    this.editor.addEventListener("drop", this.handleObjectDrop);
    this.editor.addEventListener("dragend", this.handleObjectDragEnd);
    this.editor.addEventListener("focus", this.handleFocus);
    this.editor.addEventListener("blur", this.handleBlur);
    this.host.form?.addEventListener("reset", this.handleFormReset);
    document.addEventListener("selectionchange", this.handleSelectionChange);
    this.mediaObserver = new MutationObserver(() => {
      if (!this.objectUrls.size && !this.activeResizeFrame) return;
      this.scheduleUpdate("media-removal-cleanup", () =>
        this.releaseRemovedObjectUrls(),
      );
    });
    this.mediaObserver.observe(this.editor, { childList: true, subtree: true });
  }

  /** Registers commands provided directly by the core rather than a plugin. */
  registerBuiltInCommands() {
    const register = (name, handler) =>
      this.registerCommand(name, handler, { source: "core" });
    const exec = (command, value = null) => {
      if (!this.focusForCommand()) return false;
      return this.execCommand(command, value);
    };
    const changeCase = (value = "uppercase") => {
      const mode = String(value || "uppercase").toLowerCase();
      if (!["lowercase", "uppercase", "title", "sentence"].includes(mode)) {
        return false;
      }
      const range = this.commandRange();
      if (!range || range.collapsed || !range.toString()) return false;
      const fragment = range.extractContents();
      const textNodes = [];
      const walker = document.createTreeWalker(fragment, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) textNodes.push(walker.currentNode);
      if (!textNodes.length) return false;
      let atWordStart = true;
      let sentenceStarted = false;
      textNodes.forEach((node) => {
        const source = node.nodeValue;
        if (mode === "lowercase") node.nodeValue = source.toLocaleLowerCase();
        else if (mode === "uppercase") node.nodeValue = source.toLocaleUpperCase();
        else if (mode === "title") {
          node.nodeValue = [...source].map((character) => {
            const wordCharacter = /[\p{L}\p{N}]/u.test(character);
            const output = wordCharacter && atWordStart
              ? character.toLocaleUpperCase()
              : character.toLocaleLowerCase();
            atWordStart = !wordCharacter;
            return output;
          }).join("");
        } else {
          node.nodeValue = [...source].map((character) => {
            if (sentenceStarted || !/\p{L}/u.test(character)) {
              return character.toLocaleLowerCase();
            }
            sentenceStarted = true;
            return character.toLocaleUpperCase();
          }).join("");
        }
      });
      const inserted = [...fragment.childNodes];
      range.insertNode(fragment);
      range.setStartBefore(inserted[0]);
      range.setEndAfter(inserted.at(-1));
      this.restoreSelection(range);
      return this.commitEdit();
    };

    register("undo", () => this.undo());
    register("redo", () => this.redo());
    register("sanitizeHTML", (html) => this.sanitizeHTML(html));
    register("secureRequest", (url, options) =>
      this.secureRequest(url, options),
    );
    register("setEditorSize", (width, height) =>
      this.setEditorSize(width, height),
    );
    register("selectObject", (element) => this.selectObject(element));
    register("deleteSelectedObject", () => this.deleteSelectedObject());
    register("new", () => this.setHTML(""));
    register("open", () => this.openDocument());
    register("save", () =>
      this.state.codeView && this.commands.has("saveHTMLSource")
        ? this.executeCommand("saveHTMLSource", {
            fileName: "editra-document.html",
          })
        : this.executeCommand("exportHTML", {
            fileName: "editra-document.html",
          }),
    );
    register("print", (options = {}) =>
      this.executeCommand("exportPDF", {
        ...options,
        contentOnly:
          options.contentOnly ?? Boolean(this.options.printContentOnly),
      }),
    );
    register("cut", () => exec("cut"));
    register("copy", () => exec("copy"));
    register("paste", () => {
      const result = exec("paste");
      if (!result) this.dispatchCommand("paste-permission");
      return result;
    });
    register("select-all", () => {
      const range = document.createRange();
      range.selectNodeContents(this.editor);
      this.restoreSelection(range);
      return true;
    });
    register("find-replace", () => {
      const search = global.prompt("Find:");
      if (!search) return false;
      const replacement = global.prompt("Replace with:", "") ?? "";
      return this.replaceAllText(search, replacement);
    });
    register("zoom", () => {
      const current = Number(this.toolbar.card.dataset.zoom || 100);
      const value = Number(global.prompt("Zoom percentage:", String(current)));
      if (!Number.isFinite(value)) return false;
      const zoom = Math.min(200, Math.max(50, value));
      this.toolbar.card.dataset.zoom = String(zoom);
      this.editor.style.fontSize = `${zoom}%`;
      return true;
    });
    register("fullscreen", () => {
      if (document.fullscreenElement) return document.exitFullscreen();
      return this.toolbar.card.requestFullscreen?.() ?? false;
    });
    register("insertPlaceholder", (options) => this.#writePlaceholder(options));
    register("editPlaceholder", (key, patch, target) => typeof key === "string" && this.#writePlaceholder(patch, key, target));
    register("setPlaceholderValues", (values) => {
      const result = this.#resolveFields(values, true);
      if (!result.valid || !values) return false;
      this.#fieldValues = structuredClone(result.resolved);
      return true;
    });
    register("previewPlaceholders", (values) => this.#showFields(values, "preview"));
    register("previewRenderedTemplate", (data) => this.#previewRenderedTemplate(data));
    register("mergePlaceholders", (values) => this.#showFields(values, "merged"));
    register("exitPreviewMode", () => this.#closeFields());
    register("merge-preview", () => this.dispatchCommand("merge-preview"));
    register("toggle-rulers", () => this.executeCommand("toggleRuler"));
    register("link", (options = {}) => {
      const value = typeof options === "string" ? { url: options } : options;
      return value?.url
        ? this.insertLink(value)
        : this.openLinkDialog(value);
    });
    register("footnote", () =>
      exec(
        "insertHTML",
        '<sup class="editra-footnote" contenteditable="true">[1]</sup>',
      ),
    );
    register("bookmark", () =>
      exec(
        "insertHTML",
        `<span id="bookmark-${Date.now()}" class="editra-bookmark">&#8203;</span>`,
      ),
    );
    register("emoji", () => {
      const emoji = global.prompt("Insert emoji:", "✨");
      return emoji ? exec("insertText", emoji) : false;
    });
    register("media", () =>
      this.plugins.has("image")
        ? this.executeCommand("image")
        : this.dispatchCommand("media"),
    );
    register("code-block", () => exec("formatBlock", "pre"));
    register("horizontal-line", () => exec("insertHorizontalRule"));
    register("page-break", () =>
      exec(
        "insertHTML",
        '<div class="editra-page-break" contenteditable="false" draggable="true" data-editra-selectable="true" data-editra-draggable="true"></div><p><br></p>',
      ),
    );
    register("text", () => exec("formatBlock", "p"));
    register("font", () => {
      const font = global.prompt("Font family:", "Georgia");
      return font ? exec("fontName", font) : false;
    });
    register("heading", () => exec("formatBlock", "h2"));
    register("lists", () => exec("insertUnorderedList"));
    register("alignment", () => exec("justifyLeft"));
    register("line-height", () => this.dispatchCommand("line-height"));
    register("indentation", () => exec("indent"));
    register("case-change", (value) => changeCase(value));
    register("remove-format", () => exec("removeFormat"));

    ["template", "toc"].forEach((name) =>
      register(name, () => this.dispatchCommand(name)),
    );
    ["accessibility", "about", "documentation", "shortcutKeys"].forEach((name) =>
      register(name, () => this.openHelpPage(name)),
    );
  }

  /** Opens the official help page without navigating away from the document. */
  openHelpPage(type) {
    const pages = {
      accessibility: "accessibility.html",
      about: "about.html",
      documentation: "documentation.html",
      shortcutKeys: "shortcut-keys.html",
    };
    if (!Object.prototype.hasOwnProperty.call(pages, type)) return false;
    window.open(`https://www.editra.in/docs/${pages[type]}`, "_blank", "noopener,noreferrer");
    return true;
  }

  /** Opens an accessible help, about, shortcut, or feedback dialog. */
  openHelpDialog(type, options = {}) {
    const definitions = {
      accessibility: {
        title: "Accessibility",
        purpose:
          "Explains keyboard navigation, focus indicators, screen-reader labels, RTL support, and accessible editing practices.",
        links: [
          ["Accessibility guidance", "docs/accessibility.html"],
          ["Help and keyboard guidance", "docs/shortcut-keys.html"],
        ],
      },
      about: {
        title: "About Editra",
        purpose:
          "Editra is a modular, MIT-licensed WYSIWYG editor with centralized release metadata.",
        links: [["Project overview", "docs/about.html"]],
      },
      documentation: {
        title: "Documentation",
        purpose:
          "Opens the feature guide and developer API reference for configuring and integrating Editra.",
        links: [
          ["Documentation", "docs/documentation.html"],
          ["API reference", "docs/api.html"],
        ],
      },
      shortcutKeys: {
        title: "Shortcut Keys",
        purpose:
          "Available shortcuts use Ctrl on Windows and Linux, or Cmd on macOS. Native clipboard behavior remains browser-controlled.",
        links: [
          ["Shortcut reference", "docs/shortcut-keys.html"],
          ["Working shortcuts demo", "examples/shortcuts.html"],
        ],
      },
    };
    const definition = definitions[type];
    if (!definition) return false;
    this.toolbar.card
      .querySelector(".editra-help-dialog")
      ?.dispatchEvent(new CustomEvent("editra:close"));

    const dialog = document.createElement("section");
    dialog.className = `editra-help-dialog editra-popup editra-popup--help editra-help-dialog--${type}`;
    dialog.dataset.editraUi = "true";
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "false");
    dialog.setAttribute("aria-label", definition.title);
    const header = document.createElement("header");
    const title = document.createElement("h2");
    title.textContent = definition.title;
    const closeButton = document.createElement("button");
    closeButton.type = "button";
    closeButton.setAttribute("aria-label", `Close ${definition.title}`);
    closeButton.textContent = "\u00d7";
    header.append(title, closeButton);
    const purpose = document.createElement("p");
    purpose.textContent = definition.purpose;
    const shortcutData =
      type === "shortcutKeys" ? this.executeCommand("getShortcuts") : null;
    const shortcutList = document.createElement("dl");
    shortcutList.className = "editra-shortcut-list";
    (shortcutData?.reference ?? []).forEach(({ keys, description }) => {
      const term = document.createElement("dt");
      const key = document.createElement("kbd");
      key.textContent = keys;
      term.append(key);
      const detail = document.createElement("dd");
      detail.textContent = description;
      shortcutList.append(term, detail);
    });
    const links = document.createElement("div");
    links.className = "editra-help-links";
    definition.links.forEach(([label, path]) => {
      const link = document.createElement("a");
      link.href = new URL(path, "https://www.editra.in/").href;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = label;
      links.append(link);
    });
    dialog.append(header, purpose);
    if (shortcutList.childElementCount) dialog.append(shortcutList);
    dialog.append(links);
    this.toolbar.card.append(dialog);

    const anchorRect =
      options.anchorRect ||
      options.anchor?.getBoundingClientRect?.() ||
      this.toolbar.element.getBoundingClientRect();
    const cardRect = this.toolbar.card.getBoundingClientRect();
    const width = Math.min(360, Math.max(260, cardRect.width - 16));
    const preferredLeft = anchorRect.right - cardRect.left + 6;
    dialog.style.left = `${Math.max(
      8,
      Math.min(
        preferredLeft + width <= cardRect.width
          ? preferredLeft
          : anchorRect.left - cardRect.left - width - 6,
        cardRect.width - width - 8,
      ),
    )}px`;
    dialog.style.top = `${Math.max(8, anchorRect.top - cardRect.top)}px`;

    let unregister = () => {};
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      closeButton.removeEventListener("click", close);
      dialog.removeEventListener("editra:close", close);
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", keydown);
      dialog.remove();
      unregister();
    };
    const outside = (event) => {
      if (this.toolbar?.popup?.panel === dialog) return;
      if (!dialog.contains(event.target)) close();
    };
    const keydown = (event) => {
      if (event.key === "Escape") close();
    };
    closeButton.addEventListener("click", close);
    dialog.addEventListener("editra:close", close);
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", keydown);
    unregister = this.registerCleanup(close);
    closeButton.focus({ preventScroll: true });
    return dialog;
  }

  /** Opens a supported local document and imports it through a reviewed plugin. */
  openDocument() {
    const input = document.createElement("input");
    input.type = "file";
    input.accept =
      ".doc,.docx,.html,.htm,.txt,.md,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    input.hidden = true;

    input.addEventListener(
      "change",
      async () => {
        const file = input.files?.[0];
        input.remove();
        if (!file) return;
        try {
          const signature = new Uint8Array(
            await file.slice(0, 4).arrayBuffer(),
          );
          const zipContainer =
            signature.length >= 2 &&
            signature[0] === 0x50 &&
            signature[1] === 0x4b;
          const wordDocument =
            /\.docx?$/i.test(file.name) ||
            /application\/(?:msword|vnd\.openxmlformats-officedocument\.wordprocessingml\.document)/i.test(
              file.type,
            );
          const htmlDocument =
            /\.html?$/i.test(file.name) || file.type === "text/html";

          if (zipContainer || wordDocument || htmlDocument) {
            const plugin = await this.ensurePlugin("productivity");
            if (!plugin) {
              throw new Error(
                "Styled document import requires the Editra productivity plugin.",
              );
            }
            await this.executeCommand(
              htmlDocument ? "importHTML" : "importWord",
              { file },
            );
            return;
          }

          const content = await file.text();
          if (this.destroyed) return;
          this.setHTML(
            content
              .split(/\r?\n/)
              .map((line) => {
                const paragraph = document.createElement("p");
                paragraph.textContent = line || " ";
                return paragraph.outerHTML;
              })
              .join(""),
          );
        } catch (error) {
          if (this.destroyed) return;
          const message = `Unable to open ${file.name}: ${error.message}`;
          this.showNotice(message, { tone: "error" });
          this.editor.dispatchEvent(
            new CustomEvent("editra:file-open-error", {
              bubbles: true,
              detail: { file, error, message },
            }),
          );
        }
      },
      { once: true },
    );
    document.body.append(input);
    input.click();
    return true;
  }

  /** Downloads generated content and revokes its temporary object URL. */
  downloadFile(name, content, type) {
    const url = URL.createObjectURL(new Blob([content], { type }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = name;
    anchor.click();
    this.scheduleUpdate(`revoke-${url}`, () => URL.revokeObjectURL(url));
    return true;
  }

  /** Replaces matching text nodes without rewriting surrounding HTML elements. */
  replaceAllText(search, replacement) {
    const walker = document.createTreeWalker(
      this.editor,
      NodeFilter.SHOW_TEXT,
    );
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    let index = 0;
    let replacements = 0;

    return new Promise((resolve) => {
      const processChunk = () => {
        const end = Math.min(index + 250, nodes.length);
        for (; index < end; index += 1) {
          const node = nodes[index];
          if (!node.nodeValue.includes(search)) continue;
          const parts = node.nodeValue.split(search);
          replacements += parts.length - 1;
          node.nodeValue = parts.join(replacement);
        }

        if (index < nodes.length) {
          global.requestAnimationFrame(processChunk);
        } else {
          this.recordHistory();
          this.emitChange();
          resolve(replacements);
        }
      };
      global.requestAnimationFrame(processChunk);
    });
  }

  /** Executes a formatting command and records the resulting document state. */
  applyFormat(type) {
    return this.executeCommand(type);
  }

  /** Resolves a configured UI translation with a readable fallback. */
  translate(key, fallback = key) {
    const translations = this.options.translations?.[this.options.language];
    return translations && Object.hasOwn(translations, key)
      ? String(translations[key])
      : String(fallback);
  }

  /** Announces a short status message to assistive technology. */
  announce(message) {
    if (!this.liveRegion || this.destroyed) return;
    this.liveRegion.textContent = "";
    this.scheduleUpdate("announcement", () => {
      if (this.liveRegion) this.liveRegion.textContent = String(message);
    });
  }

  /** Shows a temporary visual and accessible status notice. */
  showNotice(message, options = {}) {
    if (this.destroyed || !this.toolbar?.card) return null;
    clearTimeout(this.noticeTimer);
    this.notice?.remove();
    const notice = document.createElement("div");
    notice.className = `editra-notice editra-notice--${
      options.tone === "error" ? "error" : "info"
    }`;
    notice.dataset.editraUi = "true";
    notice.setAttribute("role", options.tone === "error" ? "alert" : "status");
    notice.textContent = String(message);
    this.toolbar.card.append(notice);
    this.notice = notice;
    this.announce(message);
    this.noticeTimer = setTimeout(() => {
      if (this.notice === notice) this.notice = null;
      notice.remove();
    }, Math.max(2000, Number(options.duration) || 7000));
    return notice;
  }

  /** Exposes the active HTML sanitizer to trusted host integrations. */
  sanitizeHTML(html, options = {}) {
    return this.documentSchema.contract.normalizeHTML(html, options);
  }

  /** Performs a fetch after origin, method, headers, and CSRF checks. */
  async secureRequest(url, options = {}) {
    const request = this.security.validateRequest(url, options);
    return global.fetch(request.url, request.init);
  }

  /** Loads one same-origin runtime script using the active integrity policy. */
  loadRuntimeScript(relativePath) {
    return loadScript(relativePath, this.security.config);
  }

  /**
   * Registers a command and returns an idempotent unregister function.
   * Plugins should retain or register the returned function for cleanup.
   *
   * @param {string} name Public command name.
   * @param {Function} handler Function invoked with command arguments.
   * @param {object} [options={}] Source and plugin metadata for notifications.
   * @returns {Function} Function that removes this exact registration.
   */
  registerCommand(name, handler, options = {}) {
    if (typeof name !== "string" || !name.trim()) {
      throw new TypeError("Command name must be a non-empty string.");
    }
    if (typeof handler !== "function") {
      throw new TypeError(`Command "${name}" requires a function.`);
    }

    const command = {
      handler,
      plugin: options.plugin ?? null,
      source: options.source ?? "custom",
    };
    this.commands.set(name, command);
    return () => {
      if (this.commands.get(name) === command) this.commands.delete(name);
    };
  }

  /** Registers a plugin's primary command through the shared command lifecycle. */
  registerPluginCommand(plugin) {
    return this.registerCommand(
      plugin.name,
      (...args) => this.runPluginCommand(plugin, ...args),
      { plugin: plugin.name, source: "plugin" },
    );
  }

  /**
   * Loads and installs a lazy plugin the first time it is needed.
   *
   * @param {string} name Registered plugin name.
   * @returns {Promise<object|false>} Resolved plugin definition or `false`.
   */
  ensurePlugin(name) {
    const plugin = this.plugins.get(name);
    if (this.destroyed || !plugin || plugin.disabled) return Promise.resolve(false);
    if (plugin.action) return Promise.resolve(plugin);
    if (!this.pluginLoads.has(name)) {
      const loading = loadScript(plugin.file, this.security.config).then(() => {
        if (this.destroyed || plugin.disabled) return false;
        const action = global.EditraPlugins?.[name];
        if (!action) throw new Error(`Plugin registration failed: ${name}`);
        const loaded = builtinDefinition(name, action);
        if (loaded.disabled) return false;
        // Toolbar and options retain references to this per-editor definition.
        const original = { ...plugin };
        Object.assign(plugin, loaded, { lazy: false });
        try {
          this.#installPlugin(plugin, true);
          return plugin;
        } catch (error) {
          for (const key of Object.keys(plugin)) {
            if (!Object.hasOwn(original, key)) delete plugin[key];
          }
          Object.assign(plugin, original);
          throw error;
        }
      }).finally(() => this.pluginLoads.delete(name));
      this.pluginLoads.set(name, loading);
    }
    return this.pluginLoads.get(name);
  }

  // Installation hooks are synchronous. A failed lazy install must leave the
  // previous command owners and unrelated editors' resources untouched.
  #installPlugin(plugin, hydrate = false) {
    const commands = new Map(this.commands);
    const retained = new Set(this.cleanups);
    const pending = new Map(this.pendingTasks);
    try {
      this.registerPluginCommand(plugin);
      plugin.action.install?.(this);
      if (hydrate) this.#hydratePlugin(plugin);
    } catch (cause) {
      const failures = this.#releaseCleanups(retained);
      this.pendingTasks = pending;
      this.commands.clear();
      commands.forEach((command, name) => this.commands.set(name, command));
      const message = `Failed to install Editra plugin "${plugin.name}": ${cause?.message ?? cause}`;
      if (failures.length) throw new AggregateError([cause, ...failures], message, { cause });
      throw new Error(message, { cause });
    }
  }

  #hydratePlugin({ action }) {
    // Older plugins alias hydrate to install. Only distinct hooks reconnect DOM.
    if (action?.hydrate && action.hydrate !== action.install) action.hydrate(this, this.editor);
  }

  async ensureHeavyCommand(name) {
    if (PLUGIN_COMMANDS[name] !== "export") return false;
    return Boolean(await this.ensurePlugin("export")) && this.commands.has(name);
  }

  /**
   * Executes a built-in, plugin, lazy, or host-provided command.
   *
   * Lazy commands may return a promise even when an already loaded command is
   * synchronous. Callers may safely use `await` for either form.
   *
   * @param {string} name Command name.
   * @param {...unknown} args Arguments forwarded to the command handler.
   * @returns {unknown|Promise<unknown>|false} Command result or `false` when blocked.
   */
  executeCommand(name, ...args) {
    if (this.destroyed || typeof name !== "string" || !name.trim()) return false;
    if (!this.security.permitCommand(name)) return false;
    this.#historyBoundary();
    return this.#resolveCommand(name, args);
  }

  /** Lazy loading resumes the same authorized invocation, without a second rate charge. */
  #resolveCommand(name, args) {
    if (this.destroyed) return false;
    if (this.placeholderView && !["exitPreviewMode", "exportDOCX", "exportHTML", "exportWord", "exportPDF",
      "exportDocument", "export-pdf", "export-word"].includes(name)) return false;
    const command = this.commands.get(name);
    if (command) {
      const complete = (value) => {
        if (this.destroyed) return false;
        this.notifyCommand(name, ["setPlaceholderValues", "previewPlaceholders", "mergePlaceholders", "previewRenderedTemplate"].includes(name) ? [] : args, value, command);
        return value;
      };
      const result = command.handler(...args);
      if (typeof result?.then !== "function") return complete(result);
      return result.then(complete, error => {
        if (command.plugin === "export") this.announce("Export failed. Check the document and export limits.");
        throw error;
      });
    }

    const plugin = this.plugins.get(name);
    const pluginName = PLUGIN_COMMANDS[name];
    const commandPlugin = pluginName ? this.plugins.get(pluginName) : null;
    const lazy = plugin && !plugin.action ? name :
      commandPlugin && !commandPlugin.action ? pluginName : null;
    if (lazy) {
      // Keep the invocation range independent of subsequent selection changes.
      const saved = this.snapshotRange();
      if (!saved && this.selection) return false;
      return this.ensurePlugin(lazy).then((loaded) => {
        if (!loaded || this.destroyed || (saved && !this.restoreSelection(saved))) return false;
        return this.#resolveCommand(name, args);
      });
    }
    if (Object.hasOwn(PLUGIN_DEFINITIONS, name) || (pluginName && !commandPlugin) || name === "pasteHTML") return false;
    return this.dispatchCommand(name, { args });
  }

  /** Emits command completion to DOM listeners, callbacks, and the live region. */
  notifyCommand(name, args, result, command = {}) {
    const detail = {
      command: name,
      args,
      result,
      editor: this,
      source: command.source ?? "custom",
      plugin: command.plugin ?? null,
    };
    this.editor.dispatchEvent(
      new CustomEvent("editra:command-executed", {
        bubbles: true,
        detail,
      }),
    );
    if (typeof this.options.onCommand === "function") {
      this.options.onCommand(detail);
    }
    if (name === "previewRenderedTemplate") {
      this.announce(result === true ? "Read-only preview ready. Press Escape to close." : "Preview unavailable. Check the template and data.");
    } else if (command.plugin === "export" && result?.format) {
      this.announce(`${result.format.toUpperCase()} export ready.`);
    } else if (result !== false) {
      const label = command.plugin === "table" ? name.replace(/[A-Z]/g, letter => " " + letter.toLowerCase()) : name;
      this.announce(
        this.translate(`announcement.${name}`, `${label} applied`),
      );
    }
  }

  /** Emits a normalized UI lifecycle event and its configured callback. */
  notifyUI(type, detail = {}) {
    const callback =
      type === "menuToggle"
        ? this.options.onMenuToggle
        : this.options.onToolbarBuild;
    const payload = { type, editor: this, ...detail };
    this.editor.dispatchEvent(
      new CustomEvent(`editra:${type}`, { bubbles: true, detail: payload }),
    );
    if (typeof callback === "function") callback(payload);
  }

  /** Editing actions commit at the mutation site, including after asynchronous work. */
  runPluginCommand(plugin, ...args) {
    if (!plugin || plugin.disabled || typeof plugin.action !== "function") {
      return false;
    }

    if (!this.focusForCommand()) return false;
    return plugin.action(this, ...args) ?? true;
  }

  /** Offers an unknown command to host DOM listeners as an extension point. */
  dispatchCommand(name, detail = {}) {
    const event = new CustomEvent("editra:command", {
      bubbles: true,
      cancelable: true,
      detail: { command: name, editor: this, ...detail },
    });
    this.editor.dispatchEvent(event);
    if (!this.commands.has(name) && typeof this.options.onCommand === "function") {
      this.options.onCommand(event.detail);
    }
    return !event.defaultPrevented;
  }

  /** Complete a DOM edit once. Queries and cancelled actions never enter here. */
  commitEdit(result = true, { caretAfter, selectContents } = {}) {
    if (this.destroyed || result === false) return false;
    if (this.history[this.historyIndex] !== this.editor.innerHTML) {
      this.documentSchema.contract.normalizeDOM(this.editor);
      if (!this.#validateEditSize()) return false;
    }
    // Block repair can move an inserted node and inline cleanup can unwrap
    // its children. Resolve the intended boundaries after those changes.
    if (caretAfter || selectContents) {
      const range = document.createRange();
      if (caretAfter) {
        if (!this.editor.contains(caretAfter)) return false;
        range.setStartAfter(caretAfter);
        range.collapse(true);
      } else {
        range.selectNodeContents(selectContents);
      }
      if (!this.restoreSelection(range)) return false;
    } else {
      this.captureSelection();
    }
    if (!this.recordHistory()) return result;
    // recordHistory already published the formatting state for this range.
    const boundary = this.rangeBoundaries.get(this.selection);
    if (boundary) boundary.reported = true;

    this.#queueEdit();
    return result;
  }

  #inputKey = Symbol("document-input");

  #queueEdit(key = Symbol("edit")) {
    // Inputs after this command must follow its callback in the frame queue.
    if (this.pendingTasks.has(this.#inputKey)) this.#inputKey = Symbol("document-input");
    // Preserve each change payload when multiple commands finish in one frame.
    const html = this.serializeHTML();
    const text = this.editor.textContent ?? "";
    this.scheduleUpdate(key, () => this.emitChange(html, text));
    this.scheduleUpdate("page-layout", () => this.refreshPageLayout());
  }

  /** Native commands can synchronously fire input. Only their caller commits. */
  execCommand(command, value = null) {
    if (this.placeholderView) return false;
    if (this.nativeCommandActive || !this.activeRange(true)) return false;
    this.#historyBoundary();
    if (command.toLowerCase() === "inserthtml") {
      value = this.sanitizeHTML(value, { trusted: true, kind: "insertHTML" });
      if (!String(value)) return false;
    }
    const before = this.editor.innerHTML;
    let result;
    this.nativeCommandActive = true;
    try {
      result = document.execCommand(command, false, value);
    } finally {
      this.nativeCommandActive = false;
    }
    if (command === "copy") return result;
    if (this.editor.innerHTML !== before) {
      // Some browsers report false despite applying the edit. Keep the
      // browser's result while still tracking the actual document change.
      return this.commitEdit() && result;
    }

    const tag = {
      bold: "strong",
      italic: "em",
      underline: "u",
      strikeThrough: "s",
    }[command];
    const range = this.activeRange(true);
    if (!tag || !range || range.collapsed) return result;

    const anchor =
      range.commonAncestorContainer.nodeType === Node.ELEMENT_NODE
        ? range.commonAncestorContainer
        : range.commonAncestorContainer.parentElement;
    const existing = anchor?.closest(tag);
    if (existing && this.editor.contains(existing)) {
      const first = existing.firstChild;
      const last = existing.lastChild;
      existing.replaceWith(...existing.childNodes);
      if (first && last) {
        range.setStartBefore(first);
        range.setEndAfter(last);
        this.restoreSelection(range);
      }
      return this.commitEdit();
    }

    const wrapper = document.createElement(tag);
    wrapper.append(range.extractContents());
    range.insertNode(wrapper);
    range.selectNodeContents(wrapper);
    this.restoreSelection(range);
    return this.commitEdit();
  }

  /** Inserts a validated image inside Editra's resizable media frame. */
  insertImage(url, metadata = {}, pasteRange = null) {
    if (!this.isSafeMediaUrl(url, true)) {
      throw new TypeError("A valid image source is required.");
    }

    const image = document.createElement("img");
    image.src = url;
    image.alt = metadata.alt ?? "";
    image.loading = metadata.loading ?? "eager";
    image.decoding = "async";
    image.draggable = false;
    image.dataset.editraSource =
      metadata.source ?? (url.startsWith("data:") ? "bytes" : "url");
    if (metadata.name) image.dataset.editraName = metadata.name;
    if (metadata.mime) image.dataset.editraMime = metadata.mime;
    const frame = this.makeMediaResizable(image, "image");
    if (/^https:/i.test(url)) {
      frame.classList.add("is-media-loading");
      frame.style.minHeight = "120px";
      const settle = () => {
        if (!frame.isConnected) return;
        if (image.naturalWidth && image.naturalHeight) {
          frame.style.aspectRatio = `${image.naturalWidth} / ${image.naturalHeight}`;
        }
        frame.style.minHeight = "";
        frame.classList.remove("is-media-loading");
        this.scheduleUpdate("remote-image-layout", () =>
          this.refreshPageLayout(),
        );
      };
      image.addEventListener("load", settle, { once: true });
      image.addEventListener("error", settle, { once: true });
    }
    if (pasteRange && !this.#preparePaste(pasteRange, frame)) return false;
    return this.insertNode(frame);
  }

  /** Inserts a validated video source inside a resizable media frame. */
  insertVideo(url, metadata = {}) {
    if (!this.isSafeMediaUrl(url, false)) {
      throw new TypeError("A valid video source is required.");
    }

    const video = document.createElement("video");
    video.src = url;
    video.controls = true;
    video.preload = "metadata";
    video.playsInline = true;
    video.dataset.editraSource = metadata.source ?? "url";
    if (metadata.name) video.dataset.editraName = metadata.name;
    if (metadata.mime) video.dataset.editraMime = metadata.mime;
    const wrapper = this.insertNode(this.makeMediaResizable(video, "video"));
    if (url.startsWith("blob:")) this.registerObjectUrl(url, video);
    return wrapper;
  }

  /** Inserts an approved external video embed in a restricted iframe. */
  insertVideoEmbed(url) {
    if (!this.security.isSafeUrl(url, { iframe: true })) {
      throw new TypeError("A valid embedded video source is required.");
    }
    const iframe = document.createElement("iframe");
    iframe.src = url;
    iframe.title = "Embedded video";
    iframe.loading = "lazy";
    iframe.allow =
      "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share";
    iframe.allowFullscreen = true;
    iframe.referrerPolicy = "strict-origin-when-cross-origin";
    iframe.sandbox =
      "allow-scripts allow-same-origin allow-presentation";
    iframe.dataset.editraVideo = "embed";
    iframe.dataset.editraSource = "url";
    return this.insertNode(this.makeMediaResizable(iframe, "video"));
  }

  /** Adds the accessible drag handle used by movable document objects. */
  ensureObjectMoveHandle(target, label = "object") {
    if (!(target instanceof Element)) return null;
    const existing = target.querySelector(
      ":scope > .editra-object-move-handle",
    );
    if (existing) return existing;
    const handle = document.createElement("span");
    handle.className = "editra-object-move-handle";
    handle.dataset.editraUi = "true";
    handle.dataset.editraDraggable = "true";
    handle.contentEditable = "false";
    handle.tabIndex = 0;
    handle.setAttribute("role", "button");
    handle.setAttribute("aria-label", `Move ${label}`);
    handle.title = `Drag to move ${label}`;
    target.append(handle);
    return handle;
  }

  /** Wraps media with resize and movement controls without changing its source. */
  makeMediaResizable(media, kind) {
    const existingFrame = media.closest?.(".editra-media-frame");
    if (existingFrame) {
      existingFrame.draggable = true;
      existingFrame.dataset.editraSelectable = "true";
      existingFrame.dataset.editraDraggable = "true";
      if (kind !== "emoji") this.ensureObjectMoveHandle(existingFrame, kind);
      ["nw", "ne", "sw", "se"].forEach((direction) => {
        if (
          existingFrame.querySelector(
            `:scope > .editra-resize-handle[data-direction="${direction}"]`,
          )
        ) {
          return;
        }
        const handle = document.createElement("span");
        handle.className = `editra-resize-handle editra-resize-${direction}`;
        handle.dataset.direction = direction;
        handle.dataset.editraUi = "true";
        handle.setAttribute("aria-hidden", "true");
        existingFrame.append(handle);
      });
      return existingFrame;
    }

    const frame = document.createElement(kind === "emoji" ? "span" : "figure");
    frame.className = kind === "emoji"
      ? "editra-media-frame editra-emoji-frame"
      : "editra-media-frame";
    frame.dataset.editraMedia = kind;
    frame.dataset.editraSelectable = "true";
    frame.dataset.editraDraggable = "true";
    frame.contentEditable = "false";
    frame.draggable = true;
    frame.style.width = media.style.width || (kind === "emoji" ? "32px" : "min(100%, 640px)");

    if (kind === "video") {
      frame.style.aspectRatio = media.dataset.editraAspect || "16 / 9";
    } else if (kind === "emoji") {
      frame.style.height = media.style.height || "32px";
      frame.style.fontSize = media.style.fontSize || "24px";
      frame.style.aspectRatio = "1 / 1";
    }

    if (media.isConnected) media.before(frame);
    frame.append(media);
    if (kind !== "emoji") this.ensureObjectMoveHandle(frame, kind);

    ["nw", "ne", "sw", "se"].forEach((direction) => {
      const handle = document.createElement("span");
      handle.className = `editra-resize-handle editra-resize-${direction}`;
      handle.dataset.direction = direction;
      handle.dataset.editraUi = "true";
      handle.setAttribute("aria-hidden", "true");
      frame.append(handle);
    });

    return frame;
  }

  /** Resolves the movable document object associated with an event target. */
  draggableObject(target) {
    const element = target instanceof Element ? target : target?.parentElement;
    const frame = element?.closest(".editra-media-frame");
    if (frame && this.editor.contains(frame)) return frame;
    const tableHandle = element?.closest(
      '.editra-table-select-handle[data-editra-draggable="true"]',
    );
    const tableFrame = tableHandle?.closest(".editra-table-frame");
    if (tableFrame && this.editor.contains(tableFrame)) return tableFrame;
    const draggable = element?.closest('[data-editra-draggable="true"]');
    return draggable && this.editor.contains(draggable) ? draggable : null;
  }

  /** Starts native drag feedback for a selected movable object. */
  handleObjectDragStart(event) {
    if (event.target.closest?.(".editra-resize-handle")) {
      event.preventDefault();
      return;
    }
    const object = this.draggableObject(event.target);
    if (!object) return;
    this.draggedObject = object;
    object.classList.add("is-object-dragging");
    this.selectObject(object);
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("application/x-editra-object", "move");
      event.dataTransfer.setData(
        "text/plain",
        object.textContent || object.dataset.editraMedia || "Editra object",
      );
    }
  }

  /** Updates the visible insertion target during native object dragging. */
  handleObjectDragOver(event) {
    if (!this.draggedObject?.isConnected) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
    this.showObjectDropTarget(
      this.resolveObjectDropTarget(
        event.clientX,
        event.clientY,
        this.draggedObject,
      ),
    );
  }

  /** Resolves a caret range from viewport coordinates across browser APIs. */
  rangeFromPoint(x, y) {
    if (document.caretRangeFromPoint) return document.caretRangeFromPoint(x, y);
    const position = document.caretPositionFromPoint?.(x, y);
    if (!position) return null;
    const range = document.createRange();
    range.setStart(position.offsetNode, position.offset);
    range.collapse(true);
    return range;
  }

  /** Chooses a safe block-relative drop position for a movable object. */
  resolveObjectDropTarget(x, y, object = this.draggedObject) {
    const range = this.rangeFromPoint(x, y);
    if (!range || !this.isRangeInside(range)) return null;
    const element =
      range.startContainer.nodeType === Node.ELEMENT_NODE
        ? range.startContainer
        : range.startContainer.parentElement;
    if (!element || object?.contains(element)) return null;

    const otherObject = element.closest(
      ".editra-media-frame, .editra-table-frame, .editra-page-break, .editra-horizontal-line, .editra-table-of-contents",
    );
    const block = otherObject && otherObject !== object
      ? otherObject
      : element.closest(
          "p,h1,h2,h3,h4,h5,h6,blockquote,pre,li,figure,.editra-table-frame,table",
        );
    if (block && block !== object && !object?.contains(block)) {
      const rect = block.getBoundingClientRect();
      return {
        target: block,
        position: y < rect.top + rect.height / 2 ? "before" : "after",
      };
    }

    const container = element.closest(
      "td,th,li,article,section[data-editra-imported-document='docx']",
    );
    if (container && !object?.contains(container)) {
      return { target: container, position: "append" };
    }
    return { target: this.editor, position: "append" };
  }

  /** Displays the temporary marker for the current object drop position. */
  showObjectDropTarget(placement) {
    if (
      this.objectDropTarget?.target === placement?.target &&
      this.objectDropTarget?.position === placement?.position
    ) {
      return;
    }
    this.clearObjectDropTarget();
    if (!placement?.target || placement.target === this.draggedObject) return;
    this.objectDropTarget = placement;
    if (placement.target !== this.editor) {
      placement.target.classList.add(
        `editra-object-drop-${placement.position}`,
      );
    }
  }

  /** Removes all temporary object-drop markers and state. */
  clearObjectDropTarget() {
    const placement = this.objectDropTarget;
    if (placement?.target instanceof Element) {
      placement.target.classList.remove(
        "editra-object-drop-before",
        "editra-object-drop-after",
        "editra-object-drop-append",
      );
    }
    this.objectDropTarget = null;
  }

  /** Creates a lightweight visual copy that follows pointer-based dragging. */
  createObjectDragGhost(object, pointerX, pointerY) {
    this.removeObjectDragGhost();
    const rect = object.getBoundingClientRect();
    const ghost = object.cloneNode(true);
    ghost.querySelectorAll("[id]").forEach((element) => {
      element.removeAttribute("id");
    });
    ghost.querySelectorAll("[data-editra-ui]").forEach((element) => {
      element.remove();
    });
    ghost.querySelectorAll("iframe,video,audio").forEach((media) => {
      media.removeAttribute("src");
      media.removeAttribute("autoplay");
      media.removeAttribute("controls");
    });
    ghost.classList.remove("is-object-selected", "is-object-dragging");
    ghost.classList.add("editra-object-drag-ghost");
    ghost.removeAttribute("contenteditable");
    ghost.removeAttribute("draggable");
    ghost.setAttribute("aria-hidden", "true");
    Object.assign(ghost.style, {
      height: `${rect.height}px`,
      left: `${rect.left}px`,
      margin: "0",
      maxWidth: "none",
      position: "fixed",
      top: `${rect.top}px`,
      transform: "translate3d(0, 0, 0)",
      width: `${rect.width}px`,
      zIndex: "2147483000",
    });
    document.body.append(ghost);
    this.objectDragGhost = {
      element: ghost,
      originLeft: rect.left,
      originTop: rect.top,
      pointerX,
      pointerY,
    };
    return ghost;
  }

  /** Moves the pointer drag preview without forcing document reflow. */
  updateObjectDragGhost(pointerX, pointerY) {
    const preview = this.objectDragGhost;
    if (!preview?.element.isConnected) return;
    const deltaX = pointerX - preview.pointerX;
    const deltaY = pointerY - preview.pointerY;
    preview.element.style.transform =
      `translate3d(${Math.round(deltaX)}px, ${Math.round(deltaY)}px, 0)`;
  }

  /** Releases the temporary pointer drag preview. */
  removeObjectDragGhost() {
    this.objectDragGhost?.element.remove();
    this.objectDragGhost = null;
  }

  /** Commits a native drag operation at the validated drop range. */
  handleObjectDrop(event) {
    const object = this.draggedObject;
    if (!object?.isConnected) return;
    event.preventDefault();
    const placement = this.resolveObjectDropTarget(
      event.clientX,
      event.clientY,
      object,
    );
    const range = this.rangeFromPoint(event.clientX, event.clientY);
    if (!placement || !range || object.contains(range.startContainer)) {
      this.handleObjectDragEnd();
      return;
    }
    this.placeDraggedObject(object, placement, range, event.clientX);
    this.handleObjectDragEnd();
  }

  /** Clears native drag state whether the operation succeeded or was cancelled. */
  handleObjectDragEnd() {
    this.clearObjectDropTarget();
    this.removeObjectDragGhost();
    this.draggedObject?.classList.remove("is-object-dragging");
    this.draggedObject = null;
  }

  /** Moves the selected object by keyboard while preserving a valid DOM order. */
  moveSelectedObject(direction) {
    if (this.placeholderView) return false;
    const object = this.selectedObject;
    if (!object?.isConnected || !this.editor.contains(object)) return false;
    if (object.matches('.editra-media-frame[data-editra-media]')) {
      const matrix = getComputedStyle(object).transform;
      let x = 0;
      let y = 0;
      if (matrix && matrix !== "none") {
        const translation = new DOMMatrixReadOnly(matrix);
        x = translation.m41;
        y = translation.m42;
      }
      const distance = 8;
      if (direction === "left") x -= distance;
      else if (direction === "right") x += distance;
      else if (direction === "up") y -= distance;
      else y += distance;
      object.style.transform =
        `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0)`;
      this.selectObject(object);
      this.recordHistory();
      this.scheduleUpdate("object-move", () => {
        this.emitChange();
        this.refreshPageLayout();
      });
      return true;
    }
    const backwards = direction === "up" || direction === "left";
    let anchor = object;
    let sibling = backwards ? anchor.previousSibling : anchor.nextSibling;
    while (
      !sibling &&
      anchor.parentElement &&
      anchor.parentElement !== this.editor &&
      !anchor.parentElement.matches(
        "td,th,li,article,section[data-editra-imported-document='docx']",
      )
    ) {
      anchor = anchor.parentElement;
      sibling = backwards ? anchor.previousSibling : anchor.nextSibling;
    }
    if (!sibling) return false;
    if (object.hasAttribute("data-editra-placeholder") && anchor !== object) return false;
    if (backwards) sibling.before(object);
    else sibling.after(object);
    this.selectObject(object);
    if (object.hasAttribute("data-editra-placeholder")) return this.commitEdit();
    this.recordHistory();
    this.scheduleUpdate("object-move", () => {
      this.emitChange();
      this.refreshPageLayout();
    });
    return true;
  }

  /** Inserts a dragged object at a resolved block or caret position. */
  placeDraggedObject(object, placement, range = null, pointerX = null) {
    if (this.placeholderView || !object?.isConnected || !placement?.target) return false;
    if (object.hasAttribute("data-editra-placeholder") &&
        (!this.editor.contains(placement.target) || (range && !this.isRangeInside(range)))) return false;
    if (
      object.matches(
        ".editra-media-frame, .editra-table-frame, .editra-page-break, .editra-horizontal-line, .editra-table-of-contents",
      )
    ) {
      placement.target[placement.position](object);
    } else if (range && !object.contains(range.startContainer)) {
      range.insertNode(object);
    } else {
      placement.target[placement.position](object);
    }
    if (
      Number.isFinite(pointerX) &&
      object.matches('.editra-media-frame[data-editra-media]')
    ) {
      const container = object.closest(
        "td,th,li,article,section[data-editra-imported-document='docx']",
      ) || this.editor;
      const containerRect = container.getBoundingClientRect();
      const containerStyle = getComputedStyle(container);
      const contentLeft =
        containerRect.left + (Number.parseFloat(containerStyle.paddingLeft) || 0);
      const contentRight =
        containerRect.right - (Number.parseFloat(containerStyle.paddingRight) || 0);
      const objectWidth = object.getBoundingClientRect().width;
      const available = Math.max(0, contentRight - contentLeft - objectWidth);
      const offset = Math.min(
        available,
        Math.max(0, pointerX - contentLeft - objectWidth / 2),
      );
      object.style.marginLeft = `${Math.round(offset)}px`;
      object.style.marginRight = "0";
    }
    this.selectObject(object);
    if (object.hasAttribute("data-editra-placeholder")) return this.commitEdit();
    this.recordHistory();
    this.scheduleUpdate("object-move", () => {
      this.emitChange();
      this.refreshPageLayout();
    });
    return true;
  }

  /** Starts touch- and pointer-friendly object dragging with explicit cleanup. */
  beginObjectPointerDrag(event, object) {
    if (
      event.button !== 0 ||
      event.buttons !== 1 ||
      !object?.isConnected ||
      !this.editor.contains(object)
    ) {
      return;
    }
    this.activeObjectDragCleanup?.();
    const startX = event.clientX;
    const startY = event.clientY;
    const freePosition = object.matches(
      '.editra-media-frame[data-editra-media]',
    );
    const originalTransform = object.style.transform;
    const computedTransform = getComputedStyle(object).transform;
    const startTranslation = computedTransform && computedTransform !== "none"
      ? new DOMMatrixReadOnly(computedTransform)
      : null;
    const baseX = startTranslation?.m41 || 0;
    const baseY = startTranslation?.m42 || 0;
    const originalPointerEvents = object.style.pointerEvents;
    const originalWillChange = object.style.willChange;
    const dragWorkspace = this.toolbar?.workspace;
    const scrollElement =
      dragWorkspace?.scrollHeight > dragWorkspace?.clientHeight
        ? dragWorkspace
        : document.scrollingElement;
    const startScrollLeft = scrollElement?.scrollLeft || 0;
    const startScrollTop = scrollElement?.scrollTop || 0;
    const livePosition = () => ({
      x:
        baseX +
        latestX -
        startX +
        ((scrollElement?.scrollLeft || 0) - startScrollLeft),
      y:
        baseY +
        latestY -
        startY +
        ((scrollElement?.scrollTop || 0) - startScrollTop),
    });
    const nativeSources = [
      object,
      event.target.closest?.("[draggable='true']"),
    ].filter((item, index, values) => item && values.indexOf(item) === index);
    const nativeStates = nativeSources.map((item) => [item, item.draggable]);
    nativeSources.forEach((item) => {
      item.draggable = false;
    });
    let moved = false;
    let positionCommitted = false;
    let latestX = startX;
    let latestY = startY;

    const cleanup = () => {
      document.removeEventListener("pointermove", pointerMove, true);
      document.removeEventListener("pointerup", pointerUp, true);
      document.removeEventListener("pointercancel", pointerCancel, true);
      nativeStates.forEach(([item, draggable]) => {
        if (item.isConnected) item.draggable = draggable;
      });
      object.style.pointerEvents = originalPointerEvents;
      object.style.willChange = originalWillChange;
      delete object.dataset.editraLiveDrag;
      if (freePosition && moved && !positionCommitted) {
        object.style.transform = originalTransform;
      }
      this.handleObjectDragEnd();
      this.activeObjectDragCleanup = null;
    };
    const pointerMove = (moveEvent) => {
      if (moveEvent.pointerId !== event.pointerId) return;
      latestX = moveEvent.clientX;
      latestY = moveEvent.clientY;
      if (
        !moved &&
        Math.hypot(latestX - startX, latestY - startY) < 5
      ) {
        return;
      }
      moved = true;
      moveEvent.preventDefault();
      if (!freePosition && !this.objectDragGhost) {
        this.createObjectDragGhost(object, startX, startY);
      }
      const workspace = this.toolbar?.workspace;
      const workspaceRect = workspace?.getBoundingClientRect();
      if (
        workspaceRect &&
        workspace.scrollHeight > workspace.clientHeight
      ) {
        const edge = Math.min(64, workspaceRect.height / 4);
        if (latestY < workspaceRect.top + edge) workspace.scrollTop -= 24;
        else if (latestY > workspaceRect.bottom - edge) workspace.scrollTop += 24;
      } else if (latestY < 48) {
        global.scrollBy(0, -24);
      } else if (latestY > global.innerHeight - 48) {
        global.scrollBy(0, 24);
      }
      this.draggedObject = object;
      object.classList.add("is-object-dragging");
      if (freePosition) {
        const translated = livePosition();
        object.dataset.editraLiveDrag = "true";
        object.style.pointerEvents = "none";
        object.style.willChange = "transform";
        object.style.transform = `translate3d(${Math.round(
          translated.x,
        )}px, ${Math.round(translated.y)}px, 0)`;
        this.clearObjectDropTarget();
      } else {
        this.updateObjectDragGhost(latestX, latestY);
        this.showObjectDropTarget(
          this.resolveObjectDropTarget(latestX, latestY, object),
        );
      }
    };
    const pointerUp = (upEvent) => {
      if (upEvent.pointerId !== event.pointerId) return;
      latestX = upEvent.clientX;
      latestY = upEvent.clientY;
      if (moved) {
        upEvent.preventDefault();
        if (freePosition) {
          const translated = livePosition();
          object.style.transform = `translate3d(${Math.round(
            translated.x,
          )}px, ${Math.round(translated.y)}px, 0)`;
          positionCommitted = true;
          this.selectObject(object);
          this.recordHistory();
          this.scheduleUpdate("object-move", () => {
            this.emitChange();
            this.refreshPageLayout();
          });
        } else {
          const placement = this.resolveObjectDropTarget(
            latestX,
            latestY,
            object,
          );
          const range = this.rangeFromPoint(latestX, latestY);
          if (placement && range && !object.contains(range.startContainer)) {
            this.placeDraggedObject(object, placement, range, latestX);
          }
        }
      }
      cleanup();
    };
    const pointerCancel = (cancelEvent) => {
      if (cancelEvent.pointerId === event.pointerId) cleanup();
    };

    this.activeObjectDragCleanup = cleanup;
    document.addEventListener("pointermove", pointerMove, {
      capture: true,
      passive: false,
    });
    document.addEventListener("pointerup", pointerUp, {
      capture: true,
      passive: false,
    });
    document.addEventListener("pointercancel", pointerCancel, true);
  }

  /** Starts media resizing or selects a non-editable document object. */
  handleResizePointerDown(event) {
    const handle = event.target.closest?.(".editra-resize-handle");
    const frame = handle?.closest(".editra-media-frame");
    if (!handle || !frame || !this.editor.contains(frame)) {
      const tableMoveHandle = event.target.closest?.(
        ".editra-table-select-handle[data-editra-draggable='true']",
      );
      const selectable = tableMoveHandle
        ? tableMoveHandle.closest(".editra-table-frame")
        : event.target.closest?.(
            ".editra-media-frame, [contenteditable='false'][data-editra-selectable]",
          );
      if (
        selectable &&
        this.editor.contains(selectable) &&
        !event.target.closest("video, audio, button, input, select, textarea, a")
      ) {
        event.preventDefault();
        this.selectObject(selectable);
        this.beginObjectPointerDrag(
          event,
          this.draggableObject(event.target),
        );
      } else {
        this.clearObjectSelection();
      }
      return;
    }

    event.preventDefault();
    this.activeResizeCleanup?.();
    this.activeObjectDragCleanup?.();
    this.activeResizeFrame = frame;

    const direction = handle.dataset.direction;
    const startX = event.clientX;
    const startY = event.clientY;
    const startRect = frame.getBoundingClientRect();
    const emoji = frame.dataset.editraMedia === "emoji";
    const minWidth = emoji ? 24 : 120;
    const maxWidth = emoji
      ? Math.min(256, Math.max(64, this.editor.clientWidth - 32))
      : Math.max(160, this.editor.clientWidth - 32);
    const aspect = startRect.width / Math.max(startRect.height, 1);
    const pointerId = event.pointerId;
    let latestX = startX;
    let latestY = startY;
    frame.classList.add("is-media-resizing");
    handle.setPointerCapture?.(pointerId);

    const applyResize = () => {
      const horizontalDelta = latestX - startX;
      const verticalDelta = latestY - startY;
      const signedHorizontal = direction.includes("w")
        ? -horizontalDelta
        : horizontalDelta;
      const signedVertical = direction.includes("n")
        ? -verticalDelta
        : verticalDelta;
      const signedDelta = emoji && Math.abs(signedVertical) > Math.abs(signedHorizontal)
        ? signedVertical
        : signedHorizontal;
      const width = Math.min(
        maxWidth,
        Math.max(minWidth, startRect.width + signedDelta),
      );
      frame.style.width = `${width}px`;
      if (frame.dataset.editraMedia === "video" || emoji) {
        frame.style.height = `${width / aspect}px`;
        frame.style.aspectRatio = "auto";
      }
      if (emoji) frame.style.fontSize = `${width * 0.75}px`;
    };

    const handleMove = (moveEvent) => {
      if (moveEvent.pointerId !== pointerId) return;
      if (moveEvent.cancelable) moveEvent.preventDefault();
      latestX = moveEvent.clientX;
      latestY = moveEvent.clientY;
      this.scheduleUpdate("media-resize", applyResize);
    };

    const cleanupDrag = () => {
      document.removeEventListener("pointermove", handleMove);
      document.removeEventListener("pointerup", handleUp);
      document.removeEventListener("pointercancel", handleUp);
      this.pendingTasks.delete("media-resize");
      if (handle.hasPointerCapture?.(pointerId)) {
        handle.releasePointerCapture(pointerId);
      }
      frame.classList.remove("is-media-resizing");
      this.activeResizeCleanup = null;
      this.activeResizeFrame = null;
    };

    const handleUp = (upEvent) => {
      if (upEvent.pointerId !== pointerId) return;
      latestX = upEvent.clientX;
      latestY = upEvent.clientY;
      applyResize();
      cleanupDrag();
      this.recordHistory();
      this.scheduleUpdate("change", () => this.emitChange());
    };

    this.activeResizeCleanup = cleanupDrag;
    document.addEventListener("pointermove", handleMove);
    document.addEventListener("pointerup", handleUp);
    document.addEventListener("pointercancel", handleUp);
  }

  /** Selects one document object and exposes its properties to the toolbar. */
  selectObject(element) {
    if (!(element instanceof Element) || element === this.editor || !this.editor.contains(element)) return false;
    const range = document.createRange();
    range.selectNode(element);
    if (!this.isRangeInside(range)) return false;
    this.clearObjectSelection();
    this.selectedObject = element;
    this.editor.focus({ preventScroll: true });
    element.classList.add("is-object-selected");
    element.setAttribute("aria-selected", "true");
    this.restoreSelection(range);
    this.state.objectSelected = true;
    this.emitState();
    return element;
  }

  /** Removes visual and accessibility state from the selected object. */
  clearObjectSelection() {
    if (this.selectedObject) {
      this.selectedObject.classList.remove("is-object-selected");
      this.selectedObject.removeAttribute("aria-selected");
    }
    this.selectedObject = null;
    this.state.objectSelected = false;
  }

  /** Deletes the selected object and creates a safe caret destination. */
  deleteSelectedObject() {
    if (this.placeholderView) return false;
    const target = this.selectedObject;
    if (!target?.isConnected || !this.editor.contains(target)) return false;
    if (target.hasAttribute("data-editra-placeholder")) {
      const parent = target.parentElement;
      const offset = [...parent.childNodes].indexOf(target);
      this.clearObjectSelection();
      target.remove();
      this.placeCaret(parent, offset);
      return this.commitEdit();
    }
    const paragraph = document.createElement("p");
    paragraph.append(document.createElement("br"));
    target.before(paragraph);
    target.remove();
    this.clearObjectSelection();
    this.placeCaret(paragraph);
    return this.commitEdit();
  }

  #fieldValues = Object.create(null);
  #viewValues = null;
  #previewMarkup = null;
  #previewTemplate = null;

  #fields(root = this.editor) {
    return [...root.querySelectorAll("[data-editra-placeholder]")];
  }

  getPlaceholders() {
    return this.#fields().map(global.EditraDocumentSchema.fields.readField).filter(Boolean);
  }

  insertPlaceholder(options) { return this.executeCommand("insertPlaceholder", options); }
  editPlaceholder(key, patch) { return this.executeCommand("editPlaceholder", key, patch); }
  setPlaceholderValue(key, value) {
    return typeof key === "string" && this.setPlaceholderValues({ [key]: value });
  }
  setPlaceholderValues(values) { return this.executeCommand("setPlaceholderValues", values); }
  previewPlaceholders(values) { return this.executeCommand("previewPlaceholders", values); }
  previewRenderedTemplate(data) { return this.executeCommand("previewRenderedTemplate", data); }

  #previewRenderedTemplate(data) {
    if (this.pluginLoads.has("table") || this.placeholderView || this.editor.inert || this.editor.hidden || this.state.codeView ||
        this.pendingCode != null || this.editor.contentEditable !== "true") return false;
    const result = this.#renderRecord(this.editor, data);
    if (!result.valid) return result;
    const view = this.editor.cloneNode(false);
    const body = this.security.parseHTML(result.html).body;
    while (body.firstChild) view.append(body.firstChild);
    this.security.restoreDeferredStyles(view);
    if (view.querySelector("[data-editra-placeholder],[data-editra-repeat-row]")) return false;
    return this.#mountPreview(view, "preview", null);
  }
  mergePlaceholders(values) { return this.executeCommand("mergePlaceholders", values); }
  exitPreviewMode() { return this.executeCommand("exitPreviewMode"); }

  #writePlaceholder(options, key, target) {
    const { metadata, writeField, readField } = global.EditraDocumentSchema.fields;
    if (!options || typeof options !== "object" || Array.isArray(options) ||
        this.state.codeView || this.editor.contentEditable !== "true") return false;
    if (key === undefined) {
      const field = metadata(options);
      if (!field) return false;
      const node = document.createElement("span");
      writeField(node, field);
      return !!this.insertNode(node);
    }
    if (target && (!(target instanceof HTMLElement) || !this.editor.contains(target) ||
        target.dataset.editraPlaceholder !== key)) return false;
    const scope = target?.closest("tr[data-editra-repeat-row]");
    const targets = this.#fields().filter((node) => node.dataset.editraPlaceholder === key &&
      (!target || node.closest("tr[data-editra-repeat-row]") === scope));
    if (!targets.length || targets.some((node) => node.parentElement.closest('[contenteditable="false"]'))) return false;
    const updates = targets.map((node) => {
      const current = readField(node);
      if (!current) return null;
      if (options.type && current.type !== options.type) {
        delete current.allowedValues;
        delete current.format;
      }
      return metadata({ ...current, ...options });
    });
    if (updates.some((field) => !field)) return false;
    targets.forEach((node, index) => writeField(node, updates[index]));
    delete this.#fieldValues[key];
    return this.commitEdit();
  }

  #resolveFields(values = {}, partial = false) {
    const { readField, formatValue } = global.EditraDocumentSchema.fields;
    const errors = new Set();
    const known = new Set();
    if (!values || typeof values !== "object" || Array.isArray(values) ||
        ![null, Object.prototype].includes(Object.getPrototypeOf(values))) {
      return { valid: false, errors: ["Invalid values"] };
    }
    const resolved = { ...this.#fieldValues, ...values };
    let length = 0;
    const output = this.#fields().map((node) => {
      if (length > this.security.config.maxDocumentBytes) return "";
      const field = readField(node);
      if (!field) {
        errors.add("Invalid placeholder");
        return "";
      }
      const { key } = field;
      known.add(key);
      const supplied = Object.hasOwn(resolved, key);
      if (field.readOnly || node.parentElement.closest('[contenteditable="false"]')) {
        if (supplied) errors.add(key);
        return node.textContent;
      }
      const value = supplied ? resolved[key] : field.defaultValue ?? field.fallback;
      if (value === undefined && !supplied && (!field.required || partial)) return "";
      const text = formatValue(field, value);
      if (text === null) errors.add(key);
      length += text?.length || 0;
      return field.hidden ? "" : text;
    });
    if (length > this.security.config.maxDocumentBytes) errors.add("Merged document too large");
    for (const key of Object.keys(values)) if (!known.has(key)) errors.add("Unknown placeholder");
    return { valid: !errors.size, errors: [...errors], output, resolved };
  }

  validatePlaceholders(values) {
    const { valid, errors } = this.#resolveFields(values);
    return { valid, errors };
  }

  /** Ordered, independent results. Never mount a preview or dispatch a download. */
  async renderTemplateBatch(records, options = {}) {
    const fail = (code, path) => ({ valid: false, errors: [{ code, path }] });
    const reject = (code, path) => {
      this.announce("Batch unavailable. Check the template, data and limits.");
      return { ...fail(code, path), results: [] };
    };
    if (!Array.isArray(records)) return reject("invalid-batch", "records");
    if (!records.length) return reject("empty-batch", "records");
    if (records.length > 100) return reject("batch-limit", "records");
    if (!options || typeof options !== "object" || Array.isArray(options) ||
        ![undefined, "html", "docx"].includes(options.format)) return reject("invalid-format", "options.format");
    if (this.destroyed || this.state.codeView || this.pendingCode != null) return reject("unavailable", "template");
    const count = records.length;
    const format = options.format ?? "html";
    const paginated = options.paginated === true;
    if (options.paginated !== undefined && typeof options.paginated !== "boolean") return reject("invalid-input", "options.paginated");
    if (!this.security.permitCommand("renderTemplateBatch")) return reject("command-limit", "records");
    try { this.security.assertDOM(this.editor); }
    catch { return reject("resource-limit", "template"); }
    // Layout and table hydration may update the live DOM between DOCX exports.
    const template = this.editor.cloneNode(true);
    const results = [];
    let remaining = this.security.config.maxDocumentBytes;
    let nodesLeft = this.security.config.maxNodes;
    const generate = async (record) => {
      if (this.destroyed) return fail("unavailable", "template");
      const rendered = this.#renderRecord(template, record);
      if (rendered.errors[0]?.code === "resource-limit") remaining = 0;
      if (!rendered.valid) return rendered;
      const body = this.security.parseHTML(rendered.html).body;
      nodesLeft -= this.security.assertDOM(body);
      if (nodesLeft < 0) return fail("batch-limit", "document");
      if (body.querySelector("[data-editra-placeholder],[data-editra-repeat-row]")) {
        return fail("unresolved-field", "document");
      }
      if (format === "html" && !paginated) return { ...rendered, format };
      const plugin = await this.ensurePlugin("export");
      if (!plugin?.action?.renderDocument) return fail("export-unavailable", "document");
      const output = await plugin.action.renderDocument(this, rendered.html, format);
      return { valid: true, ...output, errors: [] };
    };
    for (let index = 0; index < count; index++) {
      if (remaining <= 0 || nodesLeft <= 0) {
        results.push(fail("batch-limit", "document"));
        continue;
      }
      try {
        const result = await generate(records[index]);
        const size = !result.valid ? 0 : result.blob?.size ?? new Blob([result.html]).size;
        if (size > remaining) {
          remaining = 0;
          results.push(fail("batch-limit", "document"));
        }
        else {
          remaining -= size;
          results.push(result);
        }
      } catch (error) {
        results.push(fail(error instanceof RangeError ? "resource-limit" : "generation-failed", "document"));
      }
    }
    const completed = results.filter(result => result.valid).length;
    this.announce(`Batch complete. ${completed} of ${count} documents generated.`);
    return { valid: completed === count, results, errors: [] };
  }

  /** Render one record and one repeated table row without editing the template. */
  renderTemplate(data) {
    if (!this.security.permitCommand("renderTemplate")) return { valid: false, errors: [{ code: "command-limit", path: "data" }] };
    return this.#renderRecord(this.editor, data);
  }

  #renderRecord(template, data) {
    try {
      this.security.assertDOM(template);
      return this.#expandTemplate(template, data);
    } catch (error) {
      return { valid: false, errors: [{ code: error instanceof RangeError ? "resource-limit" : "invalid-input", path: "data" }] };
    }
  }

  #expandTemplate(template, data) {
    const fail = (code, path) => ({ valid: false, errors: [{ code, path }] });
    const plain = (value) => value && typeof value === "object" && !Array.isArray(value) &&
      [null, Object.prototype].includes(Object.getPrototypeOf(value));
    if (!plain(data) || !plain(data.fields) || !plain(data.rows)) return fail("invalid-input", "data");
    if (!this.security.config.enabled || !this.security.config.sanitize) return fail("sanitizer-unavailable", "template");
    const clone = template.cloneNode(true);
    clone.querySelectorAll("[data-editra-flow-spacer],[data-editra-repeated-header]").forEach(node => node.remove());
    const marked = [...clone.querySelectorAll("tr[data-editra-repeat-row]")];
    if (marked.length !== 1 || clone.querySelectorAll("[data-editra-repeat-row]").length !== 1) {
      return fail("invalid-section", "template");
    }
    const row = marked[0];
    const table = row.closest("table");
    if (!table) return fail("invalid-section", "template");
    table.dataset.editraGeneratedRows = "true";
    // Table hydration defaults to allowing splits. Require an explicit choice for generated rows.
    const allowSplit = row.dataset.editraAllowRowSplitting ??
      (table.dataset.editraExplicitRowSplitting !== "false" && table.dataset.editraAllowRowSplitting);
    table.dataset.editraAllowRowSplitting = String(allowSplit === "true");
    const section = row.getAttribute("data-editra-repeat-row");
    if (!global.EditraDocumentSchema.fields.metadata({ key: section }) ||
        Object.keys(data.rows).length !== 1 || !Object.hasOwn(data.rows, section)) {
      return fail("invalid-section", "rows");
    }
    const items = data.rows[section];
    if (!Array.isArray(items) || !items.length) return fail("empty-rows", `rows.${section}`);
    const countNodes = (root) => {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_ALL);
      let count = 1;
      while (walker.nextNode()) count += 1;
      return count;
    };
    const templateNodeCount = countNodes(clone);
    const rowNodeCount = countNodes(row);
    const renderedNodeCount =
      templateNodeCount - rowNodeCount + rowNodeCount * items.length;
    if (!Number.isSafeInteger(renderedNodeCount) ||
        renderedNodeCount > this.security.config.maxNodes) {
      return fail("node-limit", `rows.${section}`);
    }
    const { readField, formatValue } = global.EditraDocumentSchema.fields;
    const render = (root, values, path) => {
      const seen = new Map();
      for (const node of root.querySelectorAll("[data-editra-placeholder]")) {
        const field = readField(node);
        if (!field) return { code: "invalid-field", path };
        const prior = seen.get(field.key);
        if (prior && JSON.stringify(prior) !== JSON.stringify(field)) return { code: "conflicting-field", path: `${path}.${field.key}` };
        seen.set(field.key, field);
        const supplied = Object.hasOwn(values, field.key);
        if (field.readOnly || node.parentElement?.closest('[contenteditable="false"]')) {
          if (supplied) return { code: "read-only-field", path: `${path}.${field.key}` };
          continue;
        }
        const value = supplied ? values[field.key] : field.defaultValue ?? field.fallback;
        if (value === undefined && !field.required) { node.replaceWith(document.createTextNode("")); continue; }
        const text = formatValue(field, value);
        if (text === null) return { code: supplied ? "invalid-value" : "missing-value", path: `${path}.${field.key}` };
        node.replaceWith(document.createTextNode(field.hidden ? "" : text));
      }
      for (const key of Object.keys(values)) {
        if (!seen.has(key)) return { code: "unknown-field", path };
      }
      return null;
    };
    const outside = [...clone.querySelectorAll("[data-editra-placeholder]")].filter(node => !row.contains(node));
    const outsideRoot = document.createElement("div");
    for (const node of outside) outsideRoot.append(node.cloneNode(true));
    const outsideError = render(outsideRoot, data.fields, "fields");
    if (outsideError) return { valid: false, errors: [outsideError] };
    outside.forEach((node, index) => { node.replaceWith(document.createTextNode(outsideRoot.childNodes[index].textContent)); });
    const replacement = document.createDocumentFragment();
    const encoder = new TextEncoder();
    let bytesLeft = this.security.config.maxDocumentBytes;
    for (let index = 0; index < items.length; index++) {
      if (!plain(items[index])) return fail("invalid-item", `rows.${section}[${index}]`);
      const copy = row.cloneNode(true);
      copy.removeAttribute("data-editra-repeat-row");
      const error = render(copy, items[index], `rows.${section}[${index}]`);
      if (error) return { valid: false, errors: [error] };
      bytesLeft -= encoder.encode(copy.outerHTML).byteLength;
      if (bytesLeft < 0) return fail("resource-limit", "document");
      replacement.append(copy);
    }
    row.replaceWith(replacement);
    try {
      const html = this.sanitizeHTML(this.documentSchema.contract.normalize(clone).innerHTML, { kind: "template render" });
      this.security.assertSize(html, "generated document");
      this.security.assertDOM(this.security.parseHTML(html).body);
      return { valid: true, html, errors: [] };
    } catch (error) {
      if (error instanceof RangeError) return fail("resource-limit", "document");
      if (error instanceof TypeError) return fail("invalid-document", "document");
      throw error;
    }
  }

  // The template remains the sole source for persistence, history and collaboration.
  #showFields(values, mode) {
    if (this.editor.inert || this.editor.hidden || !this.#fields().length || this.state.codeView || this.pendingCode != null ||
        this.editor.contentEditable !== "true") return false;
    const result = this.#resolveFields(values);
    if (!result.valid) return false;
    const view = this.editor.cloneNode(true);
    this.#fields(view).forEach((node, i) => node.replaceWith(document.createTextNode(result.output[i])));
    return this.#mountPreview(view, mode, structuredClone(result.resolved));
  }

  #mountPreview(view, mode, values) {
    view.removeAttribute("id");
    view.querySelectorAll("[id]").forEach((node) => node.removeAttribute("id"));
    view.contentEditable = "false";
    view.setAttribute("aria-readonly", "true");
    view.querySelectorAll("[contenteditable]").forEach((node) => node.contentEditable = "false");
    view.querySelectorAll("button,input,select,textarea").forEach((node) => node.disabled = true);
    view.querySelectorAll("[name]").forEach((node) => node.removeAttribute("name"));
    view.dataset.editraView = mode;
    const rendered = values === null;
    const transferFocus = rendered && this.editor.contains(document.activeElement);
    if (rendered) {
      view.tabIndex = 0;
      view.setAttribute("aria-label", "Generated document preview");
      view.addEventListener("keydown", event => {
        if (event.key !== "Escape" || event.isComposing || event.defaultPrevented) return;
        event.preventDefault();
        this.exitPreviewMode();
      });
    }
    this.security.assertSize(view.innerHTML, "merged document");
    this.#previewTemplate = this.editor.innerHTML;
    this.#previewMarkup = view.innerHTML;
    this.#viewValues = values;
    this.placeholderView = view;
    this.editor.after(view);
    this.editor.hidden = true;
    this.editor.inert = true;
    this.state.placeholderMode = mode;
    if (transferFocus) view.focus({ preventScroll: true });
    this.emitState();
    return true;
  }

  #closeFields(destroying = false) {
    if (!this.placeholderView) return false;
    const restoreFocus = this.placeholderView.contains(document.activeElement);
    this.placeholderView.remove();
    this.#previewTemplate = this.#previewMarkup = null;
    this.placeholderView = this.#viewValues = null;
    this.editor.hidden = this.editor.inert = false;
    delete this.state.placeholderMode;
    if (destroying) return true;
    if (restoreFocus) this.editor.focus({ preventScroll: true });
    this.refreshPageLayout();
    this.emitState();
    return true;
  }

  /** Fail closed on tampered metadata, values or a changed template before export. */
  _placeholderExportSurface() {
    const nodes = this.#fields();
    if (nodes.some((node) => !global.EditraDocumentSchema.fields.readField(node))) {
      throw new Error("Invalid placeholder metadata");
    }
    if (!this.placeholderView) return this.editor;
    const validFields = this.#viewValues === null || this.#resolveFields(this.#viewValues).valid;
    if (!validFields || !this.placeholderView.isConnected || this.placeholderView.contentEditable !== "false" ||
        this.editor.innerHTML !== this.#previewTemplate ||
        this.placeholderView.innerHTML !== this.#previewMarkup) throw new Error("Stale placeholder preview");
    return this.placeholderView;
  }

  /** Inserts a DOM node at the restored selection and records the change. */
  insertNode(node) {
    if (this.destroyed) return false;

    if (!this.focusForCommand()) return false;
    const range = this.activeRange(true);
    if (!range) return false;
    range.deleteContents();
    range.insertNode(node);
    return this.commitEdit(node, { caretAfter: node });
  }

  /** Wraps the current selection in a validated link. */
  insertLink(options = {}) {
    const url = String(options.url || "").trim();
    if (!url || !this.security.isSafeUrl(url)) return false;
    const range = this.commandRange();
    if (!range) return false;
    const selectedText = range.toString();
    const text = String(options.text || selectedText || url).trim() || url;
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.textContent = text;
    anchor.title = "Ctrl+click to open link";
    range.deleteContents();
    range.insertNode(anchor);
    return this.commitEdit(anchor, { caretAfter: anchor });
  }

  /** Opens the accessible link editor while preserving the original selection. */
  openLinkDialog(options = {}) {
    document
      .querySelector(".editra-media-dialog")
      ?.dispatchEvent(new CustomEvent("editra:close"));
    this.captureSelection();
    const savedRange = this.snapshotRange();
    const selectedText = savedRange?.toString() || "";
    const dialog = document.createElement("div");
    dialog.className = "editra-media-dialog editra-link-dialog";
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-label", "Insert link");
    dialog.innerHTML = this.security.trustedUIHTML(`
      <div class="editra-dialog-heading">Insert link</div>
      <div class="editra-link-form">
        <label><span>Text to display</span><input type="text" data-editra-link-text /></label>
        <label><span>Link URL</span><input type="text" inputmode="url" placeholder="https://example.com" data-editra-link-url required /></label>
        <div class="editra-link-error" role="alert" aria-live="polite"></div>
        <div class="editra-link-actions">
          <button type="button" data-editra-link-cancel>Cancel</button>
          <button type="button" data-editra-link-submit>Insert</button>
        </div>
      </div>
    `, "link dialog");
    document.body.append(dialog);
    const trigger = options.anchor || this.toolbar.getButton("link");
    const triggerRect =
      options.anchorRect || trigger?.getBoundingClientRect() || null;
    if (triggerRect) {
      const width = 330;
      dialog.style.left = `${Math.max(
        12,
        Math.min(triggerRect.left, global.innerWidth - width - 12),
      )}px`;
      dialog.style.top = `${Math.min(
        triggerRect.bottom + 8,
        global.innerHeight - 260,
      )}px`;
    } else {
      dialog.style.left = "50%";
      dialog.style.top = "50%";
      dialog.style.transform = "translate(-50%, -50%)";
    }
    const form = dialog.querySelector(".editra-link-form");
    const textInput = dialog.querySelector("[data-editra-link-text]");
    const urlInput = dialog.querySelector("[data-editra-link-url]");
    const error = dialog.querySelector(".editra-link-error");
    const cancel = dialog.querySelector("[data-editra-link-cancel]");
    const submit = dialog.querySelector("[data-editra-link-submit]");
    textInput.value = String(options.text || selectedText);
    urlInput.value = String(options.url || "");
    let unregister = () => {};
    let closed = false;

    const close = () => {
      if (closed) return;
      closed = true;
      dialog.removeEventListener("editra:close", close);
      dialog.removeEventListener("keydown", handleKeydown);
      submit.removeEventListener("click", handleSubmit);
      cancel.removeEventListener("click", close);
      document.removeEventListener("pointerdown", handleOutside);
      dialog.remove();
      unregister();
    };
    const handleSubmit = (event) => {
      event.preventDefault();
      const url = urlInput.value.trim();
      if (!url || !this.security.isSafeUrl(url)) {
        error.textContent = "Enter a safe http, https, email, or telephone link.";
        urlInput.focus({ preventScroll: true });
        return;
      }
      if (savedRange && !this.restoreSelection(savedRange)) return;
      const inserted = this.insertLink({ url, text: textInput.value });
      if (inserted) close();
    };
    const handleOutside = (event) => {
      if (this.toolbar?.popup?.panel === dialog) return;
      if (!dialog.contains(event.target) && event.target !== trigger) close();
    };
    const handleKeydown = (event) => {
      if (event.key === "Escape") close();
      else if (event.key === "Enter" && event.target instanceof HTMLInputElement) {
        handleSubmit(event);
      }
    };
    dialog.addEventListener("editra:close", close);
    dialog.addEventListener("keydown", handleKeydown);
    submit.addEventListener("click", handleSubmit);
    cancel.addEventListener("click", close);
    document.addEventListener("pointerdown", handleOutside);
    unregister = this.registerCleanup(close);
    requestAnimationFrame(() =>
      (urlInput.value ? textInput : urlInput).focus({ preventScroll: true }),
    );
    return dialog;
  }

  /** Requests a media URL from the host callback or the built-in dialog. */
  requestMediaUrl(kind) {
    if (typeof this.options.requestUrl === "function") {
      return this.options.requestUrl(kind, this);
    }
    return window.prompt(`Enter the ${kind} URL:`)?.trim() ?? "";
  }

  /**
   * Registers cleanup owned by a plugin or optional editor feature.
   * The returned function unregisters the callback after early cleanup.
   *
   * @param {Function} callback Cleanup function.
   * @returns {Function} Idempotent function that unregisters cleanup.
   */
  registerCleanup(callback) {
    if (typeof callback !== "function") {
      throw new TypeError("Cleanup must be a function.");
    }
    this.cleanups.add(callback);
    return () => this.cleanups.delete(callback);
  }

  #releaseCleanups(retained = new Set()) {
    const failures = [];
    for (const cleanup of [...this.cleanups]) {
      if (retained.has(cleanup) || !this.cleanups.delete(cleanup)) continue;
      try { cleanup(); }
      catch (error) { failures.push(error); }
    }
    return failures;
  }

  /** Tracks a temporary object URL until its node or editor is removed. */
  registerObjectUrl(url, node = null) {
    this.objectUrls.set(url, node);
    return url;
  }

  /** Revokes temporary URLs whose document nodes are no longer connected. */
  releaseRemovedObjectUrls() {
    if (this.activeResizeFrame && !this.activeResizeFrame.isConnected) {
      this.activeResizeCleanup?.();
    }
    this.objectUrls.forEach((node, url) => {
      if (node && !node.isConnected) {
        URL.revokeObjectURL(url);
        this.objectUrls.delete(url);
      }
    });
  }

  /** Restores interactive behavior on persisted media, tables, and plugin nodes. */
  rehydrate() {
    this.editor.querySelectorAll("a[href]").forEach((link) => {
      if (!link.title) link.title = "Ctrl+click to open link";
    });
    this.editor
      .querySelectorAll("img, video, iframe[data-editra-video]")
      .forEach((media) => {
        const kind = media.tagName === "IMG" ? "image" : "video";
        this.makeMediaResizable(media, kind);
      });
    this.editor
      .querySelectorAll(".editra-barcode, .editra-qr-code")
      .forEach((code) => {
        const kind = code.classList.contains("editra-barcode") ? "barcode" : "qr";
        if (kind === "barcode") {
          code.querySelectorAll("svg text").forEach((label) => {
            label.style.fontFamily = "Arial, sans-serif";
          });
          if (/Editra\s+(?:Code|EAN)/i.test(code.style.fontFamily)) {
            code.style.removeProperty("font-family");
          }
          delete code.dataset.editraBarcodeFont;
        }
        this.makeMediaResizable(code, kind);
      });
    this.editor.querySelectorAll(".editra-emoji-object").forEach((emoji) => {
      emoji.contentEditable = "false";
      emoji.draggable = false;
      delete emoji.dataset.editraSelectable;
      delete emoji.dataset.editraDraggable;
      this.makeMediaResizable(emoji, "emoji");
    });
    this.editor
      .querySelectorAll(
        ".editra-page-break,.editra-horizontal-line,.editra-table-of-contents",
      )
      .forEach((object) => {
        object.contentEditable = "false";
        object.draggable = true;
        object.dataset.editraSelectable = "true";
        object.dataset.editraDraggable = "true";
        if (!object.classList.contains("editra-horizontal-line")) {
          this.ensureObjectMoveHandle(
            object,
            object.classList.contains("editra-page-break")
              ? "page break"
              : "table of contents",
          );
        }
      });

    this.plugins.forEach(plugin => this.#hydratePlugin(plugin));
    if (
      this.editor.querySelector("table") &&
      this.plugins.has("table") &&
      !this.plugins.get("table").action
    ) {
      this.ensurePlugin("table");
    }
    if (
      this.editor.querySelector("[data-editra-document-part]") &&
      this.plugins.has("headerfooter") &&
      !this.plugins.get("headerfooter").action
    ) {
      this.ensurePlugin("headerfooter");
    }
    if (
      this.editor.querySelector("[data-editra-ruler-state]") &&
      this.plugins.has("ruler") &&
      !this.plugins.get("ruler").action
    ) {
      this.ensurePlugin("ruler");
    }
  }

  /** Capture the pre-edit caret only at a group boundary. */
  handleBeforeInput(event) {
    const protectedNode = (node) =>
      (node instanceof Element ? node : node?.parentElement)?.closest("[data-editra-placeholder]");
    const selection = global.getSelection();
    if (this.placeholderView || protectedNode(selection?.anchorNode) || protectedNode(selection?.focusNode)) {
      event.preventDefault();
      return;
    }
    if (this.nativeCommandActive) return;
    if (event.inputType !== "insertText" || !this.#continuesTyping()) {
      this.#historyBoundary();
    }
  }

  #continuesTyping() {
    const group = this.typingGroup;
    const live = group && this.activeRange(true);
    return live?.collapsed && live.startContainer === group.node &&
      live.startOffset === group.offset;
  }

  handleInput(event) {
    // A native edit legitimately advances the live caret. Pending snapshots
    // remain independently validated against their original boundaries.
    this.selection = null;
    this.captureSelection();
    if (this.nativeCommandActive) return;
    // Commit before another command can run in the same animation frame.
    if (!this.#validateEditSize()) {
      this.typingGroup = null;
      return;
    }
    const caret = this.selection;
    const typing = event?.inputType === "insertText" && caret?.collapsed;
    const previous = typing && this.typingGroup && performance.now() - this.typingGroup.time < 1000
      ? this.typingGroup : null;
    const group = typing ? {
      node: caret.startContainer, offset: caret.startOffset, time: performance.now(),
      key: previous?.key ?? Symbol("typing"),
    } : null;
    if (this.recordHistory(false, group)) {
      // Retain the pre-command DOM, but normalize only the last input in this frame.
      const snapshot = this.editor.cloneNode(true);
      this.scheduleUpdate(this.#inputKey, () =>
        this.emitChange(this.#serializeClone(snapshot), snapshot.textContent ?? ""));
      this.scheduleUpdate("page-layout", () => this.refreshPageLayout());
    }
  }

  #validateEditSize() {
    try {
      this.security.assertSize(this.editor.innerHTML, "edited document");
      return true;
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      const snapshot = this.history[this.historyIndex] ?? "";
      this.editor.innerHTML = this.security.trustedHTML(snapshot, "last valid history snapshot");
      this.security.restoreDeferredStyles(this.editor);
      this.emitState();
      return false;
    }
  }

  /** Read the browser-owned transfer synchronously, before hooks or plugin loads. */
  handlePaste(event) {
    if (this.destroyed || event.defaultPrevented || !this.editor.contains(event.target)) return false;
    event.preventDefault();
    const rich = this.plugins.has("paste");
    if (rich) event.stopImmediatePropagation();
    const clipboard = event.clipboardData;
    if (!clipboard) return false;
    this.#historyBoundary();
    const saved = this.#pasteRange();
    if (!saved) return false;
    let html, text, files, types;
    try {
      html = rich ? clipboard.getData?.("text/html") : "";
      text = clipboard.getData?.("text/plain");
      files = Array.from(clipboard.files ?? []);
      types = Array.from(clipboard.types ?? []);
      if (!files.length) {
        for (const item of Array.from(clipboard.items ?? [])) {
          if (item?.kind !== "file") continue;
          const file = item.getAsFile?.();
          if (file) files.push(file);
        }
      }
    } catch (error) {
      if (error instanceof DOMException || error instanceof TypeError) return false;
      throw error;
    }

    // Without the plugin the original text/image fallback has no rich paste hooks.
    if (!rich) return this.pasteContent({ text, files }, saved);
    const payload = {
      html: String(this.#safePasteHTML(html)),
      text: typeof text === "string" ? text : "",
      files, types,
      sanitizePaste: Boolean(this.options.sanitizePaste),
      nativeEvent: event,
      editor: this,
      cancelled: false,
      cancel() { this.cancelled = true; },
    };
    const pasteEvent = new CustomEvent("editra:paste", {
      bubbles: true, cancelable: true, detail: payload,
    });
    this.editor.dispatchEvent(pasteEvent);
    if (pasteEvent.defaultPrevented) payload.cancel();
    const apply = (result) => {
      if (result === false || payload.cancelled || pasteEvent.defaultPrevented) return false;
      if (typeof result === "string") payload.html = result;
      else if (result && typeof result === "object") {
        if ("html" in result) payload.html = result.html;
        if ("text" in result) payload.text = result.text;
      }
      return this.pasteContent(payload, saved);
    };
    const result = typeof this.options.onPaste === "function" ? this.options.onPaste(payload) : undefined;
    return typeof result?.then === "function" ? result.then(apply) : apply(result);
  }

  #pasteRange() {
    const saved = this.snapshotRange();
    if (saved || this.selection || global.getSelection()?.rangeCount) return saved;
    // A fresh editor has no caret. Anchor at its end without moving focus on rejection.
    const range = document.createRange();
    range.selectNodeContents(this.editor);
    range.collapse(false);
    return this.snapshotRange(range);
  }

  #safePasteHTML(html, trusted = false) {
    if (typeof html !== "string" || !html.trim()) return "";
    const { enabled, sanitize } = this.security.config;
    if (!enabled || !sanitize) return "";
    try {
      return this.sanitizeHTML(html, { kind: "paste", trusted });
    } catch (error) {
      // The security layer has already reported size, depth or stability violations.
      if (error instanceof RangeError || error instanceof TypeError) return "";
      throw error;
    }
  }

  /** Check the combined document before restoring focus or touching the live DOM.
   * Translate the two boundaries into a detached copy so replacement pastes
   * count only the content that will remain.
   */
  #preparePaste(saved, content) {
    if (!this.isRangeInside(saved)) return null;
    const copy = this.editor.cloneNode(true);
    const counterpart = node => this.#nodePath(node).reduce((parent, index) => parent.childNodes[index], copy);
    const trial = document.createRange();
    trial.setStart(counterpart(saved.startContainer), saved.startOffset);
    trial.setEnd(counterpart(saved.endContainer), saved.endOffset);
    trial.deleteContents();
    trial.insertNode(content.cloneNode(true));
    if (copy.querySelectorAll("[data-editra-repeat-row]").length > 1) return null;
    try {
      this.security.sanitize(copy.innerHTML, { kind: "pasted document" });
    } catch (error) {
      if (error instanceof RangeError || error instanceof TypeError) return null;
      throw error;
    }
    this.#historyBoundary(saved);
    return this.commandRange(saved);
  }

  /** Shared insertion path for native transfers and programmatic rich paste.
   * Never restore a range or delete content until an insertion has been accepted.
   */
  pasteContent({ html, text, files = [] }, saved = this.#pasteRange()) {
    if (this.placeholderView) return false;
    if (!this.isRangeInside(saved)) return false;
    const clean = this.#safePasteHTML(html, true);
    if (String(clean).trim()) {
      const fragment = saved.createContextualFragment(clean);
      this.plugins.get("paste")?.action?.normalizeLists?.(fragment);
      this.documentSchema.contract.normalizeDOM(fragment);
      fragment.querySelectorAll("img:not([src]),iframe:not([src])").forEach(node => node.remove());
      const media = fragment.querySelector(
        "img,video,audio,iframe,table,hr,.editra-page-break,.editra-emoji-object,.editra-barcode,.editra-qr-code,[data-editra-document-part]",
      );
      if (fragment.textContent.trim() || media || fragment.querySelector("br,svg")) {
        const range = this.#preparePaste(saved, fragment);
        if (!range) return false;
        const last = fragment.lastChild;
        range.deleteContents();
        range.insertNode(fragment);
        if (media) this.rehydrate();
        const caretAfter = last.closest?.(".editra-media-frame,.editra-table-frame") || last;
        return this.commitEdit(true, { caretAfter });
      }
    }

    const image = Array.isArray(files) && files.find(file =>
      file instanceof Blob && file.size > 0 && file.type.startsWith("image/"),
    );
    const rich = this.plugins.has("paste");
    if (image && !rich && this.plugins.has("image")) return this.#pasteImage(image, saved);
    if (typeof text === "string" && text.length) {
      try {
        this.security.assertSize(text, "pasted text");
      } catch (error) {
        if (error instanceof RangeError) return false;
        throw error;
      }
      if (rich && this.plugins.has("lists") && !this.containingBlock(saved, "pre,code")) {
        const list = this.plugins.get("paste").action?.listHTML?.(text);
        if (list) return this.pasteContent({ html: list }, saved);
      }
      if (!this.#preparePaste(saved, document.createTextNode(text))) return false;
      return this.execCommand("insertText", text);
    }
    return image && rich ? this.#pasteImage(image, saved) : false;
  }

  async #pasteImage(file, saved) {
    if (!this.security.config.allowDataImages || this.options.disabledPlugins?.includes("image")) return false;
    let action;
    if (this.plugins.has("image")) {
      action = (await this.ensurePlugin("image"))?.action;
    } else {
      // Paste-only configurations historically accept images. Reuse the same
      // reader and limits without enabling image toolbar commands.
      await this.loadRuntimeScript(PLUGIN_DEFINITIONS.image.file);
      action = global.EditraPlugins?.image;
    }
    if (!action?.insertFile || !this.isRangeInside(saved)) return false;
    try {
      return action.insertFile(this, file, {}, saved);
    } catch (error) {
      if (error instanceof RangeError) return false;
      throw error;
    }
  }

  /** Handles object movement/deletion and core keyboard shortcuts. */
  handleKeydown(event) {
    const focusedMovable = this.draggableObject(event.target);
    if (event.target.matches?.("span[data-editra-placeholder]") &&
        ["Enter", " ", "Backspace", "Delete"].includes(event.key)) {
      event.preventDefault();
      if (!this.selectObject(event.target)) return;
    }
    if (
      (this.selectedObject?.isConnected || focusedMovable) &&
      event.altKey &&
      event.shiftKey &&
      ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key)
    ) {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (focusedMovable && focusedMovable !== this.selectedObject) {
        this.selectObject(focusedMovable);
      }
      this.moveSelectedObject(event.key.slice(5).toLowerCase());
      return;
    }
    if (
      (event.key === "Delete" || event.key === "Backspace") &&
      this.selectedObject?.isConnected
    ) {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (this.selectedObject.hasAttribute("data-editra-placeholder")) this.executeCommand("deleteSelectedObject");
      else this.deleteSelectedObject();
      return;
    }
    const modifier = event.ctrlKey || event.metaKey;
    if (!modifier) return;

    const key = event.key.toLowerCase();
    const shortcutPlugins = [...this.plugins.values()].filter(
      (plugin) => plugin.shortcut === key,
    );

    if (key === "z") {
      event.preventDefault();
      event.shiftKey ? this.redo() : this.undo();
    } else if (key === "y") {
      event.preventDefault();
      this.redo();
    } else if (shortcutPlugins.length) {
      event.preventDefault();
      this.applyFormat(shortcutPlugins[0].name);
    }
  }

  /** Opens safe links only when the user uses the explicit modifier gesture. */
  handleEditorClick(event) {
    const link = event.target.closest?.("a[href]");
    if (!link || !this.editor.contains(link) || (!event.ctrlKey && !event.metaKey)) {
      return;
    }
    const url = link.getAttribute("href") || "";
    if (!this.security.isSafeUrl(url)) {
      event.preventDefault();
      this.showNotice("This link was blocked because its address is unsafe.", {
        tone: "error",
      });
      return;
    }
    event.preventDefault();
    global.open(new URL(url, document.baseURI).href, "_blank", "noopener,noreferrer");
  }

  /** Captures an in-editor selection and updates formatting controls. */
  handleSelectionChange() {
    if (this.typingGroup && !this.#continuesTyping()) this.typingGroup = null;
    this.scheduleUpdate("selection", () => {
      const saved = this.selection;
      const live = this.activeRange(true);
      if (live && this.rangeBoundaries.get(saved)?.reported && this.isRangeInside(saved) &&
          live.compareBoundaryPoints(Range.START_TO_START, saved) === 0 &&
          live.compareBoundaryPoints(Range.END_TO_END, saved) === 0) return;
      if (!this.toolbar.card.contains(document.activeElement) || this.editor.contains(document.activeElement)) {
        this.captureSelection();
      }
      this.emitState();
    });
  }

  /** Emits the public focus callback with the current editor instance. */
  handleFocus(event) {
    this.typingGroup = null;
    this.state.focused = true;
    this.emitState();
    if (typeof this.options.onFocus === "function") {
      this.options.onFocus({ event, editor: this });
    }
  }

  /** Emits the public blur callback without discarding saved selection state. */
  handleBlur(event) {
    this.typingGroup = null;
    this.captureSelection();
    this.state.focused = false;
    this.emitState();
    if (typeof this.options.onBlur === "function") {
      this.options.onBlur({ event, editor: this });
    }
  }

  /** Restores textarea-backed content after its containing form resets. */
  handleFormReset() {
    clearTimeout(this.formResetTimer);
    this.formResetTimer = setTimeout(() => {
      if (!this.destroyed && this.host instanceof HTMLTextAreaElement) {
        this.setCode(this.host.value);
      }
    }, 0);
  }

  /** Reject foreign editors and boundaries inside non-editable objects.
   * A range around an atomic object has editable parent boundaries and is valid.
   */
  isRangeInside(range) {
    if (this.destroyed || !this.editor.isConnected || !(range instanceof Range)) return false;
    const owned = (node) => {
      if (!node || !this.editor.contains(node)) return false;
      const element = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
      return element?.closest('.editra-editor,[contenteditable="false"]') === this.editor;
    };
    if (!owned(range.startContainer) || !owned(range.endContainer)) return false;
    // DOM Ranges are live. Removal can silently retarget even a cloned range.
    const saved = this.rangeBoundaries.get(range);
    if (!saved) return true;
    if (saved.start !== range.startContainer || saved.end !== range.endContainer) return false;
    // Prepending editor metadata shifts element offsets without moving the
    // selection relative to its content. Compare the adjacent nodes instead.
    const startMatches = saved.first
      ? saved.first === saved.start.childNodes[range.startOffset]
      : saved.from === range.startOffset;
    const endMatches = saved.last
      ? saved.last === saved.end.childNodes[range.endOffset - 1]
      : saved.to === range.endOffset;
    if (range.collapsed && saved.from === saved.to && saved.start === saved.end) {
      if (!saved.first && saved.last) return endMatches;
      if (saved.first && !saved.last) return startMatches;
    }
    return startMatches && endMatches;
  }

  activeRange(liveOnly = false) {
    const selection = global.getSelection();
    const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
    const old = this.selection;
    // Removing a subtree also moves the browser selection to its former parent.
    if (range && old && !this.isRangeInside(old) &&
        range.startContainer === old.startContainer && range.startOffset === old.startOffset &&
        range.endContainer === old.endContainer && range.endOffset === old.endOffset) return null;
    if (this.isRangeInside(range)) return range;
    return !liveOnly && this.isRangeInside(this.selection) ? this.selection : null;
  }

  snapshotRange(range = this.activeRange()) {
    if (!this.isRangeInside(range)) return null;
    const copy = range.cloneRange();
    const selection = global.getSelection();
    const backwards = this.rangeBoundaries.get(range)?.backwards ??
      (!range.collapsed && selection?.anchorNode === range.endContainer &&
        selection.anchorOffset === range.endOffset && selection.focusNode === range.startContainer &&
        selection.focusOffset === range.startOffset);
    const { startContainer: start, endContainer: end, startOffset: from, endOffset: to } = copy;
    this.rangeBoundaries.set(copy, {
      start, end, from, to, backwards, first: start.childNodes[from], last: end.childNodes[to - 1],
    });
    return copy;
  }

  captureSelection() {
    const live = this.activeRange(true);
    const saved = this.snapshotRange(live);
    if (!saved) return false;
    this.selection = saved;
    return true;
  }

  restoreSelection(range = this.selection) {
    const selection = global.getSelection();
    const saved = this.snapshotRange(range);
    if (!selection || !saved) return false;
    selection.removeAllRanges();
    if (this.rangeBoundaries.get(saved).backwards && selection.setBaseAndExtent) {
      selection.setBaseAndExtent(saved.endContainer, saved.endOffset, saved.startContainer, saved.startOffset);
    } else {
      selection.addRange(saved.cloneRange());
    }
    this.selection = saved;
    return true;
  }

  focusForCommand() {
    if (this.placeholderView) return false;
    if (this.destroyed || (this.selection && !this.restoreSelection())) return false;
    if (global.getSelection()?.rangeCount && !this.activeRange(true)) return false;
    this.editor.focus({ preventScroll: true });
    return true;
  }

  /** Never substitute another live selection for a failed restoration. */
  commandRange(saved = this.selection, allowInitialCaret = false) {
    if (this.placeholderView) return null;
    if (allowInitialCaret && !saved && !this.selection && !global.getSelection()?.rangeCount) {
      this.placeCaretAtEnd();
    }
    if (saved && !this.restoreSelection(saved)) return null;
    return this.activeRange(true);
  }

  containingBlock(range = this.activeRange(), selector = "p,div,h1,h2,h3,h4,h5,h6,li,blockquote,pre,td,th,table,figure,form,section,article") {
    if (!this.isRangeInside(range)) return null;
    const node = range.commonAncestorContainer;
    const element = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
    const block = element?.closest(selector);
    return block && this.editor.contains(block) ? block : null;
  }

  placeCaret(node, offset = 0) {
    if (!(node instanceof Element || node instanceof Text) || !this.editor.contains(node) ||
        node.matches?.("img,br,hr,input,video,iframe") || !Number.isInteger(offset) ||
        offset < 0 || offset > (node.nodeType === Node.TEXT_NODE ? node.length : node.childNodes.length)) return false;
    const range = document.createRange();
    range.setStart(node, offset);
    range.collapse(true);
    return this.restoreSelection(range);
  }

  #nodePath(node) {
    const path = [];
    while (node !== this.editor) {
      const parent = node.parentNode;
      path.push(Array.prototype.indexOf.call(parent.childNodes, node));
      node = parent;
    }
    return path.reverse();
  }

  // Parsing HTML merges adjacent text siblings, including those split by paste.
  #historyPoint(node, offset) {
    if (node.childNodes[offset - 1] instanceof Text && node.childNodes[offset] instanceof Text) {
      node = node.childNodes[offset];
      offset = 0;
    }
    while (node instanceof Text && node.previousSibling instanceof Text) {
      node = node.previousSibling;
      offset += node.length;
    }
    return { path: this.#nodePath(node), offset };
  }

  // Bookmarks contain no live nodes. Replacing innerHTML invalidates DOM ranges.
  #historySelection(range = this.activeRange()) {
    const saved = this.snapshotRange(range);
    if (!saved) return null;
    return {
      start: this.#historyPoint(saved.startContainer, saved.startOffset),
      end: this.#historyPoint(saved.endContainer, saved.endOffset),
      backwards: this.rangeBoundaries.get(saved).backwards,
    };
  }

  #historyBoundary(range = this.activeRange()) {
    this.typingGroup = null;
    const bookmark = this.#historySelection(range);
    if (bookmark && this.historyIndex >= 0) this.historySelections[this.historyIndex] = bookmark;
  }

  #restoreBookmark(bookmark) {
    if (!bookmark) return this.placeCaretAtEnd();
    // Normalization or hydration can remove a descendant. Stop at the nearest
    // surviving editable boundary, never inside a non-editable object.
    const resolve = ({ path, offset }) => {
      let node = this.editor;
      for (const index of path) {
        const child = node.childNodes[index];
        if (!child || child.matches?.('[contenteditable="false"],.editra-editor,br,img,hr,input,video,iframe')) {
          offset = index;
          break;
        }
        node = child;
      }
      return [node, Math.min(offset, node instanceof CharacterData ? node.length : node.childNodes.length)];
    };
    const range = document.createRange();
    range.setStart(...resolve(bookmark.start));
    range.setEnd(...resolve(bookmark.end));
    const saved = this.snapshotRange(range);
    if (!saved) return this.placeCaretAtEnd();
    this.rangeBoundaries.get(saved).backwards = bookmark.backwards;
    return this.restoreSelection(saved);
  }

  /**
   * Stores a sanitized document snapshot for undo and redo.
   * Consecutive identical snapshots are ignored and both count and byte limits
   * are enforced to keep long editing sessions bounded.
   *
   * @param {boolean} [force=false] Store even when normal batching would skip.
   * @returns {boolean} Whether a new snapshot was recorded.
   */
  recordHistory(force = false, group = null) {
    if (this.destroyed) return false;
    if (Object.keys(this.#fieldValues).length) {
      const keys = new Set(this.getPlaceholders().map((field) => field.key));
      for (const key of Object.keys(this.#fieldValues)) if (!keys.has(key)) delete this.#fieldValues[key];
    }
    const merge = group && group.key === this.typingGroup?.key;
    const html = this.editor.innerHTML;
    if (!force && this.history[this.historyIndex] === html) {
      if (!group) this.typingGroup = null;
      return false;
    }

    this.typingGroup = group;
    const keep = this.historyIndex + (merge ? 0 : 1);
    for (let i = keep; i < this.history.length; i++) {
      this.historyBytes -= this.history[i].length * 2;
    }
    this.history.length = this.historySelections.length = keep + 1;
    this.history[keep] = html;
    this.historySelections[keep] = this.#historySelection();
    this.historyBytes += html.length * 2;
    while (
      this.history.length > 1 &&
      (this.history.length > this.options.historyLimit ||
        this.historyBytes > this.options.historyByteLimit)
    ) {
      this.historySelections.shift();
      const removed = this.history.shift();
      this.historyBytes -= removed.length * 2;
    }
    this.historyIndex = this.history.length - 1;
    this.emitState();
    return true;
  }

  /** Moves one step backward through sanitized document history. */
  undo() {
    return this.restoreHistory(this.historyIndex - 1);
  }

  /** Moves one step forward through sanitized document history. */
  redo() {
    return this.restoreHistory(this.historyIndex + 1);
  }

  /** Validate before changing either the live document or the history cursor. */
  restoreHistory(index = this.historyIndex) {
    if (this.placeholderView) return false;
    if (this.destroyed || !this.editor.isConnected) return false;
    this.typingGroup = null;
    const snapshot = this.history[index];
    if (typeof snapshot !== "string" || snapshot.length * 2 > this.options.historyByteLimit) return false;
    let trustedHTML;
    try {
      trustedHTML = this.security.trustedHTML(snapshot, "history snapshot");
    } catch (error) {
      if (error instanceof RangeError || error instanceof TypeError) return false;
      throw error;
    }
    if (snapshot.trim() && !String(trustedHTML).trim()) return false;
    this.editor.innerHTML = trustedHTML;
    this.historyIndex = index;
    this.#fieldValues = Object.create(null);
    this.selection = null;
    this.selectedObject = null;
    this.security.restoreDeferredStyles(this.editor);
    this.rehydrate();
    this.#restoreBookmark(this.historySelections[index]);
    this.emitState();
    this.#queueEdit();
    return true;
  }

  /** Places a collapsed selection at the end of the editable surface. */
  placeCaretAtEnd() {
    return this.placeCaret(this.editor, this.editor.childNodes.length);
  }

  /**
   * Batches DOM-dependent work into the next animation frame.
   * Reusing a key replaces stale work, which avoids repeated layout reads while
   * the user is typing or resizing an object.
   *
   * @param {string} key Stable identifier for the pending task.
   * @param {Function} task Work to run on the next frame.
   * @returns {void}
   */
  scheduleUpdate(key, task) {
    if (this.destroyed) return;
    this.pendingTasks.set(key, task);
    if (this.frameId !== null) return;

    this.frameId = window.requestAnimationFrame(() => {
      this.frameId = null;
      const tasks = [...this.pendingTasks.values()];
      this.pendingTasks.clear();
      for (const queuedTask of tasks) {
        if (this.destroyed) break;
        queuedTask();
      }
    });
  }

  /** Synchronizes textarea state and invokes the public change callback. */
  emitChange(html = this.serializeHTML(), text = this.editor.textContent ?? "") {
    if (this.host instanceof HTMLTextAreaElement) {
      this.host.value = html;
    }
    if (typeof this.options.onChange === "function") {
      this.options.onChange({
        html,
        text,
        editor: this.editor,
      });
    }
  }

  /** Builds and publishes the current formatting, history, plugin, and page state. */
  emitState() {
    const queryState = (command) => {
      try {
        return document.queryCommandState(command);
      } catch {
        return false;
      }
    };
    const queryValue = (command) => {
      try {
        return document.queryCommandValue(command) || null;
      } catch {
        return null;
      }
    };
    const selectionState = this.getSelectionFormattingState();
    const state = {
      canUndo: this.historyIndex > 0,
      canRedo: this.historyIndex < this.history.length - 1,
      plugins: [...this.plugins.keys()],
      bold: selectionState?.bold ?? queryState("bold"),
      italic: selectionState?.italic ?? queryState("italic"),
      underline: selectionState?.underline ?? queryState("underline"),
      strikethrough:
        selectionState?.strikethrough ?? queryState("strikeThrough"),
      superscript: selectionState?.superscript ?? queryState("superscript"),
      subscript: selectionState?.subscript ?? queryState("subscript"),
      bulletList:
        selectionState?.bulletList ?? queryState("insertUnorderedList"),
      numberList:
        selectionState?.numberList ?? queryState("insertOrderedList"),
      heading: selectionState?.heading ?? queryValue("formatBlock"),
      alignment: selectionState?.alignment ?? (queryState("justifyCenter")
        ? "center"
        : queryState("justifyRight")
          ? "right"
          : queryState("justifyFull")
            ? "justify"
            : "left"),
      ...selectionState,
      ...this.state,
    };
    this.lastEmittedState = state;
    this.toolbar?.update(state);
    if (typeof this.options.onStateChange === "function") {
      this.options.onStateChange(state);
    }
  }

  /** Reads computed formatting and selected-object properties for toolbar state. */
  getSelectionFormattingState() {
    const range = this.activeRange();
    if (!range) return null;

    let selectionNode = range.startContainer;
    if (selectionNode.nodeType === Node.ELEMENT_NODE) {
      // Range boundaries often point at an outer paragraph/span even when the
      // selected characters live in a nested formatted span. Walk to the text
      // leaf at the boundary so toolbar values reflect the visible formatting.
      let boundary = selectionNode.childNodes[
        Math.min(range.startOffset, Math.max(0, selectionNode.childNodes.length - 1))
      ];
      while (boundary?.nodeType === Node.ELEMENT_NODE && boundary.firstChild) {
        boundary = boundary.firstChild;
      }
      if (boundary) selectionNode = boundary;
    }
    let element = this.selectedObject?.isConnected
      ? this.selectedObject
      : selectionNode.nodeType === Node.ELEMENT_NODE
        ? selectionNode
        : selectionNode.parentElement;
    if (element === this.editor && range.startContainer === this.editor) {
      element = this.editor.childNodes[range.startOffset]?.parentElement ||
        this.editor.childNodes[range.startOffset] || element;
    }
    if (!(element instanceof Element) || !this.editor.contains(element)) {
      element = this.editor;
    }

    const style = getComputedStyle(element);
    const block = this.containingBlock(range) || this.editor;
    const blockStyle = getComputedStyle(block);
    const normalizeColor = (value) => {
      const match = String(value || "").match(
        /^rgba?\(\s*(\d+)\D+(\d+)\D+(\d+)(?:\D+([\d.]+))?\s*\)$/i,
      );
      if (!match || Number(match[4] ?? 1) === 0) return null;
      return `#${match.slice(1, 4).map((part) =>
        Math.max(0, Math.min(255, Number(part)))
          .toString(16)
          .padStart(2, "0"),
      ).join("")}`;
    };
    let backgroundColor = null;
    for (let current = element; current && current !== this.editor; current = current.parentElement) {
      backgroundColor = normalizeColor(getComputedStyle(current).backgroundColor);
      if (backgroundColor) break;
    }
    const fontFamily = style.fontFamily
      .split(",")[0]
      .trim()
      .replace(/^['"]|['"]$/g, "");
    const fontSize = style.fontSize;
    const numericLineHeight = Number.parseFloat(blockStyle.lineHeight);
    const numericFontSize = Number.parseFloat(blockStyle.fontSize);
    const ratio = numericLineHeight / numericFontSize;
    const lineHeightPresets = [1, 1.15, 1.5, 1.85, 2, 2.5];
    const nearestLineHeight = lineHeightPresets.reduce((nearest, value) =>
      Math.abs(value - ratio) < Math.abs(nearest - ratio) ? value : nearest,
    );
    const lineHeight = Number.isFinite(ratio)
      ? String(Math.abs(nearestLineHeight - ratio) < 0.08
        ? nearestLineHeight
        : Number(ratio.toFixed(2)))
      : "normal";
    const decoration = style.textDecorationLine || style.textDecoration || "";
    const verticalAlign = style.verticalAlign;
    const heading = /^H[1-6]$/.test(block.tagName)
      ? block.tagName.toLowerCase()
      : "p";
    const direction = blockStyle.direction;
    const rawAlignment = blockStyle.textAlign;
    const alignment = rawAlignment === "start"
      ? direction === "rtl" ? "right" : "left"
      : rawAlignment === "end"
        ? direction === "rtl" ? "left" : "right"
        : ["left", "center", "right", "justify"].includes(rawAlignment)
          ? rawAlignment
          : "left";
    const activeLink = element.closest("a[href]");
    const unorderedList = element.closest("ul");
    const orderedList = element.closest("ol");
    const media = element.closest("[data-editra-media]");
    const selectedTable = element.matches("table")
      ? element
      : element.querySelector?.("table") || element.closest("table");
    const selectedImage = element.matches("img")
      ? element
      : element.querySelector?.("img");
    const selectedCode = element.matches(
      ".editra-barcode,.editra-qr-code,[data-editra-barcode],[data-editra-qr]",
    )
      ? element
      : element.querySelector?.(
          ".editra-barcode,.editra-qr-code,[data-editra-barcode],[data-editra-qr]",
        );
    const objectType = media?.dataset.editraMedia ||
      (selectedTable
        ? "table"
        : element.classList.contains("editra-horizontal-line")
          ? "horizontal-line"
          : element.classList.contains("editra-page-break")
            ? "page-break"
            : activeLink
              ? "link"
              : element.tagName.toLowerCase());
    const objectRect = element.getBoundingClientRect();
    const selectedProperties = {
      type: objectType,
      tag: element.tagName.toLowerCase(),
      width: Math.round(objectRect.width * 100) / 100,
      height: Math.round(objectRect.height * 100) / 100,
      ...(activeLink ? { href: activeLink.getAttribute("href") || "" } : {}),
      ...(selectedImage
        ? {
            alt: selectedImage.getAttribute("alt") || "",
            source: selectedImage.getAttribute("src") || "",
          }
        : {}),
      ...(selectedTable
        ? {
            rows: selectedTable.rows.length,
            columns: Math.max(
              0,
              ...[...selectedTable.rows].map((row) => row.cells.length),
            ),
          }
        : {}),
      ...(selectedCode
        ? {
            format: selectedCode.dataset.format ||
              selectedCode.dataset.barcodeFormat || null,
            value: selectedCode.dataset.value ||
              selectedCode.dataset.editraBarcode ||
              selectedCode.dataset.barcodeValue ||
              selectedCode.dataset.qrValue || null,
          }
        : {}),
    };

    return {
      activeTag: element.tagName.toLowerCase(),
      activeBlockTag: block.tagName.toLowerCase(),
      activeElementType: objectType,
      selectedProperties,
      linkHref: activeLink?.getAttribute("href") || null,
      fontFamily,
      fontSize,
      foreColor: normalizeColor(style.color),
      backgroundColor,
      lineHeight,
      heading,
      alignment,
      bold: Number.parseInt(style.fontWeight, 10) >= 600 ||
        style.fontWeight === "bold",
      italic: style.fontStyle === "italic" || style.fontStyle === "oblique",
      underline: decoration.includes("underline"),
      strikethrough: decoration.includes("line-through"),
      superscript: verticalAlign === "super" || Boolean(element.closest("sup")),
      subscript: verticalAlign === "sub" || Boolean(element.closest("sub")),
      blockQuote: Boolean(element.closest("blockquote")),
      bulletList: Boolean(unorderedList),
      numberList: Boolean(orderedList),
      keepTogether: block.dataset.editraKeepTogether === "true",
      keepWithNext: block.dataset.editraKeepWithNext === "true",
      bulletListStyle: unorderedList?.dataset.editraListStyle ||
        (unorderedList ? getComputedStyle(unorderedList).listStyleType : "disc"),
      numberListStyle: orderedList?.dataset.editraListStyle ||
        (orderedList ? getComputedStyle(orderedList).listStyleType : "decimal"),
    };
  }

  /** Validates media URLs under the active profile and data-image policy. */
  isSafeMediaUrl(url, allowImageData) {
    return this.security.isSafeUrl(url, { image: Boolean(allowImageData) });
  }

  /** Returns document HTML using the established `getCode()` serialization path. */
  getHTML() {
    return this.getCode();
  }

  /** Exports the current document through the versioned document schema. */
  getJSON() {
    return this.documentSchema.export();
  }

  /** Validates structured document data without modifying editor content. */
  validateJSON(documentModel) {
    return this.documentSchema.validate(documentModel);
  }

  /** Imports validated structured document data through the HTML setter. */
  setJSON(documentModel) {
    return this.setCode(this.documentSchema.import(documentModel));
  }

  /**
   * Returns persistable document HTML.
   * Source-view text wins while code view is active; otherwise temporary editor
   * controls are removed by `serializeHTML()`.
   *
   * @returns {string} Sanitized document HTML.
   */
  getCode() {
    const source = this.toolbar?.card?.querySelector(".editra-code-view");
    return source
      ? source.value
      : this.pendingCode !== null
        ? this.pendingCode
        : this.serializeHTML();
  }

  /** Returns plain text from live content or the pending source-view HTML. */
  getText() {
    const source = this.toolbar?.card?.querySelector(".editra-code-view");
    if (!source && this.pendingCode === null) {
      return this.editor.textContent ?? "";
    }
    const template = document.createElement("template");
    template.innerHTML = this.security.trustedHTML(
      source?.value ?? this.pendingCode ?? "",
      "source view",
    );
    this.security.restoreDeferredStyles(template.content);
    return template.content.textContent ?? "";
  }

  /**
   * Returns a detached, normalized DOM clone of the current document.
   * Editing handles and transient selection state are removed from the clone.
   *
   * @returns {HTMLElement} Detached formatted document root.
   */
  getFormatted() {
    const clone = this.editor.cloneNode(false);
    clone.innerHTML = this.security.trustedHTML(
      this.getCode(),
      "formatted output",
    );
    this.security.restoreDeferredStyles(clone);
    clone
      .querySelectorAll(
        ".editra-resize-handle, [data-editra-table-handle], [data-editra-ui]",
      )
      .forEach((control) => control.remove());
    clone
      .querySelectorAll(
        ".editra-table-frame.is-table-selected, .is-object-selected",
      )
      .forEach((frame) => {
        frame.classList.remove("is-table-selected", "is-object-selected");
        frame.removeAttribute("aria-selected");
      });
    clone.normalize();
    return clone;
  }

  /**
   * Serializes the document without editor-only controls or selection markers.
   * The clone is sanitized at this output boundary so stored HTML follows the
   * same policy as imported and pasted content.
   *
   * @returns {string} Sanitized HTML suitable for persistence.
   */
  serializeHTML() {
    return this.#serializeClone(this.editor.cloneNode(true));
  }

  #serializeClone(clone) {
    clone
      .querySelectorAll(
        ".editra-resize-handle, [data-editra-table-handle], [data-editra-ui]",
      )
      .forEach((control) => control.remove());
    clone
      .querySelectorAll(
        ".editra-table-frame.is-table-selected, .is-object-selected",
      )
      .forEach((frame) => {
        frame.classList.remove("is-table-selected", "is-object-selected");
        frame.removeAttribute("aria-selected");
      });
    return String(
      this.sanitizeHTML(this.documentSchema.contract.normalize(clone).innerHTML, {
        trusted: false,
        kind: "serialized output",
      }),
    );
  }

  /** Collects image and video metadata needed for durable host persistence. */
  getMediaData() {
    return {
      images: [...this.editor.querySelectorAll("img")].map((image) => ({
        source: image.dataset.editraSource ?? "url",
        value: image.src,
        bytes: image.src.startsWith("data:")
          ? image.src.slice(image.src.indexOf(",") + 1)
          : null,
        name: image.dataset.editraName ?? null,
        mime: image.dataset.editraMime ?? null,
      })),
      videos: [
        ...this.editor.querySelectorAll(
          "video, iframe[data-editra-video]",
        ),
      ].map((video) => ({
        source: video.dataset.editraSource ?? "url",
        value: video.src,
        name: video.dataset.editraName ?? null,
        mime: video.dataset.editraMime ?? null,
      })),
    };
  }

  /** Applies page metrics embedded by DOCX import without changing document HTML. */
  syncImportedDocumentLayout() {
    const pages = [
      ...this.editor.querySelectorAll(
        ":scope > section[data-editra-imported-document='docx']",
      ),
    ];
    if (!pages.length) {
      this.editor.removeAttribute("data-editra-docx-layout");
      this.editor.style.removeProperty("--editra-page-width");
      this.editor.style.removeProperty("--editra-page-height");
      this.toolbar?.workspace?.style.setProperty(
        "--editra-page-width",
        String(this.options.editorWidth || "816px"),
      );
      this.toolbar?.workspace?.style.setProperty(
        "--editra-page-height",
        String(this.options.editorHeight || "1056px"),
      );
      return;
    }
    this.editor.dataset.editraDocxLayout = "true";
    const dimensions = pages.map((page) => {
      const style = getComputedStyle(page);
      const rect = page.getBoundingClientRect();
      return {
        width: rect.width || Number.parseFloat(style.width) || 816,
        height:
          Number.parseFloat(style.minHeight) || rect.height || 1056,
        orientation:
          page.dataset.editraPageOrientation === "landscape"
            ? "landscape"
            : "portrait",
      };
    });
    const width = Math.max(...dimensions.map((page) => page.width));
    const height = Math.max(...dimensions.map((page) => page.height));
    const first = dimensions[0];
    const orientations = new Set(dimensions.map((page) => page.orientation));
    const standardSizes = [
      ["A3", 297 * 96 / 25.4, 420 * 96 / 25.4],
      ["A4", 210 * 96 / 25.4, 297 * 96 / 25.4],
      ["A5", 148 * 96 / 25.4, 210 * 96 / 25.4],
      ["B4", 250 * 96 / 25.4, 353 * 96 / 25.4],
      ["B5", 176 * 96 / 25.4, 250 * 96 / 25.4],
      ["Letter", 8.5 * 96, 11 * 96],
      ["Legal", 8.5 * 96, 14 * 96],
      ["Executive", 7.25 * 96, 10.5 * 96],
      ["Tabloid", 11 * 96, 17 * 96],
      ["Statement", 5.5 * 96, 8.5 * 96],
      ["Folio", 8.5 * 96, 13 * 96],
      ["Quarto", 8.5 * 96, 10 * 96],
      ["10x14", 10 * 96, 14 * 96],
      ["C5 Envelope", 162 * 96 / 25.4, 229 * 96 / 25.4],
    ];
    const pageSize = standardSizes.find(([, portraitWidth, portraitHeight]) => {
      const expectedWidth = first.orientation === "landscape"
        ? portraitHeight
        : portraitWidth;
      const expectedHeight = first.orientation === "landscape"
        ? portraitWidth
        : portraitHeight;
      return (
        Math.abs(first.width - expectedWidth) <= 1 &&
        Math.abs(first.height - expectedHeight) <= 1
      );
    })?.[0] || "Custom";

    this.editor.style.setProperty("--editra-page-width", `${width}px`);
    this.editor.style.setProperty("--editra-page-height", `${height}px`);
    this.editor.style.minHeight = `${height}px`;
    this.toolbar?.workspace?.style.setProperty(
      "--editra-page-width",
      `${width}px`,
    );
    this.toolbar?.workspace?.style.setProperty(
      "--editra-page-height",
      `${height}px`,
    );
    this.toolbar?.workspace?.style.setProperty(
      "--editra-page-count",
      String(pages.length),
    );
    this.state.pageCount = pages.length;
    this.state.pageSize = pageSize;
    this.state.orientation = orientations.size === 1
      ? first.orientation
      : "mixed";
    this.state.editorWidth = `${first.width}px`;
    this.state.editorHeight = `${first.height}px`;
    this.pageGuideSignature = `docx:${pages.length}:${width}:${height}`;
  }

  /**
   * Replaces editor content with sanitized HTML and rehydrates interactive nodes.
   *
   * @param {string} html Untrusted HTML supplied by the host application.
   * @returns {EditraCore|undefined} This instance, unless it was destroyed.
   */
  setHTML(html) {
    if (this.destroyed) return;
    if (this.placeholderView) return this;
    this.#fieldValues = Object.create(null);
    const code = String(
      this.sanitizeHTML(html, {
        trusted: false,
        kind: "setHTML input",
      }),
    );
    this.pendingCode = code;
    const source = this.toolbar?.card?.querySelector(".editra-code-view");
    if (source) {
      source.value = code;
      source.dispatchEvent(new Event("input", { bubbles: true }));
    }
    this.scheduleUpdate("content", () => {
      this.editor.innerHTML = this.security.trustedHTML(
        code,
        "setHTML input",
      );
      this.security.restoreDeferredStyles(this.editor);
      this.selection = null;
      if (this.pendingCode === code) this.pendingCode = null;
      this.syncImportedDocumentLayout();
      this.rehydrate();
      this.recordHistory();
      this.emitChange();
    });
    return this;
  }

  /** Replaces source HTML while keeping an active code view synchronized. */
  setCode(html) {
    if (this.destroyed) return;
    if (this.placeholderView) return this;
    this.#fieldValues = Object.create(null);
    const code = String(
      this.sanitizeHTML(html, {
        trusted: false,
        kind: "setCode input",
      }),
    );
    this.pendingCode = code;
    const source = this.toolbar?.card?.querySelector(".editra-code-view");
    if (source) {
      source.value = code;
      source.dispatchEvent(new Event("input", { bubbles: true }));
    }
    this.scheduleUpdate("content", () => {
      this.editor.innerHTML = this.security.trustedHTML(
        code,
        "setCode input",
      );
      this.security.restoreDeferredStyles(this.editor);
      this.selection = null;
      if (this.pendingCode === code) this.pendingCode = null;
      this.syncImportedDocumentLayout();
      this.rehydrate();
      this.recordHistory();
      this.emitChange();
    });
    return this;
  }

  /** Delegates source-view visibility to the code-view plugin. */
  toggleCodeView(options) {
    return this.executeCommand("toggleCodeView", options);
  }

  /** Validates and installs a community plugin through the ecosystem sandbox. */
  async installCommunityPlugin(manifest) {
    await this.ensurePlugin("ecosystem");
    return this.executeCommand("installCommunityPlugin", manifest);
  }

  /** Removes one installed community plugin and its resources. */
  async uninstallCommunityPlugin(id) {
    await this.ensurePlugin("ecosystem");
    return this.executeCommand("uninstallCommunityPlugin", id);
  }

  /** Returns immutable metadata for installed community plugins. */
  async getInstalledCommunityPlugins() {
    await this.ensurePlugin("ecosystem");
    return this.executeCommand("getInstalledCommunityPlugins");
  }

  /** Checks a validated registry for compatible community plugin updates. */
  async checkCommunityPluginUpdates(registryUrl) {
    await this.ensurePlugin("ecosystem");
    return this.executeCommand("checkCommunityPluginUpdates", registryUrl);
  }

  /** Focuses the editable surface when the instance is still active. */
  focus() {
    if (!this.destroyed) this.editor.focus();
  }

  /**
   * Releases every resource owned by this editor and restores its original host.
   * Safe to call more than once.
   *
   * @returns {void}
   */
  destroy() {
    if (this.destroyed) return;
    this.#closeFields(true);
    this.#fieldValues = Object.create(null);
    if (this.host instanceof HTMLTextAreaElement) {
      this.host.value = this.getCode();
    }
    this.destroyed = true;

    this.editor.removeEventListener("beforeinput", this.handleBeforeInput);
    this.editor.removeEventListener("input", this.handleInput);
    this.editor.removeEventListener("paste", this.handlePaste, this.plugins.has("paste"));
    this.editor.removeEventListener("keydown", this.handleKeydown, true);
    this.editor.removeEventListener("click", this.handleEditorClick);
    this.editor.removeEventListener("pointerdown", this.handleResizePointerDown);
    this.editor.removeEventListener("dragstart", this.handleObjectDragStart);
    this.editor.removeEventListener("dragover", this.handleObjectDragOver);
    this.editor.removeEventListener("drop", this.handleObjectDrop);
    this.editor.removeEventListener("dragend", this.handleObjectDragEnd);
    this.editor.removeEventListener("focus", this.handleFocus);
    this.editor.removeEventListener("blur", this.handleBlur);
    this.host.form?.removeEventListener("reset", this.handleFormReset);
    document.removeEventListener("selectionchange", this.handleSelectionChange);
    clearTimeout(this.formResetTimer);
    this.mediaObserver?.disconnect();
    this.pageResizeObserver?.disconnect();
    this.activeResizeCleanup?.();
    this.activeObjectDragCleanup?.();
    clearTimeout(this.noticeTimer);
    this.notice?.remove();
    this.menubar?.destroy();
    this.toolbar.destroy();
    const failures = this.#releaseCleanups();
    this.pluginLoads.clear();
    this.security?.destroy();

    if (this.frameId !== null) window.cancelAnimationFrame(this.frameId);
    this.pendingTasks.clear();
    this.pendingCode = null;
    this.state = Object.create(null);
    this.selection = null;
    this.rangeBoundaries = new WeakMap();
    this.selectedObject = null;
    this.typingGroup = null;
    this.historySelections.length = 0;
    this.historyIndex = -1;
    this.history.length = 0;
    this.historyBytes = 0;
    this.plugins.clear();
    this.commands.clear();
    this.objectUrls.forEach((_, url) => URL.revokeObjectURL(url));
    this.objectUrls.clear();
    delete this.editor.editraInstance;
    delete this.host.editraInstance;
    if (this.host instanceof HTMLTextAreaElement) {
      this.editor.remove();
      this.host.hidden = this.textareaState?.hidden ?? false;
      this.host.style.display = this.textareaState?.display ?? "";
    }
    this.options.onChange = null;
    this.options.onStateChange = null;
    this.options.onCommand = null;
    this.options.onPaste = null;
    this.options.onFocus = null;
    this.options.onBlur = null;
    this.options.onMenuToggle = null;
    this.options.onToolbarBuild = null;
    this.options.onRulerAdjust = null;
    this.options.onPageChange = null;
    this.options.onThemeToggle = null;
    this.options.onLanguageChange = null;
    this.options.onSecurityViolation = null;
    if (failures.length) throw new AggregateError(failures, "Editra plugin cleanup failed");
  }
}

  EditraCore.VERSION = "1.0.1";
  EditraCore.PRODUCT = "Editra";
  global.EditraCore = EditraCore;
  global.Editra = EditraCore;
})(window);
