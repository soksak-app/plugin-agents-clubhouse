// The arrangement choice of the room (C202, C211, C244, docs/spec/room.md#arrangement-choice): arrangement.set takes 탭으로, 펼치기 or
// 레이어로, and the room arranges its members in the chosen mode, with `owner: true` in each plan and apply of its group (core F1973), and
// moves the layers of the members back into the room card when it leaves 레이어로. The host is a double of the commands of the core branch
// feat/gpuikit-card-sidebars-F1798-1-5 (F1973, F1974, F1975, F2013) and feat/layers-F1979 (F1980).
import { describe, expect, it } from "vitest";
import { arrangeRoom, arrangementModeOf, type ArrangementMode } from "./arrangement-choice";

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
const arrange = (port: ReturnType<typeof host>["port"], mode: ArrangementMode) => arrangeRoom(port, { mode, roomTab: "tab-room", members: MEMBERS, name: "moai" });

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
    expect(plans.every((params) => params.owner === true)).toBe(true);
    expect(plans[0].group).toEqual({ name: "moai", card: "room-card" });
    expect(h.calls.find(([name]) => name === "core.layout.apply")?.[1]).toMatchObject({ owner: true, group: { name: "moai", card: "room-card" } });
    expect(h.calls.at(-1)).toEqual(["core.card.sidebar.show", { card: "room-card", side: "right", shown: true }]);
  });

  it("arranges 레이어로 as closed layers of the room card in the group that the room owns", async () => {
    const h = host(roomGrid);
    expect(await arrange(h.port, "layers")).toEqual({ state: "group" });
    expect(h.calls.find(([name]) => name === "core.layout.apply")?.[1]).toMatchObject({ owner: true });
    expect(h.calls.filter(([name]) => name === "core.layout.move" || name === "core.layer.place")).toEqual([
      ["core.layout.move", { tab: "tab-a", card: "room-card" }],
      ["core.layer.place", { tab: "tab-a", shown: false }],
    ]);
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
    expect(h.calls.find(([name]) => name === "core.layout.plan")?.[1]).toMatchObject({ group: "g-1", owner: true });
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
