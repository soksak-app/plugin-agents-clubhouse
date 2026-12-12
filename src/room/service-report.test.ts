// The service reports room errors through runtime.error, which records them in the application log without showing a notice.
import { describe, expect, it } from "vitest";
import { answerViewCall } from "@soksak/plugin-api/view-answer";
import { serviceReport } from "./report";

const P = "soksak-plugin-agents-clubhouse";

function coreBridge() {
  const records: string[] = [];
  const shown: unknown[] = [];
  const requests: string[] = [];
  let id = 0;
  const options = {
    plugin: P, surface: `service/main/${P}`, pending: new Map(), emitEvent() {}, runCore: async () => null,
    tab: { error: (value: unknown) => void shown.push(value) },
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
  it("records a failure through runtime.error without calling tab.error", async () => {
    const { api, records, shown, requests } = coreBridge();
    const report = serviceReport(api);
    report.report("room relay", "member helper: fatal: invalid reference: HEAD");
    await settle();
    expect(shown).toEqual([]);
    expect(requests).toEqual(["runtime.error"]);
    expect(records).toEqual([
      `surface service/main/${P} room relay: member helper: fatal: invalid reference: HEAD`,
    ]);
  });
});
