// C211 (docs/spec/room.md#layers): 레이어로 of the room design v19 (board `Room — 레이어로`, Layers.dc.html, notes 1 and 2). Every member
// terminal becomes a layer of core F1980, created closed, and the group holds only the room card; a press of a member row shows its layer.
// Core holds the layer commands on the branch feat/layers-F1979 and the owned group of one card in work (core-group), so the host here is a
// double of those specs: the group apply answers the cards with their tabs, and core.layer.place marks a tab as a layer.
import { describe, expect, it } from "vitest";
import { arrangeLayers, showMemberTab } from "./layers-arrangement";
import type { GroupMember } from "./group-arrangement";

const members = (count: number): GroupMember[] =>
  Array.from({ length: count }, (_, at) => ({ plugin: "terminal", session: `s${at + 1}`, title: `m${at + 1}` }));

function host(options: { refuse?: string[] } = {}) {
  const calls: { name: string; params: any }[] = [];
  const layers: { tab: string; shown: boolean; home: string }[] = [];
  const execute = async (name: string, params: any) => {
    calls.push({ name, params });
    if (name === "core.layout.plan") return { feasible: true, reason: null, plane: { width: 1400, height: 640 }, minimum: { width: 127, height: 96 }, cards: [{ frame: { x: 0, y: 0, width: 694, height: 640 } }, { frame: { x: 706, y: 0, width: 694, height: 640 } }] };
    if (name === "core.layout.apply") {
      const tree = params.tree;
      const cards = Array.isArray(tree.tabs)
        ? [{ card: "room-card", tabs: [{ tab: "tab-room" }] }]
        : [{ card: "room-card", tabs: [{ tab: "tab-room" }] }, { card: "work-card", tabs: tree.children[1].tabs.map((entry: any) => ({ tab: `tab-${entry.params.session}`, params: entry.params })) }];
      return { tree, cards, kept: [], closed: [], group: "group-1" };
    }
    if (name === "core.layer.place") {
      if (options.refuse?.includes(params.tab)) throw new Error("plugin terminal does not declare the presentation layer");
      layers.push({ tab: params.tab, shown: params.shown !== false, home: "work-card" });
      return { tab: params.tab, frame: { x: 80, y: 80, width: 640, height: 420 } };
    }
    if (name === "core.card.sidebar.show") return params;
    throw new Error(`unknown command ${name}`);
  };
  return { commands: { execute }, calls, layers };
}

describe("arrangeLayers (C211)", () => {
  it("opens the members as tabs of the work card, places each tab as a closed layer in the order of the group, and leaves the room card alone in the group", async () => {
    const h = host();
    const result = await arrangeLayers(h, { roomTab: "tab-room", roomCard: "card-1", group: "group-1", members: members(3) });
    expect(result).toEqual({ state: "layers", group: "group-1", layers: ["tab-s1", "tab-s2", "tab-s3"], kept: [] });
    expect(h.calls.filter((call) => call.name === "core.layer.place").map((call) => call.params)).toEqual([
      { tab: "tab-s1", shown: false },
      { tab: "tab-s2", shown: false },
      { tab: "tab-s3", shown: false },
    ]);
    // The last apply holds the room card alone, an owned group of one card.
    const applies = h.calls.filter((call) => call.name === "core.layout.apply");
    expect(applies.at(-1)!.params).toEqual({ group: "group-1", tree: { tabs: [{ tab: "tab-room" }] } });
    // Every place comes after the first apply and before the last.
    const order = h.calls.map((call) => call.name);
    expect(order.indexOf("core.layer.place")).toBeGreaterThan(order.indexOf("core.layout.apply"));
    expect(order.lastIndexOf("core.layer.place")).toBeLessThan(order.lastIndexOf("core.layout.apply"));
  });

  it("keeps a member whose plugin declares no layer as a tab of the work card, reports it, and keeps the work card in the group", async () => {
    const h = host({ refuse: ["tab-s2"] });
    const reports: string[] = [];
    const result = await arrangeLayers(h, { roomTab: "tab-room", roomCard: "card-1", group: "group-1", members: members(3), report: (text) => reports.push(text) });
    expect(result).toEqual({ state: "layers", group: "group-1", layers: ["tab-s1", "tab-s3"], kept: ["tab-s2"] });
    expect(reports).toEqual(["member m2: plugin terminal does not declare the presentation layer"]);
    expect(h.calls.filter((call) => call.name === "core.layout.apply")).toHaveLength(1);
  });
});

describe("showMemberTab (C211)", () => {
  it("shows the layer of a member whose tab core.grid marks as a layer, and selects the tab of any other member", async () => {
    const calls: { name: string; params: any }[] = [];
    const port = { commands: { execute: async (name: string, params: any) => (calls.push({ name, params }), { tab: params.tab, shown: true }) } };
    // core.grid of core F1980 lists a layer among the tabs of its home card with `layer` true; a core before it names no `layer`.
    const grid = { cards: [{ id: "work-card", tabs: [{ tab: "tab-s1", active: false, layer: true }, { tab: "tab-s2", active: true, layer: false }, { tab: "tab-s3", active: false }] }], groups: [] };
    await showMemberTab(port, grid, "tab-s1");
    await showMemberTab(port, grid, "tab-s2");
    await showMemberTab(port, grid, "tab-s3");
    expect(calls).toEqual([
      { name: "core.layer.show", params: { tab: "tab-s1" } },
      { name: "core.layout.select", params: { tab: "tab-s2" } },
      { name: "core.layout.select", params: { tab: "tab-s3" } },
    ]);
  });
});
