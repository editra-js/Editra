import type { EditraInstance, EditraConfig, EditraChangeDetail, EditraRuntime } from "../index.js";
export interface AdapterProps {
  options?: Omit<EditraConfig, "selector" | "onChange" | "isolation">;
  host?: "textarea" | "div";
  name?: string;
  value?: string;
  defaultValue?: string;
  readOnly?: boolean;
  onChange?(html: string, detail: EditraChangeDetail): void;
  onReady?(editor: EditraInstance): void;
  onDestroy?(): void;
  onError?(error: unknown): void;
}
export interface EditorRef { readonly editor: EditraInstance | null }
export interface Mount extends EditorRef {
  ready: Promise<EditraInstance | null>;
  update(props: AdapterProps): void;
  destroy(): void;
}
export function mountEditra(container: HTMLElement, props?: AdapterProps, runtime?: EditraRuntime): Mount;
// Framework-specific render types are inferred from the caller's runtime.
export function createReactEditra<T extends { createElement: (...args: any[]) => any }>(
  React: T, runtime?: EditraRuntime
): (props: AdapterProps & { ref?: { current: EditorRef | null } | ((ref: EditorRef | null) => void) }) => ReturnType<T["createElement"]>;
export function createVueEditra<T extends { defineComponent: (...args: any[]) => any }>(
  Vue: T, runtime?: EditraRuntime
): ReturnType<T["defineComponent"]>;
export class AngularEditra implements EditorRef {
  constructor(elementRef: { nativeElement: HTMLElement }, runtime?: EditraRuntime);
  props: AdapterProps;
  readonly editor: EditraInstance | null;
  ngAfterViewInit(): void;
  ngOnChanges(): void;
  ngOnDestroy(): void;
}
export interface EditraElement extends HTMLElement, EditorRef {
  options?: AdapterProps["options"];
  value: string;
  defaultValue?: string;
  readOnly: boolean;
}
export function defineEditraElement(name?: string, runtime?: EditraRuntime): (new () => EditraElement) | undefined;
