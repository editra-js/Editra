# Editra Plugin Developer Guide

## Loading models

Editra supports two compatible delivery models:

- The existing `dist/editra.js` entry is the simple application entry. Omitting
  `plugins` retains the complete built-in experience.
- `dist/editra-core.js` and `dist/editra-core.css` provide the modular entry.
  Only declared built-in plugin styles are fetched, and lazy plugin JavaScript
  is fetched when its command is first used.

```html
<link rel="stylesheet" href="/editra/dist/editra-core.css">
<div id="editor"></div>
<script src="/editra/dist/editra-core.js"></script>
<script>
  await Editra.init({
    selector: "#editor",
    theme: "Word",
    plugins: ["formatting", "table", "image"]
  });
</script>
```

See the [single-entry example](../examples/full.html),
[Word modular div example](../examples/word-div-modular.html), and
[general modular example](../examples/modular-loading.html).

## Editor hosts

Plugins use the editor API identically whether initialization targets a
`<div>` or `<textarea>`; plugin code must not query or replace the original
host. Test both forms. A textarea's initial value is sanitized into the editor
surface and synchronized back for form submission.

```html
<link rel="stylesheet" href="/editra/themes/classic.css">
<div id="document-editor"></div>
<script src="/editra/dist/editra.js"></script>
<script>
  await Editra.init({
    selector: "#document-editor",
    theme: "Classic",
    plugins: ["formatting", "table"]
  });
</script>
```

```html
<link rel="stylesheet" href="/editra/dist/editra-core.css">
<textarea id="editor"></textarea>
<script src="/editra/dist/editra-core.js"></script>
<script>
  await Editra.init({
    selector: "#editor",
    theme: "Word",
    plugins: ["formatting", "table", "image"]
  });
</script>
```

```html
<link rel="stylesheet" href="/editra/themes/classic.css">
<textarea id="editor"></textarea>
<script src="/editra/dist/editra.js"></script>
<script>
  await Editra.init({
    selector: "#editor",
    theme: "Classic",
    plugins: ["formatting", "table"]
  });
</script>
```

These examples cover both themes and both host types. Runnable versions are the
[Word modular div](../examples/word-div-modular.html),
[Word modular textarea](../examples/word-textarea-modular.html) and
[Classic single-bundle textarea](../examples/classic-textarea-single.html).

## Reviewed built-in plugin API

Built-in plugins live in `plugins/<id>.js`, optionally accompanied by
`plugins/<id>.css`. They register a function in `window.EditraPlugins`.

```js
(function (global) {
  "use strict";
  const installations = new WeakMap();

  function install(core) {
    if (installations.has(core)) return installations.get(core);
    const remove = core.registerCommand("exampleCommand", () => true, {
      plugin: "example",
      source: "plugin"
    });
    const state = { remove };
    core.registerCleanup(() => {
      remove();
      installations.delete(core);
    });
    installations.set(core, state);
    return state;
  }

  function ExamplePlugin(core) {
    install(core);
    return true;
  }
  ExamplePlugin.install = install;
  ExamplePlugin.hydrate = install;
  ExamplePlugin.plugin = Object.freeze({
    name: "example",
    label: "Example",
    command: "exampleCommand"
  });
  (global.EditraPlugins ??= Object.create(null)).example = ExamplePlugin;
})(window);
```

### Built-in lifecycle

The registry owns the plugin name, script, stylesheet and loading policy.
Use the existing registry key as the action's optional `plugin.name`. An
action function alone remains valid. Optional metadata uses the current
`label`, `command`, `icon`, `aliases`, `hidden` and `toolbarItems` fields.
Declare lazy controls in the registry so the toolbar can render before the
script arrives. Menu items use existing command names and menu requirements.
Do not append duplicate controls during hydration.

- Use synchronous `install(core)` for per-editor setup. The core installs an
  action once per editor, including when another editor loaded its script.
  Concurrent lazy requests share the load. Keep instance state in a closure or
  a `WeakMap` keyed by the editor. Guard direct calls from the action as in
  the example above.
- A distinct `hydrate(core, surface)` reconnects document-specific behavior
  initially and after HTML replacement. It must tolerate repeated calls.
  Older plugins assigning `hydrate = install` receive one setup call. Both
  hooks are optional.
- Register commands with `core.registerCommand` and retain each removal
  function. Execute commands via `core.executeCommand`. For delayed edits,
  save `core.snapshotRange()` and stop if `core.commandRange(saved)` fails.
  Use `core.execCommand` for native edits or `core.commitEdit` after a DOM
  edit. They already manage history, state and change notifications.
- Register synchronous cleanup immediately when acquiring a resource. Remove
  listeners, disconnect observers, cancel timers, remove UI and unregister
  commands in `core.registerCleanup` callbacks. The returned function only
  unregisters the callback when the resource has already been released.
- Configure exclusions with `disabledPlugins` at initialization. The existing
  Word page-size requirement still applies. Failed lazy installation releases
  newly registered resources and restores prior commands. Failed startup
  tears down the editor. Destruction attempts remaining registered callbacks
  even if one throws and reports failures in an `AggregateError`.

Built-ins have internal access and require maintainer review and release
signing. This contract does not grant sandboxed plugins access to the core.

## Sandboxed community plugin API

Community code runs inside an opaque `sandbox="allow-scripts"` iframe.
It cannot access the parent DOM or editor instance. The editor isolation
protocol in `isolation/frame.js` is separate.

### Package the entry

Supply a reviewed UTF-8 HTML entry and the SHA-256 digest of its exact bytes.
The host uses the existing request and origin policies, rejects redirects,
and limits the download to `maxDocumentBytes`. Integrity verification is on by
default. The verified document is loaded once via `srcdoc`. No second navigation
or object URL is required. An update must complete its handshake before
replacing the previous version.

- The document URL is `about:srcdoc`. Relative references resolve against
  the host page. Use root-relative paths for same-origin resources or absolute
  allowlisted URLs. The loader rejects a base element and script or stylesheet
  references that resolve differently against the entry and host.
- Pin external scripts and stylesheets with `integrity="sha256-..."` and
  `crossorigin="anonymous"`. Serve these public assets with anonymous CORS
  because the frame's origin is opaque. Bundle dependencies and review any
  dynamic loads separately. An entry digest does not cover transitive assets.
- The frame inherits the host CSP. Keep the host policy intact. Fetch response
  headers do not automatically follow the HTML into the frame. If the server
  supplies a CSP, repeat it in the verified first element of the head as a
  CSP meta tag, with directives separated by a semicolon and space. Omit
  `frame-ancestors 'self'` for a same-origin entry. Unsupported framing or
  header-only restrictions can cause installation to fail. On cross-origin
  servers expose CSP and X-Frame-Options through CORS for host inspection.
  See the packaged spell checker for an example.

### Initialize and request capabilities

Legacy tokenless messages are rejected. Read the per-install bootstrap from
the frame name, clear it, and transfer a port within ten seconds. Send window
messages to the exact parent origin. The host checks the frame window, the
opaque sender origin (the string `"null"`), plugin ID and token. Host replies
travel over the transferred port so navigation cannot redirect a response.

```js
const pluginId = "my-plugin";
const { token, parentOrigin } = JSON.parse(window.name);
window.name = "";
const channel = new MessageChannel();
const send = (fields, ports = []) => parent.postMessage(
  { source: "editra-plugin", pluginId, token, ...fields }, parentOrigin, ports
);
channel.port1.onmessage = ({ data }) => {
  if (data?.source !== "editra-host" || data.pluginId !== pluginId || data.token !== token) return;
  if (data.type === "init") {
    send({ type: "request", requestId: "read-1", capability: "document.readText", payload: {} });
  } else if (data.type === "response" && data.requestId === "read-1") {
    document.querySelector("output").textContent = data.error || data.result;
  }
};
send({ type: "ready" }, [channel.port2]);
```

| Capability | Payload and result |
|---|---|
| `document.readText` | Empty object, returns plain text |
| `document.readHTML` | Empty object, returns serialized HTML |
| `commands.execute` | Exact allowed `command` and optional `args` array of up to 64 items, returns a boolean |
| `ui.notify` | A `message` string of 1 to 300 characters, returns true |

Use a unique request ID of 1 to 100 ASCII letters, digits, dots, underscores,
colons or hyphens. Send plain JSON data without shared references or cycles.
The host caps requests at 64 KiB, responses at 6 MiB, pending calls at 32
and messages per second at `maxCommandsPerSecond`. It checks pending IDs and
the last 256 accepted IDs. Invalid envelopes are reported to the host and
receive no reply. Apply a timeout to pending operations in your plugin.
Uninstallation, replacement and editor destruction close the channel.

Install a validated manifest with:

```js
await editor.installCommunityPlugin(manifest);
const installed = await editor.getInstalledCommunityPlugins();
const updates = await editor.checkCommunityPluginUpdates("/plugins/registry.json");
await editor.uninstallCommunityPlugin(manifest.id);
```

See `community/spell-checker/` for a complete example.

## Versioning

Plugin versions use semantic versioning. `compatibility` currently uses the
strict form `>=MAJOR.MINOR.PATCH`. Breaking capability or lifecycle changes
increment the relevant major version. Registry entries use immutable,
versioned asset URLs in production. Update checks compare installed versions
with the reviewed registry; applications decide when to install an update.
