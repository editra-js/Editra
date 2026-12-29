# Editra framework examples

Serve the installed package's runtime directories together under `/editra/`.
Use the same asset root for core, themes, plugins, UI and vendor scripts.
For an installed package, import from `editra-js/adapters`. Each example uses
the application's existing framework runtime.

## React

```jsx
import * as React from "react";
import { createReactEditra } from "editra-js/adapters";
const Editor = createReactEditra(React);

export function Report() {
  const ref = React.useRef(null);
  const [html, setHtml] = React.useState("<p>Report</p>");
  return <Editor ref={ref} name="report" options={{ baseUrl: "/editra/" }}
    value={html} onChange={setHtml}
    onReady={editor => console.log(editor.getPlaceholders())} />;
}
```

Use `defaultValue` without `value` for uncontrolled content. Access the instance
through `ref.current.editor`.

## Vue 3

```vue
<script setup>
import * as Vue from "vue";
import { createVueEditra } from "editra-js/adapters";
const Editor = createVueEditra(Vue);
const report = Vue.ref(null);
const html = Vue.ref("<p>Proposal</p>");
</script>
<template>
  <Editor ref="report" v-model="html" name="proposal"
    :options="{ baseUrl: '/editra/' }" @error="console.error" />
</template>
```

Use `report.value.editor` after the ready event. Other events are `change`,
`update:modelValue`, `destroy` and `error`.

## Angular

```ts
import { Component, ElementRef, Input, inject } from "@angular/core";
import { AngularEditra, type AdapterProps } from "editra-js/adapters";

@Component({ selector: "app-report", standalone: true, template: "" })
export class ReportComponent extends AngularEditra {
  @Input() override props: AdapterProps = {
    options: { baseUrl: "/editra/" }, name: "report",
    defaultValue: "<p>Report</p>", onChange: html => console.log(html)
  };
  constructor() { super(inject(ElementRef)); }
}
```

Read the editor from the component instance via `ViewChild`. Replace the
`props` input object for controlled updates. The textarea participates in
native form submission. Reactive forms can provide their own ControlValueAccessor.

## Web Component

```js
import { defineEditraElement } from "editra-js/adapters";
defineEditraElement();
const report = document.createElement("editra-editor");
report.options = { baseUrl: "/editra/" };
report.defaultValue = "<p>Report</p>";
report.setAttribute("name", "report");
report.addEventListener("editra-ready", () => console.log(report.editor.getPlaceholders()));
document.querySelector("form").append(report);
```

Listen for `editra-change` (HTML in `detail`), `editra-destroy` and
`editra-error`. Set `readOnly` to disable interaction. The [browser example](framework.html)
loads the module directly from a served checkout.

## Optional peer tests

Run `node --test tests/frameworks.mjs` with React 19, react-dom 19, Vue 3,
Angular 20 core, compiler and platform-browser, and jsdom 26 in a separate
workspace. Set `EDITRA_PEERS` to that workspace's root directory. The harness
mounts framework components against a small editor test double. Playwright
exercises real editor instances, the web component and the browser loaders.
