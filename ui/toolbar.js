/**
 * Builds the editor toolbar from active plugin definitions.
 * Selection is captured before toolbar interaction and restored before command
 * execution so clicking a control does not lose the formatting target.
 */
(function (global) {
  "use strict";

  const POPUP_COMMANDS = new Set(["insertTable", "insertImage", "insertVideo", "media", "link", "insertHeader", "insertFooter", "insertEmoji", "special-characters", "insertBarcode", "insertQrCode", "findReplace", "insertMergeField", "addComment", "viewRevisionHistory", "help", "accessibilityHelp", "feedback"]);
  const POPUP_SELECTOR = ".editra-table-picker,.editra-media-dialog,.editra-help-dialog,.editra-emoji-picker,.editra-productivity-overlay,.editra-comment-composer,.editra-revision-overlay";
  const COLOR_SWATCHES = Object.freeze(["#ffffff", "#000000", "#7f7f7f", "#d9e1f2", "#f2f2f2", "#44546a", "#5b9bd5", "#ed7d31", "#a5a5a5", "#ffc000", "#4472c4", "#70ad47", "#7357d6", "#2864dc", "#157347", "#b42332", "#d97706", "#fff176", "#fff2a8", "#dbeafe", "#dcfce7", "#fce7f3", "#c00000", "#ff0000", "#ffff00", "#92d050", "#00b0f0", "#0070c0", "#002060", "#7030a0"]);

  const toolbarScript = document.currentScript;
  const defaultIconBase = new URL(
    "../assets/icons/",
    toolbarScript?.src || document.baseURI,
  );
  const ICONS = Object.freeze({
    bold: "bold.svg",
    italic: "italic.svg",
    underline: "underline.svg",
    table: "table.svg",
    image: "image.svg",
    video: "video.svg",
    undo: "undo.svg",
    redo: "redo.svg",
    formatPainter: "format-painter.svg",
    trackChanges: "track-changes.svg",
    comment: "comment.svg",
    textColor: "text-color.svg",
    palette: "palette.svg",
    highlighter: "highlighter.svg",
    strikethrough: "strikethrough.svg",
    superscript: "superscript.svg",
    subscript: "subscript.svg",
    blockQuote: "block-quote.svg",
    bulletList: "bullet-list.svg",
    numberList: "number-list.svg",
    multilevelList: "multilevel-list.svg",
    todoList: "todo-list.svg",
    indent: "indent.svg",
    outdent: "outdent.svg",
    emoji: "emoji.svg",
    specialCharacters: "special-characters.svg",
    dateTime: "date-time.svg",
    barcode: "barcode.svg",
    qrCode: "qr-code.svg",
    codeBlock: "code-block.svg",
    horizontalLine: "horizontal-line.svg",
    pageBreak: "page-break.svg",
    keepTogether: "keep-together.svg",
    keepWithNext: "keep-with-next.svg",
    toc: "toc.svg",
    codeView: "code-view.svg",
    borderColor: "border-color.svg",
  });

  /** Creates an accessible SVG icon from the shared icon definition. */
  function createIcon(core, name) {
    const image = document.createElement("img");
    const configuredBase = core.options.iconBaseUrl
      ? new URL(core.options.iconBaseUrl, document.baseURI)
      : defaultIconBase;
    image.className = "editra-tool-icon";
    image.src = new URL(ICONS[name] ?? ICONS.bold, configuredBase).href;
    image.alt = "";
    image.setAttribute("aria-hidden", "true");
    image.setAttribute("draggable", "false");
    image.dataset.icon = name;
    return image;
  }

  class Toolbar {
    /** Builds toolbar controls for one editor and the requested plugin layout. */
    constructor(core, plugins, layout) {
      this.core = core;
      this.plugins = plugins;
      this.buttons = new Map();
      this.controls = new Map();
      this.handleClick = this.handleClick.bind(this);
      this.handleInput = this.handleInput.bind(this);
      this.handleChange = this.handleChange.bind(this);
      this.handleFocusOut = this.handleFocusOut.bind(this);
      this.preserveSelection = this.preserveSelection.bind(this);
      this.interactingControl = null;
      this.pendingControlValues = new WeakMap();
      this.controlsWithPointerSelection = new WeakSet();
      this.pointerSelections = new WeakMap();
      this.popup = null;
      this.popupRequest = 0;
      this.handleControlKeydown = this.handleControlKeydown.bind(this);
      // Preserve the original prompt API; menu choices supply the same display value.
      const zoomCommand = core.commands.get("zoom");
      if (zoomCommand?.source === "core") {
        this.originalZoomCommand = zoomCommand;
        this.zoomHandler = (requested) => {
          if (requested === undefined) return zoomCommand.handler();
          const value = Number(requested);
          if (!Number.isFinite(value)) return false;
          const zoom = Math.min(200, Math.max(50, value));
          this.card.dataset.zoom = String(zoom);
          core.editor.style.fontSize = `${zoom}%`;
          return true;
        };
        this.unregisterZoom = core.registerCommand("zoom", this.zoomHandler, zoomCommand);
      }

      this.element = document.createElement("div");
      this.element.className = "editra-toolbar";
      this.element.setAttribute("role", "toolbar");
      this.element.setAttribute(
        "aria-label",
        core.translate("toolbar.label", "Editor toolbar"),
      );
      this.element.setAttribute("aria-orientation", "horizontal");

      const available = new Map();
      plugins.forEach((plugin) => {
        available.set(plugin.name, plugin);
        if (plugin.command) available.set(plugin.command, plugin);
        (plugin.toolbarItems ?? []).forEach((control) => {
          const merged = { ...plugin, ...control };
          available.set(control.name, merged);
          if (control.command) {
            available.set(control.command, merged);
          }
          (control.aliases ?? []).forEach((alias) => available.set(alias, merged));
        });
      });
      available.forEach((control) => {
        if (control.command) this.controls.set(control.command, control);
      });
      const defaultItems = plugins
        .filter((plugin) => !plugin.hidden)
        .flatMap((plugin) =>
          plugin.toolbarItems?.length
            ? plugin.toolbarItems.map((control) => control.name)
            : [plugin.name],
        );
      const groups = this.parseLayout(
        layout,
        available,
        defaultItems,
      );
      const fragment = document.createDocumentFragment();

      groups.forEach((group, groupIndex) => {
        if (groupIndex > 0) {
          const separator = document.createElement("span");
          separator.className = "editra-toolbar-separator";
          separator.setAttribute("aria-hidden", "true");
          fragment.append(separator);
        }

        group.forEach((item) => {
          const control = available.get(item) ?? this.coreControl(item);
          if (!control) return;
          const element = this.createControl(control.command ?? item, control);
          this.buttons.set(item, element);
          fragment.append(element);
        });
      });

      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "editra-tool editra-context-delete";
      remove.dataset.command = "deleteSelectedObject";
      remove.textContent = core.translate("toolbar.deleteObject", "Delete object");
      this.element.append(remove, fragment);
      this.card = document.createElement("section");
      this.card.className = "editra-card";
      this.card.setAttribute("aria-label", "Editra rich text editor");
      core.editor.before(this.card);
      this.workspace = document.createElement("div");
      this.workspace.className = "editra-page-workspace";
      this.workspace.append(core.editor);
      this.card.append(this.element, this.workspace);

      // Capture on pointerdown, before mouse, pen, or touch focus can replace
      // the document range. Every formatting control relies on this saved range.
      this.element.addEventListener("pointerdown", this.preserveSelection);
      this.element.addEventListener("click", this.handleClick);
      this.element.addEventListener("input", this.handleInput);
      this.element.addEventListener("change", this.handleChange);
      this.element.addEventListener("focusout", this.handleFocusOut);
      this.element.addEventListener("keydown", this.handleControlKeydown);
      core.notifyUI("toolbarBuild", {
        element: this.element,
        tools: [...this.buttons.keys()],
        visible: true,
      });
    }

    /** Creates one command button with label, icon, and shortcut metadata. */
    createButton(command, control) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "editra-tool";
      button.dataset.command = command;
      if (control.name) button.dataset.plugin = control.name;
      const label = this.core.translate(
        `toolbar.${command}`,
        control.label,
      );
      button.setAttribute("aria-label", label);
      button.title = control.shortcut
        ? `${label} (${this.shortcutLabel(control.shortcut)})`
        : label;

      button.append(createIcon(this.core, control.icon ?? command));
      return button;
    }

    /** Creates a button, select, or color control from plugin metadata. */
    createControl(command, control) {
      if (control.type === "select") {
        const select = document.createElement("select");
        select.className = "editra-tool-select";
        select.dataset.command = command;
        if (control.name) select.dataset.plugin = control.name;
        const label = this.core.translate(
          `toolbar.${command}`,
          control.label,
        );
        select.setAttribute("aria-label", label);
        select.title = label;
        const selectedValue =
          command === "setLanguage"
            ? this.core.options.language
            : control.value;
        (control.options ?? []).forEach(([value, label]) => {
          const option = document.createElement("option");
          option.value = value;
          option.textContent = this.core.translate(
            `option.${command}.${value}`,
            label,
          );
          option.selected = value === selectedValue;
          select.append(option);
        });
        return select;
      }
      if (control.type === "color") {
        const colorControl = document.createElement("div");
        colorControl.className = "editra-tool editra-color-tool";
        colorControl.dataset.command = command;
        if (control.name) colorControl.dataset.plugin = control.name;
        const translatedLabel = this.core.translate(
          `toolbar.${command}`,
          control.label,
        );
        colorControl.setAttribute("aria-label", translatedLabel);
        colorControl.title = translatedLabel;
        const icon = createIcon(this.core, control.icon ?? "palette");
        const input = document.createElement("input");
        input.type = "color";
        input.value = control.value ?? "#000000";
        input.dataset.command = command;
        input.setAttribute("aria-label", translatedLabel);
        colorControl.append(icon, input);
        return colorControl;
      }
      return this.createButton(command, control);
    }

    /** Converts the toolbar layout string into controls and separators. */
    parseLayout(layout, available, defaultItems) {
      const fallback = `${defaultItems.join(" ")} | undo redo`;
      const source =
        typeof layout === "string" && layout.trim() ? layout.trim() : fallback;
      const coreControls = new Set(["undo", "redo"]);

      return source
        .split("|")
        .map((group) =>
          group
            .trim()
            .split(/\s+/)
            .filter(
              (item) => available.has(item) || coreControls.has(item),
            ),
        )
        .filter((group) => group.length);
    }

    /** Returns metadata for a control implemented directly by the core. */
    coreControl(name) {
      return {
        undo: { label: "Undo", icon: "undo", shortcut: "z" },
        redo: { label: "Redo", icon: "redo" },
      }[name];
    }

    /** Formats a platform-appropriate keyboard shortcut for a tooltip. */
    shortcutLabel(key) {
      const modifier = /Mac|iPhone|iPad/.test(navigator.platform)
        ? "Cmd+"
        : "Ctrl+";
      return `${modifier}${key.toUpperCase()}`;
    }

    /** Saves selection before a mouse, pen, or touch action moves toolbar focus. */
    preserveSelection(event) {
      const control = event.target.closest("[data-command]");
      if (!control || !this.element.contains(control)) return;
      this.core.captureSelection();
      const stateControl = control.closest(".editra-color-tool") || control;
      if (
        stateControl.matches("select, .editra-color-tool")
      ) {
        // State updates may run while a native picker is open. Remember the
        // active control so they cannot replace the user's pending choice.
        this.interactingControl = stateControl;
        this.controlsWithPointerSelection.add(stateControl);
        if (this.core.selection && this.core.isRangeInside(this.core.selection)) {
          this.pointerSelections.set(stateControl, this.core.snapshotRange(this.core.selection));
        }
      }
      // WebKit can suppress the touch click when pointerdown is cancelled.
      if (event.pointerType !== "touch" && control.closest("button[data-command]")) event.preventDefault();
      // Keep native controls and their change handlers; replace only their picker UI.
      if (control.matches("select, input[type='color']") || stateControl.classList.contains("editra-color-tool")) event.preventDefault();
    }

    /** Resolves and executes a toolbar button command. */
    handleClick(event) {
      const control = event.target.closest("[data-command]");
      if (!control || !this.element.contains(control)) return;
      const command = control.dataset.command;
      if (control.matches("select, input[type='color']") || control.classList.contains("editra-color-tool")) {
        this.openControlMenu(control.closest(".editra-color-tool") || control);
        return;
      }
      if (this.popup?.anchor === control) { this.closePopup(); return; }
      this.core.restoreSelection();
      this.runUICommand(
        command,
        command === "insertEmoji" || command === "special-characters"
          ? {
              anchor: control,
              explicit: command === "special-characters",
            }
          : undefined,
        control,
      );
    }

    /** Identifies commands whose interactive result is an editor-owned panel. */
    isPopupCommand(command) {
      return POPUP_COMMANDS.has(command);
    }

    /** Wraps the existing command result without changing its arguments or data. */
    runUICommand(command, args, anchor, options = {}) {
      if (!this.isPopupCommand(command)) return this.core.executeCommand(command, args);
      this.closePopup();
      const request = ++this.popupRequest;
      const existingPanels = new Set(document.querySelectorAll(POPUP_SELECTOR));
      const result = this.core.executeCommand(command, args);
      const present = (panel) => {
        // Some existing commands return a boolean while creating their dialog.
        if (!(panel instanceof HTMLElement) || !panel.matches(POPUP_SELECTOR)) panel = [...document.querySelectorAll(POPUP_SELECTOR)].find((item) => !existingPanels.has(item));
        if (!panel) return;
        if (request !== this.popupRequest || this.core.destroyed || !anchor.isConnected || (options.submenu && anchor.closest(".editra-menu-list")?.hidden)) {
          panel.dispatchEvent(new CustomEvent("editra:close")); return;
        }
        this.mountPopup(panel, anchor, options);
      };
      if (result?.then) result.then(present).catch(() => {});
      else present(result);
      return result;
    }

    /** Keeps a linked dropdown attached to its trigger through scroll and resize. */
    popupViewport() {
      const viewport = global.visualViewport;
      const style = getComputedStyle(document.documentElement);
      const margin = (side) => Math.max(8, Number.parseFloat(style.getPropertyValue(`--editra-ui-safe-${side}`)) || 0);
      return {
        left: (viewport?.offsetLeft ?? 0) + margin("left"),
        top: (viewport?.offsetTop ?? 0) + margin("top"),
        right: (viewport?.offsetLeft ?? 0) + (viewport?.width ?? innerWidth) - margin("right"),
        bottom: (viewport?.offsetTop ?? 0) + (viewport?.height ?? innerHeight) - margin("bottom"),
      };
    }

    // Fixed panels use viewport coordinates, including inside scrolling toolbars.
    visibleAnchor(anchor, rect) {
      if (!anchor.isConnected || !rect.width || !rect.height) return false;
      const view = global.visualViewport;
      const x = view?.offsetLeft ?? 0, y = view?.offsetTop ?? 0;
      if (rect.bottom <= y || rect.right <= x || rect.left >= x + (view?.width ?? innerWidth) ||
          rect.top >= y + (view?.height ?? innerHeight)) return false;
      for (let parent = anchor.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
        const style = getComputedStyle(parent);
        if (style.overflowX === "visible" && style.overflowY === "visible") continue;
        const bounds = parent.getBoundingClientRect();
        if (style.overflowX !== "visible" && (rect.right <= bounds.left || rect.left >= bounds.right)) return false;
        if (style.overflowY !== "visible" && (rect.bottom <= bounds.top || rect.top >= bounds.bottom)) return false;
      }
      return true;
    }

    positionPopup() {
      const state = this.popup;
      if (!state?.panel.isConnected) return;
      const { panel, anchor, submenu } = state;
      const { left: leftEdge, top: topEdge, right: rightEdge, bottom: bottomEdge } = this.popupViewport();
      panel.style.maxWidth = `${rightEdge - leftEdge}px`;
      panel.style.maxHeight = `${bottomEdge - topEdge}px`;
      const rect = anchor.getBoundingClientRect();
      if (!this.visibleAnchor(anchor, rect)) { this.closePopup(submenu ? "back" : "close"); return; }
      const bounds = panel.getBoundingClientRect();
      let left = rect.left;
      let top = rect.bottom + 2;
      if (submenu) {
        const parent = anchor.closest(".editra-menu-list")?.getBoundingClientRect() || rect;
        left = parent.right - 1;
        if (left + bounds.width > rightEdge) left = parent.left - bounds.width + 1;
        top = rect.top;
      } else if (top + bounds.height > bottomEdge && rect.top - bounds.height >= topEdge) top = rect.top - bounds.height - 2;
      panel.style.left = `${Math.round(Math.max(leftEdge, Math.min(left, rightEdge - bounds.width)))}px`;
      panel.style.top = `${Math.round(Math.max(topEdge, Math.min(top, bottomEdge - bounds.height)))}px`;
    }

    mountPopup(panel, anchor, options = {}) {
      this.closePopup();
      const focused = panel.contains(document.activeElement) ? document.activeElement : null;
      const backdrop = panel.previousElementSibling;
      if (panel.classList.contains("editra-header-footer-dialog") && backdrop?.classList.contains("editra-dialog-backdrop")) backdrop.remove();
      if (panel.parentElement !== document.body) document.body.append(panel);
      panel.classList.add("editra-anchored-popup");
      panel.dataset.editraUi = "true";
      panel.dataset.editraSubmenu = String(Boolean(options.submenu));
      panel.setAttribute("aria-modal", "false");
      panel.style.position = "fixed";
      panel.style.right = "auto"; panel.style.bottom = "auto";
      panel.style.transform = "none";
      anchor.setAttribute("aria-expanded", "true");
      const state = { panel, anchor, submenu: options.submenu, cleanup: null };
      this.popup = state;
      const reposition = () => this.core.scheduleUpdate("linked-popup-position", () => this.positionPopup());
      // Mounted panels delegate outside clicks here so sibling menu items remain usable.
      const outside = (event) => {
        if (!panel.contains(event.target) && !anchor.contains(event.target) && !(state.submenu && this.core.menubar?.openMenuList?.contains(event.target))) this.closePopup();
      };
      const keydown = (event) => {
        if ((event.key === "Escape" || (state.submenu && event.key === "ArrowLeft" && !event.target.matches("input,textarea,select"))) && panel.contains(event.target)) {
          event.preventDefault(); event.stopPropagation(); this.closePopup("back"); anchor.focus({ preventScroll: true });
        }
      };
      const handleClose = () => { if (this.popup === state) this.closePopup(); };
      let cleaned = false;
      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        observer.disconnect(); sizeObserver?.disconnect();
        document.removeEventListener("scroll", reposition, true);
        global.removeEventListener("resize", reposition);
        global.visualViewport?.removeEventListener("resize", reposition);
        global.visualViewport?.removeEventListener("scroll", reposition);
        document.removeEventListener("pointerdown", outside);
        panel.removeEventListener("keydown", keydown, true);
        panel.removeEventListener("editra:close", handleClose);
        anchor.setAttribute("aria-expanded", "false");
        if (this.popup === state) this.popup = null;
        options.onClose?.(panel, state.reason);
      };
      const observer = new MutationObserver(() => { if (!panel.isConnected) cleanup(); });
      observer.observe(document.body, { childList: true });
      const sizeObserver = global.ResizeObserver ? new ResizeObserver(reposition) : null;
      sizeObserver?.observe(panel);
      state.cleanup = cleanup;
      document.addEventListener("scroll", reposition, true);
      global.addEventListener("resize", reposition);
      global.visualViewport?.addEventListener("resize", reposition);
      global.visualViewport?.addEventListener("scroll", reposition);
      document.addEventListener("pointerdown", outside);
      panel.addEventListener("keydown", keydown, true);
      panel.addEventListener("editra:close", handleClose);
      state.keydown = keydown;
      this.positionPopup();
      if (this.popup !== state) return;
      focused?.focus({ preventScroll: true });
      options.onOpen?.(panel);
    }

    closePopup(reason = "close") {
      this.popupRequest += 1;
      const state = this.popup;
      if (!state) return;
      this.popup = null;
      state.reason = reason;
      state.panel.removeEventListener("keydown", state.keydown, true);
      state.panel.dispatchEvent(new CustomEvent("editra:close"));
      state.panel.remove();
      state.cleanup();
    }

    openControlMenu(control) {
      if (control.disabled) return;
      if (this.popup?.anchor === control) { this.closePopup(); return; }
      this.core.menubar?.closeMenus();
      this.core.captureSelection();
      const savedRange = this.core.snapshotRange();
      const input = control.matches("select") ? control : control.querySelector("input[type='color']");
      if (!input) return;
      const panel = document.createElement("div");
      panel.className = "editra-control-menu";
      const isColor = input.getAttribute("type") === "color";
      if (isColor) panel.classList.add("editra-menu-chooser", `editra-menu-chooser--${input.dataset.command.toLowerCase().replace(/[^a-z0-9]/g, "")}`);
      panel.setAttribute("role", isColor ? "dialog" : "listbox");
      panel.setAttribute("aria-label", control.getAttribute("aria-label") || input.getAttribute("aria-label"));
      const choices = document.createElement("div");
      choices.className = isColor ? "editra-menu-color-grid" : "editra-menu-option-list";
      const values = isColor ? [input.dataset.command === "setForeColor" ? ["#000000", "Automatic"] : ["transparent", "No Fill"], ...[...new Set([...COLOR_SWATCHES, "#e64c4c", "#e6994c", "#e6e64c", "#4ce64c", "#4ce6e6", "#4c4ce6", "#e64ce6"])].map((color) => [color, color])] : [...input.options].map((option) => [option.value, option.textContent]);
      const apply = (value) => {
        if (savedRange && !this.core.restoreSelection(savedRange)) return;
        input.value = value;
        input.dispatchEvent(new Event("input", { bubbles: true }));
        this.pendingControlValues.set(control, value);
        input.dispatchEvent(new Event("change", { bubbles: true }));
        this.closePopup();
      };
      values.forEach(([value, label]) => {
        const button = document.createElement("button");
        button.type = "button"; button.dataset.controlValue = value; button.tabIndex = -1;
        button.setAttribute("role", isColor ? "button" : "option");
        if (isColor) {
          button.dataset.menuValue = value;
          button.style.setProperty("--editra-choice-color", value === "transparent" ? "#ffffff" : value);
          button.setAttribute("aria-label", label); button.title = label;
          if (value === "transparent") button.classList.add("editra-color-no-fill");
        }
        else { button.textContent = label; button.setAttribute("aria-selected", String(value === input.value)); }
        button.classList.toggle("is-selected", value === input.value);
        button.addEventListener("click", () => apply(value));
        choices.append(button);
      });
      panel.append(choices);
      if (isColor) {
        const advancedLabel = document.createElement("label");
        advancedLabel.className = "editra-advanced-color";
        advancedLabel.textContent = "Advanced color";
        const advanced = document.createElement("input");
        advanced.type = "color"; advanced.value = input.value;
        advanced.setAttribute("aria-label", "Custom color");
        advanced.addEventListener("change", () => apply(advanced.value));
        advancedLabel.append(advanced); panel.append(advancedLabel);
      }
      panel.addEventListener("keydown", (event) => {
        if (event.key === "Tab" && !isColor) { this.closePopup("back"); control.focus(); return; }
        if (!["ArrowDown", "ArrowUp", "ArrowRight", "ArrowLeft", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        const buttons = [...choices.querySelectorAll("button")];
        const index = buttons.indexOf(document.activeElement);
        const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : (index + (["ArrowUp", "ArrowLeft"].includes(event.key) ? -1 : 1) + buttons.length) % buttons.length;
        buttons[next]?.focus();
      });
      document.body.append(panel);
      this.mountPopup(panel, control);
      (choices.querySelector(".is-selected") || choices.firstElementChild)?.focus({ preventScroll: true });
    }

    handleControlKeydown(event) {
      if (event.key === "Escape") {
        event.preventDefault();
        this.core.focus();
        this.core.restoreSelection();
        return;
      }
      if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key) &&
          !event.target.matches("input, textarea")) {
        const tools = [...this.element.querySelectorAll("button,select,input")].filter(tool =>
          !tool.disabled && tool.getClientRects().length);
        const index = tools.indexOf(event.target);
        if (index < 0) return;
        const rtl = getComputedStyle(this.element).direction === "rtl";
        const step = (event.key === "ArrowLeft") !== rtl ? -1 : 1;
        const next = event.key === "Home" ? 0 : event.key === "End" ? tools.length - 1 :
          (index + step + tools.length) % tools.length;
        event.preventDefault();
        tools[next].focus();
        return;
      }
      const control = event.target.closest("select, .editra-color-tool");
      if (control && ["ArrowDown", "ArrowUp", "Enter", " "].includes(event.key)) {
        event.preventDefault(); this.openControlMenu(control);
      }
    }

    /** Saves the value before a queued state refresh can rewrite the control. */
    handleInput(event) {
      const control = event.target.closest("[data-command]");
      if (!control || !this.element.contains(control)) return;
      const stateControl = control.closest(".editra-color-tool") || control;
      this.interactingControl = stateControl;
      this.pendingControlValues.set(stateControl, control.value);
    }

    /** Executes the command associated with a select or color input. */
    handleChange(event) {
      const control = event.target.closest("[data-command]");
      if (!control || !this.element.contains(control)) return;
      const stateControl = control.closest(".editra-color-tool") || control;
      const value = this.pendingControlValues.get(stateControl) ?? control.value;
      const hasPointerSelection = this.controlsWithPointerSelection.has(stateControl);
      const pointerSelection = this.pointerSelections.get(stateControl) || null;
      this.pendingControlValues.delete(stateControl);
      this.controlsWithPointerSelection.delete(stateControl);
      this.pointerSelections.delete(stateControl);
      this.interactingControl = null;
      // A native select can collapse the visible editor range while its popup
      // is open. Never replace the range captured on pointerdown with that
      // browser-created caret; it is the reason list/font options sometimes
      // affected only the second line. Keyboard/programmatic changes without a
      // pointer capture may still use their current live editor selection.
      if (!hasPointerSelection && !this.core.isRangeInside(this.core.selection)) {
        this.core.captureSelection();
      }
      const saved = pointerSelection || this.core.selection;
      if (saved && !this.core.restoreSelection(saved)) return;
      // Restore and then recapture the live range. This makes native select
      // changes independent of a queued selectionchange event in Firefox.
      this.core.captureSelection();
      this.core.executeCommand(control.dataset.command, value);
    }

    /** Releases a cancelled select/color interaction after focus moves away. */
    handleFocusOut(event) {
      if (
        this.interactingControl &&
        (this.interactingControl === event.target ||
          this.interactingControl.contains?.(event.target))
      ) {
        this.pendingControlValues.delete(this.interactingControl);
        this.controlsWithPointerSelection.delete(this.interactingControl);
        this.pointerSelections.delete(this.interactingControl);
        this.interactingControl = null;
      }
    }

    /** Synchronizes enabled, pressed, selected, and property UI with editor state. */
    update(state) {
      const range = this.core.activeRange(true);
      const context = this.core.selectedObject?.isConnected ? "object" :
        range && !range.collapsed ? "text" : "caret";
      if (this.element.dataset.context !== context) this.element.dataset.context = context;
      const stateKeyByCommand = {
        setFontFamily: "fontFamily",
        setFontSize: "fontSize",
        setForeColor: "foreColor",
        setBackgroundColor: "backgroundColor",
        highlightText: "backgroundColor",
        setHeading: "heading",
        setAlignment: "alignment",
        setLineHeight: "lineHeight",
        setLanguage: "language",
        setBulletListStyle: "bulletListStyle",
        setNumberListStyle: "numberListStyle",
      };
      const activeKeyByCommand = {
        bold: "bold",
        italic: "italic",
        underline: "underline",
        strikethrough: "strikethrough",
        superscript: "superscript",
        subscript: "subscript",
        blockQuote: "blockQuote",
        bulletList: "bulletList",
        numberList: "numberList",
        toggleKeepTogether: "keepTogether",
        KeepWithNext: "keepWithNext",
        keepWithNext: "keepWithNext",
      };
      const comparable = (value) =>
        String(value ?? "")
          .trim()
          .replace(/^['"]|['"]$/g, "")
          .toLowerCase();

      Object.entries(stateKeyByCommand).forEach(([command, stateKey]) => {
        const detected = state[stateKey];
        const definition = this.controls.get(command);
        if (
          definition &&
          detected !== null &&
          detected !== undefined &&
          detected !== ""
        ) {
          definition.value = detected;
        }
      });

      this.buttons.forEach((button, name) => {
        const plugin = this.core.plugins.get(button.dataset.plugin || name);
        const command = button.dataset.command;
        if (name === "undo") button.disabled = !state.canUndo;
        else if (name === "redo") button.disabled = !state.canRedo;
        else button.disabled = Boolean(plugin?.disabled);

        const activeKey = activeKeyByCommand[command];
        if (activeKey) {
          const active = Boolean(state[activeKey]);
          button.setAttribute("aria-pressed", String(active));
          button.classList.toggle("is-active", active);
        }

        const stateKey = stateKeyByCommand[command];
        const detected = stateKey ? state[stateKey] : null;
        if (detected === null || detected === undefined || detected === "") return;
        if (button === this.interactingControl) return;
        const definition = this.controls.get(command);
        if (definition) definition.value = detected;
        if (button instanceof HTMLSelectElement) {
          let match = [...button.options].find(
            (option) => comparable(option.value) === comparable(detected),
          );
          if (!match && command === "setFontSize") {
            const detectedPixels = Number.parseFloat(String(detected));
            if (Number.isFinite(detectedPixels) && /px$/i.test(String(detected))) {
              // Browsers expose point sizes as fractional pixels (11pt becomes
              // 14.6667px). Choose the nearest whole-pixel preset only when it
              // is genuinely close, while leaving unsupported sizes blank.
              match = [...button.options].find((option) => {
                const optionPixels = Number.parseFloat(option.value);
                return Number.isFinite(optionPixels) &&
                  Math.abs(optionPixels - detectedPixels) <= 0.5;
              });
            }
          }
          if (match) {
            button.value = match.value;
          } else {
            button.selectedIndex = -1;
          }
        } else if (button.classList.contains("editra-color-tool")) {
          const input = button.querySelector("input[type='color']");
          if (input && /^#[0-9a-f]{6}$/i.test(String(detected))) {
            input.value = String(detected);
          }
        }
      });
    }

    /** Returns a toolbar button by command name. */
    getButton(name) {
      return (
        this.buttons.get(name) ||
        this.element.querySelector(`[data-plugin="${name}"]`)
      );
    }

    /** Returns any toolbar control associated with a command. */
    getControl(command) {
      return this.controls.get(command) ?? null;
    }

    /** Releases toolbar listeners and removes the generated editor card. */
    destroy() {
      this.popupRequest += 1;
      this.closePopup();
      if (this.core.commands.get("zoom")?.handler === this.zoomHandler) {
        this.unregisterZoom?.();
        this.core.commands.set("zoom", this.originalZoomCommand);
      }
      this.element.removeEventListener("keydown", this.handleControlKeydown);
      this.element.removeEventListener("pointerdown", this.preserveSelection);
      this.element.removeEventListener("click", this.handleClick);
      this.element.removeEventListener("input", this.handleInput);
      this.element.removeEventListener("change", this.handleChange);
      this.element.removeEventListener("focusout", this.handleFocusOut);
      this.interactingControl = null;
      this.pendingControlValues = new WeakMap();
      this.controlsWithPointerSelection = new WeakSet();
      this.pointerSelections = new WeakMap();
      this.buttons.clear();
      this.controls.clear();

      if (this.card?.isConnected) {
        this.card.before(this.core.editor);
        this.card.remove();
      }
    }
  }

  global.EditraToolbar = Toolbar;
  Toolbar.colorSwatches = COLOR_SWATCHES;
})(window);
