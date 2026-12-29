// Optional peer harness. Run with framework packages installed in a separate test workspace.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { createReactEditra, createVueEditra, AngularEditra, mountEditra } from "editra-js/adapters";

const peer = createRequire(resolve(process.env.EDITRA_PEERS || ".", "package.json"));
const { JSDOM } = peer("jsdom");
const dom = new JSDOM("<main></main>", { pretendToBeVisual: true });
for (const key of ["window", "document", "Element", "HTMLElement", "Node", "SVGElement", "MutationObserver"]) {
  globalThis[key] = dom.window[key];
}
const container = document.querySelector("main");
const tick = () => new Promise(resolve => setTimeout(resolve, 40));
let destroyed = 0;
const runtime = {
  async init({ selector, onChange }) {
    let html = selector.value ?? "";
    return {
      editor: selector, getCode: () => html,
      setCode(value) { html = value; onChange({ html }); },
      type(value) { html = value; onChange({ html }); },
      destroy() { destroyed++; },
    };
  },
};

test("React strict mode, controlled rejection, external updates, uncontrolled edits and cleanup", async () => {
  const React = peer("react");
  const Editor = createReactEditra(React, runtime);
  const ref = React.createRef();
  const root = peer("react-dom/client").createRoot(container);
  const changes = [];
  const render = props => React.act(async () => {
    root.render(React.createElement(React.StrictMode, null, React.createElement(Editor,
      { ref, onChange: value => changes.push(value), ...props })));
  });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  await render({ value: "A" });
  ref.current.editor.type("rejected");
  await tick();
  assert.equal(ref.current.editor.getCode(), "A");
  await render({ value: "B", readOnly: true });
  assert.equal(ref.current.editor.getCode(), "B");
  assert.equal(ref.current.editor.editor.contentEditable, "false");
  await render({ key: "free", defaultValue: "initial" });
  assert.equal(ref.current.editor.getCode(), "initial");
  ref.current.editor.type("free");
  await tick();
  assert.equal(ref.current.editor.getCode(), "free");
  assert.deepEqual(changes, ["rejected", "free"]);
  await React.act(async () => root.unmount());
  assert.equal(destroyed, 2);
  assert.equal(container.childElementCount, 0);
});

test("Vue exposes the editor, emits v-model updates and releases the host", async () => {
  const Vue = peer("vue");
  const Editor = createVueEditra(Vue, runtime);
  const value = Vue.ref("A"), ref = Vue.ref();
  const app = Vue.createApp({ render: () => Vue.h(Editor,
    { ref, modelValue: value.value, "onUpdate:modelValue": next => value.value = next }) });
  app.mount(container);
  await tick();
  ref.value.editor.type("B");
  await tick();
  assert.equal(value.value, "B");
  value.value = "C";
  await tick();
  assert.equal(ref.value.editor.getCode(), "C");
  app.unmount();
  assert.equal(container.childElementCount, 0);
});

test("Angular component hooks own one editor and release it on bootstrap teardown", async () => {
  peer("@angular/compiler");
  const ng = peer("@angular/core");
  const { bootstrapApplication } = peer("@angular/platform-browser");
  class TestEditor extends AngularEditra {
    constructor() {
      super(ng.inject(ng.ElementRef), runtime);
      this.props = { value: "Angular" };
    }
  }
  ng.Component({ selector: "main", standalone: true, template: "" })(TestEditor);
  const app = await bootstrapApplication(TestEditor, { providers: [ng.provideZonelessChangeDetection()] });
  await tick();
  const instance = app.components[0].instance;
  assert.equal(instance.editor.getCode(), "Angular");
  instance.props = { value: "updated" };
  instance.ngOnChanges();
  assert.equal(instance.editor.getCode(), "updated");
  app.destroy();
  assert.equal(instance.editor, null);
});

test("a late async init is destroyed after unmount without reporting ready", async () => {
  let finish, releases = 0;
  const handle = mountEditra(container, { onReady: () => assert.fail("stale mount") },
    { init: () => new Promise(resolve => { finish = resolve; }) });
  await Promise.resolve();
  handle.destroy();
  finish({ destroy() { releases++; } });
  assert.equal(await handle.ready, null);
  assert.equal(releases, 1);
  assert.equal(container.childElementCount, 0);
});
