/**
 * Converts Editra HTML to and from the versioned structured document format.
 *
 * Imports are validated before DOM creation. Depth, node-count, text-size, tag,
 * and attribute limits prevent malformed document data from exhausting the
 * browser or bypassing the HTML security layer.
 */
(function (global) {
  "use strict";

  const SCHEMA = "https://editra.in/schema/document/v1";
  const VERSION = "1.0.0";
  const MAX_DEPTH = 100;
  const MAX_NODES = 100000;
  const MAX_TEXT_BYTES = 20 * 1024 * 1024;
  const TAGS = new Set((
    "a abbr address area article aside audio b bdi bdo blockquote br button caption " +
    "cite code col colgroup data dd del details dfn dialog div dl dt em figcaption figure " +
    "footer h1 h2 h3 h4 h5 h6 header hgroup hr i img ins kbd label li main map mark " +
    "menu meter nav ol p picture pre progress q rp rt ruby s samp section small source " +
    "span strong sub summary sup table tbody td tfoot th thead time tr track u ul var video " +
    "wbr svg circle ellipse g line path polygon polyline rect text title defs clipPath linearGradient " +
    "radialGradient stop symbol mask pattern marker desc"
  ).toLowerCase().split(/\s+/));
  const ATTRIBUTE_NAME = /^(?:[a-z_:][a-z0-9_.:-]*|data-[a-z0-9_.:-]+|aria-[a-z0-9_.:-]+)$/i;

  /** Returns UTF-8 text size for structured-document limits. */
  function textBytes(value) {
    return new TextEncoder().encode(value).byteLength;
  }

  // Structural rules apply to document content only, never toolbar or dialog HTML.
  const blocks = "p,h1,h2,h3,h4,h5,h6,div,section,article,aside,nav,main,blockquote,ul,ol,li,table,pre,header,footer,hr,figure,dl,address,details";
  const textBlocks = "p,h1,h2,h3,h4,h5,h6";
  const children = new Map([
    ["ul", "li"], ["ol", "li"],
    ["table", "caption,colgroup,thead,tbody,tfoot"],
    ["thead", "tr"], ["tbody", "tr"], ["tfoot", "tr"], ["tr", "td,th"],
  ]);

  function wrap(node, tag) {
    const parent = node.ownerDocument.createElement(tag);
    node.before(parent);
    parent.append(node);
    return parent;
  }

  function repairChildren(element, allowed, report) {
    const tag = element.localName;
    const list = tag === "ul" || tag === "ol";
    let group;
    for (const child of [...element.childNodes]) {
      if (child.matches?.(allowed)) {
        group = null;
        continue;
      }
      if (child.nodeType === 3 && !child.data.trim()) continue;
      report(tag + " requires " + allowed);
      if (list && child.matches?.("ul,ol") && child.previousElementSibling?.matches("li")) {
        child.previousElementSibling.append(child);
      } else if (list || tag === "tr") {
        wrap(child, list ? "li" : element.parentElement?.matches("thead") ? "th" : "td");
      } else if (group) {
        group.append(child);
      } else {
        group = wrap(child, tag === "table" ? "tbody" : "tr");
      }
    }
    if (tag === "table" ? !element.querySelector(":scope > :is(thead,tbody,tfoot)") : !element.children.length) {
      report("Empty " + tag);
      const child = element.ownerDocument.createElement(
        list ? "li" : tag === "table" ? "tbody" : tag === "tr" ?
          (element.parentElement?.matches("thead") ? "th" : "td") : "tr",
      );
      element.append(child);
      if (list || tag === "tr") child.append(element.ownerDocument.createElement("br"));
    }
    if (!list && tag !== "tr") {
      for (const child of element.children) {
        if (children.has(child.localName)) repairChildren(child, children.get(child.localName), report);
      }
    }
  }

  // Split around a block, preserving inline formatting on either side.
  function splitBlocks(element, report) {
    let block;
    while ((block = element.querySelector(blocks))) {
      report("Block inside " + element.localName);
      const range = element.ownerDocument.createRange();
      range.selectNodeContents(element);
      range.setEndBefore(block);
      const before = element.cloneNode(false);
      before.append(range.extractContents());
      if (before.hasChildNodes()) element.before(before);
      element.before(block);
    }
    if (!element.hasChildNodes() && !element.attributes.length) element.remove();
  }

  class DocumentContract {
    constructor(security) {
      this.security = security;
    }

    validate(root) {
      const errors = [];
      this.normalize(root.cloneNode(true), (error) => errors.push(error));
      return { valid: !errors.length, errors };
    }

    // Operate on sanitized fragments or detached editor snapshots. Security
    // checks the resulting serialization again before it can reach a sink.
    normalize(root, report = () => {}) {
      for (const el of [...root.querySelectorAll("*")].reverse()) {
        const tag = el.localName;
        if (el.namespaceURI !== "http://www.w3.org/1999/xhtml") continue;
        // Native editing commands also produce font and strike wrappers.
        if (el.matches("script,style,object,embed,template")) {
          report("Unsupported element " + tag);
          el.remove();
          continue;
        }
        if (!TAGS.has(tag) && !el.matches("font,strike,iframe,input[type=checkbox]")) {
          report("Unsupported element " + tag);
          while (el.firstChild) el.before(el.firstChild);
          el.remove();
          continue;
        }
        for (const attr of [...el.attributes]) {
          const data = { attrName: attr.name, attrValue: attr.value, keepAttr: true };
          this.security.attributeHook(el, data);
          if (!data.keepAttr ||
              (attr.name === "dir" && !/^(ltr|rtl|auto)$/i.test(attr.value)) ||
              (attr.name === "lang" && !/^[a-z]{1,8}(-[a-z0-9]{1,8})*$/i.test(attr.value))) {
            report("Invalid attribute " + attr.name);
            el.removeAttributeNode(attr);
          }
        }
        if (el.hasAttribute("data-editra-document-part") &&
            (!el.matches("header,footer") || el.dataset.editraDocumentPart !== tag)) {
          report("Invalid document part");
          el.removeAttribute("data-editra-document-part");
          el.removeAttribute("data-editra-definition");
          el.removeAttribute("hidden");
          el.removeAttribute("contenteditable");
        }
        for (const [name, expected] of [["editra-page-break", "div"], ["editra-horizontal-line", "hr"]]) {
          if (el.classList.contains(name) && tag !== expected) {
            report("Invalid " + name);
            el.classList.remove(name);
            el.removeAttribute("contenteditable");
          }
        }
        if (el.matches(".editra-merge-field") && (tag !== "span" || !el.dataset.field?.trim())) {
          report("Invalid merge field");
          el.classList.remove("editra-merge-field");
          el.removeAttribute("contenteditable");
        }
        if (el.matches(".editra-media-frame") &&
            !el.querySelector("img,video,audio,iframe,.editra-barcode,.editra-qr-code,.editra-emoji-object")) {
          report("Invalid media frame");
          el.classList.remove("editra-media-frame");
          el.removeAttribute("contenteditable");
        }
        if (el.matches("li") && !el.parentElement?.matches("ul,ol,menu")) {
          report("Orphan list item");
          wrap(el, "ul");
        }
        if (el.matches("thead,tbody,tfoot,tr,td,th") && !el.closest("table") && !el.parentElement?.matches("thead,tbody,tfoot,tr")) {
          report("Orphan table element " + tag);
          const table = wrap(el, "table");
          repairChildren(table, children.get("table"), report);
        }
        if (el.matches("ul,ol,table")) repairChildren(el, children.get(tag), report);
        if (tag === "span" && !el.attributes.length &&
            (!el.hasChildNodes() || el.parentElement?.matches("span"))) {
          while (el.firstChild) el.before(el.firstChild);
          el.remove();
        }
        // Attribute reattachment can apply inline CSS under strict CSP.
        // Only sort sanitized, detached fragments after style deferral.
        if (root.nodeType !== Node.DOCUMENT_FRAGMENT_NODE || el.hasAttribute("style")) continue;
        const attrs = [...el.attributes];
        if (attrs.some((attr, i) => i && attrs[i - 1].name > attr.name)) {
          attrs.forEach((attr) => el.removeAttributeNode(attr));
          attrs.sort((a, b) => a.name < b.name ? -1 : 1).forEach((attr) => el.setAttributeNodeNS(attr));
        }
      }
      this.normalizeBlocks(root, report);
      return root;
    }

    normalizeHTML(html, options) {
      return this.security.sanitize(html, options, (fragment) => this.normalize(fragment));
    }

    normalizeBlocks(root, report = () => {}) {
      for (const element of root.querySelectorAll(textBlocks)) {
        if (element.querySelector(blocks)) splitBlocks(element, report);
      }
    }

    normalizeDOM(root) {
      this.normalize(root);
      this.security.restoreDeferredStyles(root);
    }
  }

  class EditraDocumentSchema {
    /** Associates schema conversion with one editor and its security policy. */
    constructor(editor) {
      this.editor = editor;
      this.contract = new DocumentContract(editor.security);
    }

    /** Validates schema identity, shape, limits, tags, and attributes. */
    validate(documentModel) {
      const errors = [];
      let nodes = 0;
      let textSize = 0;
      const visit = (node, path, depth) => {
        nodes += 1;
        if (nodes > MAX_NODES) errors.push(`${path}: node limit exceeded`);
        if (depth > MAX_DEPTH) errors.push(`${path}: depth limit exceeded`);
        if (!node || typeof node !== "object" || Array.isArray(node)) {
          errors.push(`${path}: node must be an object`);
          return;
        }
        if (node.type === "text") {
          if (typeof node.text !== "string") errors.push(`${path}.text: must be a string`);
          else textSize += textBytes(node.text);
          return;
        }
        if (node.type !== "element") {
          errors.push(`${path}.type: unsupported node type`);
          return;
        }
        const tag = String(node.tag || "").toLowerCase();
        if (!TAGS.has(tag)) errors.push(`${path}.tag: unsupported element ${tag || "(empty)"}`);
        if (node.namespace !== undefined && node.namespace !== "svg") {
          errors.push(`${path}.namespace: unsupported namespace`);
        }
        if (
          node.attributes !== undefined &&
          (!node.attributes || typeof node.attributes !== "object" || Array.isArray(node.attributes))
        ) {
          errors.push(`${path}.attributes: must be an object`);
        } else {
          Object.entries(node.attributes || {}).forEach(([name, value]) => {
            if (!ATTRIBUTE_NAME.test(name) || /^on/i.test(name)) {
              errors.push(`${path}.attributes.${name}: unsupported attribute`);
            }
            if (typeof value !== "string") {
              errors.push(`${path}.attributes.${name}: value must be a string`);
            }
          });
        }
        if (!Array.isArray(node.content)) {
          errors.push(`${path}.content: must be an array`);
          return;
        }
        node.content.forEach((child, index) => visit(child, `${path}.content[${index}]`, depth + 1));
      };

      if (!documentModel || typeof documentModel !== "object" || Array.isArray(documentModel)) {
        errors.push("document: must be an object");
      } else {
        if (documentModel.schema !== SCHEMA) errors.push("schema: unsupported document schema");
        if (documentModel.version !== VERSION) errors.push("version: unsupported schema version");
        if (documentModel.type !== "document") errors.push("type: must be document");
        if (!Array.isArray(documentModel.content)) errors.push("content: must be an array");
        else documentModel.content.forEach((node, index) => visit(node, `content[${index}]`, 1));
      }
      if (textSize > MAX_TEXT_BYTES) errors.push("document: text byte limit exceeded");
      return Object.freeze({ valid: errors.length === 0, errors: Object.freeze(errors) });
    }

    /**
     * Converts sanitized editor HTML into the versioned tree representation.
     * Attribute names are sorted to make saved output stable and easier to diff.
     *
     * @returns {object} Structured Editra document.
     */
    export() {
      const template = document.createElement("template");
      template.innerHTML = this.editor.security.trustedHTML(
        this.editor.getCode(),
        "structured document export",
      );
      this.editor.security.restoreDeferredStyles(template.content);
      const convert = (node) => {
        if (node.nodeType === Node.TEXT_NODE) return { type: "text", text: node.nodeValue || "" };
        if (node.nodeType !== Node.ELEMENT_NODE) return null;
        const attributes = {};
        [...node.attributes]
          .sort((left, right) => left.name.localeCompare(right.name))
          .forEach((attribute) => { attributes[attribute.name] = attribute.value; });
        return {
          type: "element",
          tag: node.localName,
          ...(node.namespaceURI === "http://www.w3.org/2000/svg" ? { namespace: "svg" } : {}),
          ...(Object.keys(attributes).length ? { attributes } : {}),
          content: [...node.childNodes].map(convert).filter(Boolean),
        };
      };
      return {
        schema: SCHEMA,
        version: VERSION,
        type: "document",
        content: [...template.content.childNodes].map(convert).filter(Boolean),
      };
    }

    /**
     * Validates and converts a structured document back to sanitized HTML.
     * Style attributes are deferred so the shared security layer can inspect
     * them before the browser applies layout-affecting declarations.
     *
     * @param {object} documentModel Structured Editra document.
     * @returns {string} Sanitized HTML ready for `setCode()`.
     */
    import(documentModel) {
      const outcome = this.validate(documentModel);
      if (!outcome.valid) {
        throw new TypeError(`Invalid Editra document: ${outcome.errors.join("; ")}`);
      }
      const create = (node) => {
        if (node.type === "text") return document.createTextNode(node.text);
        const element = node.namespace === "svg"
          ? document.createElementNS("http://www.w3.org/2000/svg", node.tag)
          : document.createElement(node.tag);
        Object.entries(node.attributes || {}).forEach(([name, value]) => {
          element.setAttribute(
            name.toLowerCase() === "style" ? "data-editra-deferred-style" : name,
            value,
          );
        });
        node.content.forEach((child) => element.append(create(child)));
        return element;
      };
      const container = document.createElement("div");
      documentModel.content.forEach((node) => container.append(create(node)));
      return String(this.contract.normalizeHTML(this.contract.normalize(container).innerHTML, {
        trusted: false,
        kind: "structured document import",
      }));
    }
  }

  EditraDocumentSchema.schema = SCHEMA;
  EditraDocumentSchema.version = VERSION;
  global.EditraDocumentSchema = EditraDocumentSchema;
})(window);
