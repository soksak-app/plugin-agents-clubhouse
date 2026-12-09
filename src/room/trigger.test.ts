// The summon trigger of the room (C3-1) and the arrangement after it (C4): a change of the members summons the starting members, and the
// members that open are arranged. The room port double answers with the declared shapes; the session store is the real one over an
// in-memory data API. Calls of the trigger run one after the other.
import { describe, expect, it } from "vitest";
import { summonAndArrange, serialRunner } from "./trigger";
import { createArrangementStatus } from "./arrangement";
import { createMemberSessionStore } from "./session-store";
import type { RoomDataApi } from "./session-store";
import { createOpenedSessions, type LaunchValues, type MemberDefinition } from "./summon";

const SIZE = { width: 480, height: 320, scale: 2 };

function fakeData(): RoomDataApi {
  const docs = new Map<string, Record<string, unknown>>();
  return {
    define: async () => {},
    put: async (_c, doc, opts) => {
      const id = opts?.id ?? String(doc.id);
      docs.set(id, { ...doc, id });
      return id;
    },
    get: async (_c, id) => docs.get(id) ?? null,
  };
}

function fakeRoom(options: { feasible?: boolean; refuseOpen?: string } = {}) {
  const calls: { name: string; params: Record<string, unknown> }[] = [];
  let opened = 0;
  return {
    calls,
    room: {
      commands: {
        execute: async (name: string, params: Record<string, unknown>) => {
          calls.push({ name, params });
          if (name === "core.session.open") {
            if (options.refuseOpen === params.plugin) throw new Error(`plugin ${params.plugin} declares no sessions`);
            opened += 1;
            return { session: `s-${opened}` };
          }
          if (name === "core.layout.plan") return { feasible: options.feasible ?? true, reason: "no room" };
          return null;
        },
      },
      report: () => {},
    },
  };
}

const DEFINITIONS: MemberDefinition[] = [
  { id: "reviewer", name: "harness", plugin: "terminal", cwd: "/a" },
  { id: "writer", name: "manager-lead", plugin: "terminal", cwd: "/b" },
];

// The values that agents.definition.launch answers for each definition.
const LAUNCHES: Record<string, LaunchValues> = {
  reviewer: { plugin: "terminal", params: { program: "claude", args: [], directory: "/a", role: "reviewer" }, cwd: "/a" },
  writer: { plugin: "terminal", params: { program: "codex", args: [], directory: "/b", role: "writer" }, cwd: "/b" },
};
const launchOf = async (definition: MemberDefinition): Promise<LaunchValues> => LAUNCHES[definition.id]!;
const arrange = (d: Parameters<typeof summonAndArrange>[0], definitions: MemberDefinition[], starting: string[]) =>
  summonAndArrange(d, definitions, starting, launchOf);

function deps(room: ReturnType<typeof fakeRoom>["room"]) {
  return {
    summon: {
      room,
      sessions: createMemberSessionStore(fakeData(), "room-1"),
      now: () => 1,
      terminalPlugins: async () => ["terminal"],
      openSessions: async () => [],
      opened: createOpenedSessions(),
    },
    arrange: { commands: room.commands, report: room.report, shownBy: () => null },
    status: createArrangementStatus(),
    size: async () => SIZE,
    ended: () => false,
  };
}

describe("summonAndArrange", () => {
  it("summons only the starting members in definition order and arranges the members that opened", async () => {
    const fake = fakeRoom();
    const d = deps(fake.room);
    const result = await arrange(d, DEFINITIONS, ["writer", "reviewer"]);
    expect(result).toEqual({ state: "group" });
    const opens = fake.calls.filter((call) => call.name === "core.session.open");
    expect(opens.map((call) => call.params.params)).toEqual([LAUNCHES.reviewer!.params, LAUNCHES.writer!.params]);
    expect(opens[0]!.params).toMatchObject({ plugin: "terminal", size: SIZE });
    const apply = fake.calls.find((call) => call.name === "core.layout.apply");
    expect(apply).toBeDefined();
    // Each member tab carries the definition name as its title (terminal plugin docs/spec/tab-title.md).
    // A6: the members are the tabs of one work card.
    const memberTabs = (apply!.params.tree as any).tree.children[1].tabs.map((tab: any) => tab.params);
    expect(memberTabs).toEqual([{ session: "s-1", title: "harness" }, { session: "s-2", title: "manager-lead" }]);
    expect(d.status.read()).toEqual({ state: "group" });
  });

  it("arranges the opened members with the arrangement of the chosen mode when the room gives one (C211)", async () => {
    const fake = fakeRoom();
    const arranged: unknown[] = [];
    const d = { ...deps(fake.room), arrangeWith: async (members: unknown) => (arranged.push(members), { state: "error" as const, reason: "refused" }) };
    expect(await arrange(d, DEFINITIONS, ["reviewer"])).toEqual({ state: "error", reason: "refused" });
    expect(arranged).toEqual([[{ plugin: "terminal", session: "s-1", title: "harness" }]]);
    expect(fake.calls.some((call) => call.name === "core.layout.plan")).toBe(false);
    expect(d.status.read()).toEqual({ state: "error", reason: "refused" });
  });

  it("opens each member as a tab with the reason when the plan is not feasible", async () => {
    const fake = fakeRoom({ feasible: false });
    const d = deps(fake.room);
    expect(await arrange(d, DEFINITIONS, ["reviewer"])).toEqual({ state: "tabs", reason: "no room" });
    const tabs = fake.calls.filter((call) => call.name === "core.layout.open");
    expect(tabs).toEqual([{ name: "core.layout.open", params: { card: "current", plugin: "terminal", params: { session: "s-1", title: "harness" } } }]);
  });

  it("with no starting member, summons nothing and leaves the arrangement idle", async () => {
    const fake = fakeRoom();
    const d = deps(fake.room);
    expect(await arrange(d, DEFINITIONS, [])).toEqual({ state: "idle" });
    expect(fake.calls).toEqual([]);
  });

  it("rejects with the refusal of core and arranges nothing when a summon is refused", async () => {
    const fake = fakeRoom({ refuseOpen: "terminal" });
    const d = deps(fake.room);
    await expect(arrange(d, DEFINITIONS, ["reviewer"])).rejects.toThrow("plugin terminal declares no sessions");
    expect(fake.calls.some((call) => call.name === "core.layout.plan")).toBe(false);
  });
});

describe("serialRunner", () => {
  it("starts each task after the previous one has settled, even when it fails", async () => {
    const run = serialRunner();
    const order: string[] = [];
    const first = run(async () => { order.push("first:start"); await Promise.resolve(); order.push("first:end"); throw new Error("boom"); });
    const second = run(async () => { order.push("second"); return 2; });
    await expect(first).rejects.toThrow("boom");
    expect(await second).toBe(2);
    expect(order).toEqual(["first:start", "first:end", "second"]);
  });
});
