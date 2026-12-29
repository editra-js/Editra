/**
 * Installs validated community plugins in capability-limited iframes.
 *
 * Community code never receives the Editra core or direct document DOM access.
 * All requests cross a bounded message channel and require an allowed capability
 * plus, for commands, an explicit command allowlist.
 */
(function (global) {
  "use strict";

  const installations = new WeakMap();
  const ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
  const VERSION_PATTERN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
  const INTEGRITY_PATTERN = /^sha256-[A-Za-z0-9+/]{43}=$/;
  const CAPABILITIES = new Set([
    "document.readText",
    "document.readHTML",
    "commands.execute",
    "ui.notify",
  ]);

  /** Converts a semantic version to the numeric parts needed for comparison. */
  function versionParts(value) {
    return String(value).split(/[.-]/, 3).map((part) => Number(part) || 0);
  }

  /** Compares two semantic versions without changing either value. */
  function compareVersions(left, right) {
    const a = versionParts(left);
    const b = versionParts(right);
    for (let index = 0; index < 3; index += 1) {
      if (a[index] !== b[index]) return a[index] > b[index] ? 1 : -1;
    }
    return 0;
  }

  /** Checks Editra's supported minimum-version compatibility syntax. */
  function supportsVersion(range, current) {
    const match = String(range).trim().match(/^>=(\d+\.\d+\.\d+)$/);
    return Boolean(match && compareVersions(current, match[1]) >= 0);
  }

  /** Reads and bounds a required text field from untrusted manifest data. */
  function requiredText(source, key, maximum) {
    const value = typeof source[key] === "string" ? source[key].trim() : "";
    if (!value || value.length > maximum) {
      throw new TypeError(`Community plugin metadata has an invalid ${key}.`);
    }
    return value;
  }

  /** Validates and freezes community-plugin metadata before any network access. */
  function validateManifest(core, input) {
    if (!input || typeof input !== "object" || Array.isArray(input)) {
      throw new TypeError("Community plugin metadata must be an object.");
    }
    const id = requiredText(input, "id", 80);
    const name = requiredText(input, "name", 100);
    const version = requiredText(input, "version", 40);
    const author = requiredText(input, "author", 100);
    const description = requiredText(input, "description", 500);
    const compatibility = requiredText(input, "compatibility", 40);
    const entry = requiredText(input, "entry", 2048);
    const integrity = requiredText(input, "integrity", 120);
    if (!ID_PATTERN.test(id)) throw new TypeError("Invalid community plugin id.");
    if (!VERSION_PATTERN.test(version)) {
      throw new TypeError("Invalid community plugin version.");
    }
    if (!supportsVersion(compatibility, core.constructor.VERSION)) {
      throw new RangeError(
        `${name} ${version} is incompatible with Editra ${core.constructor.VERSION}.`,
      );
    }
    if (!INTEGRITY_PATTERN.test(integrity)) {
      throw new TypeError("Community plugins require a SHA-256 integrity value.");
    }
    const url = new URL(entry, document.baseURI);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password ||
        (url.protocol !== "https:" && url.origin !== global.location.origin) ||
        !core.security.config.allowedPluginOrigins.includes(url.origin)) {
      throw new TypeError(`Editra blocked community plugin origin: ${url.origin}`);
    }
    const { permissions = [], allowedCommands = [] } = input;
    if (!Array.isArray(permissions) || permissions.length > CAPABILITIES.size ||
        permissions.some(permission => !CAPABILITIES.has(permission)) ||
        new Set(permissions).size !== permissions.length) {
      throw new TypeError("Invalid community plugin permissions.");
    }
    if (!Array.isArray(allowedCommands) || allowedCommands.length > 50 ||
        allowedCommands.some(command => typeof command !== "string" || !command.trim() || command.length > 80) ||
        new Set(allowedCommands).size !== allowedCommands.length) {
      throw new TypeError("Invalid community command allowlist.");
    }
    if (input.homepage != null && (typeof input.homepage !== "string" || input.homepage.length > 2048)) {
      throw new TypeError("Invalid community plugin homepage.");
    }
    return Object.freeze({
      id,
      name,
      version,
      author,
      description,
      compatibility,
      entry: url.href,
      integrity,
      permissions: Object.freeze([...permissions]),
      allowedCommands: Object.freeze([...allowedCommands]),
      homepage: input.homepage ? String(input.homepage) : "",
      ui: Object.freeze({
        visible: input.ui?.visible === true,
        title: String(input.ui?.title || name).slice(0, 100),
      }),
    });
  }

  const encoder = new TextEncoder();
  const MAX_REQUEST = 64 * 1024;
  const MAX_RESPONSE = 6 * 1024 * 1024;

  // Hash the response bytes before strict UTF-8 decoding. Never navigate to the
  // mutable URL a second time. Browser redirects would bypass the origin check.
  async function loadEntry(core, manifest, signal) {
    const response = await core.secureRequest(manifest.entry, {
      method: "GET", credentials: "same-origin", redirect: "error", signal,
    });
    if (!response.ok) throw new Error(`Community plugin fetch failed (${response.status}).`);
    const limit = core.security.config.maxDocumentBytes;
    const reader = response.body?.getReader();
    if (!reader) throw new Error("Empty community plugin entry.");
    const chunks = [];
    let length = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > limit) {
        await reader.cancel();
        throw new RangeError("Community plugin entry exceeds the document limit.");
      }
      chunks.push(value);
    }
    const bytes = await new Blob(chunks).arrayBuffer();
    if (core.security.config.requireCommunityPluginIntegrity) {
      const digest = await crypto.subtle.digest("SHA-256", bytes);
      const actual = "sha256-" + btoa(String.fromCharCode(...new Uint8Array(digest)));
      if (actual !== manifest.integrity) throw new TypeError(`Integrity verification failed for ${manifest.id}.`);
    }
    const html = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    const trustedHTML = core.security.trustedParserInput(html);
    // A template is inert. Inspect the package without serializing it back,
    // fetching its resources or inserting plugin nodes into the host document.
    const template = document.createElement("template");
    template.innerHTML = trustedHTML;
    const root = template.content;
    const sameOrigin = new URL(manifest.entry).origin === location.origin;
    const xfo = response.headers.get("X-Frame-Options");
    if (xfo && !(sameOrigin && xfo.toLowerCase() === "sameorigin")) {
      throw new Error("Community entry disallows framing.");
    }
    // srcdoc inherits the host policy, not the fetch response headers. Require
    // entry restrictions to travel in the verified document as well.
    const policy = response.headers.get("Content-Security-Policy");
    if (policy) {
      const rules = policy.split(";").map(rule => rule.trim()).filter(Boolean);
      const required = rules.filter(rule => !(sameOrigin && rule === "frame-ancestors 'self'"));
      const first = root.firstElementChild;
      if (required.some(rule => /^(frame-ancestors|sandbox|report-uri)\b/i.test(rule)) ||
          (required.length && (!first?.matches('meta[http-equiv="Content-Security-Policy" i]') ||
          first.content !== required.join("; ")))) {
        throw new Error("Community entry must embed its CSP as the first meta element.");
      }
    }
    if (root.querySelector("base")) throw new TypeError("Community entries cannot change the document base.");
    for (const asset of root.querySelectorAll('script[src],link[rel~="stylesheet" i]')) {
      const ref = asset.getAttribute(asset.localName === "script" ? "src" : "href");
      const url = new URL(ref, manifest.entry);
      if (!ref || url.href !== new URL(ref, document.baseURI).href ||
          !core.security.config.allowedPluginOrigins.includes(url.origin) ||
          !["http:", "https:"].includes(url.protocol) ||
          !INTEGRITY_PATTERN.test(asset.getAttribute("integrity") ?? "")) {
        throw new TypeError("Community scripts and styles require stable paths and SHA-256 integrity.");
      }
    }
    return trustedHTML;
  }

  const plain = value => value !== null && typeof value === "object" &&
    Object.getPrototypeOf(value) === Object.prototype;

  // Structured clone accepts cycles, binary objects and shared graphs that
  // JSON.stringify alone would miss or expand. Bound traversal before encoding.
  function bounded(value, limit) {
    const seen = new Set();
    let budget = limit;
    function visit(item, depth) {
      if (--budget < 0 || depth > 24) return false;
      if (typeof item === "string") return (budget -= item.length) >= 0;
      if (item === null || typeof item === "boolean" || Number.isFinite(item)) return true;
      const array = Array.isArray(item);
      if ((!array && !plain(item)) || seen.has(item) || (array && item.length > budget)) return false;
      seen.add(item);
      const keys = Object.keys(item);
      if (keys.length > budget || (array && keys.length !== item.length)) return false;
      return keys.every(key => (budget -= key.length) >= 0 && visit(item[key], depth + 1));
    }
    return visit(value, 0) && encoder.encode(JSON.stringify(value)).length <= limit;
  }

  function violation(core, reason) {
    core.security.violation("community-plugin", reason);
  }

  function reply(core, state, record, requestId, result, error = null) {
    const { manifest, frame, token, port } = record;
    if (state.installed.get(manifest.id) !== record || !frame.isConnected) return;
    const message = { source: "editra-host", pluginId: manifest.id, token, type: "response", requestId, result, error };
    if (!bounded(message, MAX_RESPONSE)) {
      violation(core, "Community response exceeds limits or is unsupported.");
      message.result = null;
      message.error = "Response unavailable";
    }
    port.postMessage(message);
  }

  async function request(core, state, record, message) {
    const { capability, payload = {}, requestId } = message;
    const { manifest, pending } = record;
    const deny = reason => {
      violation(core, reason);
      reply(core, state, record, requestId, null, reason);
    };
    if (!manifest.permissions.includes(capability)) return deny("Capability denied");
    if (!plain(payload)) return deny("Invalid payload");
    if (pending.has(requestId) || record.recent.has(requestId) || pending.size >= 32) {
      return violation(core, "Duplicate or excessive pending requests.");
    }
    record.recent.add(requestId);
    if (record.recent.size > 256) record.recent.delete(record.recent.values().next().value);
    pending.add(requestId);
    try {
      let result;
      if (capability === "commands.execute") {
        const { command, args = [] } = payload;
        if (!manifest.allowedCommands.includes(command)) return deny("Command denied");
        if (!Array.isArray(args) || args.length > 64 ||
            Object.keys(payload).some(key => !["command", "args"].includes(key))) return deny("Invalid payload");
        const value = await core.executeCommand(command, ...args);
        // Never serialize arbitrary command return objects or host exceptions.
        result = value !== false;
      } else if (capability === "ui.notify") {
        const text = payload.message;
        if (typeof text !== "string" || !text || text.length > 300 || Object.keys(payload).length !== 1) {
          return deny("Invalid payload");
        }
        core.announce(text);
        core.editor.dispatchEvent(new CustomEvent("editra:community-plugin-notify", {
          bubbles: true, detail: { pluginId: manifest.id, message: text },
        }));
        result = true;
      } else {
        if (Object.keys(payload).length) return deny("Invalid payload");
        result = capability === "document.readText" ? core.getText() : core.getCode();
      }
      reply(core, state, record, requestId, result);
    } catch {
      if (!core.destroyed) deny("Community operation failed");
    } finally {
      pending.delete(requestId);
    }
  }

  function receive(core, state, record, event) {
    const message = event.data;
    const { frame, manifest, token } = record;
    if (!frame.isConnected || event.source !== frame.contentWindow) {
      if (message?.source === "editra-plugin" && message.pluginId === manifest.id && message.token === token) {
        violation(core, "Unexpected community sender.");
      }
      return;
    }
    const now = performance.now();
    if (now - record.start >= 1000) {
      record.start = now;
      record.count = 0;
    }
    const limit = core.security.config.maxCommandsPerSecond;
    if (++record.count > limit) {
      if (record.count === limit + 1) violation(core, "Community message rate exceeded.");
      return;
    }
    if (event.origin !== "null" || !plain(message) || message.source !== "editra-plugin" || message.pluginId !== manifest.id ||
        message.token !== token || !bounded(message, MAX_REQUEST)) {
      return violation(core, "Invalid community envelope.");
    }
    // A port transferred by the original document cannot follow a WindowProxy
    // across navigation. All host replies stay on this installation's port.
    if (message.type === "ready" && !record.port && event.ports.length === 1 &&
        Object.keys(message).length === 4) {
      record.count = 0;
      record.port = event.ports[0];
      record.ready();
      return;
    }
    if (state.installed.get(manifest.id) !== record || message.type !== "request" ||
        event.ports.length || typeof message.capability !== "string" ||
        typeof message.requestId !== "string" || !/^[A-Za-z0-9_.:-]{1,100}$/.test(message.requestId) ||
        Object.keys(message).some(key => !["source","pluginId","token","type","requestId","capability","payload"].includes(key))) {
      return violation(core, "Invalid community request.");
    }
    request(core, state, record, message).catch(() => violation(core, "Community response failed."));
  }

  function release(record) {
    clearTimeout(record.timer);
    record.controller.abort();
    record.port?.close();
    record.pending.clear();
    record.recent.clear();
    record.frame.remove();
  }

  async function installPlugin(core, state, input) {
    if (!core.security.config.allowCommunityPlugins) {
      core.security.violation("community-plugin-blocked", "The active security profile does not permit community plugins.");
      throw new TypeError("Editra regulated mode does not permit community plugins.");
    }
    const manifest = validateManifest(core, input);
    const { id } = manifest;
    const current = state.installed.get(id);
    if (current && compareVersions(current.manifest.version, manifest.version) >= 0) return current.manifest;
    if (state.loading.has(id)) throw new Error("Community plugin installation already pending.");
    const frame = document.createElement("iframe");
    const controller = new AbortController();
    const { signal } = controller;
    const token = Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, "0")).join("");
    const record = { manifest, frame, controller, token, pending: new Set(), recent: new Set(), count: 0, start: performance.now() };
    state.loading.set(id, record);
    record.timer = setTimeout(() => controller.abort(new Error("Community plugin initialization timed out.")), 10000);
    try {
      const html = await loadEntry(core, manifest, signal);
      signal.throwIfAborted();
      frame.className = "editra-community-plugin-frame";
      frame.dataset.editraUi = "true";
      frame.dataset.editraPluginId = id;
      frame.sandbox = "allow-scripts";
      frame.referrerPolicy = "no-referrer";
      frame.title = manifest.ui.title;
      frame.hidden = true;
      frame.name = JSON.stringify({ token, parentOrigin: global.location.origin });
      frame.srcdoc = html;
      global.addEventListener("message", event => receive(core, state, record, event), { signal });
      let loaded = false;
      frame.addEventListener("load", () => {
        if (loaded) {
          if (state.installed.get(id) === record) state.installed.delete(id);
          release(record);
          violation(core, "Community frame navigated after initialization.");
        }
        loaded = true;
      }, { signal });
      await new Promise((resolve, reject) => {
        record.ready = resolve;
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
        frame.addEventListener("error", () => reject(new Error("Community frame failed to load.")), { signal });
        core.toolbar.card.append(frame);
      });
      signal.throwIfAborted();
      if (!frame.isConnected || core.destroyed) throw new Error("Community frame detached.");
      frame.removeAttribute("name");
      record.port.postMessage({ source: "editra-host", type: "init", apiVersion: "1.0.0", pluginId: id, token, manifest });
      clearTimeout(record.timer);
      if (current) release(current);
      state.installed.set(id, record);
      frame.hidden = !manifest.ui.visible;
    } catch (error) {
      release(record);
      throw error;
    } finally {
      state.loading.delete(id);
    }
    core.editor.dispatchEvent(new CustomEvent("editra:community-plugin-installed", {
      bubbles: true, detail: { manifest },
    }));
    return manifest;
  }

  function uninstallPlugin(core, state, id) {
    const pluginId = String(id ?? "");
    const loading = state.loading.get(pluginId);
    if (loading) release(loading);
    const record = state.installed.get(pluginId);
    if (!record) return Boolean(loading);
    state.installed.delete(pluginId);
    release(record);
    core.editor.dispatchEvent(new CustomEvent("editra:community-plugin-uninstalled", {
      bubbles: true, detail: { pluginId },
    }));
    return true;
  }

  /** Compares installed versions with a validated, origin-approved registry. */
  async function checkUpdates(core, state, registryUrl) {
    const response = await core.secureRequest(registryUrl || "plugins/registry.json");
    if (!response.ok) throw new Error(`Unable to load plugin registry: ${response.status}`);
    const registry = await response.json();
    const available = new Map(
      (Array.isArray(registry.plugins) ? registry.plugins : [])
        .filter((item) => item.type === "community")
        .map((item) => [item.id, item]),
    );
    return [...state.installed.values()].flatMap(({ manifest }) => {
      const candidate = available.get(manifest.id);
      return candidate && compareVersions(candidate.version, manifest.version) > 0
        ? [{ id: manifest.id, current: manifest.version, available: candidate.version }]
        : [];
    });
  }

  /** Installs ecosystem commands and installation tracking once. */
  function install(core) {
    if (installations.has(core)) return installations.get(core);
    const state = { installed: new Map(), loading: new Map(), unregister: [] };
    const handlers = {
      installCommunityPlugin: (manifest) => installPlugin(core, state, manifest),
      uninstallCommunityPlugin: (id) => uninstallPlugin(core, state, id),
      getInstalledCommunityPlugins: () =>
        [...state.installed.values()].map(({ manifest }) => manifest),
      checkCommunityPluginUpdates: (url) => checkUpdates(core, state, url),
    };
    state.unregister = Object.entries(handlers).map(([name, handler]) =>
      core.registerCommand(name, handler, {
        plugin: "ecosystem",
        source: "sandbox",
      }),
    );
    core.registerCleanup(() => {
      state.loading.forEach(release);
      state.loading.clear();
      state.unregister.forEach((remove) => remove());
      state.installed.forEach(release);
      state.installed.clear();
      installations.delete(core);
    });
    installations.set(core, state);
    return state;
  }

  /** Plugin entry that installs the ecosystem or adds one supplied manifest. */
  function EcosystemPlugin(core, manifest) {
    return installPlugin(core, install(core), manifest);
  }

  EcosystemPlugin.install = install;
  EcosystemPlugin.plugin = Object.freeze({
    name: "ecosystem",
    label: "Plugin ecosystem",
    command: "installCommunityPlugin",
  });
  (global.EditraPlugins ??= Object.create(null)).ecosystem = EcosystemPlugin;
})(window);
