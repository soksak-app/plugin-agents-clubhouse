// The room report (C275): a failure of a room shows on its spec tab with tab.error {surface, text}, which also writes the error
// record (core docs/spec/plugin-ui.md#elements-and-statuses-of-a-spec-surface), and a failure of the service, which has no tab, is
// recorded with runtime.error.
import { describe, expect, it } from "vitest";
import { createRoomReport, serviceReport, type ViewErrorApi } from "./report";

function bridge(refused = false) {
  const errors: Array<[string, string]> = [];
  const tabs: Array<{ surface: string; text: string | null }> = [];
  const api: ViewErrorApi = {
    runtime: {
      error: async (where: string, text: string) => {
        errors.push([where, text]);
        return null;
      },
    },
    calls: {
      request: async (name: string, params: unknown) => {
        if (name !== "tab.error") throw new Error(`unexpected call ${name}`);
        if (refused) throw new Error("ui tab-room1: not a mounted spec surface of soksak-plugin-agents-clubhouse");
        tabs.push(params as { surface: string; text: string | null });
        return null;
      },
    },
  };
  return { api, errors, tabs };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("createRoomReport of a room tab", () => {
  it("shows a failure as the tab error of the room and records nothing else", async () => {
    const { api, errors, tabs } = bridge();
    const report = createRoomReport("tab-room1");
    report.attach(api);
    report.report("room run", "SNAPSHOT_FAILED: rollback snapshot cannot be captured");
    await settle();
    expect(tabs).toEqual([{ surface: "tab-room1", text: "room run: SNAPSHOT_FAILED: rollback snapshot cannot be captured" }]);
    expect(errors).toEqual([]);
  });

  it("shows an error queued before the bridge attaches", async () => {
    const { api, tabs } = bridge();
    const report = createRoomReport("tab-room1");
    report.report("start", "bridge not ready");
    expect(tabs).toEqual([]);
    report.attach(api);
    await settle();
    expect(tabs).toEqual([{ surface: "tab-room1", text: "start: bridge not ready" }]);
  });

  it("clears the tab error with null when the cause is gone", async () => {
    const { api, tabs } = bridge();
    const report = createRoomReport("tab-room1");
    report.attach(api);
    report.report("room relay", "member helper: fatal: invalid reference: HEAD");
    report.clear("room relay");
    await settle();
    expect(tabs).toEqual([
      { surface: "tab-room1", text: "room relay: member helper: fatal: invalid reference: HEAD" },
      { surface: "tab-room1", text: null },
    ]);
  });

  it("shows the newest error that stays open when another cause is gone", async () => {
    const { api, tabs } = bridge();
    const report = createRoomReport("tab-room1");
    report.attach(api);
    report.report("room relay", "r");
    report.report("room delivery", "d");
    report.clear("room delivery");
    await settle();
    expect(tabs.at(-1)).toEqual({ surface: "tab-room1", text: "room relay: r" });
  });

  it("a clear of a cause that is not open sends nothing", async () => {
    const { api, tabs } = bridge();
    const report = createRoomReport("tab-room1");
    report.attach(api);
    report.clear("room relay");
    await settle();
    expect(tabs).toEqual([]);
  });

  it("drops a queued report cleared before the bridge attaches", async () => {
    const { api, errors, tabs } = bridge();
    const report = createRoomReport("tab-room1");
    report.report("room relay", "r");
    report.clear("room relay");
    report.attach(api);
    await settle();
    expect([tabs, errors]).toEqual([[], []]);
  });

  it("writes a control character as a space and cuts a text over 1024 characters with an ellipsis", async () => {
    const { api, tabs } = bridge();
    const report = createRoomReport("tab-room1");
    report.attach(api);
    report.report("room run", `a\nb${"x".repeat(2000)}`);
    await settle();
    const text = tabs[0]!.text!;
    expect([...text].length).toBe(1024);
    expect(text.startsWith("room run: a b")).toBe(true);
    expect(text.endsWith("…")).toBe(true);
  });

  it("records the failure with runtime.error when core refuses the tab error", async () => {
    const { api, errors } = bridge(true);
    const report = createRoomReport("tab-room1");
    report.attach(api);
    report.report("room run", "x");
    await settle();
    expect(errors).toEqual([["room run", "x"]]);
  });
});

describe("serviceReport", () => {
  it("records a failure of the service, which has no tab, through runtime.error", async () => {
    const { api, errors, tabs } = bridge();
    const report = serviceReport(api);
    report.report("service", "boom");
    await settle();
    expect([errors, tabs]).toEqual([[["service", "boom"]], []]);
  });

  it("shows a failure of a room on its tab", async () => {
    const { api, tabs } = bridge();
    const report = serviceReport(api, "tab-room1");
    report.report("room run", "x");
    await settle();
    expect(tabs).toEqual([{ surface: "tab-room1", text: "room run: x" }]);
  });
});
