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
