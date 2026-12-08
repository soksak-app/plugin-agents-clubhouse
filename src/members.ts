// soksak-plugin-agents-clubhouse — the page of the member section (ui/members.html, the section members of plugin.json; C230,
// docs/spec/room.md#member-section). The host serves this page for each section surface and injects the start values with section
// {id, sidebar, card} (core docs/spec/plugins.md#sections). The page draws the rows of the room tab that its section follows with the
// component kit of core and the MemberRow of the room, and registers the element member, the rows.
import { createExpose } from "@soksak/plugin-api";
import { createUi } from "@soksak/plugin-api/ui";
import { createViewBridge } from "@soksak/plugin-api/view";
import { t, tp } from "./i18n";
import { ROOM_CSS, createRoomComponents } from "./room/components";
import { createMembersSection, type SectionRuntime } from "./room/members-section";
import { createRoomReport } from "./room/report";

const PLUGIN = "soksak-plugin-agents-clubhouse";
const SECTION_CSS = `
html,body{height:100%;margin:0}
body{background:var(--card);color:var(--fg);font:12px/1.4 var(--font,system-ui,-apple-system,sans-serif);overflow:auto}
.ch-section{display:flex;flex-direction:column;gap:2px;padding:4px 6px;box-sizing:border-box}
.ch-mhead{font-size:11px;color:var(--muted);padding:6px 8px 4px}
.ch-empty{margin:0;padding:4px 2px;color:var(--muted)}
`;

// Errors of the page go through the error display of the window (src/room/report.ts); a report before the bridge exists waits for it.
const roomReport = createRoomReport();
const report = roomReport.report;
const bridge = createViewBridge({
  handler: window.webkit.messageHandlers["sok-view"],
  report: (event) => {
    if (event.kind !== "open-calls") report("members calls", JSON.stringify(event));
  },
});
roomReport.attach(bridge);
addEventListener("error", (event) => report("members page", String(event.error?.message ?? event.message)));
addEventListener("unhandledrejection", (event) => report("members rejection", String(event.reason?.message ?? event.reason)));

const expose = createExpose(
  {
    register: (kind, name) => bridge.exposure.register(kind, name).then(() => undefined),
    onRequest: (answer) =>
      bridge.runtime.native.on("exposure-request", ({ id, surface, method, params }) => {
        if (surface !== window.sokSurface?.surface) {
          report("members exposure", `request ${id} names surface ${surface}, not ${window.sokSurface?.surface}`);
          return;
        }
        answer({ id, method, params });
      }),
    reply: (id, payload) => bridge.exposure.reply(id, payload),
    changed: (name, value, version) => bridge.exposure.changed(name, value, version),
    report: (text) => Promise.resolve(report("members exposure", text)),
  },
  () => window.sokSurface?.declarations,
);

const lang = navigator.language.startsWith("ko") ? "ko" : "en";
const style = document.createElement("style");
style.textContent = SECTION_CSS + ROOM_CSS;
document.head.append(style);
// The head names the count of the members (C234), `멤버 11` of the design; core draws no caption for the section (core F2006).
const head = document.createElement("div");
head.className = "ch-mhead";
const root = document.createElement("div");
root.className = "ch-section";
document.body.replaceChildren(head, root);
// The kit draws the Badge of each row; the rows run member.show themselves on the followed room tab, so the kit binds no command.
const kit = createUi({
  root: document,
  binder: { bind: (element) => Promise.resolve(element) },
  report: (error) => report("members view", String((error as Error)?.message ?? error)),
});
const components = createRoomComponents(document, kit, () => {});
try {
  const section = createMembersSection({
    runtime: bridge.runtime as unknown as SectionRuntime,
    root,
    head,
    title: (count) => (count === null ? t("membersTitle", lang) : tp("membersCount", lang, { count: String(count) })),
    section: window.sokSurface?.section as { id: string; sidebar: string; card?: string | null },
    components,
    emptyText: t("membersNone", lang),
    report: (text) => report("members", text),
  });
  expose.element(`${PLUGIN}.member`, () => section.rows()).catch((error: unknown) => report("members element", String((error as Error)?.message ?? error)));
} catch (error) {
  report("members", String((error as Error)?.message ?? error));
}
