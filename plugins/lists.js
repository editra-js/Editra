(function (global) {
  "use strict";

  const installations = new WeakMap();
  const LIST_BLOCK_SELECTOR = "p,div,h1,h2,h3,h4,h5,h6,blockquote,pre";
  // These allowlists are shared by toolbar/menu commands. Standard CSS marker
  // names are stored directly; Word-like symbol bullets use theme ::marker CSS.
  const BULLET_STYLES = Object.freeze({
    disc: "disc",
    circle: "circle",
    square: "square",
    dash: "disc",
    arrow: "disc",
    check: "disc",
    diamond: "disc",
    none: "none",
  });
  const NUMBER_STYLES = Object.freeze({
    decimal: "decimal",
    "decimal-leading-zero": "decimal-leading-zero",
    "lower-alpha": "lower-alpha",
    "upper-alpha": "upper-alpha",
    "lower-roman": "lower-roman",
    "upper-roman": "upper-roman",
    "lower-greek": "lower-greek",
    "arabic-indic": "arabic-indic",
  });

  function nextFrame() {
    return new Promise((resolve) => requestAnimationFrame(resolve));
  }

  function createListFromBlocks(tagName, blocks) {
    if (!blocks.length || blocks.some(block => block.parentElement !== blocks[0].parentElement)) return null;
    const list = document.createElement(tagName.toLowerCase());
    const firstBlock = blocks[0];
    firstBlock.before(list);
    blocks.forEach((block) => {
      const item = document.createElement("li");
      // Keep the original block inside the list item. This preserves heading
      // level, alignment, line height, attributes, and inline formatting when
      // a paragraph or H1-H6 is combined with a list.
      item.append(block);
      list.append(item);
    });
    return list;
  }

  function removeEmptyStyle(element) {
    if (!element.getAttribute("style")?.trim()) element.removeAttribute("style");
  }

  function normalizeFontSizeFormatting(list) {
    [list, ...list.querySelectorAll("li")].forEach((element) => {
      element.style.removeProperty("font-size");
      removeEmptyStyle(element);
    });
    list.querySelectorAll("span[style]").forEach((span) => {
      if (!span.style.fontSize || !span.parentElement) return;
      if (getComputedStyle(span).fontSize !== getComputedStyle(span.parentElement).fontSize) {
        return;
      }
      span.style.removeProperty("font-size");
      removeEmptyStyle(span);
      if (!span.attributes.length) span.replaceWith(...span.childNodes);
    });
  }

  function placeCaret(core, selection, container) {
    const target = container.matches?.("li,p")
      ? container
      : container.querySelector?.("li,p") || container;
    if (!target) return;
    core.placeCaret(target, target.childNodes.length);
  }

  function replaceListType(list, tagName) {
    const replacement = document.createElement(tagName.toLowerCase());
    [...list.attributes].forEach((attribute) => {
      replacement.setAttribute(attribute.name, attribute.value);
    });
    replacement.append(...list.childNodes);
    list.replaceWith(replacement);
    return replacement;
  }

  /** Applies a validated marker preset without changing list contents. */
  function applyListStyle(list, requestedStyle) {
    const styles = list.tagName === "UL" ? BULLET_STYLES : NUMBER_STYLES;
    const fallback = list.tagName === "UL" ? "disc" : "decimal";
    const style = String(requestedStyle || fallback).trim().toLowerCase();
    if (!Object.hasOwn(styles, style)) return false;
    list.dataset.editraListStyle = style;
    list.style.listStyleType = styles[style];
    return true;
  }

  function clearTodo(list) {
    if (!list.classList.contains("editra-todo-list")) return;
    list.classList.remove("editra-todo-list");
    for (const item of list.children) {
      item.classList.remove("editra-todo-item", "is-complete");
      item.querySelector(':scope > input[type="checkbox"]')?.remove();
    }
  }

  function removeList(list) {
    clearTodo(list);
    const fragment = document.createDocumentFragment();
    for (const item of [...list.children]) {
      let paragraph;
      for (const child of [...item.childNodes]) {
        if (!paragraph && child.nodeType === Node.TEXT_NODE && !child.textContent.trim()) continue;
        if (child.matches?.(LIST_BLOCK_SELECTOR + ",ul,ol,table,figure,section")) {
          fragment.append(child);
          paragraph = null;
        } else {
          if (!paragraph) {
            paragraph = document.createElement("p");
            fragment.append(paragraph);
          }
          paragraph.append(child);
        }
      }
    }
    const first = fragment.firstElementChild;
    list.replaceWith(fragment);
    return first;
  }

  function insideScope(core, range, anchor) {
    const scope = listScope(core, anchor);
    if (!scope.contains(range.commonAncestorContainer)) return false;
    if ([...scope.querySelectorAll("table")].some(table => range.intersectsNode(table))) return false;
    const list = anchor?.closest("ul,ol");
    if (list) return scope.contains(list) && list.contains(range.commonAncestorContainer);
    return ![...scope.querySelectorAll("ul,ol")].some(item => range.intersectsNode(item));
  }

  /**
   * Browsers may keep the first line typed into an empty contenteditable as a
   * direct text node, then create DIV blocks for later lines. Promote selected
   * root-level text/inline runs to paragraphs so line one joins the same list.
   */
  function promoteSelectedRootInlineContent(container, range) {
    const promoted = [];
    let paragraph = null;
    [...container.childNodes].forEach((node) => {
      const inline = node.nodeType === Node.TEXT_NODE ||
        (node.nodeType === Node.ELEMENT_NODE && node.matches(
          "br,span,b,strong,i,em,u,s,strike,sub,sup,a,mark,small,code",
        ));
      let selected = false;
      if (inline) {
        try {
          selected = range.intersectsNode(node);
        } catch {
          selected = false;
        }
      }
      const meaningful = node.nodeType !== Node.TEXT_NODE ||
        Boolean(node.textContent.trim());
      if (!inline || !selected || (!paragraph && !meaningful)) {
        paragraph = null;
        return;
      }
      if (!paragraph) {
        paragraph = document.createElement("p");
        node.before(paragraph);
        promoted.push(paragraph);
      }
      paragraph.append(node);
    });
    return promoted;
  }

  /**
   * Browsers differ in whether a table cell's first line is a text node or a
   * block. Build the complete direct-child target set for list conversion so
   * Firefox cannot leave the first line outside the selected cell list.
   */
  function promoteTableCellContent(container, range) {
    if (!container.matches?.("td,th")) return [];
    const promoted = [];
    let paragraph = null;
    [...container.childNodes].forEach((node) => {
      let selected = false;
      try {
        selected = range.intersectsNode(node);
      } catch {
        selected = false;
      }
      if (!selected) return;
      if (node.nodeType === Node.TEXT_NODE) {
        if (!node.textContent.trim()) return;
        if (!paragraph) {
          paragraph = document.createElement("p");
          node.before(paragraph);
          promoted.push(paragraph);
        }
        paragraph.append(node);
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      if (node.matches("br,span,b,strong,i,em,u,s,strike,sub,sup,a,mark,small,code")) {
        if (!paragraph) {
          paragraph = document.createElement("p");
          node.before(paragraph);
          promoted.push(paragraph);
        }
        paragraph.append(node);
        return;
      }
      paragraph = null;
      if (node.matches(LIST_BLOCK_SELECTOR) && node.parentElement === container) {
        promoted.push(node);
      }
    });
    return promoted;
  }

  /** Keeps a list inside its active table cell instead of wrapping the table. */
  function listScope(core, anchor) {
    const cell = anchor?.closest?.("td,th");
    return cell && core.editor.contains(cell) ? cell : core.editor;
  }

  function runListCommand(core, command, options = {}) {
    const liveSelection = global.getSelection();
    const liveRange = liveSelection?.rangeCount ? liveSelection.getRangeAt(0) : null;
    if (core.isRangeInside(liveRange)) {
      core.selection = core.snapshotRange(liveRange);
    }
    if (!core.focusForCommand()) return false;
    const tagName =
      command === "insertOrderedList"
        ? "OL"
        : command === "insertUnorderedList"
          ? "UL"
        : null;
    const requestedStyle = String(
      typeof options === "string" ? options : options.style || "",
    ).trim();
    const selection = global.getSelection();
    const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
    const anchor =
      selection?.anchorNode?.nodeType === Node.ELEMENT_NODE
        ? selection.anchorNode
        : selection?.anchorNode?.parentElement;
    if (!tagName || !core.isRangeInside(range)) return false;
    const styles = tagName === "UL" ? BULLET_STYLES : NUMBER_STYLES;
    if (requestedStyle && !Object.hasOwn(styles, requestedStyle.toLowerCase())) return false;
    if (!insideScope(core, range, anchor)) return false;
    const currentList = anchor?.closest("ul,ol");

    if (currentList && core.editor.contains(currentList)) {
      const wasTodo = currentList.classList.contains("editra-todo-list");
      clearTodo(currentList);
      const shouldRemove = currentList.tagName === tagName.toUpperCase();
      if (shouldRemove && (requestedStyle || wasTodo)) {
        if (!applyListStyle(currentList, requestedStyle)) return false;
        normalizeFontSizeFormatting(currentList);
        placeCaret(core, selection, currentList);
        return core.commitEdit();
      }
      if (shouldRemove) {
        const paragraph = removeList(currentList);
        if (paragraph) placeCaret(core, selection, paragraph);
        return core.commitEdit();
      }
      const replacement = replaceListType(currentList, tagName);
      if (tagName === "UL") { replacement.removeAttribute("start"); replacement.removeAttribute("reversed"); }
      applyListStyle(replacement, requestedStyle);
      normalizeFontSizeFormatting(replacement);
      placeCaret(core, selection, replacement);
      return core.commitEdit();
    }

    const scope = listScope(core, anchor);
    const promotedBlocks = promoteSelectedRootInlineContent(scope, range);
    const tableCellBlocks = promoteTableCellContent(scope, range);
    const blocks = [
      ...scope.querySelectorAll(LIST_BLOCK_SELECTOR),
    ].filter((block) => {
      if (!scope.contains(block)) return false;
      // Only convert the outermost selected content blocks. This allows the
      // same logic inside editor-owned containers without double-wrapping.
      // An ancestor outside the active table cell is not a content block for
      // this command and must never cause the table wrapper to be selected.
      const selectedAncestor = block.parentElement?.closest(LIST_BLOCK_SELECTOR);
      if (
        selectedAncestor &&
        scope.contains(selectedAncestor) &&
        selectedAncestor !== scope
      ) return false;
      try {
        return range.intersectsNode(block);
      } catch {
        return false;
      }
    });
    const targets = blocks.length || promotedBlocks.length || tableCellBlocks.length
      ? [...new Set([...blocks, ...promotedBlocks, ...tableCellBlocks])].sort((left, right) =>
          left.compareDocumentPosition(right) & Node.DOCUMENT_POSITION_PRECEDING
            ? 1
            : -1,
        )
      : [anchor?.closest(LIST_BLOCK_SELECTOR)].filter(
          (block) => block && block !== scope && scope.contains(block),
        );
    if (!targets.length) return false;
    const list = createListFromBlocks(tagName, targets);
    if (!list) return false;
    applyListStyle(list, requestedStyle);
    normalizeFontSizeFormatting(list);
    placeCaret(core, selection, list);
    return core.commitEdit();
  }

  // Converts selected blocks to a semantic unordered list, or toggles it off.
  function bulletList(core, options) {
    return runListCommand(core, "insertUnorderedList", options);
  }

  // Converts selected blocks to a semantic ordered list, or toggles it off.
  function numberList(core, options) {
    return runListCommand(core, "insertOrderedList", options);
  }

  // Style selectors create a list when needed and only change its marker when
  // already inside one. The adjacent main buttons remain ordinary toggles.
  function setBulletListStyle(core, style) {
    return bulletList(core, { style });
  }

  function setNumberListStyle(core, style) {
    return numberList(core, { style });
  }

  function applyVisualIndent(element, direction) {
    const current = Number.parseFloat(element.style.marginInlineStart) || 0;
    const next = Math.max(0, current + direction * 36);
    if (next === current) return false;
    if (next) element.style.marginInlineStart = `${next}px`;
    else element.style.removeProperty("margin-inline-start");
    return true;
  }

  /**
   * Moves the active list item one level deeper, or visually indents ordinary
   * selected blocks. This is kept independent of deprecated execCommand
   * indent behavior so the toolbar works consistently in every browser.
   */
  function changeIndent(core, direction, commit = true) {
    if (!core.focusForCommand()) return false;
    const selection = global.getSelection();
    const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
    if (!range || !core.isRangeInside(range)) return false;
    const anchor =
      range.startContainer.nodeType === Node.ELEMENT_NODE
        ? range.startContainer
        : range.startContainer.parentElement;
    if (!insideScope(core, range, anchor)) return false;
    const listItem = anchor?.closest("li");

    if (listItem && core.editor.contains(listItem)) {
      const list = listItem.parentElement;
      if (direction > 0) {
        const previous = listItem.previousElementSibling;
        if (previous?.tagName === "LI") {
          let nested = [...previous.children].find(
            (child) => child.tagName === list.tagName,
          );
          if (!nested) {
            nested = list.cloneNode(false);
            nested.removeAttribute("id");
            nested.removeAttribute("start");
            previous.append(nested);
          }
          nested.append(listItem);
        } else if (!applyVisualIndent(list, direction)) {
          return false;
        }
      } else {
        const parentItem = list.parentElement;
        if (parentItem?.tagName === "LI") {
          // Keep following siblings after the promoted item in reading order.
          if (listItem.nextElementSibling) {
            const tail = list.cloneNode(false);
            tail.removeAttribute("id");
            tail.removeAttribute("start");
            while (listItem.nextElementSibling) tail.append(listItem.nextElementSibling);
            listItem.append(tail);
          }
          parentItem.after(listItem);
          if (!list.children.length) list.remove();
        } else if (!applyVisualIndent(list, direction)) {
          return false;
        }
      }
      placeCaret(core, selection, listItem);
      return !commit || core.commitEdit();
    }

    // Contenteditable can leave the first typed line as raw text, especially
    // in a table cell. Give that line a paragraph before applying indentation
    // so the command never climbs out and indents the table wrapper instead.
    const scope = listScope(core, anchor);
    const promotedBlocks = promoteSelectedRootInlineContent(scope, range);
    const blocks = [
      ...scope.querySelectorAll(LIST_BLOCK_SELECTOR),
    ].filter((block) => {
      if (!scope.contains(block)) return false;
      const selectedAncestor = block.parentElement?.closest(LIST_BLOCK_SELECTOR);
      if (
        selectedAncestor &&
        scope.contains(selectedAncestor) &&
        selectedAncestor !== scope
      ) return false;
      try {
        return range.intersectsNode(block);
      } catch {
        return false;
      }
    });
    blocks.push(...promotedBlocks);
    if (!blocks.length && anchor !== scope) {
      const block = anchor?.closest(LIST_BLOCK_SELECTOR);
      if (block && block !== scope && scope.contains(block)) blocks.push(block);
    }
    if (!blocks.length) return false;
    let changed = false;
    [...new Set(blocks)].forEach((block) => {
      changed = applyVisualIndent(block, direction) || changed;
    });
    if (!changed) return false;
    placeCaret(core, selection, blocks.at(-1));
    return !commit || core.commitEdit();
  }

  function increaseIndent(core) {
    return changeIndent(core, 1);
  }

  function decreaseIndent(core) {
    return changeIndent(core, -1);
  }

  function multilevelList(core, options = {}) {
    if (!core.commandRange()) return false;
    const selection = global.getSelection();
    const node =
      selection?.anchorNode?.nodeType === Node.ELEMENT_NODE
        ? selection.anchorNode
        : selection?.anchorNode?.parentElement;
    if (!insideScope(core, core.activeRange(), node)) return false;
    const listItem = node?.closest("li");
    if (!listItem) return bulletList(core);
    const levels = Math.min(8, Math.max(1, Number(options.levels) || 1));
    for (let index = 0; index < levels; index += 1) {
      if (!changeIndent(core, 1, false)) return false;
    }
    listItem.closest("ul,ol")?.classList.add("editra-multilevel-list");
    return core.commitEdit();
  }

  async function todoList(core, options = {}) {
    if (!core.commandRange()) return false;
    const selection = global.getSelection();
    const range = selection.getRangeAt(0);
    if (!core.isRangeInside(range)) return false;
    const selectedText =
      String(options.text ?? range.toString()).trim() || "Task";
    const items = selectedText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    const anchor =
      range.startContainer.nodeType === Node.ELEMENT_NODE
        ? range.startContainer
        : range.startContainer.parentElement;
    if (!insideScope(core, range, anchor)) return false;
    const scope = listScope(core, anchor);
    const existing = anchor?.closest("ul,ol");
    const selectedBlocks = existing ? [] : [...scope.querySelectorAll(LIST_BLOCK_SELECTOR)]
      .filter(block => {
        const parent = block.parentElement?.closest(LIST_BLOCK_SELECTOR);
        return (!parent || parent === scope || !scope.contains(parent)) && range.intersectsNode(block);
      });
    if (!existing && !selectedBlocks.length && scope !== core.editor) {
      selectedBlocks.push(...promoteSelectedRootInlineContent(scope, range));
    }

    // Reuse semantic list conversion for selected blocks. Keeping the original
    // H1-H6 or paragraph inside each LI makes TODO + heading combinations valid.
    if (existing || selectedBlocks.length) {
      if (existing?.classList.contains("editra-todo-list")) {
        clearTodo(existing);
        return core.commitEdit();
      }
      const list = existing ? (existing.matches("ul") ? existing : replaceListType(existing, "ul"))
        : createListFromBlocks("ul", selectedBlocks);
      if (!list) return false;
      list.removeAttribute("start");
      list.style.removeProperty("list-style-type");
      delete list.dataset.editraListStyle;
      list.classList.add("editra-todo-list");
      [...list.children].forEach((item) => {
        item.classList.add("editra-todo-item");
        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.contentEditable = "false";
        checkbox.tabIndex = 0;
        checkbox.setAttribute("aria-label", `Mark ${item.textContent.trim() || "task"} complete`);
        item.prepend(checkbox);
      });
      const target = list.lastElementChild?.querySelector(LIST_BLOCK_SELECTOR) ||
        list.lastElementChild;
      if (target) placeCaret(core, selection, target);
      return core.commitEdit();
    }

    const list = document.createElement("ul");
    list.className = "editra-todo-list";
    for (let start = 0; start < items.length; start += 300) {
      const fragment = document.createDocumentFragment();
      items.slice(start, start + 300).forEach((text) => {
        const item = document.createElement("li");
        item.className = "editra-todo-item";
        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.contentEditable = "false";
        checkbox.tabIndex = 0;
        checkbox.setAttribute("aria-label", `Mark ${text} complete`);
        const content = document.createElement("span");
        content.textContent = text;
        item.append(checkbox, content);
        fragment.append(item);
      });
      list.append(fragment);
      if (start + 300 < items.length) await nextFrame();
    }
    if (!core.isRangeInside(range)) return false;
    range.deleteContents();
    range.insertNode(list);
    const caret = document.createRange();
    caret.selectNodeContents(list.lastElementChild.querySelector("span"));
    caret.collapse(false);
    selection.removeAllRanges();
    selection.addRange(caret);
    core.selection = caret.cloneRange();
    return core.commitEdit();
  }

  async function listsStressTest(core, options = {}) {
    const items = Math.max(1000, Number(options.items) || 10000);
    const container = document.createElement("div");
    const list = document.createElement("ul");
    list.className = "editra-multilevel-list";
    container.append(list);
    const startedAt = performance.now();
    for (let start = 0; start < items; start += 500) {
      const fragment = document.createDocumentFragment();
      const end = Math.min(start + 500, items);
      for (let index = start; index < end; index += 1) {
        const item = document.createElement("li");
        item.textContent = `Large document list item ${index + 1}`;
        item.style.marginInlineStart = `${(index % 4) * 18}px`;
        fragment.append(item);
      }
      list.append(fragment);
      if (end < items) await nextFrame();
    }
    return {
      items,
      htmlBytes: new Blob([container.innerHTML]).size,
      durationMs: Math.round(performance.now() - startedAt),
    };
  }

  function install(core) {
    if (installations.has(core)) return installations.get(core);
    const unregisterCommands = [];
    const commands = {
      bulletList: (options) => bulletList(core, options),
      numberList: (options) => numberList(core, options),
      setBulletListStyle: (style) => setBulletListStyle(core, style),
      setNumberListStyle: (style) => setNumberListStyle(core, style),
      multilevelList: (options) => multilevelList(core, options),
      todoList: (options) => todoList(core, options),
      increaseIndent: () => increaseIndent(core),
      decreaseIndent: () => decreaseIndent(core),
      listsStressTest: (options) => listsStressTest(core, options),
    };
    Object.entries(commands).forEach(([name, handler]) => {
      unregisterCommands.push(
        core.registerCommand(name, handler, {
          plugin: "lists",
          source: "plugin",
        }),
      );
    });

    function handleChange(event) {
      const checkbox = event.target.closest?.('.editra-todo-item > input[type="checkbox"]');
      if (!checkbox || !core.editor.contains(checkbox)) return;
      checkbox.closest(".editra-todo-item")?.classList.toggle(
        "is-complete",
        checkbox.checked,
      );
      checkbox.toggleAttribute("checked", checkbox.checked);
      core.commitEdit();
    }

    function handleKeydown(event) {
      if (event.defaultPrevented || event.key !== "Tab" || event.target.matches("input")) return;
      const node =
        global.getSelection()?.anchorNode?.nodeType === Node.ELEMENT_NODE
          ? global.getSelection().anchorNode
          : global.getSelection()?.anchorNode?.parentElement;
      if (!node?.closest("li") || !core.editor.contains(node)) return;
      event.preventDefault();
      if (event.shiftKey) decreaseIndent(core);
      else increaseIndent(core);
    }

    core.editor.addEventListener("change", handleChange);
    core.editor.addEventListener("keydown", handleKeydown);
    const state = { unregisterCommands };
    core.registerCleanup(() => {
      core.editor.removeEventListener("change", handleChange);
      core.editor.removeEventListener("keydown", handleKeydown);
      unregisterCommands.forEach((unregister) => unregister());
      installations.delete(core);
    });
    installations.set(core, state);
    return state;
  }

  function ListsPlugin(core) {
    install(core);
    return bulletList(core);
  }

  ListsPlugin.install = install;
  ListsPlugin.hydrate = install;
  ListsPlugin.plugin = Object.freeze({
    name: "lists",
    label: "Bullet list",
    command: "bulletList",
  });

  global.ListsPlugin = ListsPlugin;
  (global.EditraPlugins ??= Object.create(null)).lists = ListsPlugin;
})(window);
