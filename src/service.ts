// soksak-plugin-agents-clubhouse — the service of the room spec surfaces (ui/service.html, the service page of plugin.json).
//
// The service starts through the view bridge of @soksak/plugin-api/view and serves every room surface of the window: ui.on, the
// mounts, the tab state of each surface and the ui.state and ui.patch of its view (src/room/room-service.ts, core
// docs/spec/plugin-ui.md#messages). Core draws ui/room.json from them.

import { createViewBridge } from "@soksak/plugin-api/view";
import { createRoomService } from "./room/room-service";

const handler = window.webkit.messageHandlers["sok-view"];
const bridge = createViewBridge({ handler, report: () => {} });
const report = (where: string, text: string): void => void bridge.calls.request("tab.error", { place: `ui ${where}`, text }).catch(() => {});
const lang = navigator.language.startsWith("ko") ? "ko" : "en";
const service = createRoomService(
  {
    request: (name, params) => bridge.calls.request(name, params),
    on: (event, listener) => void bridge.runtime.native.on(event, listener as (data: unknown) => void),
    report,
  },
  lang,
);
addEventListener("error", (event) => report("service", String(event.error?.message ?? event.message)));
addEventListener("unhandledrejection", (event) => report("service", String(event.reason?.message ?? event.reason)));
service.start().catch((error: unknown) => report("service", String((error as Error)?.message ?? error)));
