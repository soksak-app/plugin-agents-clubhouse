// soksak-plugin-agents-clubhouse — the service of the room spec surfaces (ui/service.html, the service page of plugin.json).
//
// The service starts through the view bridge of @soksak/plugin-api/view and serves every room surface of the window: the commands of
// plugin.json, ui.on and the mounts, one room per surface (src/room/room-core.ts) with its tab state, its statuses and the ui.state
// and ui.patch of its view (src/room/room-service.ts, core docs/spec/plugin-ui.md#messages). Core draws ui/room.json from them.

import { createViewBridge } from "@soksak/plugin-api/view";
import manifest from "../plugin.json";
import { createProjectCollections } from "./room/collections";
import { measuredCardSize } from "./room/card-size";
import { createRoom } from "./room/room-core";
import { createRoomService } from "./room/room-service";
import type { ProgramReply } from "./room/login";

const AGENTS_PLUGIN = "agents";
const handler = window.webkit.messageHandlers["sok-view"];
const bridge = createViewBridge({ handler, report: () => {} });
const report = (where: string, text: string): void => void bridge.calls.request("tab.error", { place: `ui ${where}`, text }).catch(() => {});
const lang = navigator.language.startsWith("ko") ? "ko" : "en";
const native = (name: string, payload: unknown) => bridge.calls.request("runtime.native.call", { name, payload });
const watch = (name: string, listener: (value: unknown) => void): Promise<() => void> =>
  Promise.resolve(bridge.runtime.status.watch(name, listener)).then((end: unknown) => (typeof end === "function" ? (end as () => void) : () => {}));

// The applied frame of a surface in core.surfaces, in window points, and the backing scale of the window.
const surfaceSize = (value: unknown, surface: string) => {
  const list = (Array.isArray(value) ? value : (value as { surfaces?: unknown[] } | null)?.surfaces ?? []) as Record<string, any>[];
  const entry = list.find((one) => one?.surface === surface || one?.id === surface);
  return { width: Number(entry?.applied?.w ?? 0), height: Number(entry?.applied?.h ?? 0), scale: window.devicePixelRatio };
};

const service = createRoomService(
  {
    request: (name, params) => bridge.calls.request(name, params),
    on: (event, listener) => void bridge.runtime.native.on(event, listener as (data: unknown) => void),
    report,
    command: (name, run) => bridge.commands.register(name, run as (params: unknown, context: unknown) => unknown),
    status: (name, surface) => native("registered", { kind: "status", name, surface }).then(() => undefined),
    changed: (name, surface, value, version) => native("changed", { name, surface, value, version }).then(() => undefined),
    onStatusRequest: (listener) =>
      void bridge.runtime.native.on("exposure-request", (data: any) => {
        if (typeof data?.served === "string") listener({ id: data.id, served: data.served, method: data.method, params: data.params });
      }),
    reply: (id, payload) => bridge.exposure.reply(id, payload).then(() => undefined),
    room: async (surface, start, changed) => {
      const project = (start.project ?? null) as { root?: unknown } | null;
      let last: unknown = [];
      const resized = new Set<() => void>();
      return createRoom(
        {
          surface,
          projectRoot: typeof project?.root === "string" ? project.root : null,
          pluginName: manifest.name,
          settings: (await bridge.runtime.settings.read()) as Record<string, unknown>,
          execute: (name, params) => bridge.calls.request(name, params),
          run: (program, args) => bridge.runtime.program.run(program, args) as Promise<ProgramReply>,
          agentData: (key) => bridge.calls.request("runtime.data.get", { key, plugin: AGENTS_PLUGIN }),
          onAgentData: (listener) => void bridge.runtime.data.on(() => listener(), { plugin: AGENTS_PLUGIN }),
          collections: createProjectCollections(bridge.runtime.data),
          watch,
          // The sessions open at the applied size of the room surface, which core.surfaces reports (core docs/spec/exposure.md).
          size: () => {
            const ends = watch("core.surfaces", (value) => {
              last = value;
              for (const listener of [...resized]) listener();
            });
            return measuredCardSize({
              size: () => surfaceSize(last, surface),
              onResize: (listener) => {
                resized.add(listener);
                return () => void resized.delete(listener);
              },
            }).finally(() => void ends.then((end) => end()));
          },
          readState: () => bridge.calls.request("tab.state.read", { surface }),
          writeState: (state) => bridge.calls.request("tab.state.write", { surface, state }).then(() => undefined),
          title: (title) => bridge.calls.request("tab.title", { surface, title }).then(() => undefined),
          keep: (on) => bridge.calls.request("tab.keep", { surface, reason: "busy", on }).then(() => undefined),
          report,
          changed,
          now: () => Date.now(),
          uuid: () => crypto.randomUUID(),
        },
        lang,
      );
    },
  },
  {
    commands: manifest.exposes.commands.map((one) => one.name),
    statuses: manifest.exposes.status.map((one) => one.name),
  },
);
addEventListener("error", (event) => report("service", String(event.error?.message ?? event.message)));
addEventListener("unhandledrejection", (event) => report("service", String(event.reason?.message ?? event.reason)));
service.start().catch((error: unknown) => report("service", String((error as Error)?.message ?? error)));
