// The terminal plugins of core.plugin-categories that a summon reads (docs/spec/room.md#manifest). The status watch of the view is the
// platform boundary, so the test drives it through the start function that the room gives: the test sends each value, fails the watch or ends it.
import { describe, expect, it } from "vitest";
import { createTerminalPlugins, type WatchStart } from "./terminal-plugins";

// A watch that the test drives: each start is recorded, and the test sends values or fails the start.
function drivenWatch() {
  const starts: Array<{ value: (value: unknown) => void; fail: (error: unknown) => void }> = [];
  const start: WatchStart = (onValue, onFail) => {
    starts.push({ value: onValue, fail: onFail });
  };
  return { starts, start };
}

const CATEGORIES = { terminal: [{ id: "soksak-plugin-terminal", name: "Terminal" }] };

describe("createTerminalPlugins — a summon waits for the first value", () => {
  it("resolves the terminal plugin ids of the first value", async () => {
    const watch = drivenWatch();
    const terminals = createTerminalPlugins(watch.start, () => {});
    const pending = terminals();
    watch.starts[0].value(CATEGORIES);
    await expect(pending).resolves.toEqual(["soksak-plugin-terminal"]);
  });

  it("rejects the waiting summon with the failure when the watch is refused before its first value", async () => {
    const watch = drivenWatch();
    const reports: string[] = [];
    const terminals = createTerminalPlugins(watch.start, (text) => reports.push(text));
    const pending = terminals();
    watch.starts[0].fail(new Error("view call runtime.status.watch refused"));
    await expect(pending).rejects.toThrow("core.plugin-categories watch failed: view call runtime.status.watch refused");
    expect(reports).toEqual([]);
  });

  it("rejects every waiting summon when the watch ends before its first value", async () => {
    const watch = drivenWatch();
    const terminals = createTerminalPlugins(watch.start, () => {});
    const first = terminals();
    const second = terminals();
    expect(watch.starts).toHaveLength(1);
    watch.starts[0].fail(new Error("peer lost"));
    await expect(first).rejects.toThrow("core.plugin-categories watch failed: peer lost");
    await expect(second).rejects.toThrow("core.plugin-categories watch failed: peer lost");
  });

  it("starts a new watch for the next summon after a watch failed, and resolves with its first value", async () => {
    const watch = drivenWatch();
    const terminals = createTerminalPlugins(watch.start, () => {});
    const failed = terminals();
    watch.starts[0].fail(new Error("refused"));
    await expect(failed).rejects.toThrow("refused");
    const next = terminals();
    expect(watch.starts).toHaveLength(2);
    watch.starts[1].value(CATEGORIES);
    await expect(next).resolves.toEqual(["soksak-plugin-terminal"]);
  });

  it("ignores a value or failure of a watch that a later watch replaced", async () => {
    const watch = drivenWatch();
    const terminals = createTerminalPlugins(watch.start, () => {});
    const failed = terminals();
    watch.starts[0].fail(new Error("refused"));
    await expect(failed).rejects.toThrow("refused");
    const next = terminals();
    watch.starts[0].fail(new Error("late failure of the first watch"));
    watch.starts[0].value(CATEGORIES);
    watch.starts[1].value({ terminal: [{ id: "second", name: "Second" }] });
    await expect(next).resolves.toEqual(["second"]);
  });

  it("reports a failure that no summon waits for", () => {
    const watch = drivenWatch();
    const reports: string[] = [];
    const terminals = createTerminalPlugins(watch.start, (text) => reports.push(text));
    void terminals();
    watch.starts[0].value(CATEGORIES);
    watch.starts[0].fail(new Error("closed after the first value"));
    expect(reports).toEqual(["core.plugin-categories watch failed: closed after the first value"]);
  });

  it("rejects with the reason when a value has no terminal list, and keeps the reason for the next summon", async () => {
    const watch = drivenWatch();
    const terminals = createTerminalPlugins(watch.start, () => {});
    const pending = terminals();
    watch.starts[0].value({ agent: [] });
    await expect(pending).rejects.toThrow("core.plugin-categories has no terminal list");
    await expect(terminals()).rejects.toThrow("core.plugin-categories has no terminal list");
  });
});
