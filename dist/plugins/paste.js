(function (global) {
  "use strict";

  const installations = new WeakMap();
  function sanitizeHTML(core, html, kind = "paste") {
    return String(core.sanitizeHTML(html, { kind }));
  }

  function install(core) {
    if (installations.has(core)) return installations.get(core);
    // Validate command payloads before any generic plugin focus handling.
    const insert = (html) => core.pasteContent({ html });
    const unregisterCommands = [
      core.registerCommand("paste", insert, { plugin: "paste", source: "plugin" }),
      core.registerCommand("pasteHTML", insert, { plugin: "paste", source: "plugin" }),
      core.registerCommand("sanitizeHTML", (html) => sanitizeHTML(core, html), {
        plugin: "paste",
        source: "plugin",
      }),
    ];
    const state = { unregisterCommands };
    core.registerCleanup(() => {
      unregisterCommands.forEach((unregister) => unregister());
      installations.delete(core);
    });
    installations.set(core, state);
    return state;
  }

  function PastePlugin(core, html, options) {
    install(core);
    return core.pasteContent({ html });
  }

  // Word often encodes list markers as a separate, ignored span. Only
  // promote recognized marker paragraphs, retaining their inline formatting.
  PastePlugin.normalizeLists = function normalizeLists(fragment) {
    for (const p of fragment.querySelectorAll('p[class*="MsoListParagraph"]')) {
      const marker = p.querySelector(':scope > span[style*="mso-list" i]');
      if (!marker || !/mso-list:\s*ignore/i.test(marker.getAttribute("style"))) continue;
      const label = marker.textContent.trim();
      const tag = /^\d+[.)]$/.test(label) ? "ol" : /^[-*\u2022\uf0b7]$/.test(label) ? "ul" : null;
      if (!tag) continue;
      let list = p.previousElementSibling;
      if (!list?.matches(tag + ".MsoListParagraph")) {
        list = document.createElement(tag);
        list.className = "MsoListParagraph";
        if (tag === "ol") list.start = parseInt(label, 10);
        p.before(list);
      }
      marker.remove();
      const item = document.createElement("li");
      list.append(item);
      item.append(p);
    }
  };

  // Recognize only complete, consistently indented runs. Literal text always
  // enters through textContent and the resulting markup follows rich paste.
  PastePlugin.listHTML = function listHTML(text) {
    const lines = text.trimEnd().split(/\r?\n/);
    if (lines.length < 2 || lines.length > 5000) return "";
    const stack = [];
    const root = document.createElement("div");
    for (const line of lines) {
      const match = /^([ \t]*)([-*+\u2022]|\d{1,6}[.)])\s+(.+)$/.exec(line);
      if (!match) return "";
      const indent = match[1].replaceAll("\t", "    ").length;
      const tag = /^\d/.test(match[2]) ? "ol" : "ul";
      if (!stack.length && indent) return "";
      while (stack.length && indent < stack.at(-1).indent) stack.pop();
      if (stack.at(-1)?.indent !== indent || stack.at(-1).list.localName !== tag) {
        if (stack.at(-1)?.indent === indent) stack.pop();
        if (stack.length >= 24) return "";
        const list = document.createElement(tag);
        if (tag === "ol") list.start = parseInt(match[2], 10);
        (stack.at(-1)?.list.lastElementChild || root).append(list);
        stack.push({ list, indent });
      }
      const item = document.createElement("li");
      item.textContent = match[3];
      stack.at(-1).list.append(item);
    }
    return [...root.children].map(list => list.outerHTML).join("");
  };

  PastePlugin.install = install;
  PastePlugin.hydrate = install;
  PastePlugin.sanitizeHTML = sanitizeHTML;
  PastePlugin.plugin = Object.freeze({
    name: "paste",
    label: "Paste handling",
    hidden: true,
  });

  global.PastePlugin = PastePlugin;
  (global.EditraPlugins ??= Object.create(null)).paste = PastePlugin;
})(window);
