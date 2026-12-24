(function (global) {
  "use strict";

  const installations = new WeakMap();
  const BLOCKS = "p,div,h1,h2,h3,h4,h5,h6,li,blockquote,pre,td,th";

  function nextFrame() {
    return new Promise((resolve) => requestAnimationFrame(resolve));
  }

  function selectionRange(core, allowCollapsed = false) {
    const range = core.commandRange();
    return range && (allowCollapsed || !range.collapsed) ? range : null;
  }

  function markTracked(core, node, detail) {
    if (!core.state.trackChanges) return;
    const user = core.options.collaboration?.user;
    node.classList.add("editra-change-format");
    node.dataset.editraChange = "format";
    node.dataset.changeDetail = detail;
    node.dataset.authorName = user?.name || "Guest";
    node.dataset.changedAt = new Date().toISOString();
    node.title = `Formatting changed by ${node.dataset.authorName}`;
  }

  function validColor(value, fallback) {
    const color = String(value || fallback);
    return global.CSS?.supports?.("color", color) ? color : fallback;
  }

  async function batchBlocks(blocks, callback) {
    for (let start = 0; start < blocks.length; start += 300) {
      blocks.slice(start, start + 300).forEach(callback);
      if (start + 300 < blocks.length) await nextFrame();
    }
  }

  /** Removes older copies of one property so the newest toolbar value wins. */
  function clearNestedProperty(root, property) {
    root.querySelectorAll?.("[style]").forEach((element) => {
      element.style[property] = "";
      if (property === "backgroundColor") {
        element.classList.remove("editra-highlight");
      }
      if (!element.getAttribute("style")?.trim()) element.removeAttribute("style");
    });
  }

  function wrapInlineStyle(core, property, value, detail) {
    const range = selectionRange(core);
    if (!range) return false;
    const blocks = selectedBlocks(core).filter((block) => block !== core.editor);
    if (blocks.length > 1) {
      return batchBlocks(blocks, (block) => {
          clearNestedProperty(block, property);
          block.style[property] = value;
          markTracked(core, block, detail);
        })
        .then(() => core.commitEdit());
    }
    const span = document.createElement("span");
    span.style[property] = value;
    if (detail.startsWith("highlight:")) span.classList.add("editra-highlight");
    markTracked(core, span, detail);
    const contents = range.extractContents();
    // A nested old value has higher visual priority than a new outer wrapper.
    // Clear only the same property and preserve all unrelated formatting.
    clearNestedProperty(contents, property);
    span.append(contents);
    range.insertNode(span);
    return core.commitEdit(true, { selectContents: span });
  }

  function promptValue(label, fallback) {
    return global.prompt(label, fallback)?.trim() || "";
  }

  function setFontFamily(core, value) {
    const family =
      String(value || promptValue("Font family:", "Georgia")).trim();
    if (!family || family.length > 100) return false;
    return wrapInlineStyle(core, "fontFamily", family, `font-family:${family}`);
  }

  function setFontSize(core, value) {
    let size = String(value || promptValue("Font size:", "16px")).trim();
    if (/^\d+(?:\.\d+)?$/.test(size)) size += "px";
    if (!global.CSS?.supports?.("font-size", size)) return false;
    return wrapInlineStyle(core, "fontSize", size, `font-size:${size}`);
  }

  // Changes the selected text color after validating the CSS color value.
  function setForeColor(core, value) {
    const color = validColor(
      value || promptValue("Text color:", "#25231f"),
      "#25231f",
    );
    return wrapInlineStyle(core, "color", color, `color:${color}`);
  }

  // Adds or removes the selected text's background fill.
  function setBackgroundColor(core, value) {
    const color = validColor(
      value || promptValue("Background color:", "#fff2a8"),
      "#fff2a8",
    );
    if (color === "transparent") {
      const range = selectionRange(core);
      if (!range) return false;
      let anchor =
        range.commonAncestorContainer.nodeType === Node.ELEMENT_NODE
          ? range.commonAncestorContainer
          : range.commonAncestorContainer.parentElement;
      const candidates = new Set(anchor?.querySelectorAll?.("[style]") ?? []);
      for (let current = anchor; current && current !== core.editor; current = current.parentElement) {
        candidates.add(current);
      }
      let changed = false;
      candidates.forEach((styled) => {
        if (!core.editor.contains(styled)) return;
        try {
          if (!range.intersectsNode(styled)) return;
        } catch {
          return;
        }
        if (styled.style.backgroundColor) changed = true;
        styled.style.backgroundColor = "";
        styled.classList.remove("editra-highlight");
        if (!styled.getAttribute("style")?.trim()) styled.removeAttribute("style");
      });
      return changed ? core.commitEdit() : false;
    }
    return wrapInlineStyle(
      core,
      "backgroundColor",
      color,
      `background-color:${color}`,
    );
  }

  // Uses a background span plus the highlight class for a visible marker effect.
  function highlightText(core, value) {
    const color = validColor(
      value || promptValue("Highlighter color:", "#fff176"),
      "#fff176",
    );
    if (color === "transparent") return setBackgroundColor(core, color);
    return wrapInlineStyle(
      core,
      "backgroundColor",
      color,
      `highlight:${color}`,
    );
  }

  function toggleInlineElement(core, tagName, nativeCommand) {
    const range = selectionRange(core, true);
    if (!range) return false;
    core.editor.focus({ preventScroll: true });
    const anchor =
      range.commonAncestorContainer.nodeType === Node.ELEMENT_NODE
        ? range.commonAncestorContainer
        : range.commonAncestorContainer.parentElement;
    const active = anchor?.closest(tagName);
    if (active && core.editor.contains(active)) {
      const children = [...active.childNodes];
      const parent = active.parentNode;
      active.replaceWith(...children);
      if (children.length) {
        range.setStartBefore(children[0]);
        range.setEndAfter(children.at(-1));
        core.restoreSelection(range);
      } else if (parent) {
        range.selectNodeContents(parent);
        range.collapse(false);
      }
      return core.commitEdit();
    }
    if (range.collapsed) {
      return core.execCommand(nativeCommand);
    }
    const wrapper = document.createElement(tagName);
    wrapper.append(range.extractContents());
    range.insertNode(wrapper);
    range.selectNodeContents(wrapper);
    core.restoreSelection(range);
    return core.commitEdit();
  }

  function strikethrough(core) {
    return toggleInlineElement(core, "s", "strikeThrough");
  }

  function superscript(core) {
    return toggleInlineElement(core, "sup", "superscript");
  }

  function subscript(core) {
    return toggleInlineElement(core, "sub", "subscript");
  }

  function blockQuote(core) {
    const range = selectionRange(core, true);
    if (!range) return false;
    const anchor =
      range.startContainer.nodeType === Node.ELEMENT_NODE
        ? range.startContainer
        : range.startContainer.parentElement;
    const current = anchor?.closest("blockquote");
    core.editor.focus({ preventScroll: true });
    return core.execCommand("formatBlock", current ? "p" : "blockquote");
  }

  function selectedBlocks(core) {
    const range = selectionRange(core, true);
    if (!range) return [];
    const common =
      range.commonAncestorContainer.nodeType === Node.ELEMENT_NODE
        ? range.commonAncestorContainer
        : range.commonAncestorContainer.parentElement;
    const nearest =
      common === core.editor ? null : core.containingBlock(range, BLOCKS);
    const candidates = nearest
      ? [nearest]
      : [...(common?.querySelectorAll(BLOCKS) ?? [])];
    return candidates.filter((block) => {
      try {
        return range.intersectsNode(block);
      } catch {
        return false;
      }
    });
  }

  // Aligns every selected block and supports left, center, right, and justify.
  async function setAlignment(core, value) {
    const requested = String(
      value || promptValue("Alignment: left, center, right or justify", "left"),
    ).toLowerCase();
    const alignment = ["left", "center", "right", "justify"].includes(requested)
      ? requested
      : "left";
    const blocks = selectedBlocks(core);
    if (!blocks.length) {
      const commands = {
        left: "justifyLeft",
        center: "justifyCenter",
        right: "justifyRight",
        justify: "justifyFull",
      };
      if (!core.commandRange()) return false;
      return core.execCommand(commands[alignment]);
    } else {
      await batchBlocks(blocks, (block) => {
        block.style.textAlign = alignment;
        markTracked(core, block, `alignment:${alignment}`);
      });
    }
    return core.commitEdit();
  }

  async function setLineHeight(core, value) {
    const requested = String(
      value || promptValue("Line height:", "1.5"),
    ).trim();
    if (!/^(?:[0-9]*\.)?[0-9]+(?:px|em|rem|%)?$/.test(requested)) {
      return false;
    }
    const blocks = selectedBlocks(core);
    if (!blocks.length) return false;
    await batchBlocks(blocks, (block) => {
      block.style.lineHeight = requested;
      markTracked(core, block, `line-height:${requested}`);
    });
    return core.commitEdit();
  }

  async function formattingStressTest(core, options = {}) {
    const paragraphs = Math.max(1000, Number(options.paragraphs) || 10000);
    const container = document.createElement("div");
    const startedAt = performance.now();
    for (let start = 0; start < paragraphs; start += 500) {
      const fragment = document.createDocumentFragment();
      const end = Math.min(start + 500, paragraphs);
      for (let index = start; index < end; index += 1) {
        const paragraph = document.createElement("p");
        paragraph.style.fontSize = `${12 + (index % 5) * 2}px`;
        paragraph.style.lineHeight = index % 2 ? "1.5" : "1.85";
        paragraph.textContent = `Formatting stress paragraph ${index + 1}`;
        fragment.append(paragraph);
      }
      container.append(fragment);
      if (end < paragraphs) await nextFrame();
    }
    return {
      paragraphs,
      htmlBytes: new Blob([container.innerHTML]).size,
      durationMs: Math.round(performance.now() - startedAt),
    };
  }

  function install(core) {
    if (installations.has(core)) return installations.get(core);
    const unregisterCommands = [];
    const commands = {
      setForeColor: (value) => setForeColor(core, value),
      setBackgroundColor: (value) => setBackgroundColor(core, value),
      highlightText: (value) => highlightText(core, value),
      strikethrough: () => strikethrough(core),
      superscript: () => superscript(core),
      subscript: () => subscript(core),
      blockQuote: () => blockQuote(core),
      setAlignment: (value) => setAlignment(core, value),
      setLineHeight: (value) => setLineHeight(core, value),
      formattingStressTest: (options) => formattingStressTest(core, options),
    };
    Object.entries(commands).forEach(([name, handler]) => {
      unregisterCommands.push(
        core.registerCommand(name, handler, {
          plugin: "formatting",
          source: "plugin",
        }),
      );
    });
    const state = { unregisterCommands };
    core.registerCleanup(() => {
      unregisterCommands.forEach((unregister) => unregister());
      installations.delete(core);
    });
    installations.set(core, state);
    return state;
  }

  function FormattingPlugin(core, value) {
    install(core);
    return setForeColor(core, value);
  }

  FormattingPlugin.install = install;
  FormattingPlugin.hydrate = install;
  FormattingPlugin.plugin = Object.freeze({
    name: "formatting",
    label: "Text color",
    command: "setForeColor",
  });

  global.FormattingPlugin = FormattingPlugin;
  (global.EditraPlugins ??= Object.create(null)).formatting = FormattingPlugin;
})(window);
