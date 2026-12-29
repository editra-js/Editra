import Editra from "../index.mjs";

// Each mount owns its host. A late initialization cannot attach to a newer
// React strict-mode mount or a reconnected custom element.
export function mountEditra(container, props = {}, runtime = Editra) {
  let editor = null, disposed = false, writing = false;
  let frame = null;
  const doc = container.ownerDocument;
  const shell = doc.createElement("div");
  const host = doc.createElement(props.host === "div" ? "div" : "textarea");
  if (props.name && host.localName === "textarea") host.name = props.name;
  shell.append(host);
  container.append(shell);
  const initial = props.value ?? props.defaultValue ?? "";
  if (host.localName === "textarea") host.defaultValue = initial;

  function write(value) {
    writing = true;
    try { editor.setCode(value); }
    catch (error) { writing = false; throw error; }
  }

  function sync() {
    if (!editor || disposed || editor.destroyed) return;
    shell.inert = !!props.readOnly;
    editor.editor.contentEditable = String(!props.readOnly);
    editor.editor.setAttribute("aria-readonly", String(!!props.readOnly));
    if (props.value !== undefined && props.value !== editor.getCode()) {
      if (editor.editor.hidden && editor.editor.inert && !editor.exitPreviewMode()) return;
      write(props.value);
    }
  }

  function destroy() {
    if (disposed) return;
    disposed = true;
    if (frame !== null) doc.defaultView.cancelAnimationFrame(frame);
    shell.remove();
    if (editor) {
      const old = editor;
      editor = null;
      try { old.destroy(); } finally { props.onDestroy?.(); }
    }
  }

  const ready = Promise.resolve().then(async () => {
    if (disposed) return null;
    if (props.options?.isolation) throw new Error("Adapters require an in-page editor.");
    const instance = await runtime.init({
      ...props.options, selector: host,
      onChange(detail) {
        if (disposed || !editor) return;
        if (writing) { writing = false; return; }
        props.onChange?.(detail.html, detail);
        // Give the framework a render before reverting a declined update.
        if (!disposed && props.value !== undefined && frame === null) {
          frame = doc.defaultView.requestAnimationFrame(() => { frame = null; sync(); });
        }
      },
    });
    if (disposed) { instance.destroy(); return null; }
    editor = instance;
    if (props.value === undefined && initial && host.localName === "div") {
      write(initial);
    }
    sync();
    if (host.localName === "textarea") host.value = editor.getCode();
    props.onReady?.(editor);
    return editor;
  }).catch(error => {
    destroy();
    if (!props.onError) throw error;
    props.onError(error);
    return null;
  });
  return { ready, get editor() { return editor; }, update(next) { props = next; sync(); }, destroy };
}

export function createReactEditra(React, runtime = Editra) {
  return React.forwardRef(function EditraEditor(props, ref) {
    const container = React.useRef(null);
    const handle = React.useRef(null);
    React.useImperativeHandle(ref, () => ({ get editor() { return handle.current?.editor ?? null; } }), []);
    React.useEffect(() => {
      const active = mountEditra(container.current, props, runtime);
      handle.current = active;
      return () => { handle.current = null; active.destroy(); };
    }, []);
    React.useEffect(() => { handle.current?.update(props); });
    return React.createElement("div", { ref: container });
  });
}

export function createVueEditra(Vue, runtime = Editra) {
  return Vue.defineComponent({
    name: "EditraEditor",
    props: { modelValue: String, defaultValue: String, options: Object, name: String, host: String, readOnly: Boolean },
    emits: ["update:modelValue", "change", "ready", "destroy", "error"],
    setup(props, { emit, expose }) {
      const container = Vue.ref(null);
      let handle;
      const current = () => ({ ...props, value: props.modelValue,
        onChange(html, detail) { emit("update:modelValue", html); emit("change", html, detail); },
        onReady: editor => emit("ready", editor), onDestroy: () => emit("destroy"),
        onError: error => emit("error", error) });
      expose({ get editor() { return handle?.editor ?? null; } });
      Vue.onMounted(() => { handle = mountEditra(container.value, current(), runtime); });
      Vue.onUpdated(() => handle.update(current()));
      Vue.onBeforeUnmount(() => handle?.destroy());
      return () => Vue.h("div", { ref: container });
    },
  });
}

// Use as the base of an Angular component or directive with an injected ElementRef.
export class AngularEditra {
  constructor(elementRef, runtime = Editra) {
    this.elementRef = elementRef;
    this.runtime = runtime;
    this.props = {};
  }
  get editor() { return this.handle?.editor ?? null; }
  ngAfterViewInit() {
    if (typeof window === "undefined" || this.handle) return;
    this.handle = mountEditra(this.elementRef.nativeElement, this.props, this.runtime);
  }
  ngOnChanges() { this.handle?.update(this.props); }
  ngOnDestroy() { this.handle?.destroy(); this.handle = null; }
}

export function defineEditraElement(name = "editra-editor", runtime = Editra) {
  if (typeof customElements === "undefined") return;
  if (customElements.get(name)) return customElements.get(name);
  class EditraElement extends HTMLElement {
    static observedAttributes = ["readonly", "value"];
    get editor() { return this.handle?.editor ?? null; }
    get value() { return this.editor?.getCode() ?? this.controlled ?? this.getAttribute("value") ?? ""; }
    set value(value) { this.controlled = value; this.attributeChangedCallback(); }
    get readOnly() { return this.hasAttribute("readonly"); }
    set readOnly(value) { this.toggleAttribute("readonly", value); }
    settings() {
      const emit = (type, detail) => this.dispatchEvent(new CustomEvent(type, { detail, bubbles: true }));
      return { options: this.options, value: this.controlled ?? this.getAttribute("value") ?? undefined,
        defaultValue: this.defaultValue, readOnly: this.readOnly, name: this.getAttribute("name"),
        host: this.getAttribute("host"), onChange: html => emit("editra-change", html),
        onReady: editor => emit("editra-ready", editor), onDestroy: () => emit("editra-destroy"),
        onError: error => emit("editra-error", error) };
    }
    connectedCallback() { this.handle ??= mountEditra(this, this.settings(), runtime); }
    attributeChangedCallback() { this.handle?.update(this.settings()); }
    disconnectedCallback() { this.handle?.destroy(); this.handle = null; }
  }
  customElements.define(name, EditraElement);
  return EditraElement;
}
