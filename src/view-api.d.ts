// Declarations of the host modules that the room page imports at run time. The host import map of the view provides them
// (core docs/spec/plugins.md#view-surfaces); build.mjs leaves them external. Only the members the room uses are declared.

interface Window {
  // The start values of the surface, set by the host before the page runs (core docs/spec/native-surfaces.md#view-surfaces).
  sokSurface?: {
    surface: string;
    project?: { root?: string } | null;
    // The params of the surface; a dialog page receives the params of its open call (core docs/spec/plugins.md#dialogs).
    params?: unknown;
    declarations: unknown;
    // The section {id, sidebar, card} of a section surface (core docs/spec/plugins.md#sections), null for a tab.
    section?: unknown;
  };
  webkit: { messageHandlers: Record<string, { postMessage(message: unknown): void }> };
}

declare module "@soksak/plugin-api/view" {
  export interface ViewBridge {
    calls: { request(command: string, params: unknown): Promise<any> };
    commands: { register(name: string, run: (params: any, context: unknown) => unknown): Promise<void> };
    // A service registers a status on a spec surface and sends its values with that surface (core docs/spec/plugin-ui.md).
    exposure: {
      register(kind: string, name: string, options?: { surface: string }): Promise<unknown>;
      reply(id: number, payload: unknown): Promise<unknown>;
      changed(name: string, value: unknown, version: number, surface?: string): Promise<unknown>;
    };
    runtime: {
      native: { on(name: string, listener: (event: any) => void): Promise<() => void> };
      // The settings of the plugin; on delivers each change of their values (core docs/spec/native-surfaces.md#view-surfaces).
      settings: { read(): Promise<unknown>; on(listener: (values: unknown) => void): Promise<() => void> };
      // A status of the workbench or of another plugin named in dependencies (core docs/spec/plugins.md#dependencies, F1074); the stop function ends the watch.
      status: { watch(name: string, listener: (value: unknown) => void, options?: { surface: string }): Promise<() => void> };
      // A program that plugin.json declares in programs (core docs/spec/native-surfaces.md#program-runs).
      program: { run(name: string, args: string[]): Promise<{ code: number; stdout: string; stderr: string; truncated: { stdout: boolean; stderr: boolean } }> };
      // {surface} of a service names a spec surface of its plugin, whose project the calls read and write (core docs/spec/plugin-ui.md).
      data: {
        get(key: string, options?: { plugin?: string; surface?: string }): Promise<unknown>;
        set(key: string, value: unknown, options?: { surface?: string }): Promise<unknown>;
        change(key: string, next: (value: unknown) => unknown, options?: { surface?: string }): Promise<unknown>;
        // A change of the project data of the view's plugin, or with {plugin} of the data of a dependency that the view reads (core
        // docs/spec/plugins.md#project-data); the listener gets the event.
        on(listener: (event: unknown) => void, options?: { plugin?: string; surface?: string }): Promise<() => void>;
      };
      theme(listener: (theme: unknown) => void): { ready: Promise<void>; dispose: Promise<() => void> };
      error(where: string, text: string): Promise<void>;
      // The dialogs of plugin.json (core docs/spec/plugins.md#dialogs): the call resolves with the result of the close of the dialog.
      dialog: ((name: string, params?: unknown) => Promise<unknown>) & { close(result?: unknown): Promise<void> };
    };
  }
  export function createViewBridge(options: {
    handler: unknown;
    report: (event: { kind: string; [key: string]: unknown }) => void;
  }): ViewBridge;
}

declare module "@soksak/plugin-api" {
  // The manifest validator of core, which the test of plugin.json calls; it throws the refusal of `sok plugin install`.
  export function validateManifest(manifest: unknown): unknown;
  export interface ExposeApi {
    command(name: string, run: (params: any) => unknown): Promise<void>;
    element(name: string, target: object | (() => object[])): Promise<void>;
    // options.surface names a spec surface of the plugin of a service, which holds the status (core docs/spec/plugin-ui.md).
    status(name: string, read: () => unknown, subscribe: (listener: (value: unknown) => void) => () => void, options?: { surface: string }): Promise<void>;
    dispose(): Promise<void>;
    // The shared binder of the page (core docs/spec/exposure.md): bind connects an element to a declared command, run runs one.
    bind(
      element: HTMLElement,
      name: string,
      params: Record<string, unknown> | ((event: Event) => Record<string, unknown>),
      options?: { event?: string; stop?: boolean; when?: (event: Event) => boolean; failed?: (error: unknown) => void },
    ): Promise<HTMLElement>;
    run(name: string, params: Record<string, unknown>): Promise<unknown>;
  }
  export function createExpose(
    port: {
      register(kind: string, name: string, options?: { surface: string }): Promise<unknown>;
      onRequest(answer: (request: { id: number; method: string; params: any; served?: string }) => void): Promise<() => void>;
      reply(id: number, payload: unknown): Promise<unknown>;
      changed(name: string, value: unknown, version: number, surface?: string): Promise<unknown>;
      report(text: string): Promise<unknown>;
    },
    load: () => unknown,
  ): ExposeApi;
}

// The view test host of the plugin API, which the page start test loads the built page into (testing.js of the package).
declare module "@soksak/plugin-api/testing" {
  export function openView(name: string, options: Record<string, unknown>): Promise<any>;
  export function turn(): Promise<void>;
}

// The view component kit of core (core docs/spec/plugins.md#view-component-kit), which the import map serves to a view as
// @soksak/plugin-api/ui. Only the components and the props that the room uses are declared.
declare module "@soksak/plugin-api/ui" {
  type Nodes = Node[];
  interface Bound { command: string; params?: Record<string, unknown>; expose: string }
  export type Tone = "ok" | "warn" | "err" | "acc" | "neutral";
  export interface Kit {
    Section(props: {
      label?: string | null; description?: string | null; rows?: Nodes | null; card?: Node | null; content?: Node | null; before?: Nodes; after?: Nodes;
      fold?: ({ folded: boolean; end?: Nodes; summary?: Node | null } & Bound) | null;
    }): HTMLElement;
    Caption(props: { text: string; help?: boolean }): HTMLElement;
    Button(props: { label: string; variant?: "primary" | "secondary" | "ghost" | "danger"; size?: "md" | "sm"; icon?: string | null; iconOnly?: boolean; disabled?: boolean; title?: string | null } & Bound): HTMLButtonElement;
    Badge(props: { text: string; tone?: Tone; icon?: string | null; title?: string | null }): HTMLElement;
    Chip(props: { text: string; missing?: string | null; remove?: ({ label: string } & Bound) | null }): HTMLElement;
  }
  export function createUi(options: {
    root: Document | ShadowRoot;
    binder: { bind(element: Element, command: string, params: unknown, options?: unknown): unknown };
    report: (error: unknown) => void;
  }): Kit;
  export const UI_STYLE: string;
}

// The constructors of the generic kinds of core (core docs/spec/plugin-ui.md#surface-spec), generated from its component specs; the room
// test reads their names as the kinds that the pinned core draws.
declare module "@soksak/plugin-api/ui-kinds" {
  const kinds: Record<string, unknown>;
  export = kinds;
}

// The answer of a view call by the main page of core (view-answer.js of the package), which a test uses as the bridge of a view.
declare module "@soksak/plugin-api/view-answer" {
  export function answerViewCall(event: { id: number; command: string; params: unknown }, options: Record<string, unknown>): Promise<unknown>;
}
