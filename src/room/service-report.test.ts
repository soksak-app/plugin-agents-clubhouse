// The service reports a failure of a room on its spec tab with tab.error {surface, text}, which the answer of core runs as the tab
// error of that tab (core docs/spec/plugin-ui.md#elements-and-statuses-of-a-spec-surface, F2180), and a failure of the service, which
// has no tab, with runtime.error, which records it in the application log.
import { describe, expect, it } from "vitest";
import { answerViewCall } from "@soksak/plugin-api/view-answer";
import { serviceReport } from "./report";

const P = "soksak-plugin-agents-clubhouse";
const ROOM = "tab-room1";

function coreBridge() {
  const records: string[] = [];
  const shown: Array<[string, unknown]> = [];
  const requests: string[] = [];
  let id = 0;
  const options = {
    plugin: P, surface: `service/main/${P}`, pending: new Map(), emitEvent() {}, runCore: async () => null,
    tab: { error: (value: unknown) => void shown.push(["service", value]) },
    specTab: (surface: string) => (surface === ROOM ? { error: (value: unknown) => void shown.push([surface, value]) } : null),
    runtime: { report: async (text: string) => void records.push(text) },
  };
  const request = (command: string, params: unknown) => {
    requests.push(command);
    return answerViewCall({ id: ++id, command, params }, options);
  };
  const api = {
    calls: { request },
    runtime: { error: (where: string, text: string) => request("runtime.error", { where, text }).then(() => undefined) },
  };
  return { api, records, shown, requests };
}

const settle = async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve(); };

describe("serviceReport", () => {
  it("records a failure of the service through runtime.error without calling tab.error", async () => {
    const { api, records, shown, requests } = coreBridge();
    const report = serviceReport(api);
    report.report("service", "boom");
    await settle();
    expect(shown).toEqual([]);
    expect(requests).toEqual(["runtime.error"]);
    expect(records).toEqual([`surface service/main/${P} service: boom`]);
  });

  it("shows a failure of a room as the tab error of its spec tab and clears it with null", async () => {
    const { api, records, shown, requests } = coreBridge();
    const report = serviceReport(api, ROOM);
    report.report("room relay", "member helper: fatal: invalid reference: HEAD");
    await settle();
    report.clear("room relay");
    await settle();
    expect(requests).toEqual(["tab.error", "tab.error"]);
    expect(shown).toEqual([[ROOM, "room relay: member helper: fatal: invalid reference: HEAD"], [ROOM, null]]);
    expect(records).toEqual([]);
  });
});
