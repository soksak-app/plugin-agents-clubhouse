// The error report of the service (serviceReport of src/room/report.ts, used by src/service.ts) against the view calls of core: core serves a service no tab.error (core
// docs/spec/plugins.md#services, `view call tab.error is not served to a service`), so the report records each failure with runtime.error,
// which a service is served, instead of losing it (C12, C264). The bridge is answerViewCall of the pinned @soksak/plugin-api.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { answerViewCall } from "@soksak/plugin-api/view-answer";
import { serviceReport } from "./report";

const P = "soksak-plugin-agents-clubhouse";

function coreBridge() {
  const records: string[] = [];
  const shown: unknown[] = [];
  let id = 0;
  const options = {
    plugin: P, surface: `service/main/${P}`, pending: new Map(), emitEvent() {}, runCore: async () => null,
    tab: { error: (value: unknown) => void shown.push(value) },
    runtime: { report: async (text: string) => void records.push(text) },
  };
  const request = (command: string, params: unknown) => answerViewCall({ id: ++id, command, params }, options);
  const api = { calls: { request }, runtime: { error: (where: string, text: string) => request("runtime.error", { where, text }).then(() => undefined) } };
  return { api, records, shown };
}

const settle = async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve(); };

describe("serviceReport", () => {
  it("records a failure of the service with runtime.error, because core refuses it tab.error (C264)", async () => {
    const { api, records, shown } = coreBridge();
    const report = serviceReport(api);
    report.report("room relay", "member helper: fatal: invalid reference: HEAD");
    await settle();
    expect(shown).toEqual([]);
    expect(records).toEqual([
      `surface service/main/${P} room report: tab.error refused (view call tab.error is not served to a service): room relay: member helper: fatal: invalid reference: HEAD`,
    ]);
  });

  it("sends tab.error the text <where>: <text>, the value of the call, not an object", async () => {
    const sent: [string, unknown][] = [];
    const report = serviceReport({ calls: { request: async (command, params) => void sent.push([command, params]) }, runtime: { error: async () => {} } });
    report.report("service", "boom");
    report.clear("service");
    await settle();
    expect(sent).toEqual([["tab.error", "service: boom"], ["tab.error", null]]);
  });

  it("is the one error path of src/service.ts, which sends no tab.error of its own", () => {
    const source = readFileSync(new URL("../service.ts", import.meta.url), "utf8");
    expect(source).toContain("serviceReport(bridge)");
    expect(source).not.toContain('"tab.error"');
  });
});
