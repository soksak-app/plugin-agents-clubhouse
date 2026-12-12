// The room report uses runtime.error to record failures in the application log, not show a notice.
import { describe, expect, it } from "vitest";
import { createRoomReport, serviceReport, type ViewErrorApi } from "./report";

function bridge() {
  const errors: Array<[string, string]> = [];
  const api: ViewErrorApi = {
    runtime: {
      error: async (where: string, text: string) => {
        errors.push([where, text]);
        return null;
      },
    },
  };
  return { api, errors };
}

describe("createRoomReport", () => {
  it("reports a failure through runtime.error", async () => {
    const { api, errors } = bridge();
    const report = createRoomReport();
    report.attach(api);
    report.report("room run", "SNAPSHOT_FAILED: rollback snapshot cannot be captured");
    await Promise.resolve();
    expect(errors).toEqual([["room run", "SNAPSHOT_FAILED: rollback snapshot cannot be captured"]]);
  });

  it("reports an error queued before the bridge attaches", async () => {
    const { api, errors } = bridge();
    const report = createRoomReport();
    report.report("start", "bridge not ready");
    expect(errors).toEqual([]);
    report.attach(api);
    await Promise.resolve();
    expect(errors).toEqual([["start", "bridge not ready"]]);
  });

  it("clearing a cause cannot withdraw the recorded error", async () => {
    const { api, errors } = bridge();
    const report = createRoomReport();
    report.attach(api);
    report.report("room relay", "member helper: fatal: invalid reference: HEAD");
    report.clear("room relay");
    await Promise.resolve();
    expect(errors).toEqual([["room relay", "member helper: fatal: invalid reference: HEAD"]]);
  });

  it("drops a queued report cleared before the bridge attaches", async () => {
    const { api, errors } = bridge();
    const report = createRoomReport();
    report.report("room relay", "r");
    report.clear("room relay");
    report.attach(api);
    await Promise.resolve();
    expect(errors).toEqual([]);
  });
});

describe("serviceReport", () => {
  it("reports through runtime.error", async () => {
    const { api, errors } = bridge();
    const report = serviceReport(api);
    report.report("room run", "SNAPSHOT_FAILED: rollback snapshot cannot be captured");
    await Promise.resolve();
    expect(errors).toEqual([["room run", "SNAPSHOT_FAILED: rollback snapshot cannot be captured"]]);
  });
});
