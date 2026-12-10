// The arrangement choice of the room (C202, C211, C244, docs/spec/room.md#arrangement-choice): arrangement.set takes 탭으로, 펼치기 or
// 레이어로, and the room arranges its members in the chosen mode, with `owner: true` in each plan and apply of its group (core F1973), and
// moves the layers of the members back into the room card when it leaves 레이어로. The host is a double of the commands of the core branch
// feat/gpuikit-card-sidebars-F1798-1-5 (F1973, F1974, F1975, F2013) and feat/layers-F1979 (F1980).
import { describe, expect, it } from "vitest";
import { arrangeRoom, arrangementCommand, arrangementModeOf, openedMembers, type ArrangementMode } from "./arrangement-choice";
import type { ArrangementState } from "./arrangement";
import type { GroupMember } from "./group-arrangement";

const MEMBERS = [{ plugin: "terminal", session: "s-a", title: "Alpha" }];

function host(grid: unknown) {
  const calls: [string, Record<string, unknown>][] = [];
  const reports: string[] = [];
  const frame = (x: number, width: number) => ({ x, y: 0, width, height: 800 });
  const answers: Record<string, (params: Record<string, unknown>) => unknown> = {
    "core.layout.plan": () => ({ feasible: true, plane: { width: 1400, height: 800 }, minimum: { width: 200, height: 100 }, cards: [{ frame: frame(0, 698) }, { frame: frame(702, 698) }] }),
    "core.layout.apply": () => ({
      group: "g-1",
      cards: [{ card: "room-card", tabs: [{ tab: "tab-room" }] }, { card: "work-card", tabs: [{ tab: "tab-a", params: { session: "s-a", title: "Alpha" } }] }],
    }),
  };
  const port = {
    commands: {
      execute: async (name: string, params: Record<string, unknown>) => {
        calls.push([name, params]);
        return answers[name]?.(params) ?? null;
      },
    },
    grid: async () => grid,
    report: (where: string, text: string) => void reports.push(`${where}: ${text}`),
  };
  return { port, calls, reports, answers, names: () => calls.map(([name]) => name) };
}

const roomGrid = { cards: [{ id: "room-card", tabs: [{ tab: "tab-room" }] }], groups: [] };
const arrange = (port: ReturnType<typeof host>["port"], mode: ArrangementMode) => arrangeRoom(port, { mode, roomTab: "tab-room", members: MEMBERS, owner: "tab-room", name: "moai" });

describe("arrangement.set", () => {
  it("takes tabs, spread and layers and refuses another mode", () => {
    expect(arrangementModeOf({ mode: "spread" })).toBe("spread");
    expect(arrangementModeOf({ mode: "layers" })).toBe("layers");
    expect(() => arrangementModeOf({ mode: "grid" })).toThrow('arrangement.set mode must be tabs, spread or layers, got "grid"');
    expect(() => arrangementModeOf(null)).toThrow("arrangement.set mode must be tabs, spread or layers, got undefined");
  });
});

describe("the arrangement in the chosen mode", () => {
  it("arranges 탭으로 as the group that the room owns, in the place of the room card, and shows the member section", async () => {
    const h = host(roomGrid);
    expect(await arrange(h.port, "tabs")).toEqual({ state: "group" });
    const plans = h.calls.filter(([name]) => name === "core.layout.plan").map(([, params]) => params);
    expect(plans.length).toBeGreaterThan(0);
    expect(plans.every((params) => params.owner === "tab-room")).toBe(true);
    expect(plans[0].group).toEqual({ name: "moai", card: "room-card" });
    expect(h.calls.find(([name]) => name === "core.layout.apply")?.[1]).toMatchObject({ owner: "tab-room", group: { name: "moai", card: "room-card" } });
    expect(h.calls.at(-1)).toEqual(["core.card.sidebar.show", { card: "room-card", side: "right", shown: true }]);
  });

  it("arranges 레이어로 as closed layers without a home and the room card alone in the group that the room owns", async () => {
    const h = host(roomGrid);
    h.answers["core.layout.open"] = (params) => ({ card: null, tab: `tab-${(params.params as { session: string }).session}` });
    expect(await arrange(h.port, "layers")).toEqual({ state: "group" });
    expect(h.calls).toEqual([
      ["core.layout.open", { plugin: "terminal", params: { session: "s-a", title: "Alpha" }, presentation: "layer", shown: false }],
      ["core.layout.apply", { group: { name: "moai", card: "room-card" }, tree: { tabs: [{ tab: "tab-room" }] }, owner: "tab-room" }],
      ["core.card.sidebar.show", { card: "room-card", side: "right", shown: true }],
    ]);
  });

  it("moves a layer without a home of a member into the room card before the apply when it leaves 레이어로", async () => {
    const h = host({ ...roomGrid, layers: [{ tab: "tab-a", layer: true, params: { session: "s-a" } }] });
    await arrange(h.port, "tabs");
    expect(h.calls[0]).toEqual(["core.layout.move", { tab: "tab-a", card: "room-card" }]);
  });

  it("moves the layers of the members into the room card before the apply when it leaves 레이어로, in the group of the room", async () => {
    const grid = {
      cards: [{ id: "room-card", parent: "g-1", tabs: [{ tab: "tab-room" }, { tab: "tab-a", layer: true, params: { session: "s-a" } }] }],
      groups: [{ id: "g-1", group: { name: "moai" } }],
    };
    const h = host(grid);
    expect(await arrange(h.port, "spread")).toEqual({ state: "group" });
    expect(h.names().indexOf("core.layout.move")).toBeLessThan(h.names().indexOf("core.layout.plan"));
    expect(h.calls.find(([name]) => name === "core.layout.move")?.[1]).toEqual({ tab: "tab-a", card: "room-card" });
    expect(h.calls.find(([name]) => name === "core.layout.plan")?.[1]).toMatchObject({ group: "g-1", owner: "tab-room" });
  });

  it("reports a refused arrangement as the error of the room arrangement", async () => {
    const h = host(roomGrid);
    h.answers["core.layout.plan"] = () => {
      throw new Error("core.layout.plan: unknown parameter owner");
    };
    expect(await arrange(h.port, "tabs")).toEqual({ state: "error", reason: "core.layout.plan: unknown parameter owner" });
    expect(h.reports).toEqual(["room arrangement: core.layout.plan: unknown parameter owner"]);
  });
});

// The handler of arrangement.set as main gives it its parts (C211): the stored mode, the members with an open session, the serial runner
// of the summon trigger and the arrangement status.
describe("the arrangement.set handler", () => {
  function handler(opened: GroupMember[], status: ArrangementState = { state: "idle" }) {
    const events: string[] = [];
    let mode: ArrangementMode = "tabs";
    let value = status;
    let queue: Promise<unknown> = Promise.resolve();
    const set = arrangementCommand({
      mode: () => mode,
      setMode: (next) => {
        mode = next;
        events.push(`stored ${next}`);
      },
      opened: () => opened,
      run: (task) => {
        events.push("queued");
        const done = queue.then(task);
        queue = done.catch(() => undefined);
        return done;
      },
      arrange: async (chosen, members) => {
        events.push(`arranged ${chosen} ${members.map((member) => member.session).join(",")}`);
        return chosen === "layers" ? { state: "error", reason: "refused" } : { state: "group" };
      },
      status: {
        read: () => value,
        set: (next) => {
          value = next;
          events.push(`status ${next.state}`);
        },
      },
    });
    return { set, events, mode: () => mode };
  }

  it("refuses another mode and keeps the stored mode", async () => {
    const h = handler(MEMBERS);
    await expect(h.set({ mode: "grid" })).rejects.toThrow('arrangement.set mode must be tabs, spread or layers, got "grid"');
    expect(h.events).toEqual([]);
    expect(h.mode()).toBe("tabs");
  });

  it("stores the mode, then arranges the opened members in it after the running task, and answers the state of the status", async () => {
    const h = handler(MEMBERS);
    expect(await h.set({ mode: "spread" })).toEqual({ mode: "spread", state: "group" });
    expect(h.events).toEqual(["stored spread", "queued", "arranged spread s-a", "status group"]);
    expect(await h.set({ mode: "layers" })).toEqual({ mode: "layers", state: "error" });
  });

  it("arranges again in the current mode", async () => {
    const h = handler(MEMBERS);
    await h.set({ mode: "tabs" });
    await h.set({ mode: "tabs" });
    expect(h.events.filter((event) => event.startsWith("arranged"))).toEqual(["arranged tabs s-a", "arranged tabs s-a"]);
  });

  it("only stores the mode without a member with an open session, and answers the current state", async () => {
    const h = handler([], { state: "tabs", reason: "no room" });
    expect(await h.set({ mode: "layers" })).toEqual({ mode: "layers", state: "tabs" });
    expect(h.events).toEqual(["stored layers", "queued"]);
  });
});

describe("the members that arrangement.set arranges", () => {
  it("are the members with a listed open session and a definition, in the order of the group", () => {
    const members = [{ id: "b" }, { id: "a" }, { id: "gone" }, { id: "ended" }, { id: "none" }];
    const sessions = new Map([["a", "s-a"], ["b", "s-b"], ["gone", "s-g"], ["ended", "s-e"]]);
    const definitions = [
      { id: "a", plugin: "terminal", name: "Alpha" },
      { id: "b", plugin: "terminal", name: "Beta" },
      { id: "ended", plugin: "terminal", name: "Ended" },
      { id: "none", plugin: "terminal", name: "None" },
    ];
    expect(openedMembers(members, sessions, definitions, new Set(["s-a", "s-b", "s-g"]))).toEqual([
      { plugin: "terminal", session: "s-b", title: "Beta" },
      { plugin: "terminal", session: "s-a", title: "Alpha" },
    ]);
  });
});
