// The service of the room spec surfaces (src/room/room-service.ts): it subscribes with ui.on, answers a mount with ui.state built from
// the tab state of the surface, and sends a change as ui.patch, or as ui.state when core does not take the patch (C263).
import { describe, expect, it } from "vitest";
import { createRoomService, type ServicePorts } from "./room-service";

function ports(tabState: unknown, patchOutcome = "applied") {
  const calls: [string, any][] = [];
  const listeners = new Map<string, (data: Record<string, unknown>) => void>();
  const port: ServicePorts = {
    request: async (name, params) => {
      calls.push([name, params]);
      if (name === "tab.state.read") return tabState;
      if (name === "ui.patch") return { outcome: patchOutcome, current: 1 };
      return null;
    },
    on: (event, listener) => void listeners.set(event, listener),
    report: (where, text) => {
      throw new Error(`${where}: ${text}`);
    },
  };
  const mount = async (surface: string) => {
    listeners.get("ui.mounted")!({ surface, ui: "room", start: {}, revision: 0 });
    await new Promise((resolve) => setImmediate(resolve));
  };
  return { port, calls, mount, listeners };
}

const saved = { group: null, folded: false, conversation: [{ speaker: "owner", text: "hello", at: 1, elapsedMs: null, index: null }], sessions: [], protocolSessions: [], addressed: {}, delivered: {}, sent: {}, turns: [], worktrees: {}, conversations: {} };

describe("the room service", () => {
  it("subscribes with ui.on and answers a mount with ui.state of the tab state of the surface", async () => {
    const { port, calls, mount } = ports(saved);
    const service = createRoomService(port, "en", () => 0);
    await service.start();
    expect(calls[0]).toEqual(["ui.on", {}]);
    await mount("tab-1");
    expect(calls[1]).toEqual(["tab.state.read", { surface: "tab-1" }]);
    const [name, state] = calls[2];
    expect(name).toBe("ui.state");
    expect(state).toMatchObject({ surface: "tab-1", revision: 1, lists: { conversation: { length: 1, from: 0 } } });
    expect(state.lists.conversation.rows[0].value).toMatchObject({ kind: "bubble", owner: true, text: "hello" });
    expect(service.surfaces()).toEqual(["tab-1"]);
  });

  it("writes a sent line into the tab state and patches the conversation with one inserted row", async () => {
    const { port, calls, mount } = ports(null);
    const service = createRoomService(port, "en", () => 5);
    await service.start();
    await mount("tab-1");
    await service.send("tab-1", "build it");
    const write = calls.find(([name]) => name === "tab.state.write")![1];
    expect(write.state.conversation).toEqual([{ speaker: "owner", text: "build it", at: 5, elapsedMs: null, index: null }]);
    const patch = calls.find(([name]) => name === "ui.patch")![1];
    expect(patch).toMatchObject({ surface: "tab-1", base: 1, revision: 2 });
    expect(patch.ops.filter((op: { op: string }) => op.op === "rows.insert")).toMatchObject([{ list: "conversation", at: 0 }]);
  });

  it("sends the whole state when core does not take the patch, and refuses a surface it does not serve", async () => {
    const { port, calls, mount } = ports(null, "need-state");
    const service = createRoomService(port, "en", () => 5);
    await service.start();
    await mount("tab-1");
    await service.fold("tab-1", true);
    expect(calls.at(-1)![0]).toBe("ui.state");
    expect(calls.at(-1)![1]).toMatchObject({ surface: "tab-1", revision: 2, state: { header: { folded: true } } });
    await expect(service.send("tab-2", "x")).rejects.toThrow("ui tab-2: not a mounted room");
  });
});
