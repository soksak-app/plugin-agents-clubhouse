// soksak-plugin-agents-clubhouse — the service of the room spec surfaces (ui/service.html, the service page of plugin.json).
//
// The service starts through the view bridge of @soksak/plugin-api/view and serves every room surface of the window: the commands of
// plugin.json, ui.on and the mounts, one room per surface (src/room/room-core.ts) with its tab state, its title and keep, its project
// data, its statuses (createExpose with {surface}) and the ui.state and ui.patch of its view (src/room/room-service.ts, core
// docs/spec/plugin-ui.md#messages). Core draws ui/room.json from them and reports the scroll of its lists with ui.scrolled.

import { createExpose } from "@soksak/plugin-api";
import { createViewBridge } from "@soksak/plugin-api/view";
import manifest from "../plugin.json";
import { createProjectCollections } from "./room/collections";
import { createRoom } from "./room/room-core";
import { viewTabFile } from "./room/record-store";
import { createMembersSurface } from "./room/members-surface";
import { createRoomService } from "./room/room-service";
import { serviceReport } from "./room/report";
import type { ProgramReply } from "./room/login";

const AGENTS_PLUGIN = "agents";
const handler = window.webkit.messageHandlers["sok-view"];
const bridge = createViewBridge({ handler, report: () => {} });
// The error path of the service itself (src/room/report.ts): it has no tab, so a failure is recorded with runtime.error.
const errors = serviceReport(bridge);
const report = (where: string, text: string): void => errors.report(where, text);
const lang = navigator.language.startsWith("ko") ? "ko" : "en";
// A status watch of the window, of a surface of the plugin with {surface}; the returned function ends it.
const watchOn = (name: string, listener: (value: unknown) => void, options?: { surface: string }): Promise<() => void> =>
  Promise.resolve(bridge.runtime.status.watch(name, listener, options)).then((end: unknown) => (typeof end === "function" ? (end as () => void) : () => {}));
const watch = (name: string, listener: (value: unknown) => void): Promise<() => void> => watchOn(name, listener);

// The exposure of the service, which registers the statuses of each room on its spec surface and answers the requests that the
// workbench forwards with `served` (core docs/spec/plugin-ui.md#elements-and-statuses-of-a-spec-surface).
const expose = createExpose(
  {
    register: bridge.exposure.register,
    reply: bridge.exposure.reply,
    changed: bridge.exposure.changed,
    report: async (text: string) => report("exposure", text),
    onRequest: (listener) => bridge.runtime.native.on("exposure-request", listener as (request: unknown) => void),
  },
  () => window.sokSurface?.declarations,
);

const service = createRoomService(
  {
    request: (name, params) => bridge.calls.request(name, params),
    on: (event, listener) => void bridge.runtime.native.on(event, listener as (data: unknown) => void),
    report,
    command: (name, run) => bridge.commands.register(name, run as (params: unknown, context: unknown) => unknown),
    status: (name, surface, source) => expose.status(name, () => source.read(), (listener: (value: unknown) => void) => source.subscribe(listener), { surface }),
    room: async (surface, start, changed) => {
      // The errors of the room show on its spec tab with tab.error (C275).
      const roomErrors = serviceReport(bridge, surface);
      const project = (start.project ?? null) as { root?: unknown } | null;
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
          // The member sessions are project data of the project of the room surface (core plugin-ui.md, project data of a service).
          collections: createProjectCollections({
            get: (key) => bridge.runtime.data.get(key, { surface }),
            change: (key, next) => bridge.runtime.data.change(key, next, { surface }),
          }),
          watch,
          onNative: (event, listener) => Promise.resolve(bridge.runtime.native.on(event, listener as (data: unknown) => void)).then((end: unknown) => (typeof end === "function" ? (end as () => void) : () => {})),
          // The record file room.jsonl of the room tab (C252). The service names the spec surface in each call, as it does for its tab
          // state (core plugin-ui.md, the presenting calls of a spec surface).
          recordFile: viewTabFile((method, params) => bridge.calls.request(method, { ...(params as object), surface })),
          // The settings of the plugin at each change: the mood and the report bubbles of the room (C228, C240).
          onSettings: (listener) => {
            void Promise.resolve(bridge.runtime.settings.on((values: unknown) => listener(values as Record<string, unknown>))).catch((error: unknown) =>
              roomErrors.report("room settings", String((error as Error)?.message ?? error)),
            );
          },
          readState: () => bridge.calls.request("tab.state.read", { surface }),
          writeState: (state) => bridge.calls.request("tab.state.write", { surface, state }).then(() => undefined),
          title: (title) => bridge.calls.request("tab.title", { surface, title }).then(() => undefined),
          keep: (on) => bridge.calls.request("tab.keep", { surface, reason: "busy", on }).then(() => undefined),
          scroll: (list, to) => bridge.calls.request("ui.scroll", { surface, list, to }).then(() => undefined),
          report: (where, text) => roomErrors.report(where, text),
          // A settled relay withdraws its error from the tab (C238).
          clear: (where) => roomErrors.clear(where),
          changed,
          now: () => Date.now(),
          after: (ms, run) => {
            const timer = setTimeout(run, ms);
            return () => clearTimeout(timer);
          },
          uuid: () => crypto.randomUUID(),
        },
        lang,
      );
    },
    // The member section of the room card (C205): the service follows the room tab of the section with the status watches of the window.
    section: (_surface, start, changed) =>
      createMembersSurface({ section: start.section ?? null, watch: (name, listener, options) => watchOn(name, listener, options), report, changed }, lang),
    // The presence of the rooms (C213): the service reads core.grid and core.projects at each change.
    watch,
  },
  {
    commands: manifest.exposes.commands.map((one) => one.name),
    statuses: manifest.exposes.status.map((one) => one.name),
  },
);
addEventListener("error", (event) => report("service", String(event.error?.message ?? event.message)));
addEventListener("unhandledrejection", (event) => report("service", String(event.reason?.message ?? event.reason)));
service.start().catch((error: unknown) => report("service", String((error as Error)?.message ?? error)));
